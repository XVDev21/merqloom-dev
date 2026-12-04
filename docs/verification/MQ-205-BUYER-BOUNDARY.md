# MQ-205 · Buyer order access

Astra released this slice from `a7e6581c3122c25b18c82486b1609c72b5b7adbc`, the [MQ-205 evidence merge](https://github.com/XVDev21/merqloom-dev/pull/39). The change covers native Store order reads and the unused Store transfer routes. Astra owns acceptance. M2 and pilot activation remain pending.

Astra accepted [PR #40](https://github.com/XVDev21/merqloom-dev/pull/40) at `1c1c010` and released the [separate native completion fix](MQ-205-COMPLETION.md). The sections below describe the boundary as reviewed in PR #40.

## Access contract

| Entry point | Required access | Response and state |
| --- | --- | --- |
| Medusa `GET /store/orders/:id` | A verified native customer session or bearer token, ownership, and an order sales channel allowed by the publishable key. | A non-draft order yields `id`, `display_id`, `currency_code`, decimal-string `total`, and buyer status. Guest, wrong owner, wrong channel, and unknown references get the same 404. Caller-selected fields cannot expand the response. |
| Medusa `GET /store/orders` | Native customer authentication and the same ownership and channel scope as detail. | The same five fields per order. Filtering happens before pagination, so the count covers eligible orders. The response retains native count, offset and limit. Signed-out requests receive 401. |
| Medusa Store order transfer | The four Store actions `request`, `cancel`, `accept` and `decline` are disabled for this pilot. | The exact route overrides return a neutral 404 or a native validation denial before any transfer workflow. |
| Next `/store/confirmation` | The same browser’s opaque checkout cookie and unexpired Redis session containing the completed receipt. | The receipt shows the display reference, lines and totals. An absent or expired session shows no order. |
| Medusa Admin order reads and fulfillment | Existing Medusa Admin credentials. | Native Admin behavior, workflows and authorization continue to apply. |

The Store order boundary sends `Cache-Control: private, no-store` on success and denial. It keeps the native Medusa reads and status aggregation. Buyer status begins at `placed`, moves to `preparing` when an active native fulfillment exists, and uses native partial or full shipment and delivery states when recorded. Cancellation takes precedence. Mock approval and stock allocation alone do not indicate shipment. The projection excludes contact, addresses, payment, tracking, metadata and supplier exception detail.

The in-repository Next storefront has a native cart completion caller in [`cart-native.ts`](../../apps/storefront/src/app/store/cart-native.ts) and renders the saved summary in [`confirmation/page.tsx`](../../apps/storefront/src/app/store/confirmation/page.tsx). It has no native order list, detail or transfer caller. Disabling transfers closes an unused path before introducing cross-browser guest order access. New clients will need to account for the smaller Store read projection. No new storefront screens or supplier purchasing are released.

## Native completion remains a pilot blocker

The pinned Medusa 2.23.0 handler for `POST /store/carts/:id/complete` executes the native completion workflow and loads the linked order. Its native middleware applies Store and query validation. It does not verify the Next checkout session or establish buyer ownership on that route. The default native order selection includes contact email, billing and shipping addresses, line and shipping details, and payment collection data. The Next `completeCart` mapper retains a smaller receipt, but that projection applies only inside Next.

This is a separate backend exposure even after the Store order reads use ownership checks. Before pilot activation, establish a server-authorized completion boundary or equivalent short-lived cart-bound proof, return an explicit receipt projection, and verify authorized replay, rejection of callers outside that boundary, and direct guest checkout as one change. Those checks must precede any buyer-facing supplier status release. This finding comes from the pinned handler and its query configuration. No native completion probing against retained data was used. [Medusa Store route security guidance](https://docs.medusajs.com/resources/commerce-modules/order/secure-order-retrieval)

## Verification scope

The [original synthetic comparison](MQ-205.md#buyer-order-detail-boundary) found contact and address categories in a native detail response for an unrelated authenticated buyer, a signed-out buyer, and a buyer using the wrong sales channel. The first transfer guard also failed on the disposable backend because the native handlers ran earlier. Replacing the four exact routes passed the transfer status and zero-order-change checks. Reported evidence uses status codes, response field names and aggregate counts.

- The [routing regression](../../scripts/supplier-routing.test.mjs) covers owner bearer and native session access, uniform detail denial, cross-channel list filtering and scoped counts, caller field expansion, and transfer denial. It verifies that allocation reports preparation and that separate native shipments move a direct order from partially shipped to shipped.
- The [direct fulfillment regression](../../scripts/direct-fulfillment.test.mjs) covers the guest checkout receipt, its cache policy, the denied native order-detail read, and receipt expiry using the disposable Redis session. It retains the native Admin and stock checks.
- Local backend lint and typecheck, test syntax, and documentation link checks passed. The final local `supplier-routing.test.mjs` run passed all seven checks with the interruption probe enabled on a fresh dedicated database and unpublished internal services. Production builds and the direct receipt test run in Foundation. Compose exercises the full-stack checkout. The retained Compose project and its data are outside these checks.

The rendered supplier checkout and one-order buyer-to-merchant walkthrough, native completion boundary, and previously recorded live dispatch, missing-link and async recovery gates remain open.
