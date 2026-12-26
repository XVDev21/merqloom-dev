import { MedusaService, Module, model } from '@medusajs/framework/utils'

// DX-P supplier applications (docs/handoffs/DX-0-DESIGN-AND-ACCOUNTS.md). A proof feature, not a production one:
// medusa-config loads this module only on the disposable proof database, so its guarded migration never runs on a default
// or retained installation. Rows are written by application.ts only; the generated service is never used to change them.
export const SupplierApplication = model.define('supplier_application', {
  id: model.id({ prefix:'sap' }).primaryKey(),
  request_key: model.text(),
  body_digest: model.text(),
  status: model.text(),
  business_name: model.text(),
  contact_name: model.text(),
  contact_email: model.text(),
  country: model.text(),
  categories: model.text(),
  fulfilment: model.text(),
  message: model.text(),
  revision: model.number(),
})

export class SupplierApplicationService extends MedusaService({ SupplierApplication }) {}
export default Module('supplierApplication', { service:SupplierApplicationService })
