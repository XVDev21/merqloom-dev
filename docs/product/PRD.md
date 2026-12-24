# Product requirements

Astra recorded the original requirements decision on November 22, 2026. Astra owns the PRD and milestone acceptance. The [approved merchant pilot](../design/merchant-pilot/PRODUCT_DIRECTION.md) defines the current audience, ownership, route boundaries and release sequence. The original demonstration requirements below remain the regression baseline. See the [progress record](../roadmap/PROGRESS.md) for accepted work and pending gates.

## Commercial pilot requirements · 17 December 2026

**Product theme, Xyrel, 24 December 2026:** Merqloom keeps the promise a store makes to its buyer. Every buyer and merchant screen gives the same facts in its own words, with a date, an amount or a next step. Merqloom stays one merchant's own storefront on Medusa with a signed-in cart: no Shopify plug-in, no default guest checkout and no multi-store service. The supporting re-audit is recorded with the handoffs.

The [commercial plan](../roadmap/COMMERCIAL_PILOT.md) governs the next release. Start with one Philippine merchant and USD as the default currency. International market configuration follows the [market and money contract](../decisions/ADR-008-commercial-pilot.md). Preserve the public cart-summary endpoint until the approved checkout stages pass.

- Merchant success means resuming assisted setup, publishing one approved product, receiving a verified order and resolving an exception without a database repair.
- Buyer success means choosing the correct variant, verifying a delivered total, paying once, retrieving a scoped receipt and understanding shipment or refund progress.
- Operator success means reconciling interrupted work against the original reference without duplicate charges or purchases.
- Pilot acceptance requires a direct-stock path followed by one approved supplier or recorded manual handoff. Keep mixed carts disabled. C7 includes MQ-401 and a separate owner trading decision.

## Original demonstration audience and decision

Hypothesis: an independent merchant or technical evaluator wants to inspect how product discovery connects to fulfillment before choosing whether a walkthrough is worthwhile. Their alternative is evaluating disconnected storefront and operations demos; uncertainty is whether the workflow actually works.

Shopper persona: fictional shopper evaluating dimensions, variants, availability and demo totals. Operator persona: authorized demo merchant inspecting products, inventory, orders and supplier failures. Reviewer persona: developer or prospective customer replaying both demonstration journeys. These are design hypotheses, not interviewed customers.

## Must have

1. Studio at the public root presents verified product capabilities and a working demo entry. Keep engineering schedules and status in the repository. Disclose simulated transactions at the relevant decisions. Follow the [public experience brief](../design/PUBLIC_EXPERIENCE.md).
2. Store: at least two synthetic lifestyle SKUs, native product variants/prices, catalog, simple supported search/filter, product detail, cart and simulated checkout.
3. Direct flow: product to cart to a real Medusa demo order, then supported manual fulfillment visible in Admin with observed inventory behavior.
4. Supplier flow: validated fictional CSV to mapping to native catalog and inventory to separate supplier order to durable mock processing to status and retry visibility in Admin.
5. Native Medusa Admin, with only supplier-specific extensions.
6. Accessible keyboard controls, responsive layouts, reduced motion, error states and accurate totals.
7. Reproducible local environment, deterministic data, integration and browser tests, CI, verified pushes and evidence-based review.

## Catalog contract

Seeded fixtures: MQ-DIRECT-TRAY, 240 × 160 × 25 mm, PHP 450, 12 units. MQ-SUPPLIER-POUCH, 220 × 140 × 30 mm, PHP 320, zero available units. Both have a Natural finish. These are fictional specifications.

Seeded demo region: Philippines, PHP, explicitly simulated shipping/tax settings. This is a demo configuration decision, not tax advice or a production policy. The migration selects the system payment provider and manual fulfillment.

## Boundaries

No live payments, raw card collection, actual shipping or supplier calls, multi-tenant SaaS, paid hosting, public deployment, medical catalog, copied brand assets, invented customers or measured growth claims. Mixed direct/supplier carts are excluded and must be rejected server-side once supplier products become purchasable.

## Acceptance

M0: installed official scaffold, isolated services, storefront/Admin access, seed, checks, committed and remotely verified foundation, actual CI, finalized Sol packet.
M1: Studio plus catalog/cart/checkout and direct order/fulfillment, negative stock and duplicate-action coverage.
M2: idempotent imports, freshness, durable retries, supplier order and authorized Console visibility, with M1 regression passing.
M3: clean reproduction, accessibility/security review, both demonstrations, remote SHA and release decision.

Schedule and execution state are maintained in [TASKS.md](../roadmap/TASKS.md); passing calendar dates cannot establish acceptance.
