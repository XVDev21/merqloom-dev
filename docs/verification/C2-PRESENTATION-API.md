# C2-P-S · Presentation v1 producer verification

Opus, 21 December 2026. Contract [C2-PRESENTATION.md](../handoffs/C2-PRESENTATION.md) with the [shared examples](../handoffs/C2-PRESENTATION.json), merged in #90 at base `38918b5baa0a662e4a6dbe88f497e8ec173c3242`. Release `20261221T0020Z-C2-P-RELEASE.md`. Branch `feat/c2-presentation-api`. Disposable proof only: nothing here enables presentation outside the marked `mq_c2_setup` database.

## What changed

| Path | Change |
| --- | --- |
| `apps/backend/src/modules/merchant-presentation/index.ts` | Module and data model for the private draft |
| `apps/backend/src/modules/merchant-presentation/migrations/Migration20261221000100.ts` | Creates the draft table only when the connected database is `mq_c2_setup` and both database-level markers exist (setrole 0). `down` refuses, so drafts are preserved |
| `apps/backend/src/modules/merchant-presentation/presentation.ts` | Gate, text rules, save body, guarded reads, preview catalog shaping and consistency, save with lock order |
| `apps/backend/src/api/merchant/applicant/presentation/route.ts`, `preview/route.ts` | GET/HEAD/POST presentation, GET/HEAD preview |
| `apps/backend/medusa-config.ts` | Loads the module only with both proof flags; refuses to start if the presentation flag names any other database or profile |
| `apps/backend/src/api/middlewares.ts` | Gate (empty private 404 before authentication), 16 KiB body limit, private headers on every status, fixed error bodies |
| `apps/backend/src/modules/merchant-applicant/setup-view.ts` | Extraction only: `readEligible` returns the SetupView candidates with product title and handle and the calculated USD amount, before the shipping check. SetupView output is unchanged |
| `scripts/merchant-presentation.test.mjs` | Unit checks of the built module and examples; absent, closed, refuse and api stages |
| `scripts/merchant-setup-integration.test.mjs` | Proxy modes and counters for presentation and preview, native counts, journey prep steps |
| `scripts/c2-integration-runner.mjs` | Base 38918b5, C2-P reservations, backend and storefront proof profiles, the presentation sequence, the browser phases |

## Behaviour

- **Gate.** Every presentation and preview request first gets `Cache-Control: private, no-store`, `X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: no-referrer`. Unless `MERQLOOM_BOOTSTRAP_PROFILE=commercial`, `MERQLOOM_C2_SETUP_PROOF=yes`, `MERQLOOM_C2_PRESENTATION_PROOF=yes`, the connected database is `mq_c2_setup` and both markers are present, the answer is an empty 404 before authentication. The error handler rechecks the gate, so a body-parser failure is also an empty 404 when disabled. Preview has no write method.
- **Responses.** 401 `APPLICANT_UNAUTHORIZED`; 200 `waiting`, `unavailable` or `name-required` with only version and status; 200 assigned draft or preview; 400 `INVALID_PRESENTATION` with one field (`form`, `revision`, `tagline`, `introduction`, `preset`, checked in that order); 403 `ASSIGNMENT_UNAVAILABLE`; 409 `STALE_PRESENTATION` with only the current draft; 413 `PRESENTATION_TOO_LARGE`; 503 `PREVIEW_UNAVAILABLE`. No error text from the driver, provider or framework.
- **Text.** Reject unpaired surrogates; introduction CRLF to LF; NFC; reject `\p{Cc}\p{Cf}\p{Zl}\p{Zp}` before trimming (LF allowed only in the introduction); trim; count code points (120 and 600). The stored check constraints use `char_length`, which counts code points.
- **Save.** Revision 0 with no row is the empty default draft. Inside one transaction: lock the activation row `FOR SHARE` (revoke's `FOR UPDATE` waits, and a committed revoke is seen), then the draft `FOR UPDATE`. A future expected revision conflicts; identical normalized content returns the current revision (also after a lost response, and with no row for the empty default); a different stale revision conflicts; otherwise revision + 1. Simultaneous first saves insert with `on conflict do nothing` and reread under lock. The highest storable revision is 2147483647; a request carrying it is invalid, so the revision never wraps.
- **Reads.** Live assignment is resolved before and after. Revocation wins; a changed binding, name, name revision or draft revision is a 503. The preview reads the draft, then the SetupView eligible set in its read-only repeatable-read transaction, then rereads the draft and assignment. No single atomic snapshot across modules is claimed.
- **Catalog.** Eligible variants exactly as SetupView (published, direct with no supplier mapping, unconditional USD base price and calculated USD amount, managed, no backorder, one linked location covering all components), before the shipping check. Products by handle, variants by title, native ids only as tie-breakers; at most 24 products and 4 variants each, with totals. Only titles, `usd`, the major-unit amount and `available: true` leave. The first unfinished prerequisite in region, product, price, stock order comes from the same read. A contradiction (counts, bounds, pair allowlist, totals) is never published.

## Known limitations

- `\p{Cf}` rejects U+200D ZWJ and U+200C ZWNJ, so ZWJ emoji sequences and joiner-dependent scripts are refused in both fields. This matches the accepted shop-name rule. Variation selectors (for example ❤️) are accepted.
- The single activation slot means a revoked merchant's draft stays inert and no other applicant can be assigned in v1, so "inaccessible to a new assignment" is shown by the refused assignment rather than by a second binding.
- A request carrying the highest revision is refused, so a draft at 2147483647 can no longer change. This is unreachable in practice and preferred over wrapping.
- Body-parser failures (413 and malformed JSON) are answered before authentication. They reveal nothing and are covered for both signed-in and anonymous callers.

## Evidence

Pending the final run.

## Rollback

Remove `MERQLOOM_C2_PRESENTATION_PROOF` (or the setup proof): the module is not loaded, every route answers an empty 404, the storefront makes no calls and stored drafts stay in place. Revert this PR to remove the code; the table exists only in disposable proof databases.
