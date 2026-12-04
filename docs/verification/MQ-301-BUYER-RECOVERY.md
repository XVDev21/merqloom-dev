# MQ-301 buyer recovery

December 5, 2026, Manila. Astra accepted the [baseline PR #43](https://github.com/XVDev21/merqloom-dev/pull/43) at `328c2fb1b02adb6799a48930c6e657651496c555` and required the fresh checkout and missing-product corrections before M3. The [original baseline](MQ-301.md) remains at its measured revision.

## Causes and fixes

- Checkout redirected every session without a cart reference to the expired-cart query. The GET now uses the existing `readSession().expired` result. A new browser or a valid session without a cart goes to the clean empty-cart view. An expired prior session or missing native cart keeps existing recovery. Completion and payment still use the existing Medusa and session paths.
- The pinned Next.js 16.3.8 dynamically thrown `notFound()` returned HTTP 404 with an empty error document. The recovery appeared in the browser payload and became visible after JavaScript ran. A browser-style user-agent and an HTML-limited crawler user-agent both produced the blank initial document. Next documents the proxy as a place to return a 404 before page rendering. [Next.js status code documentation](https://nextjs.org/docs/app/api-reference/file-conventions/loading#status-codes) · [Upstream Next.js defect](https://github.com/vercel/next.js/issues/99287)
- The proxy checks GET and HEAD on the single-handle Store path with a bounded native Medusa product lookup for the handle field only. The product lookup verifies the result's shape, count and any returned handle. A confirmed empty result returns a minimal HTML 404 with a visible heading, a native link to the catalog, `noindex` and `private, no-store`. Non-OK, timeout and invalid probe responses fall through to the authoritative product page. The normal product fetch still provides metadata, stock, selected variants and the temporary-unavailable recovery message. Native Store account, cart, checkout and confirmation bypass the extra lookup.

## Executed verification

Built Next.js 16.3.8 in production on Node 22.23.4 against the synthetic [Store API fixture](../../scripts/catalog-states-fixture.mjs) and a fresh isolated Redis. Chromium 156.0.8078.129 ran through Playwright CLI. All local verification used unpublished containers and the ordinary in-container storefront port. The retained Docker Desktop dataset was outside this exercise.

| Check | Baseline | Correction |
| --- | --- | --- |
| Production document | Missing product returned 404. The heading was absent outside script tags. | Missing product returned 404 with an initial heading and usable recovery link. Response remained no-store. |
| Phone Playwright, JavaScript disabled and enabled | The no-JavaScript 404 had no visible recovery. Both contexts received the incorrect expired-cart URL on first visit. | Both contexts saw the heading and could follow the catalog link. Fresh checkout reached `/store/cart`. A synthetic prior cookie with no Redis session retained the expiry route and reset control. |
| Selected variant and client navigation | Product rendering and checkout were already supported. | The valid selected variant retained its active state and correct title. After the fixture removed a visible catalog item, the existing Next link reached the readable 404. Browser Back returned to the catalog. |
| Upstream errors | An initial candidate returned 404 for an empty product array whose count claimed one result. | Probe timeout, HTTP 503, malformed row and inconsistent empty result each preserved the valid product's HTTP 200. A full region outage showed the product retry state. |
| Counted request budget | MQ-301 recorded two backend calls on the direct Desk Tray product page. | One valid selected PDP document used one region read and two product requests. The added call requests one handle only. Cart, checkout and confirmation together generated zero catalog product or region reads. |

The [production HTTP regressions](../../scripts/public-copy.test.mjs) failed on both baseline defects and passed after the correction. The [Playwright probe](../../scripts/mq301-buyer-recovery.js) also reproduced both defects and passed on the corrected build. The existing production checkout suite verifies unresolved native completion remains locked and offers its status action. Lint, typecheck and the production Store build passed locally.

The added read has the Store request timeout and shares its no-store policy. The lookup and render are separate reads. Concurrent catalog changes can still reach the existing Next boundary between the two reads. The focused regression tests the stable missing-handle case and a listing that disappears before the click. Revisit the adapter when the pinned Next version can server-render dynamic 404 pages. Validate known and missing paths and compare the request budget before retiring it.

Astra owns acceptance. M3, the merchant pilot, supplier purchase and live dispatch remain gated.
