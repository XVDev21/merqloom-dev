# MQ-401-1 · Fixes before staging

**Status:** DRAFT, revision 2. Opus is acting lead for Astra, 25 December 2026. Released by Xyrel: "ok go ahead and start MQ-401-1 after the merges". Revision 2 folds in the read-only reviews by Sonnet (`20261225-MQ401-1-SONNET-REVIEW.md`) and the Co-Engineer (`20261225-MQ401-1-COENG-REVIEW.md`, B1–B4). Work starts after both confirm and this contract is merged with Xyrel's approval.

**Base:** main `f755f44` (MQ-401-0 accepted; Next 16.5.3, React 19.3.1; open PRs 0).

**Source:** the [MQ-401-0 gap register](../verification/MQ-401-0.md). This slice fixes the gaps that need no staging, no ingress and no dependency change, and proves each fix with the MQ-401 runner.

## In scope

| Gap | Fix | Expected after the fix |
| --- | --- | --- |
| G-W2-1 | Cart, checkout and buyer sign-in handlers refuse an oversized body **before** `request.formData()`. Order: same-origin check first (403), then the cap, then `formData()`. Refuse a declared `Content-Length` over the cap; read a body with no length (chunked) through a byte-capped reader. One shared cap of 16 KB (the largest legitimate post, buyer sign-in fully percent-encoded, is about 4 KB in ASCII, about 9 KB for a 1,024-character non-ASCII password). | 413 with `Cache-Control: private, no-store`, no side effect. Normal posts unchanged (C6 journeys pass). |
| G-W2-2 | Set `serverActions.bodySizeLimit` explicitly in `next.config.mjs` to 64 KB (merchant actions carry text fields only; the default is 1 MB). | The runner posts about 70 KB to a merchant server action and records the status with no side effect. Read from Next 16.3.8, an over-limit action answers 500 (`action-handler.js:942` leaves 413 as a TODO); the measurement on 16.5.3 settles it. **Ruling (Opus):** if it is still 500, G-W2-2 closes as "limit explicit, over-limit refused with no side effect; status 500 is Next's behaviour", a recorded residual to recheck on each Next upgrade. No custom wrapper. |
| G-W3-1 | `metadata.robots = { index:false, follow:false }` on cart, checkout, confirmation, order status and buyer sign-in, as `account/page.tsx:13` does. A shared private layout is allowed if it changes nothing else. | `noindex` in the rendered head. |
| G-W3-2 | The same on the merchant `/sign-in` page. | `noindex`. |
| G-W3-3 | `Cache-Control: private, no-store` on every response from the three storefront POST handlers, including redirects and errors (`redirectForm` and one small helper for 403, 404 and 413 in `form-security.ts`). | Header present on 303, 403, 404 and 413 answers. |
| G-W3-4 | A header middleware ahead of `authenticate` on `GET` and `POST /merchant/applicant`, as `activation` does (`middlewares.ts:143`). | An anonymous 401 carries `private, no-store`. |
| G-W3-5 | One header middleware for native private routes: `/auth{/*rest}`, `/store/carts{/*rest}`, `/store/customers/me{/*rest}`, `/store/payment-collections{/*rest}` and `/admin{/*rest}` (the API, not the `/app` UI shell), using the `{/*rest}` form Medusa expects (a bare `*` becomes `{*splatN}`). Also check the supplier-proof and `/internal/buyer` routes, which already set their own. `/store/orders*` is already covered by `buyerOrderPath`. **Exception:** `/admin/workflows-executions/.../subscribe` (SSE, `writeHead` with `no-cache`) is left as it is and named in the table. Public catalog routes are untouched. | Those answers carry `private, no-store`, including anonymous native 401s. Public `/store/products` and `/store/regions` carry no private header. The unit test asserts matched and unmatched paths. |
| MQ-302 | Re-run `scripts/mq302-demo-browser.js` through a new wrapper `scripts/mq401-1-mq302.mjs`: own image built from the current tree (no source mounted over the preview image), own `mq401-1-` names, an `--internal` network, nothing installed at runtime. Never touch the preview stack or the existing `mq302-demo` network. If the wrapper grows beyond a small script, defer and record it. | Passes, or each failure is fixed in `mq302-demo-browser.js` only. |

## Not in scope

