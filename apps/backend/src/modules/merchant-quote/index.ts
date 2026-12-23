import { MedusaService, Module, model } from '@medusajs/framework/utils'

// C3 v1 quote requests (docs/handoffs/C3-PLATFORM.md, Amendment 1). medusa-config loads this module only in the
// verified disposable proof, so its guarded migration never runs on a default or retained installation.
// Rows are written by quote.ts and the operator command only; the generated service is never used to change them.
export const QuoteRequest = model.define('merchant_quote_request', {
  id: model.id({ prefix:'mqr' }).primaryKey(),
  applicant_id: model.text(),
  request_key: model.text(),
  body_digest: model.text(),
  status: model.text(),
  close_reason: model.text().nullable(),
  business_name: model.text(),
  product_summary: model.text(),
  catalog_size: model.text(),
  stock_source: model.text(),
  launch_window: model.text(),
  note: model.text(),
  revision: model.number(),
  contacted_at: model.dateTime().nullable(),
  closed_at: model.dateTime().nullable(),
})

export class QuoteService extends MedusaService({ QuoteRequest }) {}
export default Module('merchantQuote', { service:QuoteService })
