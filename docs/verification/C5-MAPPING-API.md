# C5-S supplier mapping review API (proof only)

Contract: `docs/handoffs/C5-MAPPING.md` (A1 to A7). This file records the exact wire shapes C5-U (the Admin interface) may rely on, and what was and was not verified.

## Gate

Every route below exists only when `MERQLOOM_C5_MAPPING_PROOF=yes` and the database `mq_c5` carries the database-level setting `merqloom.c5_mapping=enabled`. Otherwise each answers an empty private `404` (`Cache-Control: private, no-store`) before authentication. `medusa-config.ts` refuses to start with the flag on any other database. The migration `Migration20261224100000` runs only on the marked `mq_c5` database and has no `down`.

## Authority

Admin cookie session as for the existing supplier routes. Grant check order: authentication (401 `SUPPLIER_UNAUTHORIZED`), binding permission (403 `SUPPLIER_FORBIDDEN`), request shape (400), scope (404), revision (409), state (409). Reads need `read`; writes need the new `map` capability (binding `permissions` now allows four entries).

## Shapes

```
MappingView {
  id, status: 'legacy'|'draft'|'approved'|'retired', origin: 'review'|'legacy-import',
  revision: number|null, supplierId, supplierCode, externalSku,
  variant: {id, productId, sku, title}|null, linked: boolean|null,
  cost: {amount, currency: 'USD'|'PHP'}|null,
  createdAt, approvedAt, retiredAt, retireReason
}
```

| Route | Body | Success |
| --- | --- | --- |
| `GET /admin/supplier/mappings?status=&supplier=&offset=` | | `{mappings, nextOffset, canMap}` (50 per page, newest first) |
| `GET /admin/supplier/mappings/:id` | | `{mapping, canMap}` (a base `smap_` ID of an adopted row resolves to its review) |
| `POST /admin/supplier/mappings` | `{supplierId, externalSku, variantId, idempotencyKey, cost?}` | `{mapping}` |
| `POST /admin/supplier/mappings/:id/adopt` | `{idempotencyKey}` | `{mapping}` |
| `POST /admin/supplier/mappings/:id/approve` | `{revision}` | `{mapping}` |
| `POST /admin/supplier/mappings/:id/cost` | `{revision, cost:{amount,currency}}` | `{mapping}` |
| `POST /admin/supplier/mappings/:id/retire` | `{revision, reason}` | `{mapping}` |
| `GET /admin/supplier/exceptions` | | `{asOf, exceptions:[{kind, owner, blocking, action, ageFrom, ageSeconds, mappingRef, reference}]}` |

Retire reasons: `supplier-discontinued`, `wrong-sku`, `replaced`, `merchant-request`. Cost is minor units, never converted.

Errors are `{error:{code}}`, plus `mapping` on a 409 only when that mapping is inside the caller's grant. Codes: `INVALID_REQUEST` 400, `UNSUPPORTED_CURRENCY` 400, `SUPPLIER_MAPPING_NOT_FOUND` 404 (unknown and out of scope are identical), `REVISION_CONFLICT`, `INVALID_STATE`, `VARIANT_ALREADY_MAPPED`, `SUPPLIER_SKU_RESERVED`, `COST_REQUIRED`, `VARIANT_UNAVAILABLE`, `IDEMPOTENCY_CONFLICT` (all 409), `EXCEPTIONS_UNAVAILABLE` 500, `SUPPLIER_UNAVAILABLE` 503. Body parse and size failures on these routes answer `400 INVALID_REQUEST`.

## Import under the gate

`POST /admin/supplier/imports` adds `skipped: [{row, code: 'UNMAPPED'|'NOT_APPROVED'}]` to its response (also on replay and on rejection). Only rows whose mapping is approved in review receive stock. Gate off, the response is byte-identical to before.

## Behaviours to know

- A replayed draft or adopt (same key and body) returns the mapping's current view, not the original response. C3 returned the original.
- Retiring an adopted legacy draft dismisses the legacy native link; the base row stays so its SKU stays reserved.
- Review timestamps (`cost_updated_at`, `approved_at`, `retired_at`) use the database clock, as do `asOf` and stock ages. The supplier observation time is passed to the freshness decision as the stored string, unchanged.
- C5b limitation: a retire that lands between an import's classification and its apply step still lets that one import write stock.

## Verification status

Run offline in the pinned image (`--network none`): the unit stage (12 tests), `pnpm --dir apps/backend typecheck`, and `pnpm --dir apps/backend lint` (0 errors; 5 warnings, none in these files). The stack stages (`closed`, `gate-off`, `migration`, `api`, `api-concurrency`) have NOT been run by the author; they need the guarded runner. Nothing in this document is evidence of those stages.
