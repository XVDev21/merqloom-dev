import { model } from '@medusajs/framework/utils'

// C1-EDIT-1 · whether an owner-edited cart's totals await a verified native refresh. generation counts committed owner edits;
// pending_generation is null (verified) or the current generation, cleared only by compare-and-clear. Never deleted.
export const CartTotals = model.define('buyer_cart_totals', {
  cart_id: model.text().primaryKey(),
  generation: model.number().default(0),
  pending_generation: model.number().nullable(),
  pending_since: model.dateTime().nullable(),
  cleared_at: model.dateTime().nullable(),
})
