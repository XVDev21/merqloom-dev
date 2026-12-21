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
- Native product and variant titles must be nonempty plain text without `\p{Cc}` or `\p{Cf}`. A title containing, for example, a ZWJ emoji or ZWNJ makes every preview read a 503 `PREVIEW_UNAVAILABLE` until the title is edited in Admin; retrying does not help. The public store would still show that title. Relaxing the title rule to reject only control characters is a possible follow-up for Astra to decide (Sonnet's cross-review).
- The single activation slot means a revoked merchant's draft stays inert and no other applicant can be assigned in v1, so "inaccessible to a new assignment" is shown by the refused assignment rather than by a second binding.
- A request carrying the highest revision is refused, so a draft at 2147483647 can no longer change. This is unreachable in practice and preferred over wrapping.
- Native titles containing U+2028 or U+2029 inside are accepted here but refused by the storefront decoder, so the preview shows its failure state. This is a recorded follow-up with Astra, together with the native-title Unicode review.
- Body-parser failures (413 and malformed JSON) are answered before authentication. They reveal nothing and are covered for both signed-in and anonymous callers.

## Evidence

All runs used disposable containers on an internal network with no published ports, a fresh tmpfs `mq_c2_setup` database, synthetic identities and Node 22.23.4 with pnpm 10.11.1 from the repository's `dependencies` image. Each run took the shared heavy lock, removed every labelled container, network and image, and verified cleanup.

**Accepted run 8.** `node scripts/c2-integration-runner.mjs` at harness HEAD `f7847d8054b3173d17cffefc731f34c6bcac11ff`, base `38918b5`, no candidate overlays. Exit 0.

| Step | Result |
| --- | --- |
| Prepare | Backend and storefront lint 0 errors (warnings only in unchanged older files), both typechecks pass, setup panel 8/8, setup read 16/16, backend build with Admin, presentation module built, presentation unit checks 2/2 (examples; built text rules, save body, catalog shaping and consistency), storefront build |
| C2-I regression | Guard, enabled 9/9, disabled 1/1, revoked 1/1 with the setup proof only |
| Default absent | No `merchant_presentation_draft` table and no `Migration20261221000100` ledger entry, before and after a reset |
| Disabled | Empty private 404 for presentation GET, HEAD, POST, malformed and 17 KB bodies and preview GET, HEAD, POST, signed out and with a bearer, in four backend profiles: setup only, none, presentation without setup, and setup after the proof was disabled |
| Guarded migration | With both flags and no presentation marker the migration is refused and the table stays absent; the identical command applies once the runner adds only the database marker |
| Refusal | The built configuration loads with both flags on `mq_c2_setup` and without the flag; it refuses another database name, a non-Postgres URL and a non-commercial profile |
| Producer suite | 17/17 below |
| Disable preserves | After the suite, restarting with only the setup proof gives empty 404s and the one stored draft remains |

Producer suite (both flags and both markers, production backend with Admin):
1. Missing, malformed, expired, operator and customer credentials: 401 on GET, HEAD and POST.
2. Waiting applicants: version and status only; POST 403.
3. Unnamed shop: `nameRequired`; POST 403; applicant B stays waiting throughout.
4. `emptyDraft`, an identical empty no-op with no row, `save` to `saved`, a lost-response replay returning `saved`, `emptyPreview`, all exact.
5. `conflict` for stale and future revisions; `invalid`; 121 code points of ASCII, emoji and decomposed é; 601 in the introduction; tab, U+202E, U+200B, U+200D, U+2028 and U+FEFF at either edge; LF in the tagline; revision −1, 1.5, "1" and 2147483647; Ink; extra, missing and array bodies; malformed, `null` and string JSON; text/plain; 16 KiB accepted and 16 KiB + 1 `tooLarge`, also when signed out. The stored row, including `updated_at`, is unchanged.
6. CRLF to LF, NFC and blank lines; equality on the normalized value.
7. First prerequisite equals SetupView for product, region, draft only, PHP only, supplier source, unmanaged, backorder, no location and no or zero stock, with no products listed.
8. `populatedPreview` exact: USD 12.34 round-trips in major units, no handle, identifier, SKU, quantity, metadata or email, eligible without any delivery option.
9. Four of five variants by title, 24 of 25 products by handle, excluded draft, PHP-only, unmanaged, unstocked and mixed variants never listed, totals equal to SetupView.
10. 201 products: 503 `failure` and HEAD 503 with no body.
11. Ten reads per actor and route write no rows (pg_stat counters and per-table hashes unchanged); a save changes only `merchant_presentation_draft`.
12. Parallel name and presentation saves both succeed; a stale save conflicts with only the current draft; "Save my version" with the displayed revision succeeds; a third save on the old revision conflicts again.
13. Simultaneous different first saves: one 200 at revision 1, one 409 with that draft, one row; identical replays are no-ops.
14. Revision 2147483646 saves once to 2147483647; a request carrying 2147483647 is invalid.
15. A presentation or preview read held on an exclusive table lock while the name or the draft changes returns 503 `failure`; a fresh read succeeds.
16. A save waiting on the activation lock while the revoke statement commits is refused 403 with the row unchanged.
17. Native revocation during a held preview read answers `unavailable`; both routes stay unavailable, POST 403, reassignment and a second assignment are refused, and the draft row is kept.

**SetupView regression.** `node scripts/c2-setup-runner.mjs` (unchanged C2-S1 runner and suite) at `f7847d8`: exit 0, refusal checks, closed and spoofed-marker probes, and all 33 enabled subtests, including the 22 canonical responses, the 200/201 product and 1,000/1,001 variant bounds, write checks, revision drift and revocation during a read.

**Earlier runs**, same harness, fixed in later commits: run 1 env option order; runs 2–3 a C2-I check reused a keep-alive socket the storefront closed while a synchronous CLI call blocked the event loop (the operator CLI is now asynchronous); run 4 the refusal check looked for text the safe logger withholds (now proven by difference); runs 5–6 the configuration check environment and directory; run 7 at `f8ae235` passed before a test title correction.

**Combined integration, run 14 (accepted).** Command: `node scripts/c2-integration-runner.mjs --app 2c8f57f475b3e018900b0727a78ef94983aab95f --browser 0021f20cab819af5e6ffde65d4aadfa6f1dbe1f2`. Harness and API head `273efd3a18a6627dcc0baaefa7c3b82e8de8f6e8`, base `38918b5`. Exit 0, cleanup verified. All passed:
- **Prepare** with both candidates overlaid: lint, typecheck, panel and read tests, backend and storefront builds. The route table lists `/onboarding/presentation` and `/onboarding/preview` as dynamic.
- **C2-I HTTP suite and the presentation API sequence** as in run 8.
- **The merged C2-I browser spec, unchanged, 8/8 with the presentation proof off:** register, onboard, setup-down, recovered, setup-malformed, expired, off, revoked.
- **The C2-P browser journey 16/16:** off-both-off, off-setup-only, off-presentation-only, editor-empty, save-and-preview, save-nojs, validation, preview-empty, preview-ready, preview-caps, conflict, proxy-failures, public-parity, matrix, expired, revoked.

Captures are kept outside the repository in the handoff folder (`c2-i-captures-e6c72313c221b9b8`, `c2-p-captures-e6c72313c221b9b8`). Sonnet selects and redacts the tracked ones on #91.

Runs 1–13 of the combined proof, all at harness 23ad966–273efd3, found and fixed:
- spec issues (Sonnet): navigation to an empty 404, timing races, an over-broad text check, diagnostics;
- app defects (Astra):
  - React action keys rejected by the form check;
  - the preview prerendered as a static page;
  - `Referrer-Policy: no-referrer` on storefront HTML gave scriptless posts a null Origin. The contract addendum (2de26a1) now requires `same-origin` on storefront pages and keeps `no-referrer` on these APIs;
  - a stale saved notice;
  - a hidden conflict on an unchanged re-save;
  - Router Cache restore after expiry;
- a harness seed error (Opus): the five-variant product sorted outside the 24 cap.

A control run with the base app passed all 8 C2-I browser phases, which isolated the Referrer-Policy regression to the candidate. The full log is in `20261221T0030Z-opus-C2PS-impl.md` in the handoff folder. No assertion was relaxed.

## Rollback

Remove `MERQLOOM_C2_PRESENTATION_PROOF` (or the setup proof): the module is not loaded, every route answers an empty 404, the storefront makes no calls and stored drafts stay in place. Revert this PR to remove the code; the table exists only in disposable proof databases.
