# Merqloom commercial implementation plan

**Goal** — One Philippine merchant can publish a shop, accept a verified USD order and resolve an exception without a database edit. A buyer can follow that order after returning. Preserve M0–M3 as regression evidence.

**Authority** — Xyrel's 17 December 2026 C0 approval, [pilot requirements](../product/PRD.md), [ADR-008](../decisions/ADR-008-commercial-pilot.md) and [task ledger](TASKS.md). Base `6b8ed4d969c74ffa1b6d4c518619ec07b1508548`. Each later work order uses the actual accepted parent SHA. The original release covered C0 only. Dependencies indicate technical readiness. Start C1 or C3 drafts only after C0-R findings are resolved and Astra records Xyrel’s dated release of the affected scope.

## Decision register

| ID | Confirmed direction, 17 Dec 2026 | Owner input still required before the affected step |
| --- | --- | --- |
| O1 | Assisted setup, one merchant per deployment, request a quote | First merchant, service owner, capacity, price inclusions/exclusions, recurring costs, contact and refund authority before a real inquiry or offer |
| O2 | Existing local buyer email login through Auth0, separate applicant, invited Admin and operator. Defer Google and Apple. | New domains, callback allowlist, account recovery owner and invite policy before external testing or account rollout |
| O3 | Evaluate HitPay and Resend. USD default, PH primary, international expansion later | Merchant eligibility, exact USD methods and settlement, cancellation/refund authority, sender domain, DNS owner, reply address, templates and controlled recipients |
| O4 | Direct inventory first, one supplier or controlled manual procurement. Single-source carts | Approved SKU and photo rights, USD prices, cost/stock age limits, hold rules, delivery zones and estimates, returns address, operator and escalation window |
| O5 | Isolated staging before a live pilot. Xyrel alone authorizes release. | Domain, host, monthly ceiling, backup retention, recovery targets, alert owner, approved business, tax, privacy, delivery and returns content. Before external C2 publication or C4 integration confirm Philippine retail price display, invoicing, receipt and tax treatment for USD sales with the responsible adviser. |
| O6 | Local synthetic planning and qualification approved | Each provider or environment requires a dated decision with permitted actions, data, cost cap, expiry and rollback. Secrets go directly into the approved environment. |

O7 records the approved commercial worktree procedure in the [C0 review](../verification/C0-READINESS.md).

**Stop rule for every agent.** Pause the affected task when required business data is missing, access changes, a new cost, external data transfer, provider connection, supplier obligation or release is proposed, or instructions conflict. Preserve the work. Report the decision, options, trade-offs and blocked task to Astra. Astra asks Xyrel and records the answer before resuming. Continue independent approved work. Silence grants no permission.

## Delivery order

Astra writes contracts, owns shared routes and integration, approves design, reviews both PRs and records acceptance. Sol reviews substantial Astra changes. Sonnet owns assigned interface or browser files after qualification. Opus independently examines risky changes and reports findings. Follow the [working agreement](../../AGENTS.md). Every release needs an explicit assignment with reserved files, evidence and rollback.

| Stage and dependency | Sol | Claude | Acceptance led by Astra |
| --- | --- | --- | --- |
| C0 · approved | C0-S read-only gap audit | C0-Q separate Sonnet and Opus practice runs, C0-R independent plan review | Record decisions, ownership, isolation, skills and disposition. Review on current head. |
| C1 · after C0 | C1-S clean provisioning, identity, ownership and revocation | C1-U isolated entry and recovery states | Empty install and upgrade, separate actor and cart tests. Keep checkout at account review. |
| C2 · after C1 | C2-S readiness, native USD catalog, draft, protected preview, versioned publish and restore | C2-U resumable checklist and preview | Draft stays private, publish and restore work across two browsers, selected variant and cart survive. |
| C3 · draft after C0 with frozen offer and view contract, publish after C2 | C3-S inquiry deduplication, claims and live destination checks | C3-U commercial Platform and retail compositions | One staffed action, clear quote scope, mobile and desktop evidence, authorized imagery, no simulated endorsements. |
| C4 · C1 and stable C2 prices, separate O3/O6 decisions | C4-S separate payment/refund and mail PRs | C4-U pending, cancelled, failed, verified and refund views | Signed sandbox amount and currency match, delayed and duplicate events converge, bounce preserves order. |
| C5 · mapping after C2, dispatch after verified C4 payment | C5-S scoped supplier drafts, mapping, freshness, reconciliation | C5-U mapping review and exception queue | One request per allocation. Stale stock blocks, timeout pauses, rejection reaches authorized review, acknowledgment alone leaves shipment pending. |
| C6 · C2–C5 combined | C6-S trace stock, payment, refund, recovery and order access | C6-T phone/desktop, keyboard, guest expiry and denial tests | Direct guest and signed-in supplier rehearsals on controlled data. Repeat with lost stock, duplicate payment event, worker restart, late tracking and missing acknowledgment. |
| C7 · after C6 | C7-S technical acceptance under MQ-401 | C7-T visual replay on staged image digest | Restore, rollback and incident rehearsal. Release packet for Xyrel, explicit decision and named first-order observer. |

## First implementation handoff after C0

**C1 development released by Xyrel on 18 December 2026.** [Entry v1 and S1a](../handoffs/C1-ENTRY.md) govern sequencing. Claude is on hold for all tasks pending owner onboarding. Astra takes interface work and Sol reviews it. Astra first publishes a versioned entry-state contract with synthetic fixtures and allowed return destinations. Include signed out, waiting, assigned, denied, expired, cancelled, unavailable and retry. Scope all reads to the verified actor. Keep native Admin credentials separate. Sol reviews the contract before either branch starts.

