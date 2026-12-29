import { model } from '@medusajs/framework/utils'

// C1-EDIT-1 · one owner edit grant. Terminal only by a committed used_at (written) or cancelled_at (no-write); never deleted or
// reused. A cancelled tombstone (outcome check of an unknown id) has no line details. Read and written with knex only
// (buyer-ownership/owner-edit.ts); revision and generation are bigint in Migration20261229000100.
export const OwnerEditLease = model.define('buyer_owner_edit_lease', {
  id: model.id().primaryKey(),
  binding_id: model.text(),
  cart_id: model.text(),
  session_digest: model.text(),
  line_id: model.text().nullable(),
  shown: model.number().nullable(),
  quantity: model.number().nullable(),
  revision: model.number().nullable(),
  generation: model.number().nullable(),
  expires_at: model.dateTime(),
  used_at: model.dateTime().nullable(),
  cancelled_at: model.dateTime().nullable(),
  reason: model.text().nullable(),
})
