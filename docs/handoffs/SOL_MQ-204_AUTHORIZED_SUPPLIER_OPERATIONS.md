# MQ-204 · Authorized supplier operations

**Released to Sol by Astra.** Start from main `0b2afb4b027e3d907e1f6e8af501e74c49142a87` on `feat/MQ-204-authorized-supplier-operations`. [Astra release](https://github.com/XVDev21/merqloom-dev/pull/37#issuecomment-7369395422) · [Disposable dispatch evidence](../verification/MQ-203B-DISPATCH.md) · [Approved merchant pilot](../design/merchant-pilot/PRODUCT_DIRECTION.md) · [Native transaction contract](../decisions/ADR-007-supplier-routing-proof.md#dispatch-and-recovery-contract)

## Product scope

Give the store owner an authenticated Suppliers area after assisted setup. Show import runs, the latest supplier stock observation, mock request status and the action available for each exception. Link to the owned native order where available. Validate safe retry through the disposable mock workflow. Storefront purchasing, deployment dispatch, native allocations missing a verified link and asynchronous-worker recovery stay gated.

### Existing native capabilities

The installed Medusa and Admin SDK are pinned to 2.23.0. The installed Admin routes include users, invitations, stores, sales channels, stock locations, orders, fulfillment creation and shipment. The direct sale and manual fulfillment path already passed the M1 journey. Reuse the native session and the existing catalog, inventory and fulfillment screens. Start with one Admin UI route for the supplier-specific records. Invitation delivery and assisted setup are separate work. [M1 acceptance](../verification/M1_ACCEPTANCE.md) · [Medusa Admin UI routes](https://docs.medusajs.com/learn/fundamentals/admin/ui-routes)

At the MQ-204 baseline, MQ-202 supplied authenticated Admin import start and detail routes. The detail handler looked up a run by ID and projected sanitized status. Apply the same owner and store policy to these routes and the new operations. The current configuration does not enable enterprise RBAC. Native Admin authentication establishes identity, and a configured instance owner is trusted with the instance’s native Admin. A custom supplier permission grants access only to its own protected routes. Staff with limited duties need an independently verified narrow identity and a separate release. [MQ-202 evidence](../verification/MQ-202.md) · [Protected Medusa routes](https://docs.medusajs.com/learn/fundamentals/api-routes/protected-routes) · [Medusa RBAC module](https://docs.medusajs.com/resources/enterprise/rbac)

## Actors and permissions

| Actor | Supplier read | Import start | Retry request |
| --- | --- | --- | --- |
| Bound store owner with an active named Medusa Admin user | View owned imports, freshness, requests and sanitized exceptions when read is granted | Explicit import permission within the accepted MQ-202 validation path | Requires read, explicit retry permission and an eligible disposable request |
| Authenticated Admin user without an active owner binding | Deny | Deny | Deny |
| Guest, buyer, supplier identity or API key | Deny | Deny | Deny |
| Platform operator | Operational access through approved provisioning and recovery procedures | No implicit merchant grant | Manual recovery follows its own operator procedure |
| Internal worker | Durable request and native state through its service context | No merchant route access | Consumes authorized intents and revalidates domain state before acting |

Provision one named, fully trusted native Admin owner out of band. Do not provision staff as native Admin users under this contract. Treat read, import and retry as separate server-side capabilities, with retry and import requiring read. A read-only owner binding is a mode for supplier routes. It does not reduce the owner’s native per-instance Admin privileges. A read-only fixture can exercise this mode without releasing a staff role.

## Ownership and API behavior

Resolve the active Medusa `user` actor ID from session or bearer authentication. Bind it server-side to an active owner grant, the deployment’s native store ID, approved channel IDs and approved supplier/location associations. Load the binding from trusted deployment configuration for the pilot. Validate the native user and store before using it. Apply revocation or a binding change before accepting another action. Owner transfer stays an assisted operator procedure.

Derive the working scope from that binding. Ignore caller-supplied ownership claims. Lists and counts apply the scope before pagination. For detail and retry, verify the associated supplier is allowed, the native order belongs to an approved channel, the linked cart agrees when applicable, and any native fulfillment belongs to that order and supplier location. An import run must belong to an allowed supplier. Where ownership can be proven but links are incomplete, show a sanitized reconciliation exception and withhold retry. Deny access where ownership is ambiguous. A channel or publishable key provides commerce routing data within the deployment’s trust boundary.

Use explicit server checks on every supplier endpoint. Deny unauthenticated or unsupported actors, return forbidden for a missing capability, and use the same not-found response for an unknown or out-of-scope object. GET requests have no commerce side effects. Require same-origin protection for cookie-authenticated writes and bounded request validation. Send private, non-cacheable responses. Reject secret Admin API keys for these human actions, including direct HTTP requests. The UI gets action availability from the API. Apply the same policy again when it submits a write.

## Private exception detail and retry

The owner view may disclose scoped request, import run and native order references, status, attempt count, next eligible time, freshness, approved failure codes and an actionable next step. Keep provider responses, credentials, raw errors and traces, payloads, customer addresses and contact data, raw CSV and internal ownership or lease tokens out of the projection, audit output, and browser logs. Merchant exception detail stays in Admin. Supplier acknowledgment describes mock acceptance. Native fulfillment is authoritative for shipment and tracking.

A permitted retry queues reconciliation of an existing request with a recorded retryable failure whose backoff has elapsed. A pending first send follows normal dispatch. An accepted request offers status only. Under the durable supplier/request gate, verify the active permission and object scope at the write boundary, the committed native links and acceptable payment/stock state, the original request key and payload digest, an available attempt, and the backoff and lease state. Check for a prior simulated acknowledgment before allowing a resend. Carry forward the original order, fulfillment, request key and attempt count. An in-flight or ambiguous operation, stale state, canceled order, unreconciled acknowledgment, permanent failure or exhausted attempt budget cannot be reopened by a merchant. Preserve the documented operator recovery path. A stale lease alone gives no proof that native work stopped.

Accept a bounded idempotency key and the observed attempt for the merchant action. Repeat delivery for the same request and attempt reads the committed receipt after authentication and scope checks. It can read that receipt while the write gate is occupied. A changed intent or a new click against a superseded attempt conflicts. Commit the request to reconcile and its audit entry together. Audit the authorized actor, owned request, server time, allowlisted reason and outcome. Record an actual provider attempt only through the existing dispatcher. Replayed and concurrent clicks must produce one effective action. Return queued or reconciled status only after its durable write succeeds. Keep the action disabled outside the verified disposable environment until separately authorized.

## Implementation handoff

Sol implements on one shared-checkout branch and leaves the PR open for Astra. Apply permission and ownership checks first, then add the scoped queries and Admin route, then wire the authorized retry into mock reconciliation. Preserve native Medusa authority and reuse the MQ-202 audit projection. Keep fixture data unpublished. Any schema or runtime promotion beyond the approved disposable scope requires a separate decision.

Run the following acceptance checks with hosted or unpublished disposable services and synthetic identities.

| Check | Expected evidence |
| --- | --- |
| Actor and capability matrix | Bound owner reads owned objects. A read-only binding cannot import or retry. Revocation blocks a later write from the same authenticated session. Guest, customer, API-key and unbound Admin requests fail. Cover native session and bearer entry points. |
| Ownership and discovery | Foreign supplier, wrong channel, cross-store and unknown IDs produce no leaked records or counts. Include import detail/start and request list/detail/retry. Forged scope inputs cannot expand results. An unresolved owned link produces a sanitized exception with no retry. |
| Audit and replay | Repeated idempotency key and concurrent requests yield one effective audited action. Same key with changed input conflicts. Acknowledgment recovery, cooldown, capped attempts and an existing lease cannot duplicate dispatch or native fulfillment. Disabled modes create no action or attempt. |
| Exception states | Accepted, failed, stale, canceled, active, ambiguous and exhausted requests have accurate actions and wording. An eligible retry retains the same request key and native links. Mock acknowledgment does not set shipment or tracking. |
| Privacy and regression | Seed synthetic secret, raw error, CSV and customer-data sentinels and confirm their absence from projected responses, audit output, browser/network logs and buyer surfaces. Native Admin direct fulfillment, existing checkout and supplier proof routing still pass. |
| Rendered operator flow | Capture desktop and phone views for empty, loaded, forbidden, retry pending, and error recovery. Verify keyboard, focus and reduced motion where applicable. Compare access and behavior over direct HTTP as well as the UI. |

Use adaptive code verification for the exact-head checks, Playwright for the rendered walkthrough, and the applicable frontend skills listed in [AGENTS.md](../../AGENTS.md). Record lint, typecheck, builds, focused actor and concurrency tests, Foundation and Compose push and PR results, and the remaining gates. MQ-205 owns the separate end-to-end acceptance decision.
