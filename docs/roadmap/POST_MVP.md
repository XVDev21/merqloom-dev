# Full Product Completion Roadmap (Outside the 15-Day MVP)

The [commercial plan](COMMERCIAL_PILOT.md) now schedules pilot essentials including restricted access, payments, refunds, email, delivery and recovery before trading. The lists below describe the earlier backlog. Optional self-service and automation extensions require independent approval. None may be declared part of the December 7 MVP without an explicit scope change and new acceptance criteria.

## First product milestone after the simulated MVP

The [approved merchant pilot](../design/merchant-pilot/PRODUCT_DIRECTION.md) starts with one configured merchant per deployment. Astra owns the activation journey and interface, and Sol implements the approved contracts. A newly invited owner should be able to sign in, name the shop, resume setup after leaving, and find their first product in native Admin. Verify isolation and the complete journey on a fresh deployment before releasing branded preview and publication. Product sourcing into drafts, returning buyer accounts and a second isolated deployment follow their own acceptance decisions.

MQ-401 requires approved staging and deployment scope. Track private ingress, native cart access, worker recovery, backup and restore, indexing and measured workload budgets in the [task ledger](TASKS.md#mq-401-predeployment-engineering-acceptance).

## Release 1.1: Production trust and reliability

- Authenticated account security and access review; rate limits, audit trails, secret rotation.
- Real gateway under approved test/live progression, regional taxation, shipping/rate calculations and invoice requirements.
- Refund/return/cancellation and customer support workflows, applicable policies and privacy requirements.
- Persistent uploads, monitored worker queues, backups, recovery drills, uptime alerts and performance/load tests.
- Launch readiness decision with operating costs and security evidence, not a blanket production-ready claim.

## Release 1.2: Actual supplier operations

- Contracted supplier API connections with authorization, credentials and terms.
- Supplier service-level expectations and inventory reconciliation; mapping drift, duplicate updates, idempotency under unreliable networks.
- Multi-supplier selection, partial shipments, split fulfillment for mixed carts, tracking, exceptions and manual overrides.
- Cost/landed margin estimation with current shipping/tax/fees and explicit estimate vs realized labels.

## Release 1.3: Growth, customer experience, and measurement

- Consent-aware conversion analytics, measurable funnel reports, validated experiments and hypothesis registry.
- Merchandising, promotions, contextual recommendations, email/customer communication integrations with applicable consent.
- Content tools, technical SEO maturity, localization/multi-currency by supported market, increased accessibility assurance.

## Release 2.0: Multi-merchant SaaS (optional)

- Architecture decision on tenant isolation and data ownership, merchant onboarding, RBAC, merchant customization and domain configuration.
- Service billing/subscriptions, tenant-level audit logs, access/usage control, support/incident processes, scalable deployments.
- Do not introduce tenancy now simply because the name could later become a SaaS.

## Release decision gates

Each release requires: validated customer/supplier market, business requirements and authorization; feature acceptance contracts; privacy/security review; deployment/operating budget; tests; monitoring; rollback and support plan. Astra must propose a release order based on real business needs rather than assume the next release is automatically approved.
