# C6 · Two controlled journeys and incident recovery

**Status:** DRAFT, revision 3 (revision 2 plus both reviewers' confirm-pass fixes). Opus is acting lead for Astra, 24 December 2026. Revision 2 folds in the read-only reviews by the Co-Engineer (`20261224-C6-COENG-REVIEW.md`, 7 blocking, 5 non-blocking) and Sonnet (`20261224-C6-SONNET-REVIEW.md`, 9 blocking, 6 non-blocking). Code starts after both reviewers confirm this revision and Xyrel approves the merge.

**Base:** main `2905924` (C1–C5b-0 accepted in isolation; main CI green).

**Roadmap:** [COMMERCIAL_PILOT.md](../roadmap/COMMERCIAL_PILOT.md) C6: "Direct guest and signed-in supplier rehearsals on controlled data. Repeat with lost stock, duplicate payment event, worker restart, late tracking and missing acknowledgment."

**Owner decisions folded in** (Xyrel, 24 December 2026, re-audit `20261224-REAUDIT-OPUS-SUMMARY.md`): keep Merqloom's own storefront; keep the signed-in cart; the product theme is "keeps the promise a store makes to its buyer"; fold re-audit defects 1–4 and the small integration items into C6.

## What this stage proves

The accepted stages run together as journeys on synthetic data, then again under five faults. Each time the buyer and the merchant see **the same derived state in their own words**, with no duplicate charge, purchase or dispatch. Recovery needs no database repair. Test-only clock and pause controls are allowed to make a fault happen; the recovery itself must happen without edits.

Everything stays simulated and labelled. There is no real provider, supplier, email, staging or deployment.

## Not in scope

- Real payment or refunds, email or notifications (C4 P, M and H are still open), staging and go-live (C7).
- F1–F10 from the beyond-MVP plan.
- Self-service returns, automation, margin reporting and split fulfilment.
- Guest checkout by default, a Shopify plug-in, multiple stores and billing.
- **A signed-in direct order.** An adopted cart cannot complete (`store/checkout/page.tsx:32`, `buyer-session.ts:81`); that is the rule "Public flow ends at signed-in cart". Changing it needs its own owner decision.
- **A simulator choice in the storefront checkout.** Payment screens are C4-U, which waits on owner answers.
- **Shared order links and a guest order view.** Neither exists. A copied status URL opened by anyone but its owner is denied.
- **A dark theme for buyer pages.** The store stylesheets have one theme. C6 checks that both system colour schemes render legibly, and records the missing dark theme as a separate UI task.
- **Widening the proof guards to one shared database** (both reviews: five database pins in merged security code). C6 uses separate profiles instead (D6).
- **The webhook-first capture** that Medusa refunds natively. It stays covered by C5b-0 P-d.

## The journeys

**J1a · Direct stock, guest order, PHP** (existing simulation checkout path, as M1, on profile C; USD is proven by J2):
1. A signed-out buyer selects a direct-stock variant and sees the price, availability and the simulation notice.
2. The buyer completes a simulated guest order with the system provider.
3. The buyer's view is the session receipt at `/store/confirmation`.
4. The operator fulfils the order in native Admin.

**J1b · Direct stock, guest cart carried to sign-in:**
1. A signed-out buyer adds a direct-stock variant to the cart.
2. The buyer signs in through the disposable issuer. The cart is adopted with server proof and a confirmed native result (C1).
3. The journey ends at the signed-in cart review ("No order or payment has been submitted").

**J2 · Supplier stock, signed-in buyer, simulated payment, USD.**
- **Storefront:** browse, cart, sign-in and the order status page.
- **API, labelled in evidence:** the payment session and completion with the C4-0 simulator, then signed capture events. This is how `c5b-runner` already drives it.
- **Dispatch** waits for full capture (C5b-0). The mock supplier acknowledges. The operator marks shipment and delivery in native Admin.
- **Checks** at every step: the buyer page and the merchant read show the same state.
- **Product:** J2 uses the pinned MQ-203 supplier mapping on `mq_c5b`. C5a mapping review stays covered by `c5-runner`.

## Faults

| Fault | Journey | Inject | Buyer sees | Merchant sees | No-duplicate assertion |
| --- | --- | --- | --- | --- | --- |
| F-a supplier stock | J2 | CSV import with quantity 0 (newer `observed_at`), before completion | Cart: item unavailable; no order | Stock freshness panel shows zero | orders, payments, reservations, requests 0 |
| F-a direct stock | J1b | native level set to 0 before sign-in | Adoption refused: the existing denied view (`entry-panel.tsx:30`, "This account view is not available. Return to your cart to continue."), cart kept | none (native levels) | cart still guest-owned, no completed intent, orders 0 |
| F-b duplicate event | J2 | replay plus concurrent delivery of the signed capture (C4-0 method; 30 s settle, 5 s delay) | Preparing with supplier | With supplier | 1 capture, 1 request, 1 receipt, 1 fulfilment |
| F-c worker restart | J2 | trigger-held lock then `SIGKILL` and restart (`supplier-routing.test.mjs:197,225-239` method); no new checkpoints | Preparing with supplier, during and after | Retrying, then With supplier | 1 request, 1 fulfilment, 1 receipt, same request key |
| F-d late | J2 | short C6 threshold, no shipment, then a native shipment | Taking longer than expected (with a simulated expected-by date), then On its way | Late: no shipment by the expected date, then Shipped | dispatch counts unchanged; late clears on shipment |
| F-e no answer | J2 | the C6 fault knob (D4), "fail while the request's `attempts` < N" | We're checking your order | Problem: supplier not answering | 3 attempts, 0 receipts, 1 request, 1 fulfilment |

F-a direct stock also asserts that no `guest_transfer_intent` row exists for that cart: `checkStock` throws inside the claim transaction (`buyer-ownership/service.ts:242,303`), so no intent is written. The `buyer_binding_nonce` row, written before the transaction, remains.

F-d observes "no shipment recorded by the expected date", not carrier tracking, and is worded that way.

## Decisions

**D1 · One order state, two wordings.**
- **Module:** a pure `deriveOrderState` in a new `order-state` module, with a scalar-binding read of native facts:
  - the order;
  - native `payment_status`, plus the captured and refunded totals;
  - the payment provider;
  - the supplier dispatch request and its attempts;
  - native `fulfillment_status`.
- **Payment source:** the C4-0 state is not the payment source. It covers only mq-sim sessions, and its `verified` includes authorised-only (`ledger.ts:82-89`, `rules.ts:104`).
- **"Preparing":** never derived from "a fulfilment exists" alone. Allocation creates the fulfilment before the supplier answers (`proof-dispatch-allocation.ts:40-66`), so the request row decides.
- **Precedence**, first match wins, for both J1 and J2:

| State | Source (native unless noted) | Buyer wording | Merchant wording | Next step (buyer / merchant) |
| --- | --- | --- | --- | --- |
| refunded | refunded ≥ captured > 0 | Refunded | Refunded | none / none |
| partly refunded | captured > refunded > 0 | Partly refunded: {refunded} of {total} returned | Partly refunded | Contact the store / Review the order |
| cancelled | order `canceled`, whatever was captured; when captured > refunded, add "refund pending" | Cancelled (refund pending) | Cancelled (refund pending) | Nothing to do yet / Check the refund |
| payment failed | mq-sim derived `failed`, or `payment_status` `canceled` with order open | Payment didn't go through | Payment failed | Contact the store / Contact the buyer |
| awaiting payment | mq-sim: captured < session amount and no accepted request; system: not authorised | Waiting for payment | Waiting for capture | Nothing to do yet / Capture the payment |
| delivered, partly delivered | `fulfillment_status` `delivered`, `partially_delivered` | Delivered / Partly delivered | same | none / none |
| shipped, partly shipped | `shipped`, `partially_shipped` | On its way / Partly on its way | Shipped / Partly shipped | none / Mark delivered when received |
| late | accepted request (or confirmed direct order), no shipment, older than the C6 threshold | Taking longer than expected; expected by {date} (simulated) | Late: no shipment by {date} | Contact the store / Contact the supplier |
| supplier problem | request `failed` (reason from a whitelisted `error_code` map, never raw), or `pending` with attempts at max | We're checking your order | Problem: {reason} | Nothing to do yet / the reason's own next step |
| paid, sending to supplier | captured ≥ amount, supplier line, no request row (includes a `blocked` dispatch); becomes supplier problem past the C6 threshold from capture | Preparing with supplier | Paid; not yet sent | none / none (or the block reason) |
| retrying | request `pending`, attempts below max | Preparing with supplier | Retrying | none / none |
| preparing with supplier | request `accepted`, no shipment | Preparing with supplier | With supplier | none / Mark shipped when sent |
| confirmed (direct) | system provider authorised or captured, no supplier line, no shipment | Order confirmed | Ready to fulfil | none / Fulfil in Admin |

- **Merchant reasons:**
  - `PAYMENT_NOT_VERIFIED` reads "payment not captured; capture it, then retry";
  - `TRANSIENT_TRANSPORT` and max attempts read "supplier not answering";
  - `UNKNOWN_SKU` reads "supplier item not recognised; check the mapping".
  - Any other code reads "submission failed; contact your operator".
- **Shipped, then refunded:** reads only "Refunded", because refunded comes first. That is intended.
- **Amounts:** shown as the original order total. After a refund `order.total` reads 0, so use the cart total, as `proofOrderTotal` does. Tested on a refunded order.
- **Format:** every state shows dates, not durations. Where no date is known it says so. Money comes before percentages, and nothing is shown by colour alone.

**D2 · Re-audit defects.**
1. **USD:**
   - `account/orders/[id]/page.tsx:33` accepts store currencies, and `:45` formats with the order's currency.
   - `checkoutCurrency` (`cart-native.ts:105-108`) follows the region's currency for the supplier-proof path instead of forcing PHP, so J2 runs in USD.
   - Historical PHP fixtures still read correctly. Both are tested.
   - `checkoutCurrency` takes no region today. C6-S names the region source in its PR, and lists each existing test whose expectation changes (the C1 account USD proof and the PHP supplier tests), so no change is read as a regression.
2. **Payment-aware buyer status:** the buyer projection (`api/store/orders/access.ts`) uses D1.
3. **The merchant sees reasons and waiting orders:**
   - a new grant-scoped, order-driven Admin read lists channel orders with their D1 merchant state, including orders awaiting capture that have no request row;
   - the Suppliers page shows it;
   - request reads expose the whitelisted reason.
4. **Simulation notice:** the product page shows a short notice keyed on the product's `metadata.synthetic` (as `catalog.ts:145` reads it), not on the checkout mode. It is visible wherever a buyer lands.

**D3 · Signed-out support and returns page.**
- A static storefront page at `/store/support`, linked from the store footer.
- C2 stores no support or returns content, only a verification flag, so the page says plainly: "This store hasn't confirmed its support contact and returns policy yet."
- It shows no invented text. Real content needs a stored field and Xyrel's wording, in a later stage.

**D4 · Late, missing and the fault knob.**
- **Activation:** a new flag `MERQLOOM_C6_JOURNEY_PROOF=yes` plus the database marker `merqloom.c6_journeys=enabled`, honoured only when `proofProfile()` returns `combined`. Otherwise late is never derived, there is no default threshold, and the fault knob is ignored. Tests prove that the default and refused profiles ignore both.
- **Threshold:** read inside that guard and clamped between 30 s and 1 day. The late start is the supplier acknowledgement time (an attempt with a receipt) or, for a direct order, the order time. Times are database time (`clock_timestamp()`). The expected-by date is that start plus the threshold, labelled simulated.
- **Fault knob:** "fail while the request's `attempts` < N", read inside the same guard, in the dispatch submit path. It is derived from the request row, never a process counter, so it survives `SIGKILL` and holds across processes.
- **Profile edit:** the C6 flag and marker get their own check in `proof-profile.ts`. They do not enter the C5b-0 `missingFlags` list, so the C5b-0 `combined` rule is unchanged. Literal flag-off tests prove it.

**D5 · Order access.**
- Order reads stay scoped to the verified buyer and the bound owner and grant. Every denial reads the same "Order unavailable", 404, with `private, no-store`.
- **New denial cases:**
  - an expired buyer session;
  - a revoked buyer session;
  - a buyer who has signed out;
  - a draft-order id;
  - list filters `customer_id`, `sales_channel_id` and `id` naming another buyer's order;
  - a guest order with no customer probed with a valid buyer token;
  - Admin with no grant, with another supplier's grant, another channel's or another location's, or a revoked grant, on each request route and the new order read.
- **New response checks:** no name, address, payment id or supplier reference.
- **Expiry:** simulated by deleting the session key, as in C1. The guest receipt expires with the guest session (30 days); the test deletes it and expects the receipt to be unavailable.

**D6 · Three profiles, one runner.**
- **Profile A, C1 database:** J1b, the F-a direct-stock fault, expiry and the C1 denials.
- **Profile B, `mq_c5b` combined plus the C6 flag and marker:** J2, F-a supplier stock to F-e, the D1 states and the merchant read.
- **Profile C, plain simulation:** J1a only. Its own database and a demo PHP install, as the M1 path, with no proof flags and no guard changes. Profile A blocks payment sessions while C1 transfer is on (`api/middlewares.ts`), and profile B's seed makes the only region USD while the demo direct products and shipping are priced in PHP.
- **Profile B storefront:** runs with `MERQLOOM_BOOTSTRAP_PROFILE=commercial`, so the catalog browses in the region's USD (`catalog.ts` uses `checkoutCurrency()` without a buyer).
- **Boot order for B** is the one `c5b-runner` proved:
  1. demo template;
  2. copy;
  3. markers, including the C6 marker;
  4. migrate;
  5. the MQ-203 fixture, once;
  6. the c5b seed;
  7. serve;
  8. operators and buyer.
- **Before each boot,** restore `SUPPLIER_FRESHNESS_MS` and the owner and key files.
- **No other guard changes:** existing guards are not widened. The only new guard is D4's.

## Lanes and reserved paths (one writer each)

**C6-S, Sonnet: backend, admin and storefront.**
- **New:**
  - `apps/backend/src/modules/order-state/rules.ts`, `read.ts` and `thresholds.ts`;
  - `apps/backend/src/api/store/orders/state.ts`;
  - `apps/backend/src/api/admin/supplier/orders/route.ts` (and `[id]/route.ts` if needed);
  - `apps/storefront/src/app/store/support/page.tsx`;
  - `scripts/c6-journeys-api.test.mjs`;
  - `docs/verification/C6-JOURNEYS-API.md`.
- **Changed:**
  - `apps/backend/src/api/store/orders/access.ts`, `route.ts` and `[id]/route.ts`;
  - `apps/backend/src/api/admin/supplier/requests.ts` and `requests/[id]/route.ts`;
  - `apps/backend/src/admin/routes/suppliers/page.tsx`;
  - the supplier dispatch submit path for the D4 knob only (`apps/backend/src/modules/supplier/proof-dispatch.ts`);
  - `apps/backend/src/modules/proof-profile.ts`, for the C6 flag and marker only;
  - `apps/storefront/src/app/store/account/orders/[id]/page.tsx`, `[handle]/page.tsx`, `layout.tsx` and `cart-native.ts` (`checkoutCurrency` only);
  - the shared `store.module.css` and `transaction.module.css`.
- **Method:** test first, as in C4-0 and C5b-0. The PR names every merged file it changes.

**C6-T, Co-Engineer: runner and rehearsals.**
- **Paths:**
  - `scripts/c6-runner.mjs`;
  - `scripts/c6-journeys.test.mjs`;
  - `scripts/c6-faults.test.mjs`;
  - `scripts/c6-browser.js`;
  - `scripts/c6-fixtures.mjs`;
  - `docs/verification/C6-RUNNER.md`.
- **Reused read-only:** existing fixtures and runners. No workflow, manifest or lockfile changes.
- **Browser evidence (playwright-cli):**
  - J1a, J1b and J2 at 390 and 1440 px;
  - one pass each of: buyer pages with no JS, keyboard only with visible focus, reduced motion, and both system colour schemes;
  - screenshots of every D1 state reached by the faults, buyer and merchant, at 390 and 1440 px;
  - the denial set from D5.
- **Regressions:** MQ-203, C4-0 and C5b-0 stay green. Leak check, strict red and cleanup.

**Opus:** contract, review, runs, merge.

## Acceptance

- Strict red baseline on main plus the new tests.
- The full C6 runner at the exact heads: J1a, J1b, J2, F-a to F-e, the browser evidence, the regressions, the leak check and verified cleanup.
- All four CI checks on each PR.
- Merged with Xyrel's approval. Green CI alone never grants acceptance.

## Rollback

Unset the C6 flag and marker; the default and C5b-0 profiles behave as on main. Revert the PRs. No data migration is added.
