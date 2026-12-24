# C5a · Supplier mapping review and exception queue

Version 1 · contract · 24 December 2026 · design base `07e5f3de9ae5053f4a7b68c6726bbc0e867e08d8` · author Opus (acting lead)

**Status:** Xyrel approved this contract and decisions E1 to E5 on 24 December 2026. Implementation starts only after this contract merges and a dated START is recorded in the common Git handoff directory.

**Goal.** An operator decides explicitly which supplier SKU supplies each of the merchant's variants. The operator records the supplier's cost in its own currency and sees one queue of everything that stops a supplied variant from selling, each with a safe next action.

**What the current code does.** MQ-202 creates a mapping as a side effect of a stock CSV import, and only for one fictional demo target.

**What C5a changes.** Under its gate, a mapping is created only by operator review. The import only updates stock for approved mappings.

**What C5a does not do.** It sends nothing to a supplier. Dispatch (C5b) waits for verified C4 payment and O6.

The following remain in force:
- the [pilot plan](../roadmap/COMMERCIAL_PILOT.md);
- [ADR-008](../decisions/ADR-008-commercial-pilot.md), including explicit USD prices, original supplier costs kept in their own currency, no automatic FX, and single-source carts;
- [ADR-007](../decisions/ADR-007-supplier-routing-proof.md);
- the MQ-201 to MQ-205 proof boundaries.

The [MQ-204](../verification/MQ-204.md) owner binding is the only operator authority.

## Amendment 1 · contract review · 24 December 2026

This amendment resolves Sonnet's review (`20261224-C5-SONNET-REVIEW.md`, 5 blocking and 9 non-blocking findings). Where it conflicts with the rest of this contract, it governs. It keeps Xyrel's approved scope and decisions E1 to E5. It is an engineering correction, not a scope change.

### A1 · A proof-only module; the base supplier tables are untouched (B1)

- **Where review data lives.** A new module, `supplier-review`, holds all review data. `medusa-config.ts` loads it only when `MERQLOOM_C5_MAPPING_PROOF=yes`, like `merchant-quote`. Its guarded migration refuses to run without the marker, and it never runs on an ordinary installation.
- **Nothing in `supplier` changes:** no migration, model, index or service. MQ-201's soft-delete reservation of `(supplier_id, external_sku)` and its test stay as they are. No unconditional migration exists.
- **When base rows are created.** A draft creates no base `supplier_mapping` row and no native link. Approval creates both through the existing `createSupplierMappingWorkflow`, so MQ-201's compensation applies.
- **A retired SKU stays reserved.** A `(supplier, external SKU)` pair that already has a base row can't be drafted again; it answers `409 SUPPLIER_SKU_RESERVED`. That covers retired, approved and legacy rows.
  - Known limit: an approved mapping to the wrong variant can be retired, but its SKU can't be reused in C5a. That recovery is a later, separately reviewed procedure.
  - A wrong draft never reached the base table, so retiring it frees the SKU.
- **Gate off:** nothing reads the new module, and every supplier path is byte-for-byte today's.

### A2 · Retire dismisses the native link; who reads what (B2)

- **On an approved mapping, retire:**
  1. dismisses the variant ↔ mapping link through the native link service;
  2. records the retirement, in one guarded sequence.

  The base row stays, without a link, so it keeps its SKU reserved.
- **Eligibility needs no change.** `eligibility.ts` counts only undeleted links, so a replacement for the same variant becomes eligible once it's approved. A retired base row resolves to `MAPPING_UNAVAILABLE`, which is correct.
- **No edits to these readers:** `eligibility.ts`, `routing-proof.ts`, `proof-checkout.ts` and `api/admin/supplier/overview/route.ts`. The new mapping and exception routes supply everything C5-U needs.
- **Import under the gate:** `import-plan.ts`, `import-execution.ts` and the import workflow check review status. A row writes stock only when its base mapping has an `approved` review row. Otherwise the row is reported as `UNMAPPED` or `NOT_APPROVED` and skipped.
- **Proof catalog metadata.** Supplied variants in the proof keep the existing product metadata, `source: supplier` and `synthetic: true`, that eligibility requires. Changing that rule for a real catalog belongs to C5b.

### A3 · Model (B5, N2, N3)

**`supplier_mapping_review`** (module `supplier-review`):

| Field | Rule |
| --- | --- |
| `id` | Prefix `smrev` |
| `supplier_id`, `external_sku`, `variant_id` | Set at draft time and never changed |
| `mapping_id` | Null until approval; for legacy adoption, set from the start |
| `status` | `draft`, `approved` or `retired` |
| `origin` | `review` or `legacy-import` |
| `cost_amount`, `cost_currency` | Nullable. An integer number of minor units ≥ 0, and three uppercase letters. |
| `cost_updated_at` | Set on every effective cost change |
| `drafted_by`, `approved_by`, `retired_by` | Native Admin user IDs taken from the request actor |
| `created_at` | The draft time |
| `approved_at`, `retired_at`, `retire_reason` | |
| `revision` | Starts at 1 |

