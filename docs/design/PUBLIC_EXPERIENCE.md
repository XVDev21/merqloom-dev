# Merqloom public experience

For commercial work use the [commercial plan](../roadmap/COMMERCIAL_PILOT.md) and [claims policy](../conversion/CLAIMS_REGISTER.md). The demo-specific PHP, evidence and historical release instructions below apply to the demo only. UX-001 is accepted. The owner approved [Direction B · Product-led Commerce](UX-002_PRODUCT_LED_COMMERCE.md) for UX-002.

## Audience and activation

Assume an independent merchant or client evaluator wants to see whether one shop can connect the customer experience to order handling before investing time in a walkthrough. Their alternative is inspecting separate storefront and operations examples. Build the story around a real sequence they can try.

Use the UX-004 presentation below for the hero, Store entry and order example. Confirm that the headline and action remain clear in a narrow phone viewport.

The story follows the same desk tray from Natural or Walnut finish selection to a simulated receipt and authenticated manual fulfillment. Use real, sanitized fixture captures from the working Store and merchant view for proof. The live interaction is the existing demo Store. If Studio offers a finish preview, reuse the real fixture media and provide links to the working product page without JavaScript. Merchant-side examples on Studio are static, labeled as one example order. Purchasing starts in the Store.

## Claim boundaries

| Verified evidence | Public treatment |
| --- | --- |
| Catalog, collection filtering, finish selection and direct cart | Show sample products, matching illustrations, authoritative PHP prices and stock. Explain the next action in shopper terms. |
| Simulated payment, shipping and session-bound order confirmation | Disclose simulation at demo entry, before order submission and on confirmation. Ask for fictional details in checkout. Keep the totals and the merchant's actual fulfillment step clear. |
| Direct order and manual fulfillment in authenticated Admin | Show what the merchant can see and do using sanitized synthetic examples. Public visitors follow storefront links. |
| Authenticated fictional supplier CSV import and stock freshness, accepted in MQ-202 | Show the pouch as a catalog preview with “Not available to order in this demo.” Publish supplier checkout or fulfillment claims only after Sol accepts the corresponding end-to-end capability. Label any later mock supplier operation as simulated. |

Use the [claims register](../conversion/CLAIMS_REGISTER.md) and [M1 acceptance](../verification/M1_ACCEPTANCE.md) as evidence. Remove engineering schedules, roadmap links, task references and implementation details from visible copy and metadata. Keep dates and technical notes in the repository. Publish customer proof, pricing, production availability, guarantees and contact actions only when supported and approved.

## Approved visual direction

Follow [Direction B · Product-led Commerce](UX-002_PRODUCT_LED_COMMERCE.md) for the composition, palette, typography, brand, motion and state standards. The original [woven M study](merqloom-mark-concept.png) remains earlier design evidence.

## Route plan

| Surface | Proposed change |
| --- | --- |
| `/` Studio | Apply Direction B and the woven M, place the demo action beside the verified operation story, and keep a focused FAQ. |
| `/roadmap` | Preserve the permanent redirect to Studio and regression coverage for removed public roadmap navigation. |
| `/store` and shared layout | Put the sample products first, simplify the visual hierarchy of search and filters, and apply the shared wordmark, navigation and footer. Keep search/filter/pagination and their URL state intact. |
| `/store/[handle]` | Keep finish-specific imagery, variant URLs, PHP price, stock, specs, quantity and cart eligibility intact. Make the reaction to unavailable or invalid finishes clear. Use browse-only wording for the pouch while its purchase gate is closed. |
| Cart, checkout, review and confirmation | Keep the current server-owned amounts, validation, session isolation, reconciliation and retries. Style a consistent summary and make these states visibly distinct. Place simulation terms before submission and on receipt. |
| Loading, empty, retry and missing-product states | Use customer-facing wording and a useful next action. Keep semantic feedback, keyboard focus and navigation. |
| Future merchant interfaces | Apply the shared type, palette and state conventions to custom screens. Keep existing native Admin access and avoid reskinning the platform for this initiative. |

## Pre-UX-001 audit evidence and verification gate

The baseline Studio leads with a development notice and a prominent roadmap link. In the 390 px capture the illustration starts below the first screen. Shared Store footer copy and loading and confirmation text still expose implementation details. The three highest-impact changes are a shorter opening with an earlier demo action, product and order proof in place of development sections, and a shared visual hierarchy across Studio and Store.

Taste source lint reported zero failures and warnings. The Studio inspector at 390, 768 and 1440 px reported two failures for picture count and motion count and three warnings for palette, footage and tablet margins. The local development build also displayed the framework's dev indicator. Review the tablet alignment and strengthen the visual proof. Retain the accepted brand color and purposeful-motion policy. Record any intentional exceptions against the implemented production page.

Playwright inspected public routes with read-only requests. The Studio CTA reached `/store` and the native disclosure opened by keyboard with JavaScript disabled. The retained runtime rendered service-error states for catalog and product detail, so the normal commerce audit used source and previously accepted screenshots. No new order or database change was made. Recheck the complete journey on a healthy disposable stack when implementing.

Before accepting implementation, take before/after screenshots from production builds at 360, 390, 768, 1280 and 1440 px. Verify keyboard focus and order, reduced motion, no-JS fallbacks, reflow, contrast and meaningful error/loading/empty states. Check WCAG 2.2 AA criteria applicable to the affected surfaces. [W3C WCAG 2.2](https://www.w3.org/TR/WCAG22/)

Run lint, typecheck, production builds, affected Playwright journeys and exact-head Foundation and Compose checks. Use isolated synthetic data to prove browse, variant selection, cart edits, validation, review, same-cart retry and confirmation authorization. Preserve visual and functional coverage on direct orders and verify the supplier gate against the branch baseline. Measure mobile lab LCP, CLS and page bytes under the same conditions as MQ-301. Record exceptions and any measured regressions with Sol's acceptance decision.

## Release sequence

UX-001 is accepted. The owner approved [Direction B](UX-002_PRODUCT_LED_COMMERCE.md) and [UX-002 slice 1](../handoffs/TERRA_UX-002_PRODUCT_LED_COMMERCE.md) is the current release. Sol reviews Studio and the shared foundations before releasing adoption in the catalog, product details and checkout. MQ-203 remains on hold. Aim to include accepted work in MQ-302's demo capture as capacity permits. Keep the December 7 MVP target and MQ-301 performance obligations visible.

## UX-004 public presentation

Lead Studio with the shopper’s choice and the merchant’s fulfillment of that same order. “Explore the store” opens the current catalog. “View an example order” opens the paired receipt and fulfillment record on the page. Use the current product name, authoritative price and availability in Store. Keep the sample-product notice at entry and explain the simulated transaction directly before final submission and in confirmation. Compact filters keep the merchandise visible on phones. Gallery states and the engineering boundary are recorded in [UX-004 verification](../verification/UX-004.md).
