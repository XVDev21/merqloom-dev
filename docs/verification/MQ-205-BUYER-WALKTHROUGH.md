# MQ-205 · Rendered supplier buyer walkthrough

Astra accepted the [direct completion privacy boundary](MQ-205-COMPLETION.md) in [PR #41](https://github.com/XVDev21/merqloom-dev/pull/41) at `6c525aa7b3e3df1ca7b6f51443eee5186b8e17d0`, then released this disposable buyer slice. This record follows one synthetic supplier order and is submitted for Astra's M2 review.

## What was exercised

| Step | Entry point | Observed result |
| --- | --- | --- |
| Import | Authorized merchant used the native Admin Suppliers UI. | One uploaded pouch row applied two units. Fresh stock appeared in Admin. |
| Prepare topology | Existing guarded fixture linked the approved mapping to the isolated sales channel, location and publishable key. Native API fixtures provisioned the synthetic customer accounts. | The storefront used separate keys for direct and supplier products. The fixture and data services ran on an unpublished loopback network. |
| Discover and sign in | Buyer opened the pouch from the Store catalog, chose Natural with the keyboard, and signed in through the rendered account form. | Both units were visible. The selected variant was preserved after sign-in. Adding a direct tray to that supplier cart showed the separate-order message and left the pouch as the only line. |
| Review and place | Buyer entered contact details and reviewed the native cart using the storefront. | One Natural pouch at PHP 320, PHP 10 simulated shipping, PHP 0 tax, PHP 330 total. The 390 px placement capture shows the disclosure, total and keyboard focus together. That capture uses a second review-only cart because the primary checkout had already placed its order. |
| Lose response and recover | Playwright held the rendered placement long enough to observe pending feedback. A disposable runtime interceptor discarded the one successful Medusa response before Next could consume it. | Checkout showed a recovery action while the cart stayed fenced. Checking status reached the original receipt. PostgreSQL confirmed one native order-to-cart link and one unit reserved at the supplier location. |
| Revisit buyer status | Buyer followed the receipt link and reopened the same status from another page. | The receipt and status matched the native order reference and PHP 330. Before allocation, it read **Order received**. A second buyer and an expired buyer session could read neither the supplier cart nor its receipt or status. Signing in again restored the original receipt. |
| Mock dispatch and merchant outcome | Guarded worker fixture ran reconciliation. Authorized merchant revisited Suppliers. | Admin showed **Mock supplier accepted** with one attempt and a link to the same native order. The buyer saw **Preparing your order**. Native evidence showed one fulfillment with no shipment or tracking labels. |
| Confirm shipment semantics | Authorized native Admin API recorded a separate simulated shipment after the mock acceptance check. | The buyer showed **Order shipped** only after Medusa recorded the shipment. No real supplier request, charge or delivery occurred. |

Stocked / reserved / available moved from `2 / 0 / 2` on import to `2 / 1 / 1` at order placement, then `1 / 0 / 1` at native allocation. A stale observation removed the purchase action while the authenticated status still rendered with JavaScript disabled. The observation was restored after the check.

## Rendered evidence

- [Merchant import, desktop](screens/mq205-buyer/import-1440.jpg) · [Product and selected finish, phone](screens/mq205-buyer/discovery-390.jpg)
- [Review, desktop](screens/mq205-buyer/review-1440.jpg) · [Placement and keyboard focus, phone](screens/mq205-buyer/placement-390.jpg)
- [Recovery after response loss, phone](screens/mq205-buyer/recovery-390.jpg) · [Recovered receipt, phone](screens/mq205-buyer/receipt-390.jpg)
- [Revisited buyer status, phone](screens/mq205-buyer/status-390.jpg) · [Same-order merchant outcome, desktop](screens/mq205-buyer/merchant-1440.jpg)

Playwright CLI exercised 390 and 1440 CSS px widths, keyboard finish selection and placement, pending feedback bound to the request, reduced motion, a no-JavaScript status revisit and expired authorization. Visual review found low contrast on the receipt status link. The mint link measured 11.71:1 against the receipt panel after the correction and remained keyboard reachable. Shared captures mask private contact and order references.

## Astra's cart review follow-up

On `a89ddd5`, removing the last item left its original source on the session cart, so the other source still showed the separate-order notice. The [focused browser check](../../scripts/supplier-cart-switch-browser.js) reproduced both paths with rendered add and remove controls. After the fix, the other source still gets a separate-order notice while an item remains. Once the cart is empty, the next source creates a correctly scoped native cart and replaces the session binding after its first line succeeds. Both directions passed on new browser sessions. The disposable database had zero orders after the regression run.

## Disposable runtime and scope

Use the [disposable integration procedure](../architecture/LOCAL_ENVIRONMENT.md#disposable-integration-verification) with the dedicated `mq203a_proof` database and an unpublished backend at `http://127.0.0.1:19001`. The backend uses the existing guarded routing, dispatch and merchant proof flags, verified owner binding, and controlled server worker mode. Start its disposable storefront in the same network namespace. Set `MERQLOOM_SUPPLIER_BUYER_PROOF=true`, `MERQLOOM_MQ203A_DISPOSABLE=yes`, that exact Medusa origin, the seed `MEDUSA_PUBLISHABLE_KEY` and a distinct `MERQLOOM_SUPPLIER_BUYER_KEY` minted by the proof topology. The signed direct workflow still requires the paired `MERQLOOM_CHECKOUT_SECRET`.

The preview uses a native customer bearer held server-side in Redis. The browser receives a separate short-lived opaque cookie. The server checks the live native customer identity before it reads a supplier cart or renders its saved receipt. The status page requests the existing owner- and sales-channel-scoped five-field response from Medusa. Cart mutations and customer-aware purchase continue through the existing native workflows and the supplier coordinator. The receipt uses the same fixed native fields as signed direct completion.

The regular storefront keeps the pouch browse-only and its guest direct order flow. The default account routes are unavailable. The rendered proof leaves M2 acceptance to Astra. Public pilot exposure, the native pre-completion cart surface, missing-link recovery, asynchronous-worker recovery and live supplier or payment activation require their existing separate gates. The retained environment and its data were outside the walkthrough.
