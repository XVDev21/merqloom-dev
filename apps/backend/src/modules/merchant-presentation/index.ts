import { MedusaService, Module, model } from '@medusajs/framework/utils'

// C2-P v1 private presentation draft (docs/handoffs/C2-PRESENTATION.md). medusa-config loads this module only in the
// verified disposable proof, so its guarded migration never runs on a default or retained installation.
export const PresentationDraft = model.define('merchant_presentation_draft', {
  id: model.id({ prefix:'mpdraft' }).primaryKey(),
  applicant_id: model.text(),
  store_id: model.text(),
  owner_id: model.text(),
  revision: model.number(),
  tagline: model.text(),
  introduction: model.text(),
  preset: model.text(),
})

export class PresentationService extends MedusaService({ PresentationDraft }) {}
export default Module('merchantPresentation', { service:PresentationService })
