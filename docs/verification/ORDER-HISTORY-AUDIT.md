# Milestone B prep · order history and tracking end-to-end audit (Opus, read-only, main ae613c1)

## What already exists
- **Pages:**
  - /store/account/orders lists the buyer's orders, newest first, ten per page, with signed-out, denied and unavailable states.
  - /store/account/orders/[id] shows one order's status: a state label, the next step, "expected by" when late, refunds, Refresh, and Retry when unavailable.
  - Both are gated by ownershipEnabled(), or by a supplier buyer.
- **API:**
  - internal/buyer/orders (signed single-use assertion, bound customer only) uses the native Medusa getOrdersListWorkflow and getOrderDetailWorkflow.
  - store/orders/access.ts projects each order through the order-state module; the buyer wording comes from wordingFor(view,'buyer').
- **States** (modules/order-state/rules.ts): about 15, with buyer and merchant wording. They include awaiting_payment, payment_failed, paid_sending, preparing, partly_shipped, shipped, partly_delivered, delivered, late, supplier_problem, partly_refunded, refunded and cancelled. Correction: an earlier grep listed 8; U's count of 15 is right.
- **Database proof:** dx-a-runner --orders with dx-o-orders.api.test.mjs (5 live cases):
  - own orders only, ten per page, newest first;
  - another buyer's order and a missing order answered alike;
  - tampered, expired, replayed or borrowed assertions read nothing;
  - an unknown subject creates nothing;
  - a revoked binding reads nothing.
- **Last live evidence:** dx-o-shots, 25 and 26 Dec. Not rerun on today's main.

## Gaps against "order history and tracking"
1. **Fields:** buyerOrderFields has only id, status, display_id, currency_code, total and sales_channel_id. There are no line items, quantities, delivery address, delivery method, payment state or created date in the detail page.
2. **No tracking data:** no fulfillment tracking numbers or links, and no shipped or delivered timestamps shown.
3. **The order-state wording** exists, but its final buyer copy is a pending Xyrel decision (Milestone B question 1).
4. **Evidence is stale:** the --orders live mode hasn't run since 26 Dec. The account and profile work changed the account pages since.

## Proposed next steps (for Astra to release; not started)
- **B1a**, needing no decision: rerun dx-a --orders on current main. This is a heavy run, so only in a cleared window.
- **B1b**, after Xyrel answers B question 1: add the item, address and fulfillment fields to the internal buyer detail read (native Medusa fields only, still bound-customer). DB proof: one buyer's detail matches the order, item and fulfillment rows; another buyer gets the uniform refusal.
- **B1c:** detail page sections for items, delivery and tracking, following U's BUYER_PAGES_PROPOSAL.md, with screenshot approval first.

## Cross-check
U's BUYER_PAGES_PROPOSAL.md (a70a404) found the same contract gap independently: no lines, address, change dates or tracking. It also notes that the order history empty and error copy, and an order detail page with today's data, need no new contract.
