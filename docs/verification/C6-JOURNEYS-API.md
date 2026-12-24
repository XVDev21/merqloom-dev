# C6-S verification record: order state, merchant read, D4 guard, buyer pages

Scope: `docs/handoffs/C6-JOURNEYS.md` D1 to D5, lane C6-S (backend, admin, storefront). Branch `feat/c6-order-state`, base main `8953210`.
Everything is fictional and simulated. No secrets, providers, network, dispatch or purchases.

## What changed

| Area | Files |
| --- | --- |
| D1 derivation (pure) | `apps/backend/src/modules/order-state/rules.ts`: `deriveOrderState`, `orderWording`, `merchantReason`, `originalTotal` |
| D1 native reads | `apps/backend/src/modules/order-state/read.ts`: scalar-binding reads of order, payments, captures, refunds, items and the optional dispatch request |
| D4 thresholds and knob | `apps/backend/src/modules/order-state/thresholds.ts` |
| D4 guard | `apps/backend/src/modules/proof-profile.ts`: `C6_FLAG`, `C6_MARKER`, `c6Requested`, `decideC6`, `proofC6` |
| D4 knob use | `apps/backend/src/modules/supplier/proof-dispatch.ts` (send path only) |
| D2.2 buyer projection | `apps/backend/src/api/store/orders/access.ts`, `route.ts`, `[id]/route.ts` |
| D2.3 merchant | `apps/backend/src/api/admin/supplier/orders/route.ts` (new), `requests.ts` (reason), `apps/backend/src/admin/routes/suppliers/page.tsx` (Orders panel) |
| D2.1 USD, D2.4 notice, D3 | `apps/storefront/src/app/store/account/orders/[id]/page.tsx`, `cart-native.ts` (`checkoutCurrency`), `[handle]/page.tsx`, `support/page.tsx` (new), `layout.tsx`, `store.module.css` |
| Tests | `scripts/c6-journeys-api.test.mjs` (26 unit tests) |

### Merged files this PR changes (named per the contract)

`proof-profile.ts`, `proof-dispatch.ts`, `requests.ts`, `access.ts`, `store/orders/route.ts`, `store/orders/[id]/route.ts`,
`suppliers/page.tsx`, `account/orders/[id]/page.tsx`, `cart-native.ts`, `[handle]/page.tsx`, `layout.tsx`, `store.module.css`, and, by Opus ruling:

- `apps/backend/src/api/middlewares.ts`: one matcher, `GET /admin/supplier/orders` with `supplierAuthentication`, mirroring the request routes.
- `scripts/supplier-routing.test.mjs`: `'state'` added to the two exact buyer key lists (lines 694 and 916). `status` values are unchanged.

Not changed: any proof database guard, `missingFlags`, migrations, manifests, lockfiles, workflows.

## Interface

- `GET /store/orders/:id` and the list: `order = {id, display_id, currency_code, total, status, state}`; `status` keeps `placed|preparing|partially_shipped|shipped|partially_delivered|delivered|canceled`.
  `state = {key, label, next, expected_by, refunded, refund_pending}`. `total` is the original total (the payment amount when a refund made `order.total` read 0).
  Keys: `refunded, partly_refunded, cancelled, payment_failed, awaiting_payment, delivered, partly_delivered, shipped, partly_shipped, late, supplier_problem, paid_sending, retrying, preparing, confirmed`.
