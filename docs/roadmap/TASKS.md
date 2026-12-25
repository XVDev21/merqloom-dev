# Task ledger

Updated 2026-12-24, Asia/Manila. M0 foundation tasks are accepted. Each M0 entry references the common publication record in docs/verification/M0_ACCEPTANCE.md. Each task requires tests, a verified remote SHA and review. Git states are independent of implementation states.

## Commercial release · 17 December 2026

The [C0–C7 pilot plan](COMMERCIAL_PILOT.md) extends the original MQ identifiers. Astra owns the ledger, shared contracts, integration and acceptance. From 20 December 2026, Opus leads backend implementation and Sonnet leads frontend and browser work. Sol is reserve and reviews Astra's work when assigned. The [C0 record](../verification/C0-READINESS.md) identifies the approved base, audits and model boundaries. See the [18 December release](../handoffs/C1-ENTRY.md) for assignments.

| Stage | Status | Dependencies and exit |
| --- | --- | --- |
| C0 | ACCEPTED | #58 merged at f5e3c93 after independent review and four successful checks. |
| C1 | IN_PROGRESS | Bootstrap, receipts, binding and transfer merged through #64. Conflict contract and owner decisions #66–67, private signal #68, buyer panel #69 and default-off consumer #70 merged. On 20 December: receipt fence #72 and its browser journeys #73, matrix runner #74, expiry journeys #75 and #77, and the read-only transfer audit #76 merged at 8382419. Isolated proof only, with no commercial sign-off. [Open items](../governance/ACTIVE_WORK.md#open-before-c1-closure) include production activation of buyer binding, commercial USD outside disposable profiles, pilot visibility of unresolved transfers, and hosted coverage. Adopted cart checkout is unreleased. |
| C2 | IN_PROGRESS | Readiness #84–86 and [workspace integration](../governance/ACTIVE_WORK.md#c2-integration) #87–89 accepted in isolation. [Private presentation](../handoffs/C2-PRESENTATION.md) accepted in isolation at `5011d0a` (#92, #91, #93). [C2-Products P1](../handoffs/C2-PRODUCT.md) accepted in isolation through #96 at `1b3cf60`. [P1-H](../governance/ACTIVE_WORK.md#c2-product-setup) accepted through #100 at `fdaf616`. [Publication and restore](../handoffs/C2-PUBLICATION.md): contract #101, then #103, #104 and #102 merged on 23 December at `fe1d2b6` after combined disposable run `ab1e39a29d27d0f9`. All C2 slices are accepted in isolation only. Live activation remains blocked on O5 policy content and Xyrel's release. |
| C3 | IN_PROGRESS | [Contract](../handoffs/C3-PLATFORM.md) #113 and Amendment 1 #114 (`498a2fc`). The Platform page and quote requests merged on 24 December through #116 at `07e5f3d`, which carries the producer lane #115 and the interface lane #117, after combined disposable run `cbb0be6` ([API record](../verification/C3-QUOTE-API.md), [browser record](../verification/C3-PLATFORM-BROWSER.md)). Accepted in isolation only and off by default. Publication waits for D2 offer content, D3 staffing, D4 retention and D7 unverified password emails. |
| C4 | IN_PROGRESS | C1, C2 prices, O3/O6. Exit: verified USD payment/refund and separate notification evidence. [C4-0 simulated payment states](../handoffs/C4-0-PAYMENT-STATES.md) accepted in isolation on 24 December through #127 (`1fdce53`) and #126 (`3bcf937`), after full run `2e62ab4`. Off by default and isolated only, against a local simulator. The real provider, refunds and notifications remain open, behind O3/O6 and owner questions P1–P7, M1–M5 and H1–H3 ([C4 decisions](../handoffs/C4-DECISIONS.md)). |
| C5 | IN_PROGRESS | C2 mapping, O4. Dispatch requires verified C4 payment, recovery and O6. Preserve MQ-201–205 proof boundaries. [C5a mapping review](../handoffs/C5-MAPPING.md) accepted in isolation on 24 December through #120, #121, #122 and #125: #121 on local run `3c4453a`, #122 on combined run `b1c24bc` ([API record](../verification/C5-MAPPING-API.md), [browser record](../verification/C5-MAPPING-BROWSER.md)). Off by default and isolated only. [C5b-0 payment-gated dispatch](../handoffs/C5B-0-PAYMENT-DISPATCH.md) accepted in isolation on 24 December through #129, #131 (`45d059e`) and #130 (`2905924`): dispatch requires full capture (Xyrel: keep capture) ([API record](../verification/C5B-0-DISPATCH-API.md)). A real supplier stays gated. |
| C6 | ACCEPTED (isolated) | C2–C5 combined. [C6 contract](../handoffs/C6-JOURNEYS.md), revision 3 (#132, `8953210`), with Xyrel's re-audit decisions folded in: own storefront, signed-in cart, and the "keeps the promise" theme. Delivered on 25 December through #133 (`cfe3207`) and #134 (`074ff1f`) after full run `81057de` exit 0.<br>**Journeys:** J1a, J1b, J2 and faults F-a to F-e.<br>**Coverage:** one order state across 15 statuses with buyer and merchant wording, re-audit defects 1–4, and the support page, with 104 browser captures. The C4-0, C5b-0 and MQ-203 regressions passed, the leak check found nothing and cleanup was verified ([API record](../verification/C6-JOURNEYS-API.md), [runner record](../verification/C6-RUNNER.md)).<br>**Limits:** simulated payment and supplier on disposable profiles only. Open follow-ups: the C5b-0 sequence 10 test race, the merchant panel wording, and the buyer dark theme. |
| C7 | PLANNED | C6, approved staging and MQ-401 closure. Xyrel decides whether to trade. |

## MQ-001: Environment/upstream/repository preflight

Owner: Astra. Dependencies: None. Gate: M0. Status: ACCEPTED. Git: PUSHED. Branch: main. Foundation SHA: 9ed5bd5. CI: 45011973691. Direct initial publication.

## MQ-002: PRD, ADRs and governance

Owner: Astra. Dependencies: MQ-001. Gate: M0. Status: ACCEPTED. Git: PUSHED. Branch: main. Foundation SHA: 9ed5bd5. CI: 45011973691. Direct initial publication.

## MQ-003: Official scaffold and dependencies

Owner: Astra. Dependencies: MQ-001, MQ-002. Gate: M0. Status: ACCEPTED. Git: PUSHED. Branch: main. Foundation SHA: 9ed5bd5. CI: 45011973691. Direct initial publication.

## MQ-004: Isolated infrastructure and synthetic seed

Owner: Astra. Dependencies: MQ-003. Gate: M0. Status: ACCEPTED. Git: PUSHED. Branch: main. Foundation SHA: 9ed5bd5. CI: 45011973691. Direct initial publication.

## MQ-005: Baseline checks, CI, initial push and handoff

Owner: Astra. Dependencies: MQ-003, MQ-004, MQ-006. Gate: M0. Status: ACCEPTED. Git: PUSHED. Branch: main. Foundation SHA: 9ed5bd5. CI: 45011973691. Direct initial publication.

## MQ-006: Design foundation and claim policy

Owner: Astra. Dependencies: MQ-002, MQ-003. Gate: M0. Status: ACCEPTED. Git: PUSHED. Branch: main. Foundation SHA: 9ed5bd5. CI: 45011973691. Direct initial publication.

## MQ-101: Studio and working CTAs

Owner: Sol. Reviewer: Astra. Gate: M1. Status: ACCEPTED. Git: PUSHED and merged. [PR #1](https://github.com/XVDev21/merqloom-dev/pull/1), reviewed head 5d411c3, main merge 197e631. [Acceptance evidence](../verification/MQ-101.md).

## MQ-102: Catalog/PDP/variants/search

Owner: Sol. Reviewer: Astra. Dependencies: MQ-101 accepted. Gate: M1. Status: ACCEPTED on merge of [PR #3](https://github.com/XVDev21/merqloom-dev/pull/3). Git: PUSHED. Reviewed implementation: dfc3144c7d139e103e479ca207d9507ffe9cb594. [Day 5 evidence](../verification/DAY_05_2026-11-27.md).

## MQ-103: Cart and simulated checkout

Owner: Terra. Reviewer: Sol. Dependencies: MQ-102 accepted. Gate: M1. Status: ACCEPTED. Git: PUSHED and merged. Reviewed head: `60bc4801cfcb90595e6acb21ca75d8eac55c54cb`. Main merge: `8d065fd8a25be20c64372c5cd85b1fbff302d65b`. [PR #6](https://github.com/XVDev21/merqloom-dev/pull/6) · [Day 6 evidence](../verification/DAY_06_2026-11-28.md) · [Released handoff](../handoffs/TERRA_MQ-103_CHECKOUT.md).

## MQ-104: Direct inventory and manual fulfillment

Owner: Terra. Reviewer: Sol. Dependencies: MQ-103 accepted. Gate: M1. Status: ACCEPTED. Git: PUSHED and merged. Reviewed head: `88366fc012c09cca5ca3a40d631a4ff0fcb414a9`. Main merge: `92051bff02628444d0c36069f281fa59e3cf343e`. [PR #9](https://github.com/XVDev21/merqloom-dev/pull/9) · [Day 7 evidence](../verification/DAY_07_2026-11-29.md) · [Released handoff](../handoffs/TERRA_MQ-104_DIRECT_FULFILLMENT.md).

## MQ-105: Direct-flow gate review

Owner and reviewer: Sol. Evidence and scoped fixes: Terra. Dependencies: MQ-101 through MQ-104 accepted. Gate: M1. Status: ACCEPTED on merge of [PR #15](https://github.com/XVDev21/merqloom-dev/pull/15). Reviewed submission: `cc9be247bf8bf08e41717a82259e470ee37caf44`. [Sol acceptance and verification](../verification/M1_ACCEPTANCE.md#sol-acceptance--november-28) · [Released handoff](../handoffs/TERRA_MQ-105_M1_ACCEPTANCE.md).

## MQ-106: Full-stack Compose development

Owner: Terra. Reviewer: Sol. Dependencies: MQ-104 accepted. Status: ACCEPTED. Git: PUSHED and merged. Reviewed head: `affa929ea837f36e0383f0a063dac6205d840cd2`. Main merge: `5cbce5228458dc37aa30a4b22b1fad4c07e04f3d`. [PR #12](https://github.com/XVDev21/merqloom-dev/pull/12) · [Infrastructure handoff](../handoffs/TERRA_MQ-106_FULL_STACK_COMPOSE.md) · [verification evidence](../verification/MQ-106.md). MQ-105 retains its original dependencies.

## MQ-201: Supplier schema and adapter

Architecture and review: Sol. Implementation: Terra. Dependencies: M1 accepted. Gate: M2. Status: ACCEPTED on merge of [PR #18](https://github.com/XVDev21/merqloom-dev/pull/18). [Sol acceptance and verification](../verification/MQ-201.md#sol-acceptance--november-28) · [Released handoff](../handoffs/TERRA_MQ-201_SUPPLIER_SCHEMA_ADAPTER.md).

## MQ-202: Idempotent CSV import/mapping/freshness

Owner: Terra. Reviewer: Sol. Dependencies: MQ-201 accepted. Gate: M2. Status: ACCEPTED on merge of [PR #20](https://github.com/XVDev21/merqloom-dev/pull/20). [Verification and acceptance](../verification/MQ-202.md#sol-acceptance--november-28). [Released CSV import and freshness handoff](../handoffs/TERRA_MQ-202_SUPPLIER_IMPORT_FRESHNESS.md).

## MQ-203: Durable mock fulfillment/retries

Owner Sol. Reviewer Astra. Gate M2. MQ-203a routing, interrupted replay and durable coordination are accepted as disposable proofs through [PR #35](https://github.com/XVDev21/merqloom-dev/pull/35) at `e0149c1`. Astra accepted MQ-203b’s [disposable mock dispatch proof](../verification/MQ-203B-DISPATCH.md) on [PR #36](https://github.com/XVDev21/merqloom-dev/pull/36) at `9054aac`. Storefront purchasing, pilot dispatch, missing native fulfillment-link recovery and asynchronous-worker recovery remain gated.

## MQ-204: Authorized supplier Admin extension

Owner Sol. Reviewer Astra. Gate M2. Status ACCEPTED. Astra accepted `fb3add7` and merged [PR #38](https://github.com/XVDev21/merqloom-dev/pull/38) at `82c7c5c`. Scope covers owner authorization and disposable retry verification. [Released handoff](../handoffs/SOL_MQ-204_AUTHORIZED_SUPPLIER_OPERATIONS.md) · [Verification](../verification/MQ-204.md)

## MQ-205: Supplier E2E and direct regression gate

Owner Sol. Reviewer Astra. Status ACCEPTED. Astra accepted MQ-205 and M2 for disposable simulated commerce and merged [PR #42](https://github.com/XVDev21/merqloom-dev/pull/42) at `ee95351cb1712f2691661290af32af24e05781c3`. This includes the same-order rendered buyer and merchant walkthrough and the empty-cart source-switch regression. Live supplier purchase, pilot dispatch, missing-link recovery and asynchronous-worker recovery remain gated. [Rendered walkthrough](../verification/MQ-205-BUYER-WALKTHROUGH.md) · [Earlier API and buyer-boundary evidence](../verification/MQ-205.md)

## MQ-301: Accessibility/security/regression/CI

Owner Sol. Reviewer Astra. Gate M3. Status ACCEPTED for the demo. Astra accepted the audit in [PR #43](https://github.com/XVDev21/merqloom-dev/pull/43) and merged both buyer recovery corrections in [PR #44](https://github.com/XVDev21/merqloom-dev/pull/44) at `2c4a41c5a23194f2d65924861af214f942953f3c`. [Baseline](../verification/MQ-301.md) · [Buyer recovery](../verification/MQ-301-BUYER-RECOVERY.md)

Captured the database request and storefront lab baselines in [Engineering improvements](#engineering-improvements). Optional profiling, tuning and hosted k6 follow in MQ-401.

## MQ-302: Repeatable demo and portfolio evidence

Owner Sol. Reviewer Astra. Dependencies MQ-301. Gate M3. Status ACCEPTED on [PR #45](https://github.com/XVDev21/merqloom-dev/pull/45) at `f92a3d2`. The [operator walkthrough](../verification/MQ-302-DEMO-OPERATOR.md) and [portfolio record](../verification/MQ-302.md) cover the synthetic direct and supplier journeys and clean replay. See MQ-303 for the release decision.

## MQ-303: Final MVP acceptance

Owner Astra. Dependency MQ-302. Status ACCEPTED for the original simulated MVP at candidate `f92a3d2`. The [final acceptance decision](../verification/MVP_ACCEPTANCE_2026-12-07.md) records the independent rehearsal, hosted verification, open deployment gates and next product milestone.

## MQ-401: Predeployment engineering acceptance

Implementation: Sol. Release reviewer: Astra. Gate: before public deployment. Dependencies: M3 accepted, a staging environment and an approved deployment plan. Status: IN_PROGRESS. MQ-401-0 (pre-staging evidence, isolated) ACCEPTED 25 December 2026 by Opus as acting lead: contract #138, audit #139, runner #146; [evidence and gap register](../verification/MQ-401-0.md). MQ-401-1 (pre-staging hardening) ACCEPTED 25 December 2026 by Opus as acting lead with Xyrel's merge approval: contract #154, fixes #155, proof #156; two residuals recorded in the register. MQ-401-2 (dependency cleanup and advisories) ACCEPTED 25 December 2026 by Opus as acting lead with Xyrel's merge approval: contract #158, cleanup #159, advisories #160; one open alert (medium) recorded as a residual. MQ-401-3 (migrate step, schema skew, advisory check in CI) ACCEPTED 25 December 2026 by Opus as acting lead with Xyrel's merge approval: contract #162, skew and CI step #163, migrate target #164. Every remaining MQ-401 criterion waits for staging. The remaining criteria wait for staging and C7. Schedule this separately from the December 7 demo. Astra closes each predeployment criterion below on evidence and records any optimization ruled out by that evidence. Completion of this task is an engineering gate for a separate deployment decision.

Collect evidence throughout C1–C6. At C7 verify the staged image digests, single migration runner, recovery of interrupted payments and supplier operations, rollback compatibility and incident owner. Attach open defects and the authorized decision separately.

Close the [MQ-301 public release gates](../verification/MQ-301.md#release-disposition). Verify private origin or equivalent ownership controls for native pre-completion cart reads and writes, authenticated restricted Admin access, and private cache and crawler policy at the chosen ingress. Set canonical URLs, sitemap and sharing metadata using the approved host before indexing public routes.

Restore a synthetic staging backup into an isolated environment, verify order, inventory and supplier records, and record the recovery time and recovery point before public deployment.

## Engineering improvements

| Area | MVP work and owner | MQ-401 acceptance before public deployment |
| --- | --- | --- |
| Database optimization | Sol, MQ-301. Measured 15 Medusa calls for one checkout line and 23 for three lines. MQ-201 owns the mapping uniqueness constraint. | Investigate repeated region/product reads and representative SQL plans. With any adopted change, verify one- and multiple-line budgets and M1/M2 integrity, including stale stock, mixed source and replay. |
| Application caching | Astra reviews candidates from MQ-301 read timings. MQ-203 owns worker persistence and replay. Preserve fresh cart, checkout, inventory and supplier eligibility reads. | Record the cache decision using measured benefit. For any adopted metadata cache, verify scope, hit rate, invalidation, failure fallback and separation from session and durable work state. |
| Frontend performance | Sol, MQ-301. Capture mobile lab LCP, CLS, resource bytes and the LCP element on Studio, catalog and product detail. | Close any outstanding lab baseline or regression work. Verify agreed production build budgets in staging and record the plan for field LCP, INP and CLS measurements. |
| API rate limiting and resource protection | Terra, MQ-202. Verify supplier file, row, field and batch limits. MQ-301 reviews request cost and checkout lease/recovery behavior where applicable. | Verify ingress body, rate and timeout budgets, expected 413 and 429 responses, normal checkout and restricted origin exposure on the selected hosting topology. Close any outstanding lease or crash-recovery evidence required for that topology. |
| Dedicated k6 load testing | MQ-301 captured serial HTTP and SQL counts. Dedicated load verification moves to MQ-401. | Run a short opt-in hosted smoke and a bounded staging workload on synthetic data outside routine tests. Attach the workload, endpoint p95, error and dropped-iteration results against approved budgets and confirm expected commerce state. |
| Code health and dependencies | Apply [engineering standards](../../AGENTS.md#engineering-standards) on each M2/M3 change. Verify duplication and unused dependency candidates in focused changes when justified. | Review remaining dependency advisories and confirmed cleanup risks. Prove any manifest removal with a frozen install, builds and affected regressions. Record any retained findings and their disposition. |

## UX-001: Public product copy and routing

Owner Terra. Reviewer Sol. Status ACCEPTED on merge of [PR #22](https://github.com/XVDev21/merqloom-dev/pull/22) at `2c8ac559d743a5365567da43e71fc2172f9338ae`. [Acceptance and local rollout](../verification/UX-001.md#sol-acceptance-and-rollout). The release retired public development copy and `/roadmap` content, preserved demo disclosures and restored server-rendered catalog and checkout behavior without JavaScript.

## UX-002: Shared frontend design and brand

Owner Terra. Reviewer Sol. Studio and Browse slices ACCEPTED on merge of [PR #24](https://github.com/XVDev21/merqloom-dev/pull/24) and [PR #26](https://github.com/XVDev21/merqloom-dev/pull/26). [Studio evidence](../verification/UX-002-STUDIO.md) and [browse evidence](../verification/UX-002-BROWSE.md). Subsequent buying journey tracked under UX-005.

## ENG-001: Global engineering-excellence skill assessment

Owner: Sol. Status: PLANNED. Separate assessment and approval after the MVP or a second project pilot. Compare a narrow decision workflow with current adaptive verification and specialized skills using behavioral evaluations. Report decision quality and context cost before proposing a global skill, global instructions, or runner changes.

## UX-003: Demo catalog and motion

Owner Terra. Reviewer Sol. ACCEPTED on merge of [PR #29](https://github.com/XVDev21/merqloom-dev/pull/29). [Catalog, motion and bounded 3D study evidence](../verification/UX-003.md). Further viewer expansion is deferred.

## UX-004: Storefront and fulfillment presentation

Owner Astra. Reviewer Sol. ACCEPTED on merge of [PR #30](https://github.com/XVDev21/merqloom-dev/pull/30) at `a608fe870a4cc6108c071ba3c02092ad317c8065`. See the [UX-004 verification](../verification/UX-004.md). The user accepted the Studio, catalog and public copy pass. The local Desk Tray study informed the production gallery, which has its own engineering release along with the cart and missing-product recovery fixes.

## UX-005: Buying journey visual design

Owner Astra. Reviewer Sol. ACCEPTED on merge of [PR #31](https://github.com/XVDev21/merqloom-dev/pull/31) at b7efc53cd13173aae3bcf6993c81311e6ca8fff9. [Buying journey evidence](../verification/UX-005.md).

## Original daily schedule

The [approved delivery sequence](../design/merchant-pilot/PRODUCT_DIRECTION.md#delivery-and-acceptance) supersedes these dates for future work. December 7 is a conditional demonstration checkpoint.

Day 1, November 23: MQ-001/002 discovery and architecture.
Day 2, November 24: MQ-003/004/006 official scaffold, infrastructure and design.
Day 3, November 25: M0 checks, push and Sol release.
Day 4, November 26: MQ-101 Studio.
Day 5, November 27: MQ-102 catalog/PDP.
Day 6, November 28: MQ-103 cart/checkout.
Day 7, November 29: MQ-104/105 direct fulfillment and M1.
Day 8, November 30: MQ-201/202 supplier boundary/CSV.
Day 9, December 1: MQ-202 repeated import/mapping/sync.
Day 10, December 2: MQ-203 async mock fulfillment.
Day 11, December 3: MQ-204/205 Console and M2.
Day 12, December 4: MQ-301 accessibility/SEO/security/claims.
Day 13, December 5: MQ-301 regression/CI/reproducibility.
Day 14, December 6: MQ-302 demo/fixtures/defect triage.
Day 15, December 7: MQ-303 final acceptance.

## Evidence rules

MQ-001 requires working resource/port inspection and upstream verification; current limitations are in PREFLIGHT.
MQ-002 requires approved requirements and decisions plus publication/review; local documents alone remain IN_REVIEW.
MQ-003/004 require actual generated dependency tree, isolated service boot and deterministic catalog.
MQ-005 requires local/remote SHA equality, real CI and runnable handoff.
MQ-006 requires applied tokens, contrast, responsive and motion evidence; policy alone is partial.
M1/M2/M3 criteria are in the PRD. Start each task from the published Astra-approved handoff and verified default-branch tip. Each handoff specifies the accepted baseline and verification commands.

**Merchant Google access (23 December 2026).** Not part of the C0–C7 sequence. Xyrel approved Google for merchant entry, which narrows O2's deferral for that surface only. [Contract](../handoffs/MERCHANT-GOOGLE.md) #105 with Amendments 1 (#107) and 2 (#110). Implementation #106, #108, #109 and #111 merged through `ae4bf89`. `/sign-in` is the only merchant entry page and `/start` is gone. Xyrel completed a live Google registration on the local preview on 23 December. No deployment. [Architecture](../architecture/MERCHANT_GOOGLE.md) · [API evidence](../verification/MERCHANT-GOOGLE-API.md) · [browser evidence](../verification/MERCHANT-GOOGLE-BROWSER.md).

Statuses: PLANNED, READY, IN_PROGRESS, BLOCKED, IN_REVIEW, ACCEPTED, DEFERRED.
Git states: NOT_COMMITTED, LOCAL_ONLY, PUSH_PENDING, PUSHED. A rejected Git init is NOT_COMMITTED, not PUSH_PENDING.

## Merchant activation and first workspace

ACCEPTED on the disposable deployment · Sol implementation · Astra acceptance in [PR #54](https://github.com/XVDev21/merqloom-dev/pull/54). [Approved handoff](../handoffs/SOL_MERCHANT_ACTIVATION.md) · [Activation contract](../architecture/MERCHANT_ACTIVATION.md) · [Verification](../verification/MERCHANT-ACTIVATION.md). Exit when the explicitly assigned owner can save a shop name, return to the workspace and reach an authorized native product after a new sign-in on a disposable deployment.
