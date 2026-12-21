import { MedusaService, Module, model } from '@medusajs/framework/utils'

// C2-PUB v1 publication snapshots and live pointer (docs/handoffs/C2-PUBLICATION.md). medusa-config loads this module
// only in the verified disposable proof, so its guarded migration never runs on a default or retained installation.
// Rows are written by publication.ts and the activation revoke fence; the service is never used to change them.
export const PublicationSnapshot = model.define('merchant_publication_snapshot', {
  id: model.id({ prefix:'mpsnap' }).primaryKey(),
  applicant_id: model.text(),
  store_id: model.text(),
  owner_id: model.text(),
  assigned_at: model.dateTime(),
  number: model.number(),
  request_id: model.text(),
  action: model.text(),
  restored_from: model.number().nullable(),
  name: model.text(),
  tagline: model.text(),
  introduction: model.text(),
  preset: model.text(),
  name_revision: model.number().nullable(),
  draft_revision: model.number().nullable(),
  live_revision: model.number(),
  published_at: model.dateTime(),
})

export const PublicationPointer = model.define('merchant_publication_pointer', {
  id: model.id({ prefix:'mppointer' }).primaryKey(),
  applicant_id: model.text(),
  store_id: model.text(),
  owner_id: model.text(),
  assigned_at: model.dateTime(),
  live_number: model.number().nullable(),
  revision: model.number(),
  withdrawn_at: model.dateTime().nullable(),
})

export class PublicationService extends MedusaService({ PublicationSnapshot, PublicationPointer }) {}
export default Module('merchantPublication', { service:PublicationService })