- `GET /admin/supplier/orders?offset=&limit=` (default 20, max 50): `{orders:[{order_id, display_id, state, label, next, reason, expected_by, attempts}], count, offset, limit}`. Same grant check as the request reads (`read` permission).
- Request reads add `reason` (whitelisted text or null). The raw `error_code` is still not returned.
- D4: `MERQLOOM_C6_JOURNEY_PROOF=yes` plus the database marker `merqloom.c6_journeys=enabled`, honoured only when `proofProfile()` is `combined`.
  `MERQLOOM_C6_LATE_SECONDS` (whole seconds, clamped 30..86400, no default) and `MERQLOOM_C6_FAIL_SUBMITS` (0..3; a submit fails while the request's `attempts` is below N).
  Without the guard there is no `late`, no `expected_by`, and no injected failure.
- Storefront: `MERQLOOM_C6_JOURNEY_PROOF=yes` with `MERQLOOM_TEST_DISPOSABLE=yes` and `MERQLOOM_BOOTSTRAP_PROFILE=commercial` makes `checkoutCurrency` return `usd` (it selects the existing single USD region; the backend still checks the cart currency). Without those it returns `php` as before.

## Checks run (offline, pinned image `merqloom-dev-workspace:local`, `--network none`, Node 22.23.4, pnpm 10.11.1)

| Check | Result |
| --- | --- |
| Unit stage on main plus the new tests (strict red, `5eae238`) | 24 of 26 fail by name; the 2 passing are regression guards |
| Unit stage at the head | 26 of 26 pass |
| `c5b-dispatch-api` unit stage | 32 of 32 pass |
| `payment-proof-api` unit stage | 18 of 18 pass |
| `tsc --noEmit`, backend and storefront | clean |
| Backend lint | 0 errors, 5 warnings (all existing on main) |
| Storefront lint | 0 errors, 1 warning (existing, `appearance.tsx`) |
| `medusa build` (backend, writable copy in the container) | exit 0, `.medusa/server` produced |
| `next build` (storefront, same method) | completed and listed its routes including `/store/support` (exit code not captured separately) |

`c1-receipt.test.mjs` (2 of 5) and `cart-checkout.test.mjs` fail identically on pristine main `8953210` in this offline setup, so they are not caused by this change.

Test-file note: after the red commit one assertion in `c6-journeys-api.test.mjs` was corrected (the `checkoutCurrency` source slice started at a function whose guard helper sits above it). The behaviour it checks did not change.

## Not verified here (needs the combined runner)

These are source-level claims until the C6-T runner exercises them on `mq_c5b` plus the C6 flag and marker:

1. **`read.ts` SQL** against the real schema: the joins on `order_payment_collection`, `payment`, `capture`, `refund`, `order_item` (version join), `order_line_item`, `product`, and the optional dispatch tables. Columns were checked only against the Medusa 2.23.0 migrations in the image (`fulfilled_quantity`, `shipped_quantity`, `delivered_quantity` exist on `order_item`).
2. **Fulfilment status** is derived from `order_item` quantities in the way Medusa does, not read from the workflow. MQ-203 expects `partially_shipped` then `shipped` at item level; the runner must assert both.
3. **Payment facts:** a live (not cancelled) `payment` row means authorized; `payment_failed` means every payment row is cancelled with nothing captured on an open order. Whether Medusa leaves those rows exactly so on a failed or cancelled session is untested.
4. **Order total after a refund:** the payment amount stands in for the cart total. They are equal in the proof flows; sequence 11 style refund must show it.
5. **Late and sending clocks:** database `clock_timestamp()` is read once per call; the start is the first receipt attempt time (accepted request), the first capture time (paid, no request) or the order time (direct).
6. **Knob under restart:** it reads only the request's `attempts`, so a `SIGKILL` mid-run should not change the count; the runner proves it (F-c, F-e).
7. **D5 denials, browser passes, the Suppliers panel render, USD end to end:** C6-T. No denial case was run against a stack by this lane; the unit stage only proves the route scope and projection source.
8. **Admin Orders panel** was type-checked and linted, not rendered.

## Known limits

- A merchant orders list lists every non-draft order in the granted channels, not only the supplier's. Page size is capped at 50.
- No dark theme was added for buyer pages (out of scope in the contract).
- `partly_refunded` and `cancelled (refund pending)` wording shows amounts as `USD 30.00` style text built on the server; the status page prints the server label as is.
- Supplier problem reasons for the merchant come from the request's last code; any other code reads "submission failed; contact your operator".

## Rollback

Unset the C6 flag and marker: the default and C5b-0 profiles behave as on main for dispatch, and the knob and `late` are inert. Revert the PR. No migration, no data change.


## Follow-up at the next head: support route and failed payment (Opus rulings 1 and 2)

- `apps/storefront/src/proxy.ts`: `support` added to `storeRoutes`, so `/store/support` reaches its page instead of the product lookup.
- `read.ts`: where the C4 gate is active (`c4Enabled`, mq_c4 and mq_c5b), the order's C4-0 derived payment state is read through the existing
  `sessionsOfOrder`, `nativeFacts` and `derivePaymentState` (scalar bindings, no change to payment-proof files). `failed` feeds `paymentFailedFact`
  in `rules.ts`; the cancelled-payment rule is kept; a capture or a cancelled order always wins.
- Unverified until the runner: the SQL of that read against the real schema, and a signed failed event on an ordered session reading "Payment failed".
