# MQ-401-1 · Fixes before staging

**Status:** DRAFT, revision 1. Opus is acting lead for Astra, 25 December 2026. Released by Xyrel: "ok go ahead and start MQ-401-1 after the merges". Read-only reviews by Sonnet and the Co-Engineer come next. Work starts after their findings are folded in and this contract is merged with Xyrel's approval.

**Base:** main `f755f44` (MQ-401-0 accepted; Next 16.5.3, React 19.3.1; open PRs 0).

**Source:** the [MQ-401-0 gap register](../verification/MQ-401-0.md). This slice fixes the gaps that need no staging, no ingress and no dependency change, and proves each fix with the MQ-401 runner.

## In scope

| Gap | Fix | Expected after the fix |
| --- | --- | --- |
| G-W2-1 | Cart, checkout and buyer sign-in handlers refuse an oversized body **before** `request.formData()`. Refuse a declared `Content-Length` over the cap; read a body with no length through a byte-capped reader. Cap per handler, sized from its field limits (proposed 32 KB each; Sonnet confirms). | 413 with `Cache-Control: private, no-store`, no side effect. Normal posts unchanged (C6 journeys pass). |
| G-W2-2 | Set an explicit server-action body limit in `next.config.mjs` (merchant actions carry text fields only; proposed 64 KB). Check the option's name and behaviour in the installed Next 16.5.3, not from memory. | An over-limit post gets no 500. If Next 16.5.3 cannot answer an over-limit server action with anything but 500, record it with the evidence; the ingress cap then covers it (decided by Opus, not silently accepted). |
| G-W3-1 | `metadata.robots = { index:false, follow:false }` on cart, checkout, confirmation, order status and buyer sign-in, as `account/page.tsx:13` does. A shared private layout is allowed if it changes nothing else. | `noindex` in the rendered head. |
| G-W3-2 | The same on the merchant `/sign-in` page. | `noindex`. |
| G-W3-3 | `Cache-Control: private, no-store` on every response from the three storefront POST handlers, including redirects and errors. | Header present on 303, 413 and error answers. |
| G-W3-4 | A header middleware ahead of `authenticate` on `GET` and `POST /merchant/applicant`, as `activation` does (`middlewares.ts:143`). | An anonymous 401 carries `private, no-store`. |
| G-W3-5 | One header middleware for native private routes: `/auth/*`, `/store/carts*`, `/store/customers/me*`, `/store/payment-collections*` and `/admin/*` (the API, not the `/app` UI shell). Public catalog routes are untouched. | Those answers carry `private, no-store`. Public `/store/products` and `/store/regions` are unchanged. |
| MQ-302 | Re-run `scripts/mq302-demo-browser.js` on its own `mq302-*` stack after the C6 labels. | Passes, or each failure is fixed in that script only. |

## Not in scope

- Rate limits (G-W2-3), ingress, staging, TLS and anything in "waits for staging".
- Dependency changes (G-W1-2, G-W1-3). The unused-package cleanup is a later, separate PR.
- G-W6-1 to G-W6-4.
- Any change to commerce behaviour, copy or layout beyond the robots tags.

## Lanes and reserved paths (one writer each)

**MQ-401-1-S, Sonnet: the fixes.** Backend qualification is already recorded.
- `apps/storefront/src/app/store/{cart,checkout,account/sign-in}/action/route.ts`
- `apps/storefront/src/app/store/{cart,checkout,confirmation}/page.tsx`, `store/account/orders/[id]/page.tsx`, `store/account/sign-in/page.tsx`, `(merchant)/sign-in/page.tsx`, and an optional new private layout
- `apps/storefront/src/lib/body-limit.ts` (new, if a shared reader helps)
- `apps/storefront/next.config.mjs`
- `apps/backend/src/api/middlewares.ts`
- New focused tests: `scripts/mq401-1-fixes.test.mjs` (unit-level: the capped reader, the header middleware matcher). Red first.
- `docs/verification/MQ-401-1-FIXES.md`

**MQ-401-1-T, Co-Engineer: tests first, then proof.**
- `scripts/mq401-limits.test.mjs` and `scripts/mq401-headers.test.mjs`: move each fixed gap from "recorded gap" to the expected fixed value. The runner exit rule stays: a new or vanished gap fails.
- `scripts/mq401-runner.mjs`, only if needed for the above.
- `scripts/mq302-demo-browser.js`, only to fix what the re-run exposes.
- `docs/verification/MQ-401-1-RUNNER.md`
- **Order:** push the expectation change first and show it red on `f755f44` (each fixed row fails). Then run the full MQ-401 runner and the C6 journeys group on Sonnet's head merged with yours. Both must pass.

**Opus:** contract, reviews, records (`docs/verification/MQ-401-0.md` gap status, TASKS) and merge.

**Shared rules:** pinned Node 22.23.4 and pnpm 10.11.1 in a disposable runtime; disposable internal network, no published ports, the heavy lock, cleanup of only your own resources; no dependency, workflow or lockfile changes; no secrets. Don't run the full suite on the host.

## Open questions for the reviewers

- **Q1:** is 32 KB right for each storefront handler? What is the largest legitimate checkout post today?
- **Q2:** does Next 16.5.3 let a server-action size limit fail with anything other than 500, and where is that set?
- **Q3:** can a Medusa middleware set `Cache-Control` on native routes without a native handler overwriting it? Which native routes already set their own?
- **Q4:** does the MQ-401 runner already reach every fixed row, or do some (A15, profile-gated rows) still need a profile?

## Acceptance

- Each in-scope gap is fixed and its row in the MQ-401 tables expects the fixed value. Red on `f755f44`, green on the combined head.
- The full MQ-401 runner and the C6 journeys group pass on the combined head, with leak checks and verified cleanup.
- lint, typecheck and build are clean. All four CI checks pass on each PR.
- The gap register marks each fixed gap with its PR and merge SHA.
- Xyrel approves each merge.

## Rollback

Revert the PRs. The changes are headers, robots metadata, body caps and one config value; no data or schema changes.