Partial unique indexes, where `status` is `draft` or `approved`:
- one row per variant;
- one row per `(supplier_id, external_sku)`.

**`supplier_mapping_request`:**
- Fields: `owner_id`, `idempotency_key`, `digest` (SHA-256 of the canonical body), `review_id`, `created_at`.
- Unique on `(owner_id, idempotency_key)`. It's kept for the life of the proof database; there is no expiry in C5a.

**`supplier_mapping_audit`:**
- Fields: `id`, `review_id`, `actor_id`, `action`, `from_revision`, `to_revision`, `created_at`.
- It holds no cost values or request bodies.

**State machine.** Anything not listed answers `409 INVALID_STATE` and writes nothing.

| From | Action | To | Notes |
| --- | --- | --- | --- |
| (none) | draft | `draft` | Idempotency key required |
| legacy base row without a review row | adopt | `draft` | `origin: legacy-import`, `mapping_id` set. Idempotency key required. |
| `draft` | approve | `approved` | Needs cost, a published variant in scope, and no base row for the SKU (unless legacy). Creates the base row and link, or for legacy keeps the existing ones. |
| `draft`, `approved` | cost | same | Identical values are a no-op that returns the current state, with no revision change |
| `draft`, `approved` | retire | `retired` | Approved: dismiss the link first |

**Writes.** Every write:
- locks its review row (`SELECT … FOR UPDATE`) inside one transaction;
- checks the exact revision;
- relies on the partial unique indexes for concurrent drafts.

**409 body (N1).** Every 409, whether for a stale revision, an invalid state or a reserved SKU, includes the current sanitized mapping and its revision. A client that lost the response can then see that its own write landed.

**Legacy rows (B5).** Under the gate, a base mapping with no review row:
- is listed with the computed status `legacy`;
- has the blocking kind `LEGACY_UNREVIEWED`, with `ageFrom` set to the base row's `created_at` and action `adopt-legacy`;
- is not written to by the import until it's adopted and approved.

### A4 · Exceptions (B3, B4, N4 to N6, N8)

- **`exceptions.ts`** is a pure function with this signature:

  ```
  exceptionsFor(snapshot, now) → Exception[]
  ```

  - It never mutates its input.
  - Timestamps stay UTC strings and are compared with `compareUtc` and `isUtcTimestamp` from `time.ts`.
  - It calls `decideFreshness` itself, using the snapshot's freshness inputs.
  - Invalid input, or `INVALID_CONFIGURATION`, throws `ExceptionInputError`. It never returns an empty list. The route answers that with `500 EXCEPTIONS_UNAVAILABLE` and never shows an empty queue.

