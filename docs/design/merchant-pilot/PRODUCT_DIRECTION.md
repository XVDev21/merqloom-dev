# Merqloom product decision · 1 December 2026

**Approved by the owner on December 1, 2026.** Build for one independent merchant who owns a branded shop, manages a small catalog and either holds inventory or sources from an approved supplier. Give that merchant a private workspace and buyers a store that keeps its identity through order status. Start with assisted setup and one configured merchant per deployment. Complete the simulated supplier order loop first. Open self-service signup, billing, shared tenancy and live trading require separate business and security decisions.

The first meaningful merchant outcome is a published shop with a priced, available product and a successful test order. The buyer's outcome is finding the right variant, seeing its total, placing the order once, and understanding what happens next. The operator's outcome is tracing an order to its stock allocation and resolving a supplier exception safely.

## Commercial amendment · 17 December 2026

Use the [commercial pilot](../../roadmap/COMMERCIAL_PILOT.md) for current sequencing and role assignments. Preserve the separation of Platform, Console, Store and Account. The pilot begins in the Philippines with explicit USD prices. The previous PHP shop remains a historical demo. Xyrel controls provider and launch decisions.

## What exists

Clean shared checkout on main at b7efc53cd13173aae3bcf6993c81311e6ca8fff9, matching GitHub. PR #31 merged UX-005 from 3a12c0d. It carries finish, line details and the native order total through review and confirmation, including recovery on narrow screens. Its accepted code is the baseline. PR #27 is the sole open PR, a conflicting draft at f28791cf with design evidence predating later accepted work. Archive its still-useful comparisons by reference and recommend closing it as superseded on publication of this decision. No merge or branch switch occurred. [PR #31 and checks](https://github.com/XVDev21/merqloom-dev/pull/31/checks) · [draft #27](https://github.com/XVDev21/merqloom-dev/pull/27)

| Capability | Current evidence | Disposition |
|---|---|---|
| Foundation and direct sale | M0/M1 acceptance, MQ-101–105, Docker verification. Native search, collections, variant URLs, cart, guest review/payment simulation, order and direct fulfillment. | Preserve native IDs, prices, route compatibility, session protection and acceptance fixtures. Carry UX-005 into the merchant theme. |
| Browse and presentation | Live Studio navigation includes “Example order”. Store links shoppers back to Studio. Browser displayed six desk accessories with a search form. | Give acquisition, shopping and operational work separate destinations. Retain PDP recovery, image availability, keyboard and mobile evidence. Defer 3D expansion. |
| Supplier ingest | MQ-201 and MQ-202 merged. Admin API imports the approved fictional SKU against a known native variant, maintains separate inventory and observational freshness, compensates or holds ambiguous runs for reconciliation. | Preserve location isolation until a reviewed native routing proof. Add merchant sourcing of eligible products as drafts, explicit mapping review and import history later. |
| Supplier checkout | Next checkout currently requires direct source. Offline adapter can acknowledge a stable request. Eligibility and audit models exist. | MQ-203 must connect native reservation/order to a durable retryable request. MQ-204 exposes authorized actions. MQ-205 proves the journey and recovery. |
| Merchant lifecycle | Trusted instance administration exists. No supported prospect → provisioned owner → configured → published flow identified. | Assisted invite, authenticated owner, draft identity and products, launch checks, preview and publication. |
| Customer relationship | Guest confirmation is scoped to checkout session. No complete retail customer account journey identified. | Keep guest checkout first. Add native customer sign-in and registration, addresses, order history, detail and authorized guest status retrieval. |
| Tracking | Direct fulfillment accepted; mock supplier acknowledgement alone supplies no dispatch evidence. | Map verified operational events into buyer language. Provide truthful pending and exception states. Add supported follow-up actions only when an operator can fulfill them. |

