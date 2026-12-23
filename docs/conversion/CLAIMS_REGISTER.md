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

Date: 2026-12-23, Manila. Lane C3-U (Sonnet), branch `feat/c3-platform-ui`. Scope: every visible sentence on `/` (with the proof flag off and on) and on `/onboarding/quote` and the `/onboarding` Quote card, in every state. The exact final text of each entry is in the second column. Dates and counts shown in a sentence are written as `<date>`, `<date and time>` and `<count>`. Account and request data typed by the merchant is not copy and is not listed.

Status: drafted by Sonnet. Sol verifies each claim against the route and evidence, Astra approves the wording and renders, and Xyrel confirms the actual offer and costs (the claim policy above). Nothing here is approved yet. The commit that carries these texts is the head recorded in [C3-PLATFORM-BROWSER.md](../verification/C3-PLATFORM-BROWSER.md).

Rules applied (C3-PLATFORM.md): no testimonials, client names, counts, ratings or urgency; no “instant” provisioning; no price, reply window or inclusion outside `approvedOffer`; no PHP amount; no mention of payments, supplier dispatch or tracking except in the “not available yet” section. `scripts/merchant-quote-panel.test.mjs` requires every rendered sentence to match an entry here and every entry to be rendered.

Retired under D5: the three illustrative composites, the PHP recorded-order study and the sample fulfillment sheet (entries above, “Platform testimonials” and the MQ-101 and UX-002 reviews). They are removed from `/` and no page links to them. The entries stay above as history.

