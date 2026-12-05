# December 7 MVP checkpoint

Reviewed December 5, 2026, Manila. The release candidate for the original simulated commerce MVP is [f92a3d2](https://github.com/XVDev21/merqloom-dev/commit/f92a3d251508e74e2a4fd65f370a472829f51fdb) in the public XVDev21/merqloom-dev repository. The clean-volume demo uses one configured merchant, native Medusa orders, direct inventory and one fictional supplier.

**Decision. M0, M1, M2 and M3 accepted for the original simulated MVP.** [M0 foundation](M0_ACCEPTANCE.md), [M1 direct commerce](M1_ACCEPTANCE.md), [M2 supplier commerce](MQ-205-BUYER-WALKTHROUGH.md) and this M3 clean reproduction have distinct evidence. Public deployment and the expanded merchant platform require separate acceptance.

## Independent reproduction

Astra executed the operator guide's Bash blocks at the merged candidate with a fresh labeled PostgreSQL volume, empty Redis and three containers with zero published ports. The ordinary retained Studio was checked in Chromium. The disposable production build, Playwright stages and native assertions finished with exit code zero.

| Check | Observed result |
| --- | --- |
| Starting state | Zero orders, imports and requests. One synthetic merchant and one synthetic buyer were provisioned. |
| Placement and repeat | PHP 460 direct guest order with JavaScript disabled and PHP 330 authenticated supplier order. Two same-cart retries preserved the receipts. Two orders had two distinct native cart links. |
| Supplier processing | Before dispatch, two stocked and one reserved. After two scans, one stocked and zero reserved, one mock attempt and one fulfillment. Buyer saw Preparing and the merchant saw acceptance on the same order. Zero shipments or labels at this stage. |
| Shipment and cleanup | Buyer saw Shipped only after a separate simulated native shipment. Astra removed the disposable containers, network and fresh volume. The retained Store returned HTTP 200 after cleanup. |

The merged candidate's [Foundation workflow](https://github.com/XVDev21/merqloom-dev/actions/runs/47499388004) and [Compose workflow](https://github.com/XVDev21/merqloom-dev/actions/runs/47499387900) provide the hosted release checks.

## Requirements and evidence

| Requirement | Acceptance evidence |
| --- | --- |
| Public Studio entry and truthful claims | Astra opened the running Studio in Chromium and verified its Store links and visible no-charge/no-delivery disclosure. The [claims register](../conversion/CLAIMS_REGISTER.md) ties the recorded tray and merchant example to a real simulated order. |
| Catalog to checkout | [Catalog verification](DAY_05_2026-11-27.md) covers search, collections, variants and shareable URLs. The [demo](MQ-302.md) exercises the Natural tray and pouch with native prices, quantities, simulated shipping and tax. |
| Direct inventory and fulfillment | [M1 acceptance](M1_ACCEPTANCE.md) verifies native Admin fulfillment, simulated shipment, inventory movement and duplicate-action protection. The repeatable guest journey buys the tray with JavaScript disabled for PHP 460. |
| Supplier inventory and durable dispatch | [Import and freshness](MQ-202.md) and [dispatch verification](MQ-203B-DISPATCH.md) cover idempotency, expiry, bounded retries, restart and duplicate delivery. In the rehearsal two scans produce one accepted mock request and one native fulfillment. |
| Authorized merchant operations | [MQ-204](MQ-204.md) covers the configured owner's read/import/retry permissions and recovery. The merchant imports stock and opens the same native order the buyer sees. Native Admin owns order management. |
| Buyer experience | [MQ-205](MQ-205-BUYER-WALKTHROUGH.md) covers sign-in, lost-response recovery and order status. [MQ-301](MQ-301.md) records keyboard, reduced-motion, responsive and mobile lab checks. [Buyer recovery](MQ-301-BUYER-RECOVERY.md) verifies the fresh cart and accessible 404 corrections. |
| Reproduction, CI and release | [Operator instructions](MQ-302-DEMO-OPERATOR.md) and [two rehearsals](MQ-302.md) use isolated data. [Reviewed PR #45](https://github.com/XVDev21/merqloom-dev/pull/45) passed four checks. Foundation logged 38 standard and seven routing tests passing. |

## Demo paths

Start the ordinary local review stack from the repository root with `make start` and open `http://localhost:18000`. Studio leads to the Store. The default Store supports direct guest checkout and shows the pouch as browse-only. For write-producing demonstrations use the [disposable operator guide](MQ-302-DEMO-OPERATOR.md), including its isolated browser, fresh volumes and private scratch folder.

**Copy-ready introduction.** Merqloom connects a shopper's order to merchant operations. The guest buys a tray from direct inventory. A signed-in shopper buys a pouch after the merchant imports fresh supplier stock. The merchant and shopper follow the same native order. The merchant sees the mock supplier accept the request. The buyer sees Preparing once Medusa records an active fulfillment. A separate simulated shipment changes the buyer's status to shipped. The demo makes no charges or deliveries.

## Release boundaries

The evidence supports a local demonstration. Supplier purchasing needs the explicit disposable runtime. Dispatch scans and the final simulated shipment are operator-triggered. Direct manual fulfillment is evidenced in the M1 and MQ-205 records. Accessibility coverage is limited to the tested flows and viewports. The product-page 404 workaround adds one lookup and retains a narrow race during concurrent catalog changes.

Public ingress privacy for native carts, missing fulfillment-link and asynchronous-worker recovery, staged load and rate budgets, backups, and deployment review remain open. Real payments, contracted suppliers and live shipments require separate decisions. The next product milestone is assisted merchant activation on one isolated deployment. [Post-MVP roadmap](../roadmap/POST_MVP.md)