Approved ledger reconciliation: record UX-005 accepted via #31, close the merged Browse slice of UX-002 via #26 and UX-003 via #29, preserve UX-004 acceptance via #30, retain any separately deferred UX work. Keep MQ-203–205 pending. Supersede the old assignment text prospectively, leaving signed historical reviews intact. [Task ledger at audit](https://github.com/XVDev21/merqloom-dev/blob/b7efc53/docs/roadmap/TASKS.md) · [MQ-202 evidence](https://github.com/XVDev21/merqloom-dev/blob/b7efc53/docs/verification/MQ-202.md) · [UX-005 evidence](https://github.com/XVDev21/merqloom-dev/blob/b7efc53/docs/verification/UX-005.md)

**Why the product feels like a demonstration.** The original plan validates a seeded transaction and provider boundary under a fixed deadline. Success starts after a store, region, catalog and operator already exist. Public navigation makes the example order the story and the example shop the merchant CTA. A shopper then lands on a flat catalog with platform navigation. Improving checkout presentation solved a real buyer problem, but supplied neither a way for a merchant to create that shop nor a reason for a buyer to return. Change the entry points, ownership and completion criteria together.

## Research translated into decisions

These observations draw on public interfaces and first-party documentation. Private onboarding and dashboards were studied through documented flows. No external merchant account or paid theme was provisioned.

