# ADR-008 · Commercial pilot and money contract

Approved direction, 17 December 2026, Asia/Manila. Xyrel approved the C0 recommendation with a USD default and the Philippines as the first market. This decision governs future commercial work. M0–M3 remain the original simulated regression baseline.

## Scope and ownership

One assisted merchant per isolated deployment. Reuse release images. Separate PostgreSQL, Redis, credentials, media namespace and host configuration. Retain Next.js, the Medusa v2 modular monolith and native Admin. Next renders and mediates sessions. The private API rechecks actor, object, store and operation. Publishable keys and sales channels only select commerce context. Medusa owns products, variants, prices, carts, inventory, customers, orders, payments and fulfillment. Store presentation, owner binding and supplier reconciliation extend those records only where needed.

Keep buyer, merchant applicant, native Admin and operator authority distinct. Resolve verified issuer and subject to a scoped customer in the API. Never link by email alone. Login does not confer merchant or Admin access. Define expiry, session rotation, revocation, guest cart transfer and conflict handling before exposing account orders. Use private no-store responses for authenticated reads, previews, checkout and status. Restrict native Admin and pre-completion cart access at ingress before staging exposure.

## Market and money v1

| Dimension | Rule |
| --- | --- |
| Market | First commercial market PH. Explicitly enabled Philippine delivery zones only. Locale, address validation, pricing and settlement are independent. |
| Currency | Default USD throughout merchant offers, catalog price entry, storefront, cart, shipping, taxes, checkout, receipts, refunds and reports. Show the USD code wherever a dollar sign could be ambiguous. |
| Source of truth | Use an explicit USD price for the exact variant and region. Missing price blocks selling. No automatic FX, number relabeling or guessed fallback. Preserve original supplier costs, provider fees and settlement amounts with their currencies. Reconcile separately. |
| Arithmetic | Carry amount and ISO currency together. Use native precision through Medusa. Specify adapter units and rounding with fixtures before integration. Compare signed events in exact declared units. Prove USD 12.34, quantity two and a partial refund through provider round trips and guard against a factor-of-100 error. |
| Checkout | Recheck currency, price, availability, freshness, destination, shipping, tax and total on the server. Preserve the cart and require a new confirmation for changed terms. A missing USD-capable method blocks that method. Ask Xyrel before any currency or provider substitution. |
| Existing data | Preserve Philippine PHP demo fixtures, earlier carts, receipts and their currency checks. Separate the clean commercial profile from demo bootstrap. Keep incompatible legacy carts out of commercial completion and offer explicit cart rebuilding from current prices. |
| International option | Model an allowlist of markets, each with permitted destinations, currencies, shipping, policies and payment capabilities. Default new market proposals to USD and disabled. Enable another country only after explicit approval and destination, tax, returns, payment, settlement and service tests. No country selector advertising unavailable fulfillment. |

A Philippines-based merchant's ability to take USD through HitPay and the settlement terms are unresolved. Validate these before investing in that adapter. If unsupported, present eligible alternatives and costs for owner review. A quote for assisted setup stays separate from a retail payment. No recurring billing in this pilot.

## Order and recovery v1

Record payment, procurement, fulfillment, shipment, refund and mail independently. Require a verified payment event or reconciliation with the approved provider before releasing a supplier request. A redirect alone remains pending. Validate signatures, order association, amount and currency. Repeated or late events must converge on the same outcome.

Persist the business change and pending work atomically or prove equivalent recovery. Claim by stable identity and reconcile interrupted work after restart. Redis loss must not erase a confirmed business fact. One durable supplier intent per allocation. Block mixed-source carts. On timeout display **Awaiting confirmation**, pause further purchases and check the original reference. Record acceptance independently of dispatched status. A confirmed rejection holds fulfillment for an authorized resolution or refund. A failed receipt preserves order access. Ignore stale tracking regressions.

## Compatibility and rollback

Start from an empty isolated installation and separately rehearse an upgrade from the accepted demo schema on synthetic data. Use compatible schema expansion and a single migrator. Restore the prior shop publication without rolling back native inventory or payments. Disable an affected route or intake first. Roll back an image only with proven data compatibility. Otherwise preserve writes and use the reviewed recovery procedure. See [release plan](../roadmap/COMMERCIAL_PILOT.md) and [MQ-401](../roadmap/TASKS.md#mq-401-predeployment-engineering-acceptance).

## Addendum · local preview buyer binding (PREVIEW-BINDING, 30 Dec 2026)

Status: decided by Xyrel on 30 Dec 2026 (20:12 PHT, with the Opus acting lead). Code lane PB-Q, not yet merged or rolled out.

- A third, named binding target, **local preview**: only the database `merqloom` on the owner's Docker Desktop preview, reached through the Compose service `postgres`. Never a hosted or shared database. The two disposable proof databases work exactly as before.
- The target is allowed only when `MERQLOOM_C1_BINDING_TARGET=local-preview`, the database name is `merqloom`, the host is `postgres`, the database marker `merqloom.c1_buyer_binding` is `local-preview`, `NODE_ENV` is not production, and `MERQLOOM_C1_BINDING_DATABASE_URL` equals `DATABASE_URL`. Everything else is refused. One function (`modules/buyer-ownership/target.ts`) makes that decision for config, migrations and runtime.
- Real sign-ins create native customers and buyer bindings in that database. Retention matches PROFILE: kept while the account exists, never in logs, sessions or cookies.
- Expired binding nonces are pruned in bounded batches on use and by a scheduled job.
- On the local preview, internal buyer routes answer only a TCP peer inside the explicit Compose subnet, and not its gateway (host-port traffic arrives from the gateway); the Host header is never read.
- A binding is revoked only by the owner's one-binding command. Sign-out and the browser revoke end a session and do not revoke a binding.
- Not covered here: an independent review of the Auth0 tenant settings, the live rollout (each run needs Xyrel's approval), and any hosted deployment. Those stay held.
