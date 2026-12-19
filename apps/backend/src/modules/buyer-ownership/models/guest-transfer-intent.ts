import { model } from '@medusajs/framework/utils'

export const GuestTransferIntent = model.define('guest_transfer_intent', {
  id: model.id().primaryKey(),
  binding_id: model.text(),
  store_id: model.text(),
  cart_id: model.text(),
  channel_id: model.text(),
  region_id: model.text(),
  currency: model.text(),
  customer_id: model.text(),
  session_ref: model.text(),
  line_digest: model.text(),
  execution_digest: model.text(),
  expires_at: model.dateTime(),
  admitted_at: model.dateTime().nullable(),
  completed_at: model.dateTime().nullable(),
  refreshed_at: model.dateTime().nullable(),
  terms_digest: model.text().nullable(),
  unresolved_at: model.dateTime().nullable(),
  unresolved_reason: model.text().nullable(),
})