| Reference | Decision for Merqloom |
|---|---|
| [Shopify platform](https://www.shopify.com/) and [online store builder](https://www.shopify.com/online) | Separate the merchant's evaluation of the tool from a customer's shopping session. Demonstrate changing the store's identity on a real preview. Offer assisted activation only when its destination is staffed. |
| [Shopify initial setup](https://help.shopify.com/en/manual/intro-to-shopify/initial-setup) | Guide owners through identity, merchandise, transaction settings, test sale and launch. Persist completed prerequisites, allow resumption, explain exactly what blocks publication. |
| [Prestige](https://themes.shopify.com/themes/prestige/presets/prestige) and [Grovemade](https://grovemade.com/) | Editorial collection entry and product imagery can lead naturally to purchasing. Use a contextual scene, then material, scale, variants and details beside the buying control. Commission or produce accurate in-use imagery before visual signoff. |
| [PartStack](https://partstack.vercel.app/) | In-browser inspection showed a category-led hero, direct Products/Cart entry and separate sign-in/signup. Give store navigation a stable catalog and account entry; omit unsupported shipping and quality claims. |
| [DSers](https://www.dsers.com/) and [workflow guide](https://help.dsers.com/dropshipping-with-dsers/) | Sourcing, mapping, ordering and fulfillment tracking are distinct jobs. Show the mapping before activation; separate supplier receipt from shipment. Start with one offline provider and a visible exception queue. |
| [Medusa storefront](https://docs.medusajs.com/resources/storefront-development) and [Admin](https://docs.medusajs.com/learn/fundamentals/admin) | Use Store APIs for customer commerce and protected Admin extensions for trusted merchant operations. Reuse existing product, stock and order tooling. |
| [Medusa marketplace recipe](https://docs.medusajs.com/resources/recipes/marketplace) | Vendor relations and authorization require explicit work. A marketplace splits seller ownership across a system; our pilot needs one merchant with two sources of stock. |
| [Baymard checkout research](https://baymard.com/research-articles/current-state-of-checkout-ux) | Keep Continue as guest prominent and review editable. An optional account invitation belongs after order placement. Preserve entered fields after correctable validation errors. |
| [Shopify customer accounts](https://help.shopify.com/en/manual/customers/customer-accounts/manage) and [checkout and accounts editor](https://help.shopify.com/en/manual/checkout-settings/customize-checkout-configurations/checkout-editor) | Carry the merchant identity into accounts. Separate the one-time receipt from a revisitable order-status page, expose addresses and orders in a compact account menu. Preview these surfaces with the storefront. |

## Experiences, routes and boundaries

| Owner | Proposed entry and navigation | Data and authorization |
|---|---|---|
| Platform | Platform host at /, /product and /sign-in (one merchant entry page; create mode is /sign-in?mode=create). Header leads to product, example shop, and merchant activation; footer leads to contact and applicable policies. | Public claims and an authorized activation endpoint. Until staffed, offer a working sample and an existing-owner sign-in. No claims of instant provisioning. Retire development milestones from public navigation. |
| Console | Operator host /console with Setup, Catalog, Inventory, Suppliers, Orders, Store settings and Preview. Use existing authenticated Admin screens or extensions for native operations. Mobile menu retains store context. | Server derives instance/owner from verified identity. Provision operator out of band. Invite is expiring, single-use and scoped. Separate merchant roles from customer actors; protect each write and audit operational actions. |
| Storefront | Shop host /, /collections/[slug], /search, /products/[handle], /cart, /checkout and /confirmation. Shop, Search, Account, Bag in header. Merchant contact, policies and simulation details in footer. Keep existing /store links as a compatible entry during migration; test query and finish restoration, cart/session continuity and canonical URLs before moving hosts. | Public, published snapshot and native region/channel prices. Cart and checkout private to browser/customer. Interim use existing paths on the single host. |
| Customer | Same shop host /account/register, /account/sign-in, /account, /account/addresses, /account/orders/[id]; separate guest receipt access. | Native customer identity and owned orders only. Resolve customer server-side. Explicit cart association/merge policy at sign-in, rotate sessions, isolate merchant and buyer cookies. No email-only order claim or public order-ID lookup. |
| Platform operations | Pilot provisioning via restricted operator procedure. No public super-admin surface. | Infrastructure credentials, secrets and deployment registry restricted to operators. Introduce a separate control plane only if recurring provisioning demand warrants it. |

**Merchant journey.** Evaluate the product or sample → request an assisted store → operator provisions isolated instance and invites owner → sign in and resume setup → name the shop, choose logo/accent and collection → add a native product or choose approved supplier item → confirm variant mapping, price and fresh quantity → preview mobile shop and complete a simulated sale → pass launch checks → publish a version → manage orders and exceptions. Show actionable reasons when blocked; publication does not authorize a stale SKU.

**Buyer journey.** Enter a merchant collection → search/filter via shareable URL → inspect material, size, finish, price and availability → add variant → review cart → continue as guest or sign in → check totals and edit details → place once → see receipt and later status. Registered buyers manage addresses/profile and revisit orders; guests use proof of possession. Notify of an exception without exposing supplier internals. Surface tracking only after an authorized recorded shipment.

**Supplier/operator journey.** Import approved feed → review matched or rejected variants, quantities and freshness → enable eligible single-source shopping → receive the durable request after order confirmation → acknowledge or report a recoverable/permanent problem → merchant inspects and retries permitted failures → buyer sees the appropriate state. The fictional supplier acts through the offline adapter; a supplier portal and external marketplace integrations are later scope.

## Approved deployment architecture

| Option | Benefit | Cost and recommendation |
|---|---|---|
| One configured merchant | Existing Admin and native commerce work in one trust boundary. Fastest activation pilot. | First deployment, assisted owner invitation. Document instance recovery and ownership transfer. |
| Multiple isolated deployments | Reuse versioned images and configuration; independent database, Redis/queues, media namespace and access, domains, Admin, keys, cookies and backups. | Preferred second merchant. Adds provisioning, patching and restore workload. Prove restoring one store independently before promising scale. |
| Shared multi-tenancy | Shared infrastructure and centralized onboarding. | Requires verified object ownership and authorization across Admin APIs, background jobs, media, search, caches, reporting, exports and restores. Defer until isolation tests, cost model, staffing and migration path justify it. Sales channels and publishable API keys alone confer no merchant isolation. |

Sol reviewed this trade-off independently in the named thread and recommends the configured pilot and isolated second deployment. Retain Next.js, Medusa v2, Postgres, Redis, Docker and pnpm. No stack migration is justified.

| Concern | Native first | Narrow extension where missing |
|---|---|---|
| Catalog, prices, currencies, customers, carts, orders, shipping, payments, fulfillment | Medusa modules and supported workflows remain authoritative. Native Admin for trusted per-instance owners; storefront via Store API. | Tenant-independent presentation and policy adapters only. Never synthesize an order total, reservation or shipment in Next. |
| Owner lifecycle | Native Admin user/auth and invitations where pinned support fits. | Provisioned deployment binding and setup progress. Narrow server-checked merchant permissions where native authorization is insufficient; withhold unrestricted Admin from limited roles. |
| Identity, merchandising, publishing | Native Store settings and collections wherever fields match. | Validated theme, copy, media references, navigation and versioned draft/public revision pointer. Atomic publish/rollback with revision conflict detection. Allowlisted tokens, sections and upload types. Preview requires authorized short-lived access, private/no-store, no indexing. |
| Cache and identity | Existing Next and session mechanisms; reuse native customer auth APIs. | Resolve validated host to deployment, key public reads by store, revision, region/currency and locale. Invalidate changed revisions/products. Private order, cart, auth, Admin and preview responses bypass shared caches. Checkout revalidates mutable price/stock. |
| Supplier fulfillment | Native inventory location, reservations, order and fulfillment IDs, verified events/workflows. | Existing mapping/import/observations plus durable intent, immutable payload digest, retry audit, lease/recovery and reconciliation. Verify actual durable workflow, event and locking configuration across process restart. |
| Buyer aftercare | Native orders, addresses, fulfillment and supported tracking. | Minimal authorized status projection for guest/session or customer. Later cross-device guest access requires expiring opaque proof, expiry/revocation and redacted responses. Defer returns and cancellations until native transitions, policies and staff procedures are proven. |

## Creative and interaction direction

[Open the interactive four-screen study](concepts.html). Switch from Platform to Console, edit the store name, open the storefront and inspect Account. This is a local design prototype. Prices and dimensions originate in the opt-in catalog fixtures. Stillroom and its example order are illustrative.

| Surface | Composition | Desktop / phone |
|---|---|---|
| Platform | Deep teal and pale citron, large grotesk type, an actual editable store preview as product explanation, one setup action. | [1440](platform-1440.png) / [390](platform-390.png) |
| Console | Light, quiet workspace. Task at left, field in the center, private preview at right. On phone the field precedes its preview. Expand to persistent section navigation as working destinations arrive. | [1440](console-1440.png) / [390](console-390.png) |
| Store | Merchant-controlled wordmark and serif display type, clay and linen neutrals, a collection-led entrance, product names, finish and price. | [1440](store-1440.png) / [390](store-390.png) |
| Account | Merchant identity, one clear order state above a chronological detail panel, disclosure adjacent to delivery details. | [1440](account-1440.png) / [390](account-390.png) |

Visual review: at phone width the platform preview follows its action, the retail products read vertically and the order timeline stays intact. The current isolated product renders leave substantial neutral space and repeat the riser in the hero and grid. Before shipping the retail direction, replace the hero with accurate contextual imagery and test a denser mobile product listing. Keep the current buying flow as the control in comparison. The study establishes hierarchy and brand separation; production navigation, publishing and authentication require implementation.

Build on existing components and CSS tokens. Share field, button, status, money, variant selector, order line, alert, focus ring and dialog behavior. Maintain separate Platform, Console and retail shells. Theme only validated semantic tokens with contrast limits; preview every selectable palette. Prefer native controls and supported Admin components.

| Interaction | Contract |
|---|---|
| Loading and navigation | Reserve image aspect ratio, show layout-matched skeletons for slow regions, announce loading once, keep prior results during filtering, cancel obsolete requests. Preserve filter URLs, Back and focus. |
| Async writes and validation | Pending action retains dimensions and descriptive text, disables duplicate submit and exposes busy status. Server enforces idempotency. Inline field error plus linked summary and preserved input. On unknown checkout outcome offer safe status recovery. |
| Menus, popovers, dialogs and drawers | Use links for navigation, buttons for disclosure, keyboard and Escape support, return focus to opener. Trap focus only in modal dialogs. Mobile filter drawer has Apply and Clear. Use full pages for multi-step setup. |
| Results and errors | Distinguish empty catalog, no search results, stale stock, unavailable services and permission failure. Offer the next valid action. Transient toasts supplement a persistent receipt, inline error or audit entry. |
| Motion | Short opacity/transform feedback on opening controls and changing selection; instant quantity/price updates. No movement on routine console refresh. Reduced-motion preference removes spatial transitions and shimmer. Never convey state by motion or color alone. |

## Delivery and acceptance

| Sequence | Depends on | Owner and exit |
|---|---|---|
| Approval and governance alignment | Owner decision | Astra records prospective AGENTS/PRD/ADR/ledger updates through review, exact main and branch coordination. |
| MQ-203a native routing proof | Approval, accepted MQ-202, disposable stack | Sol verifies correct location, sales channel, shipping option and native guards under concurrency. Astra approves topology and recovery contract before enabling supplier checkout. |
| MQ-203b durable order loop | Successful 203a | Sol integrates purchase, durable mock submission, safe recovery and minimal merchant/buyer state. One order, one request, accurate native fulfillment. |
| MQ-204 authorized operations | Request lifecycle, pilot owner boundary | Sol adds authorized import review, freshness, request list/detail, exception handling and audited safe retry. Astra reviews workflows. No full Console rebuild dependency. |
| MQ-205 acceptance | 203 + 204 | Astra witnesses fresh disposable import → buyer purchase → supplier processing → operator/buyer status and failure/restart scenarios. Record exact SHA, CI and evidence. |
| Assisted activation and merchant workspace | Ownership/identity approved; can design alongside MQ-203 | Astra owns journeys and render decisions; Sol implements owner invite, onboarding progress, setup and native product links. Exit: a new owner resumes setup unaided after invitation. |
| Branded publication and buyer accounts | Owner binding, theme contract, native auth/authorization | Publish/rollback one store and run guest and signed-in orders, isolation and responsive tests. Separate genuine sourcing into drafts from today's mapped-stock refresh. Exit: a merchant provisions, merchandises, publishes and operates a complete store with returning buyers. |
| Release hardening and next deployment | Relevant vertical slices accepted | Repeat Docker/CI, backups/restore, accessibility, claims, SEO, deployment secrets, queue recovery and smoke tests. Measure a second isolated deployment before investing in shared infrastructure. |

December 7 remains a **conditional demonstration checkpoint** for the original M2 supplier workflow plus whatever original M3 hardening actually passes. Direct commerce can still be demonstrated if M2 slips. Do not certify final M3 or merchant-platform readiness from the calendar. Reforecast after the native reservation proof. Planning estimates after M2, assuming one implementation engineer and prompt review: one sprint of 1–2 weeks for assisted activation, a further 2–3 sprints for publication, buyer accounts and release hardening. Real payments, commercial supplier agreements, notification delivery, taxation/policy validation, billing, live shipments and broad merchant self-service need separate acceptance and estimates.

Astra owns research, architecture, creative direction, orchestration, acceptance and authorized merges. Sol implements approved assignments and submits open PRs; Terra may take bounded independent tests or supporting work. Coordinate one writer in the physical checkout. For any Astra-authored implementation require a second technical review by Sol, independent evidence on the exact pushed SHA and recorded resolution before Astra accepts. Major risks are cross-actor access, accidental stock routing, false shipment, duplicate dispatch, operational cost per merchant and lost buyer sessions during route migration. The corresponding release gates above address each; none depends on a new homepage.

**Verification scope.** Read-only production-repository review, remote PR/commit inspection, selected implementation and historical verification records, current Studio and Store inspected via playwright-cli. Concept tested in Chromium at 390 and 1440 for each surface, overflow and cross-screen identity update; screenshots visually inspected. No retained-stack order, fresh integration run, independent security certification or deployment performed in this design review. Six requested skills informed research, hierarchy, interaction and verification; the Superpowers brainstorming approval gate applies. [Released MQ-203a execution handoff](../../handoffs/SOL_MQ-203A_SUPPLIER_ROUTING.md)