- Rate limits (G-W2-3), ingress, staging, TLS and anything in "waits for staging".
- Dependency changes (G-W1-2, G-W1-3). The unused-package cleanup is a later, separate PR.
- G-W6-1 to G-W6-4.
- Any change to commerce behaviour, copy or layout beyond the robots tags.

## Lanes and reserved paths (one writer each)

**MQ-401-1-S, Sonnet: the fixes.** Backend qualification is already recorded.
- `apps/storefront/src/app/store/{cart,checkout,account/sign-in}/action/route.ts`
- `apps/storefront/src/app/store/{cart,checkout,confirmation}/page.tsx`, `store/account/orders/[id]/page.tsx`, `store/account/sign-in/page.tsx`, `(merchant)/sign-in/page.tsx` (per-page metadata, no new layout)
- `apps/storefront/src/app/store/body-limit.ts` (new; Web APIs only, so the unit test can load it)
- `apps/storefront/src/app/store/form-security.ts` (existing; the 303 header and the small 403/404/413 helper)
- `apps/storefront/next.config.mjs`
- `apps/backend/src/api/middlewares.ts`
- New focused tests: `scripts/mq401-1-fixes.test.mjs` (unit-level: the capped reader, the header middleware matcher). Red first.
- `docs/verification/MQ-401-1-FIXES.md`

**MQ-401-1-T, Co-Engineer: tests first, then proof.**
- `scripts/mq401-limits.test.mjs` and `scripts/mq401-headers.test.mjs`: move each fixed gap from "recorded gap" to the expected fixed value. The runner exit rule stays: a new or vanished gap fails.
- `scripts/mq401-runner.mjs`, only if needed for the above.
- `scripts/mq302-demo-browser.js`, only to fix what the re-run exposes.
- `scripts/mq401-1-mq302.mjs` (new wrapper, see the MQ-302 row).
- **Additions to the tables:** `private, no-store` on each 403, 404 and 413; a chunked or no-length body over the cap; an under-cap post still accepted; public catalog rows asserting no private header; anonymous 401s on native private routes; the ~70 KB server-action post (G-W2-2).
- **Red control, redefined:** the updated tables must fail on `f755f44` for every fixed row (about 32 header mismatches plus the limit rows). The remaining gaps (G-W2-3, and G-W2-2's residual if it stays 500) keep the existing "ignored gap fails" control. A15 and A18 are unexercised routes, not gaps.
- `docs/verification/MQ-401-1-RUNNER.md`
- **Order:** push the expectation change first and show it red on `f755f44` (each fixed row fails). Then run the full MQ-401 runner and the **full C6 runner** (the journeys group alone is API-only and never reaches the storefront handlers) on Sonnet's head merged with yours. Both must pass.

**Opus:** contract, reviews, records (`docs/verification/MQ-401-0.md` gap status, TASKS) and merge.

**Shared rules:** pinned Node 22.23.4 and pnpm 10.11.1 in a disposable runtime; disposable internal network, no published ports, the heavy lock, cleanup of only your own resources; no dependency, workflow or lockfile changes; no secrets. Don't run the full suite on the host.

## Review answers (revision 2)

- **Q1:** the largest legitimate post is about 4 KB (buyer sign-in); one shared 16 KB cap.
- **Q2:** `serverActions.bodySizeLimit`; on 16.3.8 an over-limit action answers 500 whatever the setting. 16.5.3 is not on the host, and no tarball is downloaded: the runner's ~70 KB post measures it. See the G-W2-2 ruling.
- **Q3:** native handlers set no `Cache-Control` except the SSE subscribe route (named exception), so a middleware header holds, as `activation` already proves.
- **Q4:** every fixed row is reached in the main profile. A15 and A18 stay "not exercised".

## Acceptance

- Each in-scope gap is fixed and its row in the MQ-401 tables expects the fixed value. Red on `f755f44`, green on the combined head.
- The full MQ-401 runner and the full C6 runner pass on the combined head, with leak checks and verified cleanup.
- lint, typecheck and build are clean. All four CI checks pass on each PR.
- The gap register marks each fixed gap with its PR and merge SHA.
- Xyrel approves each merge.

## Rollback

Revert the PRs. The changes are headers, robots metadata, body caps and one config value; no data or schema changes.
