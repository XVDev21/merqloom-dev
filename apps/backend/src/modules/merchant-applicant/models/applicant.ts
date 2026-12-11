import { model } from '@medusajs/framework/utils'

export const Applicant = model.define('merchant_applicant', {
  id: model.id({ prefix: 'applicant' }).primaryKey(),
  auth_identity_id: model.text().unique(),
})