- **The snapshot.** C5-S builds it.

  | Part | Fields |
  | --- | --- |
  | `review` | `id`, `status` (`draft`, `approved`, `retired` or `legacy`), `origin`, `createdAt`, `approvedAt`, `retiredAt`, `costUpdatedAt`, `costAmount`, `costCurrency` |
  | `variant` | `available` (not deleted, product published, in the store's sales channel) and `usdPrice` |
  | `freshness` | The `decideFreshness` inputs, except `now`: `mappingLinked`, `latestRefresh`, `observation`. `latestRefresh` is derived as `eligibility.ts` derives it. |
  | `run` | `status`, `createdAt`, `completedAt`, or null |

  `variant.usdPrice` is one of:
  - `null`, for no base USD price;
  - `'invalid'`;
  - a safe integer of minor units, converted by the route from Medusa's decimal major-unit amount. The conversion takes exactly two or fewer decimal places, never uses floating point, and never rounds. Anything else is `'invalid'`.

- **Kinds.**
  - `blocking: true` means the variant can't be sold through this mapping. C5b reads this flag.
  - The `ageFrom` for an approved legacy row uses its `created_at` wherever this table says "approved at".

  | Kind | Applies to | Condition | `ageFrom` | Action | Blocking |
  | --- | --- | --- | --- | --- | --- |
  | `LEGACY_UNREVIEWED` | legacy | No review row | Base `created_at` | `adopt-legacy` | yes |
  | `DRAFT_WAITING` | draft | Always | `createdAt` | `review-draft` | yes |
  | `COST_MISSING` | draft, approved | No cost or currency | `createdAt` | `add-cost` | yes |
  | `VARIANT_UNAVAILABLE` | approved | `variant.available` is false | `approvedAt` | `retire-or-republish` | yes |
  | `PRICE_MISSING_USD` | approved | `usdPrice` is null | `approvedAt` | `ask-for-usd-price` | yes |
  | `PRICE_INVALID_USD` | approved | `usdPrice` is `'invalid'` | `approvedAt` | `ask-for-usd-price` | yes |
  | `PRICE_AT_OR_BELOW_COST` | approved | Cost currency is USD and price ≤ cost | Later of `approvedAt` and `costUpdatedAt` | `review-price-or-cost` | no (E3) |
  | `COST_CURRENCY_DIFFERS` | approved | Cost currency isn't USD | Later of `approvedAt` and `costUpdatedAt` | `confirm-margin-manually` | no (E3) |
  | `MAPPING_UNAVAILABLE` | approved | Freshness reason | `approvedAt` | `check-variant-stock-setup` | yes |
  | `STOCK_STALE` | approved | `STALE` | `observedAt` | `import-fresh-stock` | yes |
  | `OUT_OF_STOCK` | approved | `OUT_OF_STOCK` | `observedAt` | `check-supplier-stock` | yes |
  | `STOCK_UNKNOWN` | approved | `UNKNOWN` | The run's completion time, else its creation time, else `approvedAt` | `import-fresh-stock` | yes |
  | `STOCK_FUTURE` | approved | `FUTURE` | The run's completion time, else its creation time, else `approvedAt`; never the future value | `check-supplier-stock` | yes |
  | `REFRESH_FAILED` | approved | `REFRESH_FAILED` | The run's completion time, else its creation time | `import-fresh-stock` | yes |
  | `REFRESH_PENDING` | approved | `REFRESH_PENDING` | The run's creation time | `wait-for-import` | yes |
  | `RECONCILIATION` | approved | `RECONCILIATION` | The run's creation time | `escalate-import` | yes |

- **Rules for combining kinds.**
  - A retired review row has no exceptions.
  - `VARIANT_UNAVAILABLE` suppresses every price, cost-margin, mapping and stock kind for the same mapping.
  - Otherwise every applicable kind is returned. At most one freshness kind applies.
  - `escalate-import` never offers a button that clears anything. MQ-202's rule still holds: escalate, don't clear.
  - An approved mapping with no blocking exception passes C5a's checks. Payment and dispatch remain C4 and C5b.

- **Order.**
  1. `ageFrom` ascending, compared as UTC strings;
  2. then table order of kind;
  3. then the review ID, or the base mapping ID for legacy rows.

- **Route.**
  - `GET exceptions` returns `asOf`, which is the database `now()` that it passes to the function.
  - Each item carries `ageFrom` and `ageSeconds`, computed against `asOf` and never below 0.

### A5 · Access, interface, reservations and order (B2, N7, N9)

**Access (`access.ts`).**
- The capability list gains `map`, and its maximum length goes from 3 to 4.
- A `map` write still needs `read`, as `supplierGrant` already requires.
- My search found no existing test that pins the length. If one does, C5-S names it to Opus before editing it.

**Interface (C5-U).**
- It keeps the existing pattern: `fetch` with same-origin credentials, `@tanstack/react-query` and `@medusajs/ui`. There's no `js-sdk`, and no dependency edit.
- New sections go in their own files under `apps/backend/src/admin/routes/suppliers/**`. Detail routes may sit there too.
- Each write uses `useMutation`, with its own pending, conflict and retry states. The idempotency key stays stable for each observed revision.
- Colours come only from `@medusajs/ui` tokens and `Badge` colours, and the CSS sets no colours.
- The browser spec follows the phase format of `scripts/platform-browser.js`. Opus's runner serves the built Admin and signs in a synthetic bound operator.

**Reservations.** These replace the C5-S and C5-I rows in the table below. C5-Q and C5-U are unchanged.

| Lane | Exact paths |
| --- | --- |
| C5-S (Sonnet) | `apps/backend/src/modules/supplier-review/**` (index, service, models, guarded migration, `mapping-review.ts`), `apps/backend/src/modules/supplier/import-plan.ts`, `apps/backend/src/modules/supplier/import-execution.ts`, `apps/backend/src/workflows/import-supplier-csv.ts`, `apps/backend/src/api/admin/supplier/access.ts`, `apps/backend/src/api/admin/supplier/mappings/**`, `apps/backend/src/api/admin/supplier/exceptions/route.ts`, `apps/backend/src/api/middlewares.ts`, `apps/backend/medusa-config.ts`, `scripts/supplier-mapping-api.test.mjs`, `docs/verification/C5-MAPPING-API.md` |
| C5-I (Opus) | `scripts/c5-runner.mjs` |

`create-supplier-mapping.ts` is called, not edited. These files are not reserved and must not change:
- `apps/backend/src/modules/supplier/{models,migrations,index.ts,service.ts,eligibility.ts,routing-proof.ts,proof-checkout.ts}`;
- `api/admin/supplier/overview/route.ts`.

**Order.** Unchanged. C5-Q starts at the START. Its test list follows the review's "For C5-Q" section, with this amendment's kinds, `ageFrom` rules, order, suppression and throws.

### A6 · Addendum after Sonnet's confirmation (24 December 2026)

Sonnet confirmed that A1 to A5 resolve B1 to B5. These answers settle the follow-up questions.

**Q1. References in the snapshot.**
- The snapshot adds `review.supplierCode`, `review.externalSku` and `variant.sku`.
- For a legacy row, `review.id` is the base mapping ID.
- Each exception's `reference` is `{supplierCode, externalSku, variantSku}`.

**Q2. Ordering.** `exceptions.ts` also exports `orderExceptions(list)`. This is the only cross-mapping ordering. The route calls `exceptionsFor` once per snapshot, then `orderExceptions` on the combined list. Each exception carries its `mappingRef` (the review ID, or the base mapping ID for a legacy row) for the tie-break.

**C5-Q defaults, accepted.**
- `now` is a `Date`; every other timestamp is a UTC string.
- `ExceptionInputError` is exported from `exceptions.ts`.
- The function throws on:
  - a bad timestamp or status;
  - a cost or price that isn't a safe integer, or is negative;
  - a cost without a currency, or a currency without a cost;
  - `latestRefresh` set while `run` is null;
  - a `run.status` that contradicts `latestRefresh`.
- `run` is the run that decided `latestRefresh`.

**S1. Approval spans two systems.** Approval runs in this order:
1. Lock the review row.
2. Run `createSupplierMappingWorkflow`.
3. Set `mapping_id` and `approved`, and audit, in one transaction.

If step 3 fails, a retry with the same revision **claims** the existing base row instead of answering `SUPPLIER_SKU_RESERVED`. It claims the row only if all of these hold:
- the row has the same supplier and SKU;
- its only undeleted link points to the review row's variant;
- no review row references it.

Anything else is `SUPPLIER_SKU_RESERVED`. The C5-S tests force a failure after the workflow and before step 3, then prove that the retry claims the row once.

The retire mirror needs no claim. A failed retire leaves the review row approved with its link dismissed: it fails closed, and a retry completes it.

**S2. Superseded sections.** The sections below (Model, Operator API, Exception queue, Lanes and reservations, Rollback) are kept as the approved record. Each one is marked where Amendment 1 replaces it, and **only A5's reservation table is used for the START.**

**S3. Error codes.** Error codes use the existing upper-case style: `SUPPLIER_SKU_RESERVED`, `INVALID_STATE`, `REVISION_CONFLICT`, `IDEMPOTENCY_CONFLICT`, `EXCEPTIONS_UNAVAILABLE`.

### A7 · Wire contract and interface lane (Co-Engineer's review, 24 December 2026)

This section resolves the Co-Engineer's interface review (`20261224-C5-COENG-REVIEW.md`, 7 blocking and 11 non-blocking findings). Xyrel added the Co-Engineer on 24 December and asked Opus to split the work, so **C5-U moves to the Co-Engineer**. A7 is binding on C5-S and C5-U alike.

**Wire shapes (B1, B3, N1, N4, N8).** All routes sit under `/admin/supplier/`.

```ts
type MappingView = {
  id: string                          // review ID; base mapping ID for a legacy row
  status: 'legacy' | 'draft' | 'approved' | 'retired'
  origin: 'review' | 'legacy-import'
  revision: number | null             // null for a legacy row
  supplierId: string; supplierCode: string; externalSku: string
  variant: {id: string; productId: string | null; sku: string | null; title: string | null} | null
  linked: boolean | null              // approved: whether the native link exists; otherwise null
  cost: {amount: number; currency: 'USD' | 'PHP'} | null   // amount in minor units
  createdAt: string; approvedAt: string | null; retiredAt: string | null; retireReason: string | null
}
// GET  mappings?status=&supplier=<supplierId>&offset=  -> {mappings: MappingView[]; nextOffset: number | null; canMap: boolean}
//      pages of 50, newest createdAt first, then id
// GET  mappings/:id                                    -> {mapping: MappingView; canMap: boolean}
// POST mappings                {supplierId, externalSku, variantId, cost?: {amount, currency}, idempotencyKey}
// POST mappings/:id/adopt      {idempotencyKey}        (:id is the base mapping ID of a legacy row)
// POST mappings/:id/approve    {revision}
// POST mappings/:id/cost       {revision, cost: {amount, currency}}
// POST mappings/:id/retire     {revision, reason}
//      every POST success      -> {mapping: MappingView}
// errors                       -> {error: {code: string}; mapping?: MappingView}
// GET  exceptions -> {asOf: string; exceptions: {kind, owner, blocking, action, ageFrom, ageSeconds, mappingRef,
//                     reference: {supplierCode, externalSku, variantSku: string | null}}[]}
```

- **`canMap`** is true when the binding grants `map`. The interface hides write controls when it is false.
- **Gate detection.** The interface detects the gate by `GET mappings`. A 404 hides both sections, with no loading flash. This extra 404 on the gate-off Suppliers screen is accepted.
- **Null SKUs.** `reference.variantSku` and `variant.sku` may be null. C5-Q must not throw on a null variant SKU. A6's snapshot field `variant.sku` is `string | null`.
- **`linked: false`** on an approved row means a retirement wasn't finished. The interface shows "Retirement not finished" with a retry, instead of the stock-setup action.

**Adopt (B2).**
- The variant comes from the legacy row's single undeleted native link.
- A legacy row with no link, or with more than one, answers `409 INVALID_STATE`.

**Write outcomes (B4).** Checks run in this order: request shape, scope, revision, state, then the rest. A lost write retried with its old revision therefore always answers `REVISION_CONFLICT`.

| Case | Answer |
| --- | --- |
| Malformed body | `400 INVALID_REQUEST` |
| Unsupported currency | `400 UNSUPPORTED_CURRENCY` |
| Unknown or out-of-scope mapping or supplier | `404 SUPPLIER_MAPPING_NOT_FOUND`. Both cases are identical. |
| Stale revision | `409 REVISION_CONFLICT` |
| Transition not allowed | `409 INVALID_STATE` |
| Variant already has a draft or approved row | `409 VARIANT_ALREADY_MAPPED` |
| SKU held by a draft or approved row, or by a base row (A1, A6) | `409 SUPPLIER_SKU_RESERVED` |
| Approve without cost | `409 COST_REQUIRED` |
| Variant not available at draft or approve | `409 VARIANT_UNAVAILABLE` |
| Same key, different body | `409 IDEMPOTENCY_CONFLICT` |

A 409 carries `mapping` only when that mapping is inside the caller's grant. Otherwise it is omitted. That covers collisions with another supplier's rows, and an out-of-scope stored idempotency row.

**Cost units (B5).**
- Supported currencies form a closed list for the proof: `USD` and `PHP`, both with two decimal places. Anything else answers `400 UNSUPPORTED_CURRENCY`.
- The wire carries an integer number of minor units, which is a safe integer ≥ 0, and the server validates it.
- The form accepts a major-unit decimal string and converts it with string arithmetic only: at most two decimal places, no floating point, no rounding.
- Saved costs are always shown with their currency code.

**Skipped import rows (B6, N6).**
- **Gate on:**
  - The `POST imports` response adds `skipped: {row: number; code: 'UNMAPPED' | 'NOT_APPROVED'}[]`.
  - It is stored in a `supplier-review` table keyed by run ID, so an idempotent replay returns the same list.
  - The single-pair import pin in `import-plan.ts` is lifted for mappings approved in `supplier-review`, so the acceptance matrix can produce stock kinds from real state for any approved mapping.
- **Gate off:** the response and the pin are unchanged.
- **Reservations.** C5-S's reservation adds `apps/backend/src/modules/supplier/import-audit.ts` and `apps/backend/src/api/admin/supplier/imports/route.ts`. Gate-off output from both must stay byte-for-byte identical, and C5-S tests that.

**Variant picker (N2).** The draft form searches with native `GET /admin/product-variants?q=`. The server alone enforces availability and channel scope, and the interface shows its refusal. Supplier choices come from the overview `sources`.

**Other interface rules (N3, N5, N7, N9, N10).**
- **Idempotency keys.** One key per distinct draft or adopt body, reused on retry and replaced when any field changes. Approve, cost and retire retry with the same revision. A 409 whose `mapping` already shows the intended result counts as landed.
- **Demo badge.** Under the gate, the existing stock panel's badge is labelled as the demo import SKU's stock.
- **Retire.**
  - Reasons are `supplier-discontinued`, `wrong-sku`, `replaced` and `merchant-request`.
  - Retiring an approved mapping first asks for confirmation through a `@medusajs/ui` prompt, never a browser dialog, and says that the SKU can't be reused.
- **Browser checks** cover 320, 390, 768, 1280 and 1440 px, in light, dark and system themes, plus 200% text.
- **Types.** C5-U declares its own wire types under `suppliers/**`. C5-I checks them against C5-S at integration.

**C5-U reservation and red baseline (B7, N11).**

| Lane | Writer | Worktree and branch | Exact paths |
| --- | --- | --- | --- |
| C5-U | Co-Engineer | `~/merqloom-c5-u-coeng`, `feat/c5-mapping-admin` | `apps/backend/src/admin/routes/suppliers/**`, `scripts/supplier-mapping-view.test.mjs`, `scripts/supplier-mapping-browser.js`, `docs/verification/C5-MAPPING-BROWSER.md` |

- `supplier-mapping-view.test.mjs` tests pure view logic offline, and gives C5-U its red baseline:
  - amount conversion;
  - outcome-to-message mapping;
  - idempotency key stability;
  - action links.
- C5-I delivers an Admin browser stage early. Its control contract is:
  - `globalThis.C5 = {phase, base, control}`;
  - control endpoints for bound, unbound and read-only operators;
  - seeding: supplier, variants, a legacy row, and stock at a chosen age;
  - one-shot faults (`down`, `lose`, `hold`) per route;
  - a state endpoint.
- The browser spec runs only through C5-I. Until that stage exists, browser phases are iteration, never acceptance.

## Release boundary

**Not authorized:**
- real suppliers, supplier names, SKUs, costs or credentials;
- supplier network calls;
- dispatch or purchase requests;
- payment or email providers;
- deployment;
- published ports or retained services;
- host database access;
- dependency edits;
- merchant-facing changes;
- new native Admin roles.

**Test data:** fictional suppliers, SKUs and costs, in a disposable stack only.

**Gate off:** with the C5 gate off, current behaviour is unchanged.
- The MQ-202 demo import still creates its single demo mapping.
- The MQ-203a and MQ-203b proofs and the MQ-204 Suppliers screen behave exactly as today.
- C5 routes return an empty private 404 before authentication.

## Owner decisions

**Decided 24 December 2026:** Xyrel accepted every recommendation. E5's value holds for the proof only. A real supplier needs O4's limit.

| ID | Decision | Recommendation | Needed |
| --- | --- | --- | --- |
| E1 | How mappings are created | **Operator review only.** Under the gate a CSV import never creates or changes a mapping. Rows for unmapped SKUs are reported and skipped. | Before START |
| E2 | Who approves a mapping | **The bound operator, recording who drafted and who approved.** The pilot has one operator, so a second approver isn't required. A second approver can be added later without a data change. | Before START |
| E3 | Supplier cost at or above the USD price | **Approval allowed, but the mapping stays in the queue as `PRICE_AT_OR_BELOW_COST` until the price or cost changes.** A cost in another currency is never converted. It shows as `COST_CURRENCY_DIFFERS`, so the margin is unverified. | Before START |
| E4 | Merchant visibility | **None in C5a.** The merchant workspace is unchanged. What a merchant sees about supplied items is decided with C5b and O4. | Before START |
| E5 | Stock age limit | **15 minutes, the existing freshness rule, for the proof only.** The real limit is part of O4 and is needed before any real supplier. | Before real supplier |

## Gate

Both of the following are required. Otherwise every C5 route answers an empty private 404 before authentication, and the import keeps its MQ-202 behaviour.
1. The environment variable `MERQLOOM_C5_MAPPING_PROOF=yes` on the backend.
2. The database marker `merqloom.c5_mapping=enabled`, a database-level setting (`pg_db_role_setting`, setrole 0), as in C3.

The marker check follows C3's caching rule: the answer is cached for the life of the process, and only a failed query is retried.

## Model

> **Superseded by Amendment 1 (A1, A3)** wherever the two differ.


A guarded, additive migration extends `supplier_mapping`. It runs only when the marker is present, and it refuses to run without it.

| Field | Rule |
| --- | --- |
| `status` | `draft`, `approved` or `retired`. Existing rows become `approved` with origin `legacy-import`, so the gate-off demo keeps working. |
| `origin` | `review` or `legacy-import` |
| `supplier_cost_amount` | Integer in minor units, ≥ 0. Required for approval. |
| `supplier_cost_currency` | Three uppercase letters (ISO 4217). Required for approval. Never converted. |
| `drafted_by`, `approved_by`, `retired_by` | The native Admin user ID taken from the authenticated request, never from the body |
| `approved_at`, `retired_at`, `retire_reason` | `retire_reason` is one of `supplier-discontinued`, `wrong-sku`, `replaced`, `merchant-request` |
| `revision` | Integer starting at 1. Each change needs the exact current revision; a mismatch writes nothing and answers 409. |

**Invariants**, enforced by partial unique indexes and checked inside one transaction:
- A variant has at most one mapping that isn't retired.
- A `(supplier, external_sku)` pair has at most one mapping that isn't retired.
- A retired mapping is never revived. A replacement is a new draft.
- The existing uniqueness on `(supplier_id, external_sku)` becomes partial on these terms.

**Variant scope.** The variant must belong to the deployment's store and must be published. Price checks use the variant's base USD price. A missing USD price is itself an exception. No other currency is ever relabelled.

## Operator API

> **Superseded by Amendment 1 (A2, A3, A6 for the import, state machine and error codes)** wherever the two differ.


These are native Admin routes under `/admin/supplier/`. Each request:
- is authenticated as a native Admin user;
- rereads the MQ-204 owner binding;
- requires a new binding permission `map` for writes and `read` for reads (the capability list in `access.ts` gains `map`, and its maximum length goes from 3 to 4; existing binding files stay valid);
- for writes, requires the configured Admin origin;
- is scoped to the binding's suppliers.

| Route | Behaviour |
| --- | --- |
| `GET mappings?status=&supplier=` | Sanitized list: ID, supplier code, external SKU, variant ID, variant SKU and title, status, cost and currency, drafted, approved and retired times, revision. Paged by 50. |
| `POST mappings` | Create a draft from `{supplierId, externalSku, variantId, costAmount?, costCurrency?, idempotencyKey}`. Replaying the same key with the same body returns the original result; a changed body answers 409. |
| `POST mappings/:id/approve` | `{revision}`. Requires cost and currency, a published variant in scope, and no other mapping for the variant or SKU that isn't retired. |
| `POST mappings/:id/cost` | `{revision, costAmount, costCurrency}`. Allowed on draft and approved mappings, and recorded. |
| `POST mappings/:id/retire` | `{revision, reason}`. Allowed on draft and approved mappings. |
| `GET exceptions` | The queue below, oldest first. |

Responses:
- They use fixed error codes and `Cache-Control: private, no-store`.
- They never carry CSV content, database errors, binding contents or another supplier's data.
- Every write is audited, with actor, action, mapping, from and to revision, and time.

**Import change, under the gate.** `POST /admin/supplier/imports` writes stock only for approved mappings. It reports every other row as `UNMAPPED` or `NOT_APPROVED` with its row number, and creates nothing. The existing limits, idempotency, freshness and reconciliation rules don't change.

## Exception queue

> **Superseded by Amendment 1 (A4, A6)** wherever the two differ.


`exceptions.ts` is a pure function. It takes a snapshot of one mapping, its variant, its USD price, its latest import run and its latest observation, plus the current database time. It returns zero or more exceptions. The route reads the snapshots; the function decides.

Each exception has:
- a `kind`;
- an `owner` (always `operator` in C5a);
- an `ageFrom` timestamp;
- the `reference` (supplier code, external SKU, variant SKU);
- one `action` code.

| Kind | Condition | `ageFrom` | Action |
| --- | --- | --- | --- |
| `DRAFT_WAITING` | Status draft | Drafted at | `review-draft` |
| `COST_MISSING` | Draft without cost or currency | Drafted at | `add-cost` |
| `VARIANT_UNAVAILABLE` | Approved, but the variant is unpublished, deleted or out of scope | Approved at | `retire-or-republish` |
| `PRICE_MISSING_USD` | Approved, and the variant has no base USD price | Approved at | `ask-for-usd-price` |
| `PRICE_AT_OR_BELOW_COST` | Same currency, and the USD price is at or below the cost | The later of approved at and the latest cost change | `review-price-or-cost` |
| `COST_CURRENCY_DIFFERS` | Cost currency isn't USD | Approved at | `confirm-margin-manually` |
| `STOCK_STALE`, `STOCK_UNKNOWN`, `STOCK_FUTURE`, `OUT_OF_STOCK`, `REFRESH_FAILED`, `REFRESH_PENDING`, `RECONCILIATION` | From the existing `decideFreshness` reasons for an approved mapping | Observation time, or else the import run's completion or start time | `import-fresh-stock`, `check-supplier-stock`, `resolve-import` |

The exact mapping from each freshness reason to its action is part of the C5-Q tests.

**Rules:**
- An approved mapping with no exception is sellable as far as mapping and stock are concerned. Payment and dispatch remain C4 and C5b.
- A retired mapping has no exceptions.
- Exceptions are never stored, so they can't go stale; they're recomputed on each read.
- A failed read is an error, never an empty queue.

## Interface (native Admin, `/app/suppliers`)

The existing Suppliers screen keeps its current sections. Under the gate it adds two:
- **Mappings:** a draft form, review with approve, cost and retire, and status filters.
- **Exceptions:** the queue, showing kind, reference, age and next action, with each action linking to the right mapping or import.

Design rules:
- Medusa Admin's native UI components and tokens, and no new colours.
- Every state is real: loading, empty, a failed read with retry, conflict (stale revision, with a reload), and denied.
- A queue that is clear says so; a failed read never looks clear.
- Keyboard, visible focus, 200% text, and 1280 and 1440 px, as Admin is a desktop tool.
- Merchant surfaces are unchanged.

## Lanes and reservations

> **Superseded by Amendment 1 (A5: its reservation table is the one used for the START)** wherever the two differ.


Implementation starts from accepted main containing this contract, after a dated START that pins the full SHA. Each lane has one worktree and one writer, and no unrelated paths. Opus reviews every lane line by line and owns integration and acceptance. Each merge needs Xyrel's yes.

| Lane | Writer | Worktree · branch | Exact paths |
| --- | --- | --- | --- |
| C5-Q, backend qualification (Xyrel, 24 Dec) | Sonnet | `~/merqloom-c5-q-sonnet` · `feat/c5-exceptions` | `apps/backend/src/modules/supplier/exceptions.ts`, `scripts/supplier-exceptions.test.mjs` |
| C5-S, producer, after C5-Q is accepted | Sonnet | `~/merqloom-c5-s-sonnet` · `feat/c5-mapping-api` | `apps/backend/src/modules/supplier/models/supplier-mapping.ts`, one new migration under `apps/backend/src/modules/supplier/migrations/`, `apps/backend/src/modules/supplier/mapping-review.ts`, `apps/backend/src/modules/supplier/import-plan.ts`, `apps/backend/src/modules/supplier/import-execution.ts`, `apps/backend/src/workflows/import-supplier-csv.ts`, `apps/backend/src/workflows/create-supplier-mapping.ts`, `apps/backend/src/api/admin/supplier/access.ts`, `apps/backend/src/api/admin/supplier/mappings/**`, `apps/backend/src/api/admin/supplier/exceptions/route.ts`, `scripts/supplier-mapping-api.test.mjs`, `docs/verification/C5-MAPPING-API.md` |
| C5-U, Admin interface | Sonnet | `~/merqloom-c5-u-sonnet` · `feat/c5-mapping-admin` | `apps/backend/src/admin/routes/suppliers/**`, `scripts/supplier-mapping-browser.js`, `docs/verification/C5-MAPPING-BROWSER.md` |
| C5-I, integration and runner | Opus | `~/merqloom-c5-i-opus` · `feat/c5-integration` | `apps/backend/src/api/middlewares.ts`, `apps/backend/medusa-config.ts` (only if needed), `scripts/c5-runner.mjs` |

**Order and qualification.**
- C5-Q goes first. It's small and pure, with no database: Sonnet writes the tests first and records a red baseline.
- Opus reviews it line by line. Opus either accepts it, which qualifies Sonnet for backend work, or returns it with findings.
- C5-S and C5-U may run in parallel after that.
- Lanes that import each other are merged as one carrying PR, as in C3, and the PR body says so.

## Acceptance matrix

The full run is `node scripts/c5-runner.mjs --combined`. It takes the common heavy lock and uses a fresh disposable stack: Postgres on tmpfs, Redis, no published ports, Node 22.23.4 and pnpm 10.11.1.

- **Red baselines:** a red baseline for every new behaviour, recorded before its implementation.
- **Gate off:** the MQ-202 demo import, the MQ-203a and MQ-203b routing and dispatch suites, and MQ-204 all pass unchanged. C5 routes return an empty 404 with the flag off, and with the flag on but no marker. The guarded migration refuses to run without the marker.
- **Authority:**
  - Unauthenticated, customer and applicant tokens are denied and write nothing.
  - So are an Admin user not in the binding, a binding without `map` (for writes), and a wrong origin.
  - Another supplier's mapping is invisible.
- **Lifecycle:** draft, cost, approve, retire and redraft. Exact revisions are required: a stale revision answers 409 and writes nothing. A replayed idempotency key returns the original result.
- **Uniqueness:** two concurrent drafts for the same variant, and two for the same SKU, each produce exactly one mapping.
- **Import under the gate:** stock moves only for approved mappings. Unmapped and draft rows are reported and nothing is created. A retired mapping stops receiving stock.
- **Exceptions:** every kind is produced from a real stack state, and clears when its cause is fixed. A failed read is an error, never an empty queue. Freshness boundaries: just under 15 minutes, exactly 15 minutes, and a future timestamp.
- **Money:** costs are stored and returned in minor units with their currency, and no value is ever converted. A missing USD price shows `PRICE_MISSING_USD`.
- **Interface:**
  - Every state on the two sections: loading, empty, clear, failed read with retry, conflict, denied.
  - Keyboard and visible focus, 200% text, light and dark, 1280 and 1440 px.
  - Real screenshots kept as captures.
- **Leak check:** no synthetic cost, SKU or binding marker appears in any log or error body.
- **Cleanup:** verified. Hosted Foundation and Compose pass at every reviewed head.

## Rollback

Unset `MERQLOOM_C5_MAPPING_PROOF`, or remove the marker and restart. The `supplier-review` module unloads, the import returns to MQ-202 behaviour, and the routes go dark. The module's tables stay unused. Base mappings and links created by approval remain, as ordinary MQ-201 mappings.

Revert the lanes from the top down: integration, then interface, then producer, then C5-Q. A reverted producer leaves the `supplier-review` tables; dropping them is a separate, reviewed migration.
