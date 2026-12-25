# Claims register

## Current public claim policy

For C3 commercial copy Sol verifies the claim against the current route and evidence, Astra approves wording and renders, and Xyrel confirms the actual offer and costs. Retire illustrative endorsements and sample receipts as commercial proof. Only show a staffed inquiry path and approved USD terms. Prior examples below cover the historical demo. Use the [public experience brief](../design/PUBLIC_EXPERIENCE.md#claim-boundaries) to scope claims for the audience and surface. The accepted direct demo covers catalog browsing, finish selection, cart, simulated checkout and authenticated manual fulfillment. [MQ-202](../verification/MQ-202.md) adds authenticated fictional supplier CSV import and stock freshness. The public supplier pouch remains a catalog preview at the MQ-202 baseline. Use the working Store demo as the public action. Development status and dates below are historical or internal material.

## Historical claim decisions

Date: 2026-11-22. Status is scoped to the recorded surface and evidence. Original full copy is retained in ../../content/MERQLOOM_STUDIO_COMPLETE_LANDING_PAGE_COPY.md.

MQ-CL-001. Hero: “A better shopping experience. A clearer way to run commerce.” HYPOTHESIS/POSITIONING. Source: project thesis. Not a comparative or measured result. Approved only with in-development context.
MQ-CL-002. Development disclosure: independent demo with fictional products/payments/suppliers. VERIFIED as project scope, not working software. Must be visible near entry and checkout.
MQ-CL-003. Product discovery and variant selection. VERIFIED for the MQ-102 demo catalog and product pages; native cart and simulated checkout were accepted in MQ-103.
MQ-CL-004. Direct inventory/order visibility. VERIFIED for the fictional direct-stock demo by the accepted MQ-104 lifecycle and [M1 review](../verification/M1_ACCEPTANCE.md#sol-acceptance--november-28).
MQ-CL-005. Supplier coordination/import/synchronization. PLANNED. Requires M2 idempotent import and freshness tests; later label mock behavior SIMULATED.
MQ-CL-006. Automation/retries. PLANNED. Requires durable worker and failure/restart evidence.
MQ-CL-007. Accessible interaction/every screen. DESIGN INTENT, not conformance. Requires measured responsive, keyboard, contrast and motion evidence.
MQ-CL-008. “Less repetitive coordination.” HYPOTHESIS, no quantified savings. Explain intended workflow rather than promise productivity results.
MQ-CL-009. December 7, 2026. TARGET, not launch commitment or completed release.
MQ-CL-010. Architecture extensibility. PLANNED architectural direction; no production readiness implied.
MQ-CL-011. Analytics/measurement. PLANNED. Synthetic clicks cannot prove conversion uplift. No collection service enabled.
MQ-CL-012. Early walkthrough requests. BLOCKED pending a real request channel. Use roadmap instead; omit contact/privacy/terms links without valid destinations.

Rejected: client affiliation, real supplier partnerships, production SaaS availability, conversion uplift, fake reviews/urgency, guaranteed stock/shipping, clinical claims. Historical research does not authorize these claims.

Every implemented section must record exact final claim text, source/fixture/commit, date, audience, limitations and Astra review. Updating wording does not promote implementation status.


## M0 publication review

November 22, Astra. Studio visitors deciding whether to inspect a sample product see “Explore the first two sample products in Merqloom’s development catalog.” VERIFIED by the seed and the two-product browser journey at foundation commit 9ed5bd5. “Explore the demo catalog” opens /store and returns live Medusa records.

The catalog labels both products fictional. The tray and pouch measurements come from the committed fixture descriptions. “Supplier fulfillment is planned” accurately describes the zero-availability supplier preview. The statement that payments and shipments are simulated describes demo scope. M0 has no order submission UI. Functional checkout and fulfillment claims require M1/M2 evidence.

## MQ-101 Studio publication review

November 22, 2026, Manila. Audience assumption from the PRD: independent merchants and technical evaluators deciding whether to inspect one connected demo instead of evaluating separate storefront and operations demos. Their main uncertainty is which steps work today. Sol implemented and checked the copy. Astra’s review is pending. The final wording lives in the [Studio source](../../apps/storefront/src/app/page.tsx) and [roadmap source](../../apps/storefront/src/app/roadmap/page.tsx). Runtime evidence is linked in the [MQ-101 report](../verification/MQ-101.md).

| Surface and published wording | Basis and claim boundary |
| --- | --- |
| Hero and entry notice · “Merqloom is being built to connect what shoppers see with the inventory, orders, and fulfillment merchants manage.” “The demo catalog uses fictional products.” | MQ-CL-001/002. Product positioning from the PRD and development scope. The next sentence marks checkout and supplier flows as planned. |
| Platform and Store · “The public demo catalog reads titles and descriptions, including sample dimensions, from Medusa.” | MQ-CL-003. VERIFIED for browsing only. The running Store rendered the Desk tray and Organizer pouch seeded at accepted foundation `9ed5bd5`. The API verifies PHP 450 and PHP 320. Collections, search, details, variants UI and cart are planned and described accordingly. |
| Operations · “The local foundation uses native Medusa Admin as the authenticated merchant console.” | MQ-CL-004. Foundation acceptance verified native Admin sign-in. MQ-101 verified the running Admin shell and unauthenticated orders response. The direct-order milestone will verify order and inventory behavior. |
| Fulfillment · “The sample desk tray uses merchant stock.” “The organizer pouch is a catalog preview. Supplier ordering and fulfillment are planned.” | MQ-CL-004/005. `MQ-DIRECT-TRAY` and `MQ-SUPPLIER-POUCH` are the fixture SKUs. The initial migration stocks the tray at 12 and the pouch at zero. Both example sequences explicitly describe future demonstrations. |
| Journey · “Today, the public journey reaches the catalog.” | MQ-CL-003/004. Verified by the route and browser round trip. Planned simulated checkout and fulfillment steps remain future milestones. |
| Automation · “Planned automation will process supplier stock updates, coordinate supported order events, and surface failures for investigation and controlled retries.” | MQ-CL-005/006/008. Planned under ADR-002–004. Worker durability, acknowledgments and retry behavior require M2 evidence. |
| Purchasing clarity · “The Store is designed around useful specifications, readable screens, and keyboard navigation.” “Measurement remains a plan.” | MQ-CL-007/011. Design intent. Studio layout and keyboard paths have scoped browser evidence. Future checkout disclosures and analytics remain planned. |
| Architecture · “Next.js serves the public site, and Medusa owns commerce records.” | MQ-CL-010. Verified by ADR-001, source, and the running app. Additional suppliers and other extensions are possibilities. |
| Roadmap and final CTA · “The target for the MVP demonstration is December 7, 2026.” “Explore the roadmap” | MQ-CL-009/012. PRD schedule is a target. The roadmap gives each stage a status and concrete gate. Walkthrough request availability is pending. |
| FAQs and footer · “Commercial pricing is undecided.” “Demo products, suppliers, orders, payments, and shipments are fictional.” | MQ-CL-002/005/009/012. Project boundaries from the PRD. Production providers would require separate approval and validation. |

## Astra decision · November 22

Astra approved the MQ-101 copy at 5d411c3. Current claims are supported by the live catalog and M0 Admin evidence. Checkout and supplier handling are explicitly planned. The catalog CTA and roadmap destination both worked during review.

## MQ-102 Store publication review

November 22, 2026, Manila · Sol · Astra review pending. The assumed fictional shopper wants to decide whether a desk accessory fits and whether the desired finish has stock. They can compare the catalog and product details with the option of leaving the demonstration. The main uncertainty is which finish, price, and fulfillment source apply to the item selected.

- Studio now says “Search the catalog, filter by collection, and see each product’s dimensions, finish, demo price, and stock from Medusa.” Native `q` and collection membership, browser results, and live Product, Region and Inventory values verified this scoped claim under MQ-CL-003. The equivalent roadmap stage now reads “Catalog available.” The Day 5 report records the checks and fixture IDs. [Day 5 evidence](../verification/DAY_05_2026-11-27.md)
- The tray’s “Merchant stock” and the pouch’s “Fictional supplier preview” come from the native products’ fixture source metadata. Medusa reports zero available pouch stock in the seeded sales channel. Supplier ordering and fulfillment remain planned under MQ-CL-005. No Store checkout or delivery promise is made.
- The Philippine demo prices are calculated for the chosen native variant, PHP 450 Natural tray, PHP 520 Walnut tray, and PHP 320 Natural pouch in the test configuration. The view labels shipping as simulated. Cart and checkout remain planned under MQ-103.
- The rendered media depict fictional products and the two sample tray finishes. Image provenance and accessible descriptions are recorded in the [catalog media manifest](../design/CATALOG_MEDIA.md).

## MQ-103 checkout review

November 23, 2026, Manila · Terra · Sol review pending. The fictional shopper can select an available direct-stock tray finish, manage a native cart and complete a simulated checkout. The Store displays Medusa's item subtotal, shipping, tax and total; a demo order is created in Medusa. Payment and shipping remain simulated. The pouch is a browse-only supplier preview. This supports the scoped Studio and roadmap wording in the MQ-103 branch, not a claim of live payments, actual delivery or completed manual fulfillment. [Day 6 evidence](../verification/DAY_06_2026-11-28.md)

## MQ-105 M1 claim review

November 27, 2026, Manila · Terra · IN_REVIEW. The assumed audience is an independent merchant or evaluator deciding what the fictional demo can show today. Their uncertainty is whether the Store order continues into merchant operations. The Studio now says, “The demo follows a direct-stock order from the Store through manual fulfillment in Admin”; the roadmap describes the direct demo as available and payment and shipping as simulated. The accepted [Day 7 lifecycle](../verification/DAY_07_2026-11-29.md) and current [M1 evidence](../verification/M1_ACCEPTANCE.md) support those bounded claims. The supplier path remains planned. This is not a claim of live payment, actual delivery, production readiness, or M1 acceptance; Sol owns the final M1 decision.

## UX-001 public copy review

November 28, 2026, Manila · Terra · IN_REVIEW by Sol. The audience is an independent merchant or evaluator deciding whether to try one connected sample journey. The alternative is inspecting separate storefront and operations examples; the uncertainty is which parts can be tried and what happens to an order. These are audience assumptions, not measured outcomes.

| Surface and final wording | Evidence and limits |
| --- | --- |
| Studio · “From storefront to fulfillment.” “Browse a sample store, place a demo order, and see what happens on the merchant side.” | Positioning for the bounded demo. The accepted [M1 review](../verification/M1_ACCEPTANCE.md#sol-acceptance--november-28) demonstrates the direct order and authorized merchant workflow; public visitors are not granted merchant access. |
| Studio and Store · “Fictional products. No charges or deliveries.” | The accepted simulated payment and shipping path and the UX-001 browser journey support the disclosure. No real payment or shipment is implied. |
| Merchant section · “An authorized merchant can find a direct-stock demo order, fulfill it manually, and record a simulated shipment.” | The accepted [direct fulfillment evidence](../verification/DAY_07_2026-11-29.md) demonstrates this action in authenticated Admin. It is a manual demo action, not supplier automation. |
| Pouch · “Not available to order in this demo” | The supplier product remains outside the current Store purchase path. The seeded Store channel reports zero availability; [MQ-202](../verification/MQ-202.md) does not authorize supplier checkout. |
| Checkout and confirmation · “Place demo order — no charge or delivery” and “Payment and shipping are simulated: no charge or delivery will take place.” | The accepted [checkout evidence](../verification/DAY_06_2026-11-28.md) and the [UX-001 checks](../verification/UX-001.md) cover disclosure and a synthetic order. Prices and totals come from the current demo cart. |

The changes do not claim production readiness, live payments or deliveries, supplier fulfillment, pricing plans, customer proof, or an available contact channel. UX-002 visual work and MQ-203 remain separate.

## UX-002 Studio slice review

November 29, 2026, Manila · Terra · IN_REVIEW by Sol. The Studio's recorded PHP 460 Natural tray confirmation and manually shipped Admin example are crops of the same accepted [M1 test order](../verification/M1_ACCEPTANCE.md). Its finish comparison labels PHP 450 / PHP 520 as recorded prices and links to current Store data. The entry says “Demo orders only. No charges or deliveries.” The FAQ and closing retain no-charge/no-delivery terms, and the Store identifies products as fictional; authorized merchant access and the pouch's browse-only status remain explicit. The [Studio verification](../verification/UX-002-STUDIO.md) records asset boundaries and the disposable no-JavaScript journey. This adds no live payment, delivery or supplier-fulfillment claim.

## UX-004 · employer-facing presentation under review

“From storefront to fulfillment.” links the existing shopping journey and authorized manual fulfillment. The “PHP 460 total” example includes one Natural tray at PHP 450, simulated shipping of PHP 10 and zero tax. “Marked shipped” refers to the historical merchant record in the paired story. Evidence is the M1 order cited above. Current PDP prices and stock come from the Store API. “Unavailable to order” preserves the pouch restriction. “Orders are simulated. No charges or deliveries.” appears on Studio and catalog entry. Final review explicitly discloses simulated payment and shipping before “Place test order”; confirmation repeats the consequences. These claims describe the local working product and its bounded transaction.

## Platform testimonials

Mara and Eli are fictional examples requested for the public landing page. Each figure labels the quotation as illustrative and fictional. The examples describe variant selection and shareable finish URLs. Sol approved the separately attributed internal engineering-agent account of the [simulated supplier order rehearsal](../verification/MQ-302.md). It describes that isolated walkthrough. The public pouch listing continues to show current availability.

The Shop Guide revision retires the Mara and Eli sample quotations. The two paginated accounts identify the actual project agents and use illustrated avatars. Sol describes the approved simulated supplier walkthrough. Astra describes the cross-route appearance check documented in the [Platform editorial verification](../verification/platform-editorial/README.md).

The Store merchandising revision replaces the team reviews with original sample conversations featuring Mara Santos and Eli Rivera. Each speaker is identified as an illustrative composite. Their examples refer to recorded variant selection and finish-specific URLs.

The sales landing expansion adds Nina Flores as a third illustrative composite. Her example follows the verified assisted setup journey from assignment through a saved workspace name and independent native product access. The FAQ distinguishes the private draft from publication and the public cart from the separate simulated order. [Merchant activation verification](../verification/MERCHANT-ACTIVATION.md) · [Sales landing verification](../verification/sales-landing/README.md)

## C3 Platform and quote request

Date: 2026-12-23, Manila. Lane C3-U (Sonnet), branch `feat/c3-platform-ui`. Scope: every visible sentence on `/onboarding/quote` (and, until DX-1 replaced the page, on `/` with the proof flag off and on) and the `/onboarding` Quote card, in every state. The exact final text of each entry is in the second column. Dates and counts shown in a sentence are written as `<date>`, `<date and time>` and `<count>`. Account and request data typed by the merchant is not copy and is not listed.

Status: drafted by Sonnet. Sol verifies each claim against the route and evidence, Astra approves the wording and renders, and Xyrel confirms the actual offer and costs (the claim policy above). Nothing here is approved yet. The commit that carries these texts is the head recorded in [C3-PLATFORM-BROWSER.md](../verification/C3-PLATFORM-BROWSER.md).

Rules applied (C3-PLATFORM.md): no testimonials, client names, counts, ratings or urgency; no “instant” provisioning; no price, reply window or inclusion outside `approvedOffer`; no PHP amount; no mention of payments, supplier dispatch or tracking except in the “not available yet” section. `scripts/merchant-quote-panel.test.mjs` requires every rendered sentence to match an entry here and every entry to be rendered.

Retired under DX-1: every entry for `/` (the Platform page) moved to the DX-1 section below, because the page was rebuilt. Git history keeps the C3-U entries. The sentences shared with `/onboarding/quote` stay here for that route only.

Retired under D5: the three illustrative composites, the PHP recorded-order study and the sample fulfillment sheet (entries above, “Platform testimonials” and the MQ-101 and UX-002 reviews). They are removed from `/` and no page links to them. The entries stay above as history.

| ID | Exact text | Surface | Evidence and limits |
| --- | --- | --- | --- |
| C3-001 | 1 to 10 products | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-002 | 10 to 280 characters. Line breaks are fine. Currently <count>. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-003 | 11 to 50 products | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-004 | 2 to 80 characters. Currently <count>. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-005 | 51 to 200 products | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-007 | A quote request doesn’t assign a store, publish anything, take payment or create a commitment. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-010 | An operator will review your request and contact you at this address. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-011 | Anything else we should know? (optional) | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-012 | Ask for a quote for assisted setup. | /onboarding/quote and /onboarding card | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-014 | Back to setup | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-018 | Business name | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-019 | Check the form and try again. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-020 | Check these fields | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-022 | Choose one | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-023 | Choose one. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-024 | Closed on <date>. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-031 | Describe what you sell in 10 to 280 characters. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-034 | Enter your business name, 2 to 80 characters. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-045 | How many products do you expect to list? | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-047 | I hold the stock myself | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-048 | I’m not sure yet | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-049 | In one to three months | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-052 | Later than that | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-060 | Merqloom may contact me at this address about this request. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-061 | More than 200 products | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-062 | Mostly from suppliers | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-066 | Opening | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-067 | Products | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-068 | Quote | /onboarding/quote and /onboarding card | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-069 | Quote requests are temporarily unavailable. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-074 | Request a quote | /onboarding/quote | Three-step flow from C3-PLATFORM.md. Steps 1 and 3 follow the activation flow; step 2 describes the operator conversation and carries no reply window, channel or price. Lead review needed for step 2. |
| C3-075 | Request closed | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-076 | Request received | /onboarding/quote and /onboarding card | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-080 | Send a new request | /onboarding/quote and /onboarding card | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-081 | Send request | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-082 | Send the same request again | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-083 | Sending… | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-085 | Shop access is unavailable. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-088 | Sign in | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-091 | Some of each | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-092 | Start over | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-094 | Stock | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-098 | Submitted <date>. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-100 | Tell us about your shop so an operator can prepare a quote. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-101 | That request is too long to send. Shorten your answers and try again. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-104 | The request you sent | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-106 | This page was out of date. Here is where your request stands. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-107 | This request is closed. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-108 | Tick the box so we know we may contact you. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-109 | Try again | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-110 | Up to 1,000 characters. Line breaks are fine. Currently <count>. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-111 | Use up to 1,000 characters. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-113 | View your request | /onboarding/quote and /onboarding card | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-115 | We closed this request because we didn’t hear back from you. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-116 | We contacted you | /onboarding/quote and /onboarding card | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-117 | We contacted you on <date>. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-118 | We couldn’t confirm whether your request went through. If it did not, you can send the same request again. Sending it again is safe: it will not create a second request. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-119 | We couldn’t confirm your request. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-120 | We couldn’t take this request on. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-121 | We replied with a quote. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-123 | We’ll use your account email address: | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-125 | What do you sell? | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-128 | What you sell | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-130 | When would you like to open? | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-132 | Where does your stock come from? | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-134 | Withdraw request | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-135 | Withdraw this request | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-136 | Withdrawing closes this request for good. A later request counts toward the limit of three requests in 24 hours. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-137 | Withdrawing… | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-138 | Within a month | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-140 | You can send a new request below. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-144 | You withdrew this request. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-146 | You’ve reached the limit of three requests in 24 hours. | /onboarding/quote and /onboarding card | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-147 | You’ve reached the limit of three requests in 24 hours. You can send another after <date and time> (Asia/Manila). | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-148 | Your request changed before we could withdraw it. Check the status below. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-149 | Your request was not sent. Sign in again to continue. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-150 | Your session expired. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |

## DX-1 Landing and start-selling pages

Date: 2026-12-25, Manila. Lane DX-S (Sonnet), branch `feat/dx-1-landing`. Scope: every visible sentence, label, drawing title, drawing description and drawing label on `/`, `/start`, `/start/merchant` and `/start/supplier`, signed out and signed in, with the quote proof off and on. Decisions: Xyrel approved palette B and the DX-0 brief recommendations on 2026-12-25; claims C1 and C4 stay, worded as how Merqloom works and not as results achieved (relayed by Opus). The exact final text of each entry is in the second column.

Rules applied: no testimonial, logo, rating, count, price or urgency; no “demo”, “fictional”, “simulated”, “sample” or future-only wording; no price, reply window or inclusion outside `approvedOffer` or the labelled proof. `scripts/dx-1-landing.test.mjs` requires every rendered sentence to match an entry here and every entry to be rendered. Claim ids C1 to C8 are those of docs/design/DX-0-BRIEF.md, section 8.4. The “C3 Platform and quote request” section above keeps the entries for `/onboarding/quote`; its entries for `/` are retired here.

Status: drafted by Sonnet. Sol verifies each claim against the route and evidence; Xyrel confirms C1 and C4 against production behaviour before they are described as results.

| ID | Exact text | Surface | Evidence and limits |
| --- | --- | --- | --- |
| DX1-001 | A checklist of four lines. A person moves down beside it and each line is ticked off as they reach it. | / | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-002 | A line with three stops: Placed, Confirmed and Shipped. A marker moves along it from the first stop to the last. | / | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-003 | A person reviews your shop with you before your store is assigned. | / | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-004 | A private preview | / | C6 · The private preview (`(preview)/onboarding/preview`) and the publish review (`(merchant)/onboarding/publish`) exist. |
| DX1-005 | A private preview before publishing | /, /start/merchant | Renders only from `approvedOffer` or the labelled disposable proof (docs/handoffs/C3-PLATFORM.json). Not an offer, price or reply window; absent while `approvedOffer` is null and the proof is off. |
| DX1-006 | A private preview. See your shop as shoppers will, before you publish it. | /start | C6 · The private preview (`(preview)/onboarding/preview`) and the publish review (`(merchant)/onboarding/publish`) exist. |
| DX1-007 | A quote request doesn’t assign a store, publish anything, take payment or create a commitment. | / | Same sentence as C3-007: a quote request creates no commitment (C3-PLATFORM.md Amendment 1). |
| DX1-008 | A single list holds three orders. They arrive one after another from different sides, and each line gets a tick when it lands. | / | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-009 | A supplier keeps the stock and ships the orders for it. | /start | C1 · Model wording approved by Xyrel on 2026-12-25: how Merqloom works, not a result achieved. Dispatch records and the dispatch API exist (docs/verification/MQ-203B-DISPATCH.md, C5B-0-DISPATCH-API.md). No real supplier shipment is claimed. |
| DX1-010 | An operator assigns every store | / | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-011 | An operator connects your account to a store and sets it up with you. | / | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-012 | An operator reviews your shop with you and assigns your store. You then name your shop and add your products. | / | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-013 | An operator sets it up with you | /, /start/merchant | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-014 | An operator talks through your shop and what you want to sell, then assigns your store. | /, /start/merchant | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-015 | An operator talks through your shop with you, assigns your store and helps you finish setup. | /start/merchant | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-016 | An operator works through your setup, one line at a time | / | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-017 | An order belongs to the account that placed it, never to an email address. | / | C8 · An order belongs to the account that placed it; there is no email-based ownership (CLAUDE.md, `modules/buyer-ownership`). |
| DX1-018 | An order from your shop is recorded once and handed to whoever holds the stock. | /start | C1 · Model wording approved by Xyrel on 2026-12-25: how Merqloom works, not a result achieved. Dispatch records and the dispatch API exist (docs/verification/MQ-203B-DISPATCH.md, C5B-0-DISPATCH-API.md). No real supplier shipment is claimed. |
| DX1-019 | An order travels from your shop, through Merqloom, to a supplier | /, /start | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-020 | An order’s status moves from placed, to confirmed, to shipped | / | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-021 | Ask for a quote to start assisted setup, or check where you are in setup. | / | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-022 | Assisted setup | / | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-023 | Assisted setup. A private preview before you publish. | / | C6 · The private preview (`(preview)/onboarding/preview`) and the publish review (`(merchant)/onboarding/publish`) exist. |
| DX1-024 | Assisted setup. An operator connects your account to a store and sets it up with you. | /start | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-025 | Back to top | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-026 | Become a merchant | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-027 | Become a merchant instead | /start/supplier | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-028 | Become a supplier | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-029 | Browse the Store | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-030 | Businesses that hold stock and can ship orders to shoppers. | /start/supplier | C1 · Model wording approved by Xyrel on 2026-12-25: how Merqloom works, not a result achieved. Dispatch records and the dispatch API exist (docs/verification/MQ-203B-DISPATCH.md, C5B-0-DISPATCH-API.md). No real supplier shipment is claimed. |
| DX1-031 | Checkout and carts | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-032 | Commerce for independent shops. | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-033 | Confirmed | / | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-034 | Create a merchant account to start assisted setup. Come back with the same sign-in to check your assignment. | /, /start/merchant | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-035 | Create a merchant account with an email you can return to. Sign in later to check the same application. | /, /start/merchant | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-036 | Create a merchant account, and an operator connects you to your own store. You name your shop, add products and preview it privately. | /start/merchant | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-037 | Create a merchant account, then ask for a quote to start assisted setup. | /, /start/merchant | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-038 | Do I need to hold stock? | / | C2 · A separate supplier stock record exists (`apps/backend/src/modules/supplier`), and the Help chapter on stock and orders says the same. |
| DX1-039 | Does saving a shop name publish my store? | / | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-040 | Each shopper has an order page on their own account that shows the status of their order. | / | C4 · Model wording approved by Xyrel on 2026-12-25. The order page exists at `store/account/orders/[id]` and shows the order status. No result is claimed. |
| DX1-041 | Example terms for testing only | /, /start/merchant | Renders only from `approvedOffer` or the labelled disposable proof (docs/handoffs/C3-PLATFORM.json). Not an offer, price or reply window; absent while `approvedOffer` is null and the proof is off. |
| DX1-042 | Example: priced after a review of your catalog size and stock source. | /, /start/merchant | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-043 | Example: within two business days | /, /start/merchant | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-044 | Explore the store | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-045 | Explore the store ↗ | / | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-046 | Features | / | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-047 | Help | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-048 | Help Center | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-049 | Home | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-050 | How it works | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-051 | How selling without stock works. | /start | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-052 | Included | /, /start/merchant | Renders only from `approvedOffer` or the labelled disposable proof (docs/handoffs/C3-PLATFORM.json). Not an offer, price or reply window; absent while `approvedOffer` is null and the proof is off. |
| DX1-053 | Independent sellers who want to sell products without buying and storing stock first. | /start/merchant | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-054 | Is a quote request a commitment? | / | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-055 | Is my shop separate from other shops? | / | One isolated merchant deployment with its own accounts (docs/decisions/ADR-008-commercial-pilot.md). |
| DX1-056 | Live payments | /, /start/merchant | Renders only from `approvedOffer` or the labelled disposable proof (docs/handoffs/C3-PLATFORM.json). Not an offer, price or reply window; absent while `approvedOffer` is null and the proof is off. |
| DX1-057 | Loading the store… | / | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-058 | Make room for your shop. | /, /start/merchant | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-059 | Manage your catalog and stock in Admin with your own authorized account. | / | Carried over from the C3 capability list: products and stock are managed in Admin with a separately authorized account (docs/verification/C3-PLATFORM-BROWSER.md). |
| DX1-060 | Menu | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-061 | Merchant sign-in | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-062 | Merchants | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-063 | Merchants on Merqloom sell products that suppliers hold. A supplier keeps the stock and ships the orders for it. | /start/supplier | C1 · Model wording approved by Xyrel on 2026-12-25: how Merqloom works, not a result achieved. Dispatch records and the dispatch API exist (docs/verification/MQ-203B-DISPATCH.md, C5B-0-DISPATCH-API.md). No real supplier shipment is claimed. |
| DX1-064 | Merqloom | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-065 | Merqloom keeps your stock as a separate supplier stock record, so merchants can see what is available. | /start/supplier | C2 · A separate supplier stock record exists (`apps/backend/src/modules/supplier`), and the Help chapter on stock and orders says the same. |
| DX1-066 | Merqloom routes the order | /start | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-067 | Merqloom sets up your online shop with an operator, connects it to supplier stock and keeps every order in one place. | / | C5, C2 and C3 · An operator sets up the shop (`(merchant)/onboarding`), supplier stock is a separate record (`apps/backend/src/modules/supplier`) and orders are native Admin records (docs/verification/M1_ACCEPTANCE.md). Model wording, not a result. |
| DX1-068 | Name your shop, add products in Admin with your separately authorized Admin account and preview it privately before you publish. | /, /start/merchant | C6 · The private preview (`(preview)/onboarding/preview`) and the publish review (`(merchant)/onboarding/publish`) exist. |
| DX1-069 | No. Stock your supplier holds is kept as a separate supplier stock record. Stock you hold yourself is yours to count and ship. | / | C1 · Model wording approved by Xyrel on 2026-12-25: how Merqloom works, not a result achieved. Dispatch records and the dispatch API exist (docs/verification/MQ-203B-DISPATCH.md, C5B-0-DISPATCH-API.md). No real supplier shipment is claimed. |
| DX1-070 | Not included | /, /start/merchant | Renders only from `approvedOffer` or the labelled disposable proof (docs/handoffs/C3-PLATFORM.json). Not an offer, price or reply window; absent while `approvedOffer` is null and the proof is off. |
| DX1-071 | On the left, your shop holds three tags: Stock, Space and Shipping. The tags slide across to the shelves of the supplier on the right, and the shop sign lights up as open. | /, /start/supplier | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-072 | One place for every order | / | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-073 | One product prepared with an operator | /, /start/merchant | Renders only from `approvedOffer` or the labelled disposable proof (docs/handoffs/C3-PLATFORM.json). Not an offer, price or reply window; absent while `approvedOffer` is null and the proof is off. |
| DX1-074 | Open | /, /start/supplier | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-075 | Open a shop of your own, or supply the shops that sell without stock. | /start | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-076 | Open your own shop and let a supplier hold the stock. | /start/supplier | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-077 | Open your shop with an operator’s help. | /start/merchant | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-078 | Orders and their status stay together in Admin. | /start | C3 · Orders are native Admin records (docs/verification/M1_ACCEPTANCE.md). |
| DX1-079 | Orders belong to accounts | / | C8 · An order belongs to the account that placed it; there is no email-based ownership (CLAUDE.md, `modules/buyer-ownership`). |
| DX1-080 | Orders for your stock are recorded with their status. | /start/supplier | C3 · Orders are native Admin records (docs/verification/M1_ACCEPTANCE.md). |
| DX1-081 | Orders from your shop are kept together as records in Admin, so you can see what came in and where each one stands. | / | C3 · Orders are native Admin records (docs/verification/M1_ACCEPTANCE.md). |
| DX1-082 | Placed | / | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-083 | Preview privately, then publish | /, /start/merchant | C6 · The private preview (`(preview)/onboarding/preview`) and the publish review (`(merchant)/onboarding/publish`) exist. |
| DX1-084 | Prices. A price for each product you supply. | /start/supplier | Supplier stock and prices are recorded per product by the supplier module (`apps/backend/src/modules/supplier`). Where orders ship from is C1 model wording, not a result. |
| DX1-085 | Products and stock in Admin | / | Carried over from the C3 capability list: products and stock are managed in Admin with a separately authorized account (docs/verification/C3-PLATFORM-BROWSER.md). |
| DX1-086 | Products and stock in Admin. Manage your catalog and stock in Admin with your own authorized account. | /start | Carried over from the C3 capability list: products and stock are managed in Admin with a separately authorized account (docs/verification/C3-PLATFORM-BROWSER.md). |
| DX1-087 | Questions | / | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-088 | Questions, answered | / | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-089 | Read about stock and orders | / | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-090 | Read the setup guide | / | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-091 | Request a quote | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-092 | Resume shop setup | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-093 | Return to your merchant workspace or check where you are in setup. | /, /start/merchant | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-094 | Saving updates only the name in your private workspace. To view and manage the catalog, open Products and sign in with your authorized Admin account. | / | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-095 | See how it works | /, /start/supplier | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-096 | See your shop as shoppers will, before you publish it. | / | C6 · The private preview (`(preview)/onboarding/preview`) and the publish review (`(merchant)/onboarding/publish`) exist. |
| DX1-097 | Sell without holding stock. | / | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-098 | Selling for a shop instead? | /start/supplier | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-099 | Separate sign-ins | / | C7 · Buyer, applicant, operator and native Admin identities are separate (CLAUDE.md, docs/decisions/ADR-008-commercial-pilot.md). |
| DX1-100 | Set up with a person, not a manual | / | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-101 | Shipped | / | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-102 | Shipping | /, /start/supplier | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-103 | Shop setup | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-104 | Shoppers | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-105 | Shoppers see where their order stands | / | C4 · Model wording approved by Xyrel on 2026-12-25. The order page exists at `store/account/orders/[id]` and shows the order status. No result is claimed. |
| DX1-106 | Shoppers, merchants and operators each sign in to their own account. | / | C7 · Buyer, applicant, operator and native Admin identities are separate (CLAUDE.md, docs/decisions/ADR-008-commercial-pilot.md). |
| DX1-107 | Sign in, then request a quote. An operator reviews your request. | /, /start/merchant | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-108 | Skip to content | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-109 | Space | /, /start/supplier | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-110 | Start a shop, not a warehouse. | / | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-111 | Start selling | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-112 | Start your shop | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-113 | Starting to sell online usually means buying stock, finding somewhere to keep it and wiring up a way to ship it, before the first sale. | / | Reasoning about starting a shop. It makes no statistic or outcome claim (docs/design/DX-0-BRIEF.md, section 6). |
| DX1-114 | Stock | /, /start/supplier | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-115 | Stock and orders | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-116 | Stock records. What you hold and how much of it. | /start/supplier | Supplier stock and prices are recorded per product by the supplier module (`apps/backend/src/modules/supplier`). Where orders ship from is C1 model wording, not a result. |
| DX1-117 | Stock your supplier holds is a separate record from stock you hold yourself. | / | C2 · A separate supplier stock record exists (`apps/backend/src/modules/supplier`), and the Help chapter on stock and orders says the same. |
| DX1-118 | Stock, space and shipping move from your shop to the supplier | /, /start/supplier | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-119 | Store assignment and shop name | /, /start/merchant | Renders only from `approvedOffer` or the labelled disposable proof (docs/handoffs/C3-PLATFORM.json). Not an offer, price or reply window; absent while `approvedOffer` is null and the proof is off. |
| DX1-120 | Store ↗ | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-121 | Supplier | /, /start, /start/supplier | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-122 | Supplier ordering | /, /start/merchant | Renders only from `approvedOffer` or the labelled disposable proof (docs/handoffs/C3-PLATFORM.json). Not an offer, price or reply window; absent while `approvedOffer` is null and the proof is off. |
| DX1-123 | Supplier stock kept apart | / | C2 · A separate supplier stock record exists (`apps/backend/src/modules/supplier`), and the Help chapter on stock and orders says the same. |
| DX1-124 | Supplier stock kept apart. Stock your supplier holds is a separate record from stock you hold yourself. | /start | C2 · A separate supplier stock record exists (`apps/backend/src/modules/supplier`), and the Help chapter on stock and orders says the same. |
| DX1-125 | Suppliers | /start, /start/merchant, /start/supplier | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-126 | Suppliers hold the stock | /start | C2 · A separate supplier stock record exists (`apps/backend/src/modules/supplier`), and the Help chapter on stock and orders says the same. |
| DX1-127 | Supply the shops that sell without stock. | /start/supplier | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-128 | Tell us about your shop | /, /start/merchant | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-129 | The model, in four steps | /start | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-130 | Three orders arrive and settle into one list | / | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-131 | Three stops joined by a dotted route: your shop on the left, Merqloom in the middle and a supplier on the right. A small order card moves along the route and each stop lights up as it arrives. | /, /start | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-132 | View cart | all pages | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-133 | Visit the Help Center | / | Navigation or action label. The label and its destination are checked by `scripts/dx-1-landing.test.mjs`; the one action keeps the label and destination rule of C3-U. |
| DX1-134 | What Merqloom does for you today | /start | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-135 | What Merqloom does with it | /start/supplier | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-136 | What a supplier provides | /start/supplier | C2 · A separate supplier stock record exists (`apps/backend/src/modules/supplier`), and the Help chapter on stock and orders says the same. |
| DX1-137 | What assisted setup includes | /, /start/merchant | Renders only from `approvedOffer` or the labelled disposable proof (docs/handoffs/C3-PLATFORM.json). Not an offer, price or reply window; absent while `approvedOffer` is null and the proof is off. |
| DX1-138 | What happens after I create an account? | / | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-139 | What setup looks like | /start/merchant | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-140 | What the operator does | /start/merchant | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-141 | What you can rely on | / | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-142 | What you get | / | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-143 | Where orders ship from. The place each order ships from. | /start/supplier | Supplier stock and prices are recorded per product by the supplier module (`apps/backend/src/modules/supplier`). Where orders ship from is C1 model wording, not a result. |
| DX1-144 | Which are you? | /start | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-145 | Who it’s for | /start/merchant, /start/supplier | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-146 | Who ships an order? | / | C1 · Model wording approved by Xyrel on 2026-12-25: how Merqloom works, not a result achieved. Dispatch records and the dispatch API exist (docs/verification/MQ-203B-DISPATCH.md, C5B-0-DISPATCH-API.md). No real supplier shipment is claimed. |
| DX1-147 | Whoever holds the stock: you for your own, your supplier for theirs. Merqloom keeps the order and its status in one place. | / | C1 · Model wording approved by Xyrel on 2026-12-25: how Merqloom works, not a result achieved. Dispatch records and the dispatch API exist (docs/verification/MQ-203B-DISPATCH.md, C5B-0-DISPATCH-API.md). No real supplier shipment is claimed. |
| DX1-148 | Why Merqloom | / | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-149 | With Merqloom, your supplier holds the stock. You run the shop: the name, the catalog and the customers. An operator sets it up with you. | / | C2 · A separate supplier stock record exists (`apps/backend/src/modules/supplier`), and the Help chapter on stock and orders says the same. |
| DX1-150 | Yes. Each shop is its own deployment with its own accounts: shoppers, merchants and operators sign in separately. | / | C7 · Buyer, applicant, operator and native Admin identities are separate (CLAUDE.md, docs/decisions/ADR-008-commercial-pilot.md). |
| DX1-151 | You | /, /start/supplier | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-152 | You choose what to sell, name your shop and manage your catalog. | /start | Carried over from the C3 capability list: products and stock are managed in Admin with a separately authorized account (docs/verification/C3-PLATFORM-BROWSER.md). |
| DX1-153 | You preview first | / | C6 · The private preview (`(preview)/onboarding/preview`) and the publish review (`(merchant)/onboarding/publish`) exist. |
| DX1-154 | You return to setup with the same merchant sign-in. An operator assigns your store before you name your shop and open your workspace. | / | C5 · The assignment and setup flow under `(merchant)/onboarding` and docs/handoffs/C3-PLATFORM.md. An operator assigns the store. |
| DX1-155 | You run the shop | /start | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-156 | You run the shop. Your suppliers hold the stock. Merqloom connects the two and keeps every order in one place. | /start | C1, C2 and C3 · How the model works: suppliers hold and ship stock they hold, supplier stock is a separate record, orders are native Admin records. Model wording approved by Xyrel on 2026-12-25, not a result achieved. |
| DX1-157 | You see everything in one place | /start | C3 · Orders are native Admin records (docs/verification/M1_ACCEPTANCE.md). |
| DX1-158 | You see your shop privately before you publish it. | / | C6 · The private preview (`(preview)/onboarding/preview`) and the publish review (`(merchant)/onboarding/publish`) exist. |
| DX1-159 | You’ll create a merchant account first. | / | Heading or framing sentence. It states no fact beyond the sections it introduces. |
| DX1-160 | Your Admin account is separate from your merchant sign-in, so you authorize it on its own. | /start/merchant | C7 · Buyer, applicant, operator and native Admin identities are separate (CLAUDE.md, docs/decisions/ADR-008-commercial-pilot.md). |
| DX1-161 | Your shop | /, /start | Drawing made in code (`components/illustrations`). It shows the model, not an outcome, and carries no figure, name or count. |
| DX1-162 | Your supplier holds the stock. You run the shop: the name, the catalog and the customers. | /start/merchant | C2 · A separate supplier stock record exists (`apps/backend/src/modules/supplier`), and the Help chapter on stock and orders says the same. |
