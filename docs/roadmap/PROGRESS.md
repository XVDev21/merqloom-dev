# Progress

November 22, Manila. Day 1 preflight and architecture complete. Day 2 official scaffold, two app packages, synthetic PHP catalog, isolated infrastructure and design tokens implemented. Day 3 checks and publication are recorded in docs/verification. Astra owns M0 acceptance and the first Sol handoff.

November 26–29 · Studio and product discovery are accepted. Terra implements the remaining cart, simulated checkout and manual direct fulfillment tasks as Sol releases them. Sol reviews M1.
November 30–December 3 · Supplier import, reconciliation, retry-safe processing and Admin extension culminate in the M2 two-order regression.
December 4–7 · Accessibility, security, reproducibility, release candidate demonstration and final evidence-based M3 decision.

The calendar is a target. Only verified, reviewed and pushed changes advance a gate.

**Current release · UX-003 demo catalog and motion.** The owner requested a larger demo assortment and a focused motion pass before the full redesign. Sol releases [UX-003 to Terra](../handoffs/TERRA_UX-003_DEMO_CATALOG_AND_MOTION.md) on publication on `main`. The scope includes four opt-in demo products, original images, a Desk Tray 3D proof and selected Studio and Store motion. The [broader design proposal](https://github.com/XVDev21/merqloom-dev/pull/27) awaits separate review.

Astra accepted M0 on main at `9ed5bd57a4901bd2ebd8cdf3c3c83770e700362d`. [CI](https://github.com/XVDev21/merqloom-dev/actions/runs/45011973691) passed. The handoff documentation commit releases MQ-101. Sol begins on feat/MQ-101-studio and opens the first implementation PR for Astra. M1 target November 29.

## MQ-101 · Studio review

November 22, Manila. Sol implemented Studio at `/`, its development disclosure, the direct and fictional-supplier comparison, and the public roadmap at `/roadmap`. Visitors can enter the native API-backed demo Store. Checkout and fulfillment milestones retain their separate gates. [Claims register](../conversion/CLAIMS_REGISTER.md) · [Verification and screenshots](../verification/MQ-101.md).

Implementation is in review. Git publication is on `feat/MQ-101-studio` against the released handoff. The [GitHub review record](https://github.com/XVDev21/merqloom-dev/pulls?q=is%3Apr+head%3Afeat%2FMQ-101-studio) records the exact review head and hosted checks. Astra owns the Studio design and claim review before subsequent implementation advances.

## Astra decision · November 22

Astra accepted MQ-101 and merged [PR #1](https://github.com/XVDev21/merqloom-dev/pull/1) at 197e631. MQ-102 is READY. [Implementation handoff](../handoffs/SOL_MQ-102_CATALOG.md). MQ-103 and M1 acceptance remain pending.

## MQ-102 · Store catalog review

November 22, Manila. Sol implemented native catalog search and collection filtering, shareable product and finish URLs, Philippine demo pricing and stock, and recoverable Store states. The additive fixture upgrade added one collection and one tray finish. Clean and upgraded disposable databases were verified. Checkout remains the MQ-103 gate. [Day 5 report](../verification/DAY_05_2026-11-27.md)

Astra completed review and verified the finish-image correction at dfc3144c7d139e103e479ca207d9507ffe9cb594. Acceptance takes effect when [PR #3](https://github.com/XVDev21/merqloom-dev/pull/3) merges after successful hosted checks. The next task is MQ-103, cart and simulated checkout. M1 remains open until the direct order and manual fulfillment pass review.

## Sol and Terra governance · November 23

Astra closed MQ-102 through [PR #3](https://github.com/XVDev21/merqloom-dev/pull/3), which merged at `89e7d3bac18b5d9598d5e49cd72e8412f3738bc6` and passed [Foundation on main](https://github.com/XVDev21/merqloom-dev/actions/runs/45040090750). Sol takes over architecture, task release, review, acceptance and authorized merges. Terra takes over implementation on released task branches. Astra's recorded decisions and the accepted implementation evidence remain the basis for future work.

MQ-103 is the next implementation task. Sol releases it with its checkout and verification contract on main. MQ-104 and the MQ-105 M1 gate follow MQ-103 acceptance.

## MQ-103 release · November 23

[Governance PR #4](https://github.com/XVDev21/merqloom-dev/pull/4) merged at `be5449e0247becdf982c1d9511c30f4024784c67` after the [Foundation PR run](https://github.com/XVDev21/merqloom-dev/actions/runs/45041552109) and [branch run](https://github.com/XVDev21/merqloom-dev/actions/runs/45041537491) passed. Sol releases MQ-103 to Terra through the [checkout implementation and verification plan](../handoffs/TERRA_MQ-103_CHECKOUT.md). Terra will verify the live main tip containing this handoff and create `feat/MQ-103-cart-checkout` in a separate worktree. MQ-103 implementation remains READY.

## MQ-103 · Cart and simulated checkout review

November 23, Manila. Terra implemented the released native cart and simulated checkout from base `e2948e716f741d1b6b6ca5fbb57f8d059edc146e`. The shopper can add available direct-stock tray finishes, change quantities, review native totals and create a Medusa demo order. Payment and shipping are simulated; the supplier pouch remains browse-only. The [Day 6 evidence](../verification/DAY_06_2026-11-28.md) records the disposable environment, recovery and duplicate-submission checks, browser review and open PR. Status: IN_REVIEW. Sol owns acceptance. Manual fulfillment and M1 remain open.

## Sol decision · November 26

Sol accepted MQ-103 at the reviewed head `60bc4801cfcb90595e6acb21ca75d8eac55c54cb` and merged [PR #6](https://github.com/XVDev21/merqloom-dev/pull/6) at `8d065fd8a25be20c64372c5cd85b1fbff302d65b`. The three review findings are closed. See [Day 6 acceptance](../verification/DAY_06_2026-11-28.md#sol-acceptance--november-26) for the verification and remaining limits. MQ-104 direct inventory and manual fulfillment is next and awaits its own handoff. M1 remains open.

## MQ-104 release · November 26

Sol releases [MQ-104 to Terra](../handoffs/TERRA_MQ-104_DIRECT_FULFILLMENT.md) from the accepted MQ-103 baseline. The task is READY. The handoff covers the native direct-stock order, inventory observation, Admin fulfillment, simulated shipment and regression evidence. MQ-105 remains pending Sol's M1 review. Infrastructure work remains a separate directive.

## MQ-104 · Direct fulfillment review

November 26, Manila. Terra traced a fictional direct-stock tray order through native Medusa Admin fulfillment and a simulated shipment, and added disposable lifecycle regression coverage. [Day 7 evidence](../verification/DAY_07_2026-11-29.md) records the stock transitions, replay checks and operator screenshots. Status: IN_REVIEW. Sol owns MQ-104 review and the separate MQ-105 M1 decision.

## MQ-104 acceptance · November 26

Sol accepted MQ-104 on `88366fc012c09cca5ca3a40d631a4ff0fcb414a9` and merged [PR #9](https://github.com/XVDev21/merqloom-dev/pull/9) at `92051bff02628444d0c36069f281fa59e3cf343e`. The [Day 7 acceptance record](../verification/DAY_07_2026-11-29.md#sol-acceptance--november-26) covers the shipped demo order, stock transitions and repeat-action evidence. MQ-105 remains the next Sol review. M1 and M2 release remain pending.

## MQ-106 infrastructure release · November 26

Sol releases [full-stack Compose development](../handoffs/TERRA_MQ-106_FULL_STACK_COMPOSE.md) to Terra for a single implementation PR. The task covers the four-service local stack, existing data-volume preservation, in-container hot reload, portable runtime images, Makefile commands and CI smoke. MQ-105 remains the separate direct-flow acceptance decision. Cloud rollout remains future work.

Terra implemented the four-service workflow and recorded [disposable verification](../verification/MQ-106.md), including startup, retention, hot reload, checkout, fulfillment and runtime-image checks. MQ-106 is IN_REVIEW for Sol; the Docker Desktop four-service start flow and hosted CI are tracked separately in the evidence. MQ-105 remains Sol's independent decision.

## MQ-106 acceptance · November 27

Sol accepted [PR #12](https://github.com/XVDev21/merqloom-dev/pull/12) at reviewed head `affa929ea837f36e0383f0a063dac6205d840cd2` and merged it at `5cbce5228458dc37aa30a4b22b1fad4c07e04f3d`. The retained Docker Desktop project now runs all four services with its original PostgreSQL and Redis containers and volumes. The [acceptance and rollout record](../verification/MQ-106.md#sol-acceptance-and-retained-desktop-rollout--november-27) documents the checked ports, data preservation, passing hosted jobs and remaining limits. MQ-105 remains the next M1 decision.

## MQ-105 acceptance review release · November 27

Sol releases [the M1 acceptance preparation](../handoffs/TERRA_MQ-105_M1_ACCEPTANCE.md) to Terra. The task covers the direct-flow walkthrough, current-baseline regression evidence, and narrow corrections for confirmed gate blockers. MQ-101 through MQ-104 and MQ-106 remain accepted. Sol retains the M1 decision and subsequent supplier release.

## MQ-105 · M1 evidence review

November 27, Manila. Terra traced one fictional direct-stock order from Studio and Store through simulated checkout, native Admin fulfillment and simulated shipment on a disposable stack. [M1 evidence](../verification/M1_ACCEPTANCE.md) records the matching totals, stock transitions, replay checks, scoped public-copy correction and remaining limits. Status: IN_REVIEW. Sol owns the independent review, M1 decision and merge; supplier work remains a separate release.

## MQ-105 · M1 acceptance · November 28

Sol accepts MQ-105 and closes the M1 gate on merge of [PR #15](https://github.com/XVDev21/merqloom-dev/pull/15). The [acceptance record](../verification/M1_ACCEPTANCE.md#sol-acceptance--november-28) records the independent review, the simulated PHP 460 order, direct-stock fulfillment, inventory and retry evidence, and the limits carried forward. MQ-201, supplier schema and adapter, is the next planned task and awaits its own handoff.

## MQ-201 release · November 28

Sol releases [MQ-201 to Terra](../handoffs/TERRA_MQ-201_SUPPLIER_SCHEMA_ADAPTER.md) from the accepted M1 baseline and records it as READY. The implementation covers the supplier module, unique SKU mapping, native variant association and deterministic offline adapter. The [engineering tracker](TASKS.md#engineering-improvements) assigns MQ-301 baselines and MQ-401 predeployment acceptance. ENG-001 remains a separate global skill assessment. The December 7 MVP target remains in the daily roadmap.

## MQ-201 · Supplier schema and adapter review

November 28, Manila. Terra implemented the supplier identity and unique SKU mapping, native variant link and offline mock adapter. [Verification](../verification/MQ-201.md) records fresh and upgrade migrations, concurrent uniqueness, link compensation, adapter and M1 checks. Status: IN_REVIEW. Sol owns review and merge. Supplier import, freshness, checkout, durable processing and Admin remain later tasks.

## MQ-201 acceptance · November 28

Sol accepts the supplier schema and offline adapter on merge of [PR #18](https://github.com/XVDev21/merqloom-dev/pull/18). The independent review found and corrected sparse-list validation in the mock adapter. The [acceptance record](../verification/MQ-201.md#sol-acceptance--november-28) includes the reproducing and passing cases. MQ-202 is the next planned task and awaits its handoff.

## MQ-202 release · November 28

Sol releases [MQ-202 to Terra](../handoffs/TERRA_MQ-202_SUPPLIER_IMPORT_FRESHNESS.md) from accepted MQ-201 and marks it READY. The contract covers bounded authenticated CSV import, stable mapping and audit, native supplier-location stock and fail-closed freshness. The existing Store preview stays browse-only while MQ-203 awaits a separate release for gated supplier checkout and durable processing. The December 7 demo target remains in the daily roadmap.

## MQ-202 · Supplier import and freshness review

November 28, Manila. Terra implemented bounded authenticated import, durable import identity and audit, isolated native supplier stock, compensating recovery and a fail-closed freshness decision. [Verification](../verification/MQ-202.md) records disposable migration, stock, authorization and regression evidence. Status: IN_REVIEW on [PR #20](https://github.com/XVDev21/merqloom-dev/pull/20). Sol owns review and merge; supplier checkout and durable fulfillment remain MQ-203.

## MQ-202 acceptance · November 28

Sol accepts supplier import and freshness on merge of [PR #20](https://github.com/XVDev21/merqloom-dev/pull/20). The independent review reproduced and fixed an unsupported supplier SKU being able to claim the preview variant. The [acceptance record](../verification/MQ-202.md#sol-acceptance--november-28) documents the failure, the no-write rejection after the fix and the succeeding valid import. MQ-203 remains planned and awaits its handoff.

## UX-001 release · November 28

The owner prioritizes the public frontend. Sol releases [UX-001 to Terra](../handoffs/TERRA_UX-001_PUBLIC_COPY_AND_ROUTING.md) on publication of this handoff on `main`. UX-001 covers public copy and the roadmap redirect while preserving the accepted demo. MQ-203 is on hold until the owner resumes supplier work. UX-002 remains a separate release for the visual redesign and brand assets.

## UX-001 · Public copy and routing review

November 28, Manila. Terra revised Studio and Store copy around the working fictional demo, retired the public roadmap route with a permanent redirect, and preserved the simulated checkout and merchant fulfillment boundaries. The [verification record](../verification/UX-001.md) covers the no-JavaScript rendering correction, browser journeys and disposable checks. Status: IN_REVIEW on [PR #22](https://github.com/XVDev21/merqloom-dev/pull/22). Sol owns review and merge; MQ-203 remains on hold and UX-002 is separate.

## UX-001 acceptance and UX-002 release · November 29

Sol accepted and merged [UX-001](https://github.com/XVDev21/merqloom-dev/pull/22) and verified the updated Store on port 18000. The [acceptance record](../verification/UX-001.md#sol-acceptance-and-rollout) links the passing post-merge checks and records the retained local data check.

The owner approved [Direction B · Product-led Commerce](../design/UX-002_PRODUCT_LED_COMMERCE.md). Sol releases [UX-002 slice 1 to Terra](../handoffs/TERRA_UX-002_PRODUCT_LED_COMMERCE.md) on publication on `main`. Studio, brand and shared foundations go through visual and functional review before Store adoption. Both agents use the same checkout. MQ-203 remains on hold.

## UX-002 Studio slice · November 29

Terra implemented the Studio, approved brand assets and shared visual foundations for independent rendered review on [PR #24](https://github.com/XVDev21/merqloom-dev/pull/24). The [verification record](../verification/UX-002-STUDIO.md) contains production screenshots, recorded-order provenance, browser checks, mobile lab measurements and design-inspector exceptions. Status: IN_REVIEW; Sol owns acceptance and the next slice. Store adoption and MQ-203 remain on hold.

## UX-002 Studio acceptance and Browse and select release · November 29

The owner accepted the Studio foundation and finish loader. Sol merged [PR #24](https://github.com/XVDev21/merqloom-dev/pull/24) after the exact-head local and hosted checks in the [acceptance record](../verification/UX-002-STUDIO.md#sol-acceptance-and-merge). The shared checkout was fast-forwarded to the verified merge.

The owner approved moving to the next design task. Sol releases [Browse and select to Terra](../handoffs/TERRA_UX-002_BROWSE_AND_SELECT.md) upon publication on `main`. The deliverable connects the refined Studio, catalog and product pages in one desktop and phone review. The checkout design and MQ-203 remain on hold.

## UX-002 Browse and select · November 29

Terra prepared the connected Studio, catalog and product walkthrough for independent rendered review on [PR #26](https://github.com/XVDev21/merqloom-dev/pull/26). The [verification record](../verification/UX-002-BROWSE.md) contains the desktop and phone comparison, interaction checks, mobile lab and limits. Status: IN_REVIEW; Sol owns review and merge. Cart, checkout, confirmation and MQ-203 remain separate.

## UX-003 demo catalog and motion · November 30

Terra prepared four opt-in workspace products, a bounded Studio and Store motion pass and an isolated Desk Tray 3D study for independent rendered review. The [verification record](../verification/UX-003.md) includes disposable fixture, browser, media and mobile lab evidence. Status: IN_REVIEW on [PR #29](https://github.com/XVDev21/merqloom-dev/pull/29); Sol owns review, merge, retained-demo rollout and any live 3D dependency decision. The broader redesign and MQ-203 remain on hold.

## December 1 · Merchant pilot approval and MQ-203a release

The owner approved one configured merchant per deployment, assisted activation, separate Platform, Console, Storefront and Account experiences, and the revised M2 sequence. Astra owns decisions and acceptance. Sol owns implementation. Terra is available for bounded assignments. The [decision and rendered concepts](../design/merchant-pilot/PRODUCT_DIRECTION.md) and [MQ-203a handoff](../handoffs/SOL_MQ-203A_SUPPLIER_ROUTING.md) are the release record. The pre-release main was b7efc53. UX-002 Browse, UX-003 and UX-005 were reconciled against merges #26, #29 and #31. The owner approved retiring superseded draft #27 while retaining its history. MQ-203b, MQ-204 and MQ-205 await their gates.

Sol submitted MQ-203a for Astra’s review from merged handoff `0973510`. The [isolated native proof](../verification/MQ-203A.md) verified separate supplier reservations, replay, and last-unit contention. It also reproduced a late import race after checkout validation. Supplier checkout and dispatch remain gated while Astra reviews the [topology and recovery decision](../decisions/ADR-007-supplier-routing-proof.md).

## December 1 · MQ-203a acceptance

Astra accepted the disposable reservation proof and the fixture isolation correction on [PR #33](https://github.com/XVDev21/merqloom-dev/pull/33). The supplier remains browse-only. Sol owns the follow-up concurrency proof under the [acceptance record](../verification/MQ-203A.md#astra-acceptance--december-1). Durable dispatch, merchant operations and full M2 acceptance remain pending.

### MQ-203a · Completion recovery follow-up

Sol reproduced the late-import race and false success when a second worker replays a linked order with payment pending. The [proof-only replay guard and regression](../verification/MQ-203A.md#follow-up--interrupted-checkout-and-late-import) are in review. The [shared completion and recovery boundary](../decisions/ADR-007-supplier-routing-proof.md#completion-boundary-decision) remains a release decision before supplier purchases and dispatch.

### MQ-203a · Durable coordination proof

Astra accepted the interruption guard on [PR #34](https://github.com/XVDev21/merqloom-dev/pull/34). Sol submitted the [disposable coordination proof](../verification/MQ-203A-COORDINATION.md) for review. It covers customer ownership, simultaneous checkout and imports, reconciliation, and native cancellation of uncertain linked orders. MQ-203b storefront purchasing and dispatch stay gated.

### MQ-203b · Durable mock dispatch proof

Astra accepted [PR #35](https://github.com/XVDev21/merqloom-dev/pull/35) at `e0149c1` and released the bounded [disposable dispatch proof](../verification/MQ-203B-DISPATCH.md). The slice covers native supplier allocation, a durable mock request, worker restart, and missed or duplicate delivery. Storefront purchasing, pilot dispatch and asynchronous recovery await separate acceptance.

### MQ-203b acceptance and proposed MQ-204

Astra accepted [PR #36](https://github.com/XVDev21/merqloom-dev/pull/36) at merge `9054aaca95ebc5e24cf8b9ef4d1b7bd7542581d6`. Foundation and Compose passed on the reviewed head `c969862`. The disposable proof includes allocated receipt replay after observation expiry and bounded reconciliation past a blocked batch. Storefront purchasing, pilot dispatch, missing-link recovery and asynchronous-worker recovery remain gated. [Foundation](https://github.com/XVDev21/merqloom-dev/actions/runs/46989117819) · [Compose](https://github.com/XVDev21/merqloom-dev/actions/runs/46989117664)

Sol proposed the [MQ-204 merchant authorization handoff](../handoffs/SOL_MQ-204_AUTHORIZED_SUPPLIER_OPERATIONS.md) for Astra’s review. It defines the single-store owner binding, scoped supplier views, separately authorized import and retry, private exception details and acceptance tests. MQ-204 remains PLANNED.

### MQ-204 release · December 3

Astra released the [MQ-204 handoff](../handoffs/SOL_MQ-204_AUTHORIZED_SUPPLIER_OPERATIONS.md) from main `0b2afb4`. The first checkpoint covers ownership and the actor matrix for existing import routes. The disposable HTTP regression reproduced an unbound Admin import returning 200 before the policy, then confirmed a 403 with no import write after it. The import workflow and authenticated HTTP checks passed on unpublished disposable services.

Sol submitted the Suppliers Admin route, scoped status and disposable merchant retry for Astra’s review. The [verification record](../verification/MQ-204.md) covers the actor matrix, retry audit and rendered states. Supplier purchasing, pilot dispatch, missing-link recovery and asynchronous-worker recovery remain separate gates.

### MQ-204 acceptance and MQ-205 verification · December 3

Astra accepted `fb3add7` and merged [PR #38](https://github.com/XVDev21/merqloom-dev/pull/38) at `82c7c5c1e05fea801f4272ae63c67222ec0bb676`. Sol verified [MQ-205](../verification/MQ-205.md) on unpublished disposable services from that commit. A merchant imported inventory through Admin and inspected the mock outcome for the same supplier API order. The direct buyer checkout and native shipment also passed. M2 remains pending for the supplier buyer journey and authorized private order detail. Pilot dispatch, missing fulfillment-link recovery and asynchronous-worker recovery stay gated.

### MQ-205 buyer order boundary · December 4

Astra accepted [PR #39](https://github.com/XVDev21/merqloom-dev/pull/39) as evidence at `a7e6581` and released the first buyer remediation. The [review contract](../verification/MQ-205-BUYER-BOUNDARY.md) covers ownership and sales-channel scope for native order reads, a minimal status projection, neutral transfer denials, and the existing same-browser direct receipt. Native completion still requires a privacy boundary before pilot release. The rendered supplier buyer journey and M2 acceptance remain pending.

### MQ-205 native completion boundary · December 4

Astra accepted [PR #40](https://github.com/XVDev21/merqloom-dev/pull/40) at `1c1c010` and released the [signed completion slice](../verification/MQ-205-COMPLETION.md). It adds server authorization and a fixed receipt projection to direct native completion, with the existing Medusa transaction and browser session for recovery. Astra reviews the proof and paired-service rollout before acceptance. The rendered supplier buyer journey, M2 acceptance and pilot release remain pending.

### MQ-205 rendered supplier walkthrough · December 4

Astra accepted [PR #41](https://github.com/XVDev21/merqloom-dev/pull/41) at `6c525aa` and released disposable buyer checkout. The [rendered walkthrough](../verification/MQ-205-BUYER-WALKTHROUGH.md) follows one native order through merchant import, buyer sign-in and checkout, interrupted response recovery, revisited status and the same authorized merchant outcome. Default supplier purchase, pilot activation and M2 remain gated.

### MQ-205 acceptance and MQ-301 release · December 5

Astra accepted MQ-205 and M2 for disposable simulated commerce on [PR #42](https://github.com/XVDev21/merqloom-dev/pull/42), merged at `ee95351cb1712f2691661290af32af24e05781c3`. Foundation and Compose passed on the reviewed head `213fb404ac0713e0fa0bc25fa5bd25307b14120b`. Pilot activation, live supplier purchase and dispatch, missing fulfillment-link recovery and asynchronous-worker recovery remain gated. [Walkthrough](../verification/MQ-205-BUYER-WALKTHROUGH.md) · [Foundation](https://github.com/XVDev21/merqloom-dev/actions/runs/47351999633) · [Compose](https://github.com/XVDev21/merqloom-dev/actions/runs/47351999637)

Astra released MQ-301 from this main revision. Sol used unpublished disposable production services to measure mobile rendering and checkout work and assess the public routes. The [MQ-301 review](../verification/MQ-301.md) records the measured baselines, two buyer navigation defects and the MQ-401 predeployment gates. MQ-302 awaits Astra’s decision.

### MQ-301 baseline acceptance and buyer recovery · December 5

Astra accepted [PR #43](https://github.com/XVDev21/merqloom-dev/pull/43) at `328c2fb1b02adb6799a48930c6e657651496c555` and required both buyer recovery defects to be corrected before M3. Sol submitted a focused correction for fresh checkout entry and a readable missing-product response without JavaScript. The [recovery report](../verification/MQ-301-BUYER-RECOVERY.md) records failing and passing production checks, browser behavior and the additional product lookup. Astra owns acceptance and the MQ-302 release.

### MQ-301 acceptance and MQ-302 rehearsal · December 5

Astra accepted MQ-301 for the demo and merged [PR #44](https://github.com/XVDev21/merqloom-dev/pull/44) at `2c4a41c5a23194f2d65924861af214f942953f3c`. Foundation and Compose passed on the reviewed head `3b5d646f997ec903d06dfb182b2f64f9ec7d2c4c`. [Foundation](https://github.com/XVDev21/merqloom-dev/actions/runs/47449886620) · [Compose](https://github.com/XVDev21/merqloom-dev/actions/runs/47449886629)

Astra released MQ-302 from this main. Sol rehearsed the [operator walkthrough](../verification/MQ-302-DEMO-OPERATOR.md) on clean unpublished data and submitted the [redacted portfolio record](../verification/MQ-302.md) for review. MQ-303, public deployment and pilot activation await their separate acceptance decisions.

## December 5 · December 7 demo checkpoint

Astra accepted MQ-302 on [PR #45](https://github.com/XVDev21/merqloom-dev/pull/45) and ran the written operator procedure on merged candidate `f92a3d2` using a fresh disposable volume. Both orders, both retries, the single mock attempt and the separate simulated shipment passed. MQ-303 accepts M3 for the original simulated MVP. Public deployment remains subject to MQ-401. [Final acceptance and evidence](../verification/MVP_ACCEPTANCE_2026-12-07.md)

### Platform editorial redesign and theme control

Astra Front Designer revised the public landing page, added merchant use cases and a recorded order study, and replaced the shared appearance selector. See the [desktop and phone review](../verification/platform-editorial/README.md). Scope covers public presentation and theme controls.

### Platform stories, brand mark and section navigation

Extended the merchant landing page with an illustrated workflow, shop perspectives and a footer for assisted activation. Added motion-aware anchor navigation and a matching woven mark. [Design review and captures](../verification/platform-stories/README.md).

### Platform perspectives and shop guide

The landing page now uses one continuous background, keyboard-accessible paginated team reviews, and an FAQ linked to four merchant and buyer help chapters. [Review and browser evidence](../verification/shop-guide/README.md).

### Store merchandising and order spacing

Realigned the Store catalog, product styling and transaction surfaces with the Platform palette. Updated the landing examples to paginated chat bubbles with named composites. [Store design verification](../verification/store-merchandising/README.md).

### Assisted merchant activation · December 12

Sol submitted the waiting, private shop-name setup and first workspace for Astra's review. A separately invited native Admin owner signed in from the workspace handoff and opened a real product in the disposable deployment. The [verification record](../verification/MERCHANT-ACTIVATION.md) covers restart persistence, failure and retry, revoked access, the native provider-discovery correction and desktop and phone captures. [Operator contract](../architecture/MERCHANT_ACTIVATION.md)

### Assisted merchant activation accepted

Astra accepted [PR #54](https://github.com/XVDev21/merqloom-dev/pull/54) at `ea5ca70`, merged as `152e6e2`. The owner saved and resumed a private workspace name, signed in independently to native Admin and opened the Desk Tray. The corrected workspace uses the shared sage palette and labels the assigned native store. [Production and browser evidence](../verification/MERCHANT-ACTIVATION.md). Hosted verification on the accepted head passed in [Foundation](https://github.com/XVDev21/merqloom-dev/actions/runs/48990675421) and [Compose](https://github.com/XVDev21/merqloom-dev/actions/runs/48990675576). The corresponding push runs passed. Acceptance covers the disposable deployment. Applying its migration to the retained preview is a separate rollout.

### Buyer account and localhost cart recovery

The public Store now accepts a same-origin cart submission from localhost and ends at the buyer's browser cart. Auth0 settings are private and optional. The public preview shows an unavailable state until configured. [Setup and verification](../architecture/BUYER_AUTH0.md)

### Commercial planning · 17 December 2026

Xyrel approved C0 with the Philippines as the first market, default USD for commercial amounts and future international extension. Astra recorded [the dependency plan and decisions](COMMERCIAL_PILOT.md), [commercial architecture](../decisions/ADR-008-commercial-pilot.md) and [the Sol audit and Claude qualification](../verification/C0-READINESS.md). The accepted PHP demonstrations remain separate. Owner review stays on the existing preview until a controlled rollout. C1 is planned.

## 18 December 2026 · C1 development

C0 merged in #58 at f5e3c93. Xyrel authorized development with Claude on standby. Astra opened [Entry v1](../handoffs/C1-ENTRY.md) for Sol review. Provisioning follows contract acceptance. No preview or provider changes.

## 19 December 2026 · Continuity and review

Xyrel authorized Opus and Sonnet onboarding and [cross-platform succession](../governance/SESSION_RECOVERY.md). Astra verified both named sessions could load the local skills. Opus independently reviewed the transfer proof. Sonnet identified the missing cart conflict state. The initial review held PR #64 at 2803133. Existing acceptance through #63 stands. No live enablement or retained migration.

## 19 December 2026 · Opus handback

Sonnet completed the scoped backend qualification. Acting lead Opus reviewed the corrections on #64 and the subsequent conflict contract (#66), owner decisions (#67), private conflict signal (#68), entry panel (#69) and ownership consumer (#70). Xyrel approved each merge. Astra resumed at 8e55079 after checking the [handoff and remaining gates](../governance/ACTIVE_WORK.md). No live activation. C1 remains open.

Astra ran the entry panel render test and checked script syntax and the merged diff. All six PRs had four successful checks each. The #70 merge passed [Foundation](https://github.com/XVDev21/merqloom-dev/actions/runs/50448636706) and [Compose](https://github.com/XVDev21/merqloom-dev/actions/runs/50448636735). See [S2c verification](../verification/C1-S2C.md) for the separate disposable evidence and limits.

## 20 December 2026 · C1 privacy, verification and roles

Xyrel approved the C1-P2 roles:
- Astra orchestrates, reviews and accepts.
- Opus is the primary backend engineer and the conditional successor.
- Sonnet is the primary frontend and browser engineer.
- Sol is reserve.

Xyrel then decided that C1 detects unresolved transfers and reports only, in disposable test databases only, and that a designated native Admin operator handles revoked and conflicting ownership.

Astra merged #71–#77 at 8382419 with Xyrel's approval:
- Sol's receipt fence (#72) and Sonnet's privacy browser journeys (#73)
- Opus's one-command transfer matrix runner (#74) and read-only transfer audit (#76)
- Sonnet's in-flight (#75) and quiet (#77) expiry journeys

Opus and Sonnet cross-reviewed each other's heads, and corrections were applied before merge. Each reviewed head had four successful hosted checks. Post-merge Foundation and Compose on 8382419 succeeded.

The disposable evidence for each slice is linked from [active work](../governance/ACTIVE_WORK.md). Hosted CI does not run those suites.

C1 remains open. Production activation of the binding, commercial USD at the storefront, pilot visibility of unresolved transfers, and combined hosted verification remain. C2 preparation was read-only. No live activation.

## 20 December 2026 · C1 verification and merchant readiness

Astra merged the approved PRs after independent review and four successful hosted checks on each submitted head.

| PR | Reviewed head | Merge | Scope |
| --- | --- | --- | --- |
| #78 | 965e5f4 | 910d16d | Engineering roles and owner decisions |
| #79 | 1d6b96d | 58423eb | Disposable PH USD account mode |
| #80 | 7c30f61 | bf852c3 | Catalog, cart and signed-in account rehearsal |
| #81 | 2ae13ae | f635c78 | [SetupView v1 contract](../handoffs/C2-SETUP.md), authored by Astra and reviewed by Opus and Sonnet |
| #82 | 257f7f8 | d2b77b9 | [Backend evidence](../verification/C1-INTEGRATED-BACKEND.md) |
| #83 | f69039a | dab09fc | [Browser evidence](../verification/C1-INTEGRATED-BROWSER.md) |

Opus recorded 26 transfer scenarios and 28 audit checks passing. Sonnet recorded 50 browser steps including setup steps and restart helpers. The PHP ownership and commercial USD journeys used separate disposable stacks. Neither exercise used live sign-in. The combined results support [isolated merchant readiness](../governance/ACTIVE_WORK.md#c2-readiness-release), with no commercial sign-off.

Foundation and Compose passed on each of the six merge commits above, 12 post-merge jobs in total. The C2 implementation branches start at the final merge.

## 21 December 2026 · Merchant workspace

Xyrel approved both merge groups. Astra checked the reviewed revisions, four hosted checks per PR and the merge parents. The integration extends the existing applicant session. The public Store remains unchanged.

| PR | Reviewed head | Merge | Scope |
| --- | --- | --- | --- |
| #84 | d69621c | 9f72695 | Readiness contract clarification |
| #86 | 0ca93c0 | 7b18daa | [Private Medusa read model](../verification/C2-SETUP-API.md) |
| #85 | b375ea1 | b5ddec3 | [Checklist and decoder](../verification/C2-SETUP-UI.md) |
| #87 | 648574f | 713b080 | Authenticated onboarding |
| #88 | df2c8f7 | de608bd | [Combined API proof](../verification/C2-INTEGRATED-API.md) |
| #89 | b590a0c | 3c4cb04 | [Browser proof](../verification/C2-INTEGRATED-BROWSER.md) |

Run 7 passed 24 unit checks, the combined API suite (guard, enabled 9/9, disabled 1/1 and revoked 1/1) and eight browser phases, including sign-out during a setup outage, name-edit conflicts, revocation and 320 px reflow. Long words can break at 200% text. Hosted checks do not run the combined proof. C2 remains open for private presentation and subsequent publication decisions.

## 21 December · Private presentation accepted and product guidance assigned

Xyrel authorized #92, #91 and #93. Main `5011d0a` passed Foundation and Compose. Disposable run 14 passed [17 API cases](../verification/C2-PRESENTATION-API.md), [eight onboarding and sixteen presentation browser phases](../verification/C2-PRESENTATION-BROWSER.md). Astra ran 47 focused checks. No live activation. Xyrel selected operator-assisted products and preview of eligible published products only. [P1](../handoffs/C2-PRODUCT.md) starts with contract review. Restricted merchant editing and draft product previews remain future work.

## 21 December · Operator-assisted products and hardening review

With Xyrel’s approval, Opus coordinated the P1 merges during Astra’s absence. #95 added the guide, #97 integrated it after taking #95, and #96 added the boundary suite. Both main workflows passed at `1b3cf60`. Run 7 passed 46 browser phases. The merchant sees a selectable request. Nothing is sent automatically.

Opus’s disposable hardening run H2 used runner `3b6b822`, main `1b3cf60` and UI `69bec41`. The team recorded 8 onboarding, 16 presentation and 23 product phases passing, including a Philippine delivery option priced only in PHP. The native sequence distinguishes absent delivery, missing USD pricing and qualifying USD delivery. The H1 retail check returned HTTP 200 with the product title on all 15 published reads. After the operator returned the product to draft, all five readers received a private HTTP 404 without the title. H2 repeated the check successfully. That evidence does not establish why the earlier Playwright request returned 200 without the product title.

Astra checked the candidate diffs and syntax, verified that only evidence changed after H2, and reviewed phone and desktop captures. The wide preview still has a blank image placeholder. Chromium did not exercise the CSS fallback for browsers without `:has()`. #98 and #99 were submitted for merge review. No live rollout or change to title handling.

## 23 December · Publication and restore merged

The shared checkout and its private records were lost on 23 December. Astra recovered the exact C2-PUB integration commit `1b640d0` and pushed it as #104. Opus rebuilt the merge of all three lanes in a fresh clone, confirmed every lane file was byte-identical to its tested input, and reran the combined disposable proof. Run `ab1e39a29d27d0f9` passed the HTTP, presentation, products and publication API suites and 62 browser phases with verified cleanup. Xyrel approved the merges.

| PR | Reviewed head | Merge | Scope |
| --- | --- | --- | --- |
| #101 | fa5d9ec | 0a2253a | [Publication contract](../handoffs/C2-PUBLICATION.md) |
| #103 | 65cebce | 6c76086 | Review, versions, restore and public introduction (Sonnet) |
| #104 | 85b301d | 67e35b0 | Integration and Store identity (Astra) |
| #102 | fcaed62 | fe1d2b6 | Producer, routes, revoke fence and combined runner (Opus) |

## 23 December · Merchant Google access

Xyrel approved Google for merchant entry and made Opus acting lead while Codex was at its usage limit. The disposable runner used a synthetic HTTPS issuer and synthetic identities. It covered switch off, partial settings, new and returning merchants, refusals, cancellation, replay, browser binding, concurrency, cookie isolation, password independence and switching off with a live Google session. Each pair of PRs passed four hosted checks on its reviewed head. Xyrel approved every merge.

| PR | Reviewed head | Merge | Scope |
| --- | --- | --- | --- |
| #105 | 87249be | 5098131 | [Contract](../handoffs/MERCHANT-GOOGLE.md) |
| #107 | 1024f0e | 9ee8b83 | Amendment 1: one entry page |
| #106 | 294a51f | 4ec1572 | Native Google exchange (Opus) |
| #108 | e68480e | 9981d35 | Entry route, settings and session (Opus) |
| #109 | 13e5cd2 | f83073c | Entry page with Continue with Google (Sonnet) |
| #110 | c1b7608 | e47c0d5 | Amendment 2: `/sign-in` only, `/merchant-auth/google` (Opus) |
| #111 | b9bc2c0 | ae4bf89 | In-place Sign in / Create account switch, `/start` removed (Sonnet) |

The final combined run passed 32 screenshots, 12 browser phases including the in-place switch (no document or server request, no layout movement, motion limited to the changed parts) and a clean log leak check. On the local preview at `ae4bf89`, a Playwright smoke passed 21 checks. Xyrel then completed a live Google registration there and reached onboarding. A form submitted after Google is switched off, and any deployed tenant, remain untested.

## 24 December · Platform page and quote requests merged

Codex Astra was at its usage limit, so Opus led C3 as acting lead. Sonnet built the Platform page and the quote screens, and Opus built the quote API and the storefront integration. Each reviewed the other's lane. Review fixes included closing a request as "no response" only after the merchant was contacted, and computing the daily allowance on the database clock.

The three lanes import each other, so only their union compiles. #116 therefore carried all three, and #115 and #117 closed as merged by reachability.

The final combined disposable run on `cbb0be6` exited 0. It covered:
- every producer stage;
- the public copy;
- ten browser phases, including a quote journey with JavaScript off, now required rather than skippable;
- a log leak check over 86 synthetic markers.

Xyrel approved the merges.

| PR | Reviewed head | Merge | Scope |
| --- | --- | --- | --- |
| #114 | c6669b7 | 498a2fc | [Amendment 1](../handoffs/C3-PLATFORM.md) |
| #116 | fac232b | 07e5f3d | Integration (Opus), carrying #115 producer `7259a7c` (Opus) and #117 interface `ce5dca4` (Sonnet) |

Quote requests stay off by default. Publishing them needs Xyrel's decisions on offer content (D2), who replies (D3), retention (D4) and unverified password emails (D7). From 24 December, until Astra returns, Xyrel has Opus plan, review, fix and merge, and Sonnet take the coding tasks.