- [ ] **C1-S1, Sol.** Trace `apps/backend/src/migration-scripts/initial-data-seed.ts`, migration callers and `scripts/container/backend-dev.sh`. Prove a fresh commercial database contains zero fictional products, test orders or dispatches. Retain a separate reproducible demo bootstrap. Exercise an upgrade in a disposable copy. Reserve migrations and Compose changes individually before edits.
- [ ] **C1-S1 currency proof, Sol.** Provision twice and verify one PH region with USD and no duplicated records. Inspect the legacy catalog upgrade before a clean install. Use a synthetic variant to test region selection and totals. Require a currency on new receipt snapshots. Label old currency-less snapshots PHP only with verified demo provenance. Otherwise require reconciliation. Test mismatched currency, lost response and old PHP fixtures separately. Prove a complete disposable USD direct order before the C4 provider path, with one order, reservation set and simulated payment across retries.
- [ ] **C1-S2, Sol.** Review `apps/backend/src/modules/merchant-applicant/activation.ts`, `apps/backend/src/api/merchant/`, `apps/storefront/src/app/store/account/auth0.ts` and `scripts/merchant-applicant.test.mjs`. Prove buyer A and buyer B isolation, same-email role separation, invitation reuse, revocation during save, lost sessions, logout and cart transfer on shared devices. Publish a minimal server view. No live tenant calls.
- [ ] **C1-U, Astra.** Reserve new `apps/storefront/src/app/store/account/entry-panel.tsx`, `entry-panel.module.css` in the same directory and `scripts/buyer-entry-browser.js`. Use fixtures. Check pending layout, preserved cart on cancel, retry, focus, both themes and reduced motion. Leave callback, route and session handling to their assigned owners.
- [ ] **Integration, Astra.** Connect `apps/storefront/src/app/store/account/page.tsx` after producer review. Sol reviews the integration. Verify two browsers, cancellation, stale cookies and redirects with an isolated issuer. Repeat with a populated cart on a real approved tenant only after scope confirmation. Earlier live email evidence covered an empty cart.
- [ ] **Rollback.** Disable the new entry surface, preserve saved state and retain the accepted browser cart. Keep the owner preview separate until backup, recovery and migration approval.

## C2 and C3 design brief

Astra owns SetupView v1 and `apps/storefront/src/app/(merchant)/onboarding/page.tsx`. Distinguish native assigned store, draft name, draft revision, published revision, visibility, canPublish and field-specific blocking reasons. One draft may coexist with a live version. On stale revision keep local edits, show the saved version and ask the owner to resolve. Publish atomically after rechecking role, product, USD price, stock source, shipping and policy readiness. Protect preview against shared caching and indexing. Restore a previous presentation revision without restoring stale prices.

Sol's proposed producer is `apps/backend/src/modules/merchant-applicant/setup-view.ts` with a separate integration spec. Sonnet's proposed consumer is `setup-panel.tsx` and its CSS module in the onboarding directory. Show identity, first product, delivery, policies, private preview and publication. Resume at the first blocked step. Native Products owns product editing. Keep editing ahead of preview on mobile.

Use deep teal and pale citron for the Platform. Pair one serviceable CTA with a working setup capture. Explain ownership, exclusions, ongoing costs and next steps. Move the simulated tray and illustrative quotes out of commercial sales evidence. Keep working FAQ, keyboard and appearance behavior. Give the store its merchant identity, replace Studio links with shopping and support destinations and test a denser mobile collection. Product choice, USD price, availability, delivery estimate, returns and Add to cart belong together. Use approved product images. Preserve selected finish on return.

Make buyer order status lead with the last verified update, next event and help. Show no tracking yet separately from a failed lookup. Protect customer history and expiring guest access. Give each operational exception an owner, age, original reference and safe next action. Use real pending, saved, blocked, failure and retry states. Capture 390 and 1440 px in both themes plus keyboard, reduced motion, narrow reflow and supported no-JS journeys.

## Release and incident controls

Keep Foundation and Compose. Require frozen install, lint, types, builds, relevant integration, browser, dependency and migration checks on the latest head. Serialize merges and recheck combined behavior. Build from protected main, record SHA, image digests and migration version. Rehearse the same digests on staging with one migrator. Record known-good image and data compatibility before promotion.

Start [MQ-401](TASKS.md#mq-401-predeployment-engineering-acceptance) evidence early and close it at C7. Include private ingress, rate and body limits, dependency review, crawler controls, cache separation, measured mobile and API budgets, approved bounded k6, worker recovery and verified isolated backup restore with recovery time and point. Monitor oldest pending work, failures and unreconciled balances. Log opaque references, transitions and timings without credentials, identities or raw payloads.

On unauthorized access, duplicate charge or purchase, false shipment or unresolved balance, pause affected intake, preserve evidence and reconcile before resuming. A missing supplier response keeps the original request under review. Require proof of non-purchase and authorization before replacement. Reproduce and verify recovery on synthetic data. Only Xyrel authorizes live trading.

Reforecast after C1. Provider eligibility and owner decisions determine elapsed time. Defer self-service returns, automation, margin reporting, split fulfillment, enhanced search, assisted copy, analytics, multi-tenancy and explainer production until measured demand and separate approval.
