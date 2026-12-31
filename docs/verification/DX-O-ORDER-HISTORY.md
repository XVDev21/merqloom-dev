# DX-O: a shopper's order history

Approved by Xyrel as its own task after DX-A (25 December 2026); scoped by Opus with the backend part included.
The new page and menu entry wait for Xyrel's approval of screenshots.

## What it does

- `/store/account/orders` lists the signed-in shopper's own orders, newest first, ten to a page: number, date in Manila,
  state and total, each linking to its order page.
- "Orders" is in the account menu for a signed-in shopper where the history exists.
- The order page `/store/account/orders/[id]` takes the signed-in shopper. Without one, the supplier-proof buyer reads it
  as before. The two are never combined: a refusal for the shopper does not fall back to the other buyer.
- A signed-out visitor to either page signs in and comes back.
- **Order detail (B3, 31 Dec 2026).** The shopper's order page also gets the order's items (title, option, quantity,
  unit price, line total), item subtotal and shipping, the delivery address, the shipped and delivered dates, and the
  tracking numbers. Every value is a native Medusa field read by the same scoped `getOrderDetailWorkflow` call
  (`internal/buyer/orders/detail.ts`); the list still reads only its light fields.
  - Cancelled fulfillments are ignored. An order counts as delivered only when every fulfillment is delivered.
  - Tracking comes only from a fulfillment label. Without one the list is empty and the page says "No tracking yet".
  - A tracking link is passed on only when it is http(s).
  - No email or customer id is part of the answer. The storefront checks the shape again (`orders/detail-types.ts`) and
    turns a wrong value into nothing, never into a guess.

It exists only inside the C1 binding proof. Outside it the list answers not-found and there is no new public `/store` route.

## Who can read what

`POST /internal/buyer/orders` accepts only an assertion the storefront signs, with the same signature, issuer, store,
channel, sixty-second expiry and single-use nonce rules as `/internal/buyer/session`.

- What is asked for (a page offset, or one order id) is inside the signature. There is no customer id and no email.
- The customer comes from the existing binding for the signed subject. Reading orders never creates a binding or a
  customer; the one row written is the nonce.
- The list and the single order are filtered by that customer and the sales channel.
- Every refusal is the same 404 body, so another buyer's order cannot be told from a missing one. A failed read is 503.
- Answers are `private, no-store`. Ten orders to a page; the offset stops at 990, so the history reaches 1,000 orders.

## Checks run

In a container with the project's pinned dependencies and no network:

- `node --test scripts/dx-o-orders.test.mjs`: 21 pass. Written first; 20 failed before the code existed.
- `dx-a-accounts`, `google-panel`, `quote-panel`, `publish`, `setup`, `presentation-read`, `receipt-privacy`,
  `buyer-ownership`, `product-boundary` and the `mq401` route-coverage tests pass. The live `mq401` header and limit runs
  were not executed here.
- `pnpm run lint` and `pnpm run typecheck` at backend, storefront and root: no errors, existing warnings only.

Against a real backend, database, production storefront and Chromium in one disposable stack
(`node scripts/dx-a-runner.mjs --orders`):

- `scripts/dx-o-orders.api.test.mjs`: own orders only, ten at a time; another buyer's order answers exactly like a missing
  one; tampered, wrong-key, expired, over-long, replayed, unsigned, wrong-purpose and oversized requests read nothing; an
  unknown subject reads and creates nothing; a revoked binding reads nothing.
- Browser: signed-out visit returns after sign-in; empty history; menu entry; twelve orders paged; keyboard opening of an
  order and the way back; another buyer's order address; sign-out, then Back; without JavaScript; 320, 390, 768, 1280 and
  1440px in light, dark and system with contrast of at least 4.5:1, 44px targets, no overflow, and 200% text.

## What the live run caught

The unit tests passed while the real route answered **503**, not the refusal, for another buyer's order. A failed Medusa
workflow rethrows a plain object, so `instanceof MedusaError` never matched. The route now reads the error's type, and the
unit test throws what the workflow really throws.

`/store/orders/[id]` uses the same `instanceof` test. It was not changed or probed here.

## Data boundaries

Disposable containers on an internal network with no published ports, `tmpfs` databases, a synthetic buyer issuer and
`example.test` accounts. Orders were made through the native Admin draft-order API inside that stack. No provider, tenant,
real account, payment or deployment was touched.

## Limitations

- Shoppers cannot place orders through the public flow, which ends at a signed-in cart. Outside test stacks the history is
  therefore empty until ordering opens.
- The list reaches the newest 1,000 orders.
- At 320px with 200% text the history and the account page both scroll sideways by 57px. The shared store header's brand
  is what sticks out; nothing in the history's content does. The store page has a related overflow recorded in
  `DX-A-ACCOUNTS.md`. Not changed here.
- Test orders are native draft orders with one custom line, so they reserve no stock and all read "Waiting for payment".
  Other order states come from the same projection the existing order page uses.
- Sign-in from the history returns to it, including the page number.

## Rollback

Revert the pull request. There is no migration and no stored data beyond short-lived nonces.
