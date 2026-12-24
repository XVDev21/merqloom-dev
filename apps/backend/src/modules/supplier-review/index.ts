import { MedusaService, Module, model } from '@medusajs/framework/utils'

// C5a review data (docs/handoffs/C5-MAPPING.md, A1 and A3). medusa-config loads this module only when the C5 proof flag is set on
// the disposable `mq_c5` database, so its guarded migration never runs on a default or retained installation. The base `supplier`
// module is untouched. Rows are written by store.ts only; the generated service is never used to change them.
export const SUPPLIER_REVIEW_MODULE = 'supplierReview'

export const SupplierMappingReview = model.define('supplier_mapping_review', {
  id: model.id({ prefix:'smrev' }).primaryKey(),
  supplier_id: model.text(),
  external_sku: model.text(),
  variant_id: model.text(),
  mapping_id: model.text().nullable(),
  status: model.text(),
  origin: model.text(),
  cost_amount: model.number().nullable(),
  cost_currency: model.text().nullable(),
  cost_updated_at: model.dateTime().nullable(),
  drafted_by: model.text(),
  approved_by: model.text().nullable(),
  retired_by: model.text().nullable(),
  approved_at: model.dateTime().nullable(),
  retired_at: model.dateTime().nullable(),
  retire_reason: model.text().nullable(),
  revision: model.number(),
})

export const SupplierMappingRequest = model.define('supplier_mapping_request', {
  id: model.id({ prefix:'smreq' }).primaryKey(),
  owner_id: model.text(),
  idempotency_key: model.text(),
  action: model.text(),
  digest: model.text(),
  review_id: model.text(),
})

export const SupplierMappingAudit = model.define('supplier_mapping_audit', {
  id: model.id({ prefix:'smaud' }).primaryKey(),
  review_id: model.text(),
  actor_id: model.text(),
  action: model.text(),
  from_revision: model.number().nullable(),
  to_revision: model.number(),
})

export const SupplierImportSkipped = model.define('supplier_import_skipped', {
  id: model.id({ prefix:'smskp' }).primaryKey(),
  run_id: model.text(),
  row: model.number(),
  code: model.text(),
})

export class SupplierReviewService extends MedusaService({ SupplierMappingReview, SupplierMappingRequest, SupplierMappingAudit, SupplierImportSkipped }) {}
export default Module(SUPPLIER_REVIEW_MODULE, { service:SupplierReviewService })
