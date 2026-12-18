import { model } from '@medusajs/framework/utils'

export const BuyerBinding = model.define('buyer_binding', {
  id: model.id().primaryKey(),
  store_id: model.text(),
  issuer: model.text(),
  subject: model.text(),
  contact_digest: model.text(),
  customer_id: model.text().nullable(),
  revoked_at: model.dateTime().nullable(),
})