| ID | Exact text | Surface | Evidence and limits |
| --- | --- | --- | --- |
| C3-001 | 1 to 10 products | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-002 | 10 to 280 characters. Line breaks are fine. Currently <count>. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-003 | 11 to 50 products | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-004 | 2 to 80 characters. Currently <count>. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-005 | 51 to 200 products | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-006 | A private preview before publishing | / | Synthetic proof text from C3-PLATFORM.json, labelled “Example terms for testing only”. Renders only when the proof flag is on; with `approvedOffer` null it never appears. Not an offer, price or reply window. |
| C3-007 | A quote request doesn’t assign a store, publish anything, take payment or create a commitment. | / and /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-008 | An operator assigns your store and you finish setup | / | Three-step flow from C3-PLATFORM.md. Steps 1 and 3 follow the activation flow; step 2 describes the operator conversation and carries no reply window, channel or price. Lead review needed for step 2. |
| C3-009 | An operator connects your account to a store. | / | Verified by merchant activation (MERCHANT_ACTIVATION.md), the name form and the private preview (C2 presentation). Limits: an operator must assign the store first. |
| C3-010 | An operator will review your request and contact you at this address. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-011 | Anything else we should know? (optional) | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-012 | Ask for a quote for assisted setup. | /onboarding/quote and /onboarding card | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-013 | Ask for a quote to start assisted setup, or check where you are in setup. | / | Closing invitation. The action and destination match the hero. |
| C3-014 | Back to setup | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-015 | Back to top | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-016 | Before setup begins, an operator talks through your shop and what you want to sell. | / | Three-step flow from C3-PLATFORM.md. Steps 1 and 3 follow the activation flow; step 2 describes the operator conversation and carries no reply window, channel or price. Lead review needed for step 2. |
| C3-017 | Browse the Store | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-018 | Business name | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-019 | Check the form and try again. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-020 | Check these fields | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-021 | Checkout and carts | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-022 | Choose one | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-023 | Choose one. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-024 | Closed on <date>. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-025 | Commerce for independent shops. | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-026 | Create a merchant account and an operator connects you to your own store. You name your shop, add products and preview it privately. | / | Describes assisted setup as it works today (activation, name form, private preview). No performance or timing claim. |
| C3-027 | Create a merchant account to start assisted setup. Come back with the same sign-in to check your assignment. | / | Closing invitation. The action and destination match the hero. |
| C3-028 | Create a merchant account, then ask for a quote to start assisted setup. | / | Closing invitation. The action and destination match the hero. |
| C3-029 | Create your account | / | Three-step flow from C3-PLATFORM.md. Steps 1 and 3 follow the activation flow; step 2 describes the operator conversation and carries no reply window, channel or price. Lead review needed for step 2. |
| C3-030 | Demo store with fictional products | / | Development disclosure MQ-CL-002. The tray is a fixture product in the demo catalog (MQ-102). |
| C3-031 | Describe what you sell in 10 to 280 characters. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-032 | Direct stock is inventory you hold and fulfill. Sourced items use a separate supplier stock record. Check availability on the product page before adding an item to the cart. | / | Carried over from the MQ-101 and UX-002 FAQ, narrowed to remove the order study. Limits: demo catalog only. |
| C3-033 | Does saving a shop name publish my store? | / | Carried over from the MQ-101 and UX-002 FAQ, narrowed to remove the order study. Limits: demo catalog only. |
| C3-034 | Enter your business name, 2 to 80 characters. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-035 | Example terms for testing only | / | Synthetic proof text from C3-PLATFORM.json, labelled “Example terms for testing only”. Renders only when the proof flag is on; with `approvedOffer` null it never appears. Not an offer, price or reply window. |
| C3-036 | Example: priced after a review of your catalog size and stock source. | / | Synthetic proof text from C3-PLATFORM.json, labelled “Example terms for testing only”. Renders only when the proof flag is on; with `approvedOffer` null it never appears. Not an offer, price or reply window. |
| C3-037 | Example: within two business days | / | Synthetic proof text from C3-PLATFORM.json, labelled “Example terms for testing only”. Renders only when the proof flag is on; with `approvedOffer` null it never appears. Not an offer, price or reply window. |
| C3-038 | Explore the store | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-039 | Explore the store ↗ | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-040 | Frequently asked questions | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-041 | Help | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-042 | Help Center | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-043 | How does sourced stock differ from stock I hold? | / | Carried over from the MQ-101 and UX-002 FAQ, narrowed to remove the order study. Limits: demo catalog only. |
| C3-044 | How it works | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-045 | How many products do you expect to list? | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-046 | How setup works | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-047 | I hold the stock myself | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-048 | I’m not sure yet | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-049 | In one to three months | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-050 | Included | / | Headings for the synthetic offer lists. Shown only with an offer. |
| C3-051 | Is a quote request a commitment? | / | Non-commitment sentence required by C3-PLATFORM.md. The quote action assigns nothing and takes no payment. |
| C3-052 | Later than that | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-053 | Live payments | / | Synthetic proof text from C3-PLATFORM.json, labelled “Example terms for testing only”. Renders only when the proof flag is on; with `approvedOffer` null it never appears. Not an offer, price or reply window. |
| C3-054 | Live payments, supplier ordering and delivery tracking are not available yet. | / | States the limits plainly. Payments are simulated (MQ-103), supplier ordering is PLANNED (MQ-CL-005) and no tracking exists. No claim beyond the demo. |
| C3-055 | Loading the store… | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-056 | Make room for your shop. | / | Closing invitation. The action and destination match the hero. |
| C3-057 | Menu | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-058 | Merchant sign-in | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-059 | Merchants | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-060 | Merqloom may contact me at this address about this request. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-061 | More than 200 products | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-062 | Mostly from suppliers | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-063 | No. The public Store lets you browse products and review a cart. No charge or delivery occurs. | / | Carried over from the MQ-101 and UX-002 FAQ, narrowed to remove the order study. Limits: demo catalog only. |
| C3-064 | Not included | / | Headings for the synthetic offer lists. Shown only with an offer. |
| C3-065 | One product prepared with an operator | / | Synthetic proof text from C3-PLATFORM.json, labelled “Example terms for testing only”. Renders only when the proof flag is on; with `approvedOffer` null it never appears. Not an offer, price or reply window. |
| C3-066 | Opening | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-067 | Products | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-068 | Quote | /onboarding/quote and /onboarding card | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-069 | Quote requests are temporarily unavailable. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-070 | Read about checkout | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-071 | Read about stock and orders | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-072 | Read the setup guide | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-073 | Register with an email you can return to. Sign in later to check the same application. | / | Three-step flow from C3-PLATFORM.md. Steps 1 and 3 follow the activation flow; step 2 describes the operator conversation and carries no reply window, channel or price. Lead review needed for step 2. |
| C3-074 | Request a quote | / and /onboarding/quote | Three-step flow from C3-PLATFORM.md. Steps 1 and 3 follow the activation flow; step 2 describes the operator conversation and carries no reply window, channel or price. Lead review needed for step 2. |
| C3-075 | Request closed | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-076 | Request received | /onboarding/quote and /onboarding card | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-077 | Resume shop setup | / | The one primary action. Label and destination are checked by the platform panel test. |
| C3-078 | Return to your merchant workspace or check where you are in setup. | / | Closing invitation. The action and destination match the hero. |
| C3-079 | Saving updates only the name in your private workspace. To view and manage the catalog, open Products and sign in with your authorized Admin account. | / | Carried over from the MQ-101 and UX-002 FAQ, narrowed to remove the order study. Limits: demo catalog only. |
| C3-080 | Send a new request | /onboarding/quote and /onboarding card | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-081 | Send request | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-082 | Send the same request again | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-083 | Sending… | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-084 | Set up your own shop with an operator’s help. | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-085 | Shop access is unavailable. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-086 | Shop setup | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-087 | Shoppers | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-088 | Sign in | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-089 | Sign in, then tell us about your shop. An operator reviews your request. | / | Three-step flow from C3-PLATFORM.md. Steps 1 and 3 follow the activation flow; step 2 describes the operator conversation and carries no reply window, channel or price. Lead review needed for step 2. |
| C3-090 | Skip to content | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-091 | Some of each | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-092 | Start over | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-093 | Start your shop | / | The one primary action. Label and destination are checked by the platform panel test. |
| C3-094 | Stock | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-095 | Stock and orders | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-096 | Store assignment and shop name | / | Synthetic proof text from C3-PLATFORM.json, labelled “Example terms for testing only”. Renders only when the proof flag is on; with `approvedOffer` null it never appears. Not an offer, price or reply window. |
| C3-097 | Storefront ↗ | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-098 | Submitted <date>. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-099 | Supplier ordering | / | Synthetic proof text from C3-PLATFORM.json, labelled “Example terms for testing only”. Renders only when the proof flag is on; with `approvedOffer` null it never appears. Not an offer, price or reply window. |
| C3-100 | Tell us about your shop so an operator can prepare a quote. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-101 | That request is too long to send. Shorten your answers and try again. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-102 | The demo store simulates checkout. No payment is taken and nothing is delivered. | / | States the limits plainly. Payments are simulated (MQ-103), supplier ordering is PLANNED (MQ-CL-005) and no tracking exists. No claim beyond the demo. |
| C3-103 | The demo store uses fictional products. No charges or deliveries. | / | Development disclosure MQ-CL-002. The tray is a fixture product in the demo catalog (MQ-102). |
| C3-104 | The request you sent | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-105 | These steps are available now. | / | Verified by merchant activation (MERCHANT_ACTIVATION.md), the name form and the private preview (C2 presentation). Limits: an operator must assign the store first. |
| C3-106 | This page was out of date. Here is where your request stands. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-107 | This request is closed. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-108 | Tick the box so we know we may contact you. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-109 | Try again | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-110 | Up to 1,000 characters. Line breaks are fine. Currently <count>. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-111 | Use up to 1,000 characters. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-112 | View cart | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-113 | View your request | /onboarding/quote and /onboarding card | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-114 | Visit the Help Center | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-115 | We closed this request because we didn’t hear back from you. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-116 | We contacted you | /onboarding/quote and /onboarding card | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-117 | We contacted you on <date>. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-118 | We couldn’t confirm whether your request went through. If it did not, you can send the same request again. Sending it again is safe: it will not create a second request. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-119 | We couldn’t confirm your request. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-120 | We couldn’t send your request. Your answers are still here. Try again. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-121 | We couldn’t take this request on. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-122 | We replied with a quote. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-123 | We review your shop with you | / | Three-step flow from C3-PLATFORM.md. Steps 1 and 3 follow the activation flow; step 2 describes the operator conversation and carries no reply window, channel or price. Lead review needed for step 2. |
| C3-124 | We’ll use your account email address: | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-125 | What assisted setup includes | / | Verified by merchant activation (MERCHANT_ACTIVATION.md), the name form and the private preview (C2 presentation). Limits: an operator must assign the store first. |
| C3-126 | What do you sell? | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-127 | What happens after I create an account? | / | Carried over from the MQ-101 and UX-002 FAQ, narrowed to remove the order study. Limits: demo catalog only. |
| C3-128 | What is not available yet | / | States the limits plainly. Payments are simulated (MQ-103), supplier ordering is PLANNED (MQ-CL-005) and no tracking exists. No claim beyond the demo. |
| C3-129 | What you sell | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-130 | What’s included | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-131 | When would you like to open? | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-132 | When your store is ready, you name your shop and open Products in Admin with your separately authorized Admin account. | / | Three-step flow from C3-PLATFORM.md. Steps 1 and 3 follow the activation flow; step 2 describes the operator conversation and carries no reply window, channel or price. Lead review needed for step 2. |
| C3-133 | Where does your stock come from? | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-134 | Will trying the public Store charge me or send a parcel? | / | Carried over from the MQ-101 and UX-002 FAQ, narrowed to remove the order study. Limits: demo catalog only. |
| C3-135 | Withdraw request | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-136 | Withdraw this request | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-137 | Withdrawing closes this request for good. A later request counts toward the limit of three requests in 24 hours. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-138 | Withdrawing… | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-139 | Within a month | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-140 | You can return to setup with the same merchant sign-in. An operator assigns your store before you can name your shop and open your workspace. | / | Carried over from the MQ-101 and UX-002 FAQ, narrowed to remove the order study. Limits: demo catalog only. |
| C3-141 | You can send a new request below. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-142 | You open Products in Admin to manage your catalog and stock. | / | Verified by merchant activation (MERCHANT_ACTIVATION.md), the name form and the private preview (C2 presentation). Limits: an operator must assign the store first. |
| C3-143 | You preview your shop privately. | / | Verified by merchant activation (MERCHANT_ACTIVATION.md), the name form and the private preview (C2 presentation). Limits: an operator must assign the store first. |
| C3-144 | You save the shop name you want to see in your workspace. | / | Verified by merchant activation (MERCHANT_ACTIVATION.md), the name form and the private preview (C2 presentation). Limits: an operator must assign the store first. |
| C3-145 | You withdrew this request. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-146 | You’ll create a merchant account first. | / | Navigation or interface label. Destinations are checked by public-copy.test.mjs and the platform panel test. |
| C3-147 | You’ve reached the limit of three requests in 24 hours. | /onboarding/quote and /onboarding card | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-148 | You’ve reached the limit of three requests in 24 hours. You can send another after <date and time> (Asia/Manila). | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-149 | Your request changed before we could withdraw it. Check the status below. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-150 | Your request was not sent. Sign in again to continue. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
| C3-151 | Your session expired. | /onboarding/quote | C3-PLATFORM.md Amendment 1 and the quote panel tests (`scripts/merchant-quote-panel.test.mjs`). |
