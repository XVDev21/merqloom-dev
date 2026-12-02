import { createHash } from 'node:crypto'
import { MathBN } from '@medusajs/framework/utils'
import type { Database } from './import-audit'
import { operationConflict } from './proof-ownership'

export type VerifiedDispatchOrder = {
  payload: {
    orderId: string; cartId: string; supplierId: string; mappingId: string; locationId: string; externalSku: string
    inventoryId: string; lineId: string; variantId: string; quantity: number; optionId: string; currency: string; total: string
  }
  reservationId?: string
  noReservations: boolean
  fulfillmentIds: string[]
}

export type DispatchPayload = VerifiedDispatchOrder['payload'] & { reservationId: string }
type State = 'pending' | 'accepted' | 'failed'
export type DispatchRequest = {
  order_id: string; supplier_id: string; request_key: string; payload: DispatchPayload; digest: string
  fulfillment_id: string | null; status: State; attempts: number; lease_token: string | null
  lease_until: Date | null; next_attempt_at: Date; receipt_reference: string | null; error_code: string | null
}

export const dispatchRequests = 'supplier_proof_dispatch'
const hash = (values: unknown[]) => createHash('sha256').update(JSON.stringify(values)).digest('hex')
export const requestKey = (supplierId: string, orderId: string) => hash(['supplier-proof', 'submit-fulfillment', supplierId, orderId])
export const payloadDigest = (p: DispatchPayload) => hash([1, p.supplierId, p.mappingId, p.externalSku, p.orderId, p.cartId, p.lineId,
  p.variantId, p.inventoryId, p.locationId, p.optionId, p.quantity, p.reservationId, p.currency, p.total])

export async function verifyAllocation(db: Database, order: VerifiedDispatchOrder, request: DispatchRequest) {
  const p = request.payload
  if (request.order_id !== order.payload.orderId || request.supplier_id !== order.payload.supplierId ||
      request.request_key !== requestKey(request.supplier_id, request.order_id) ||
      request.digest !== payloadDigest({ ...order.payload, reservationId: p.reservationId }) ||
      request.digest !== payloadDigest(p) || !request.fulfillment_id || !order.noReservations ||
      order.fulfillmentIds.length !== 1 || order.fulfillmentIds[0] !== request.fulfillment_id) throw operationConflict()

  const fulfillment = await db('fulfillment').where({ id: request.fulfillment_id }).whereNull('deleted_at')
    .first('location_id', 'provider_id', 'shipping_option_id', 'metadata', 'shipped_at', 'delivered_at', 'canceled_at')
  const items = await db('fulfillment_item').where({ fulfillment_id: request.fulfillment_id }).whereNull('deleted_at')
    .select('line_item_id', 'inventory_item_id', 'quantity')
  const orderItem = await db('order_item').where({ order_id: p.orderId, item_id: p.lineId }).whereNull('deleted_at')
    .orderBy('version', 'desc').first('fulfilled_quantity', 'shipped_quantity')
  const label = await db('fulfillment_label').where({ fulfillment_id: request.fulfillment_id }).whereNull('deleted_at').first('id')
  if (!fulfillment || fulfillment.location_id !== p.locationId || fulfillment.provider_id !== 'manual_manual' ||
      fulfillment.shipping_option_id !== p.optionId || fulfillment.metadata?.merqloom_proof_dispatch !== request.request_key ||
      fulfillment.shipped_at || fulfillment.delivered_at || fulfillment.canceled_at || label ||
      items.length !== 1 || items[0].line_item_id !== p.lineId || items[0].inventory_item_id !== p.inventoryId ||
      !MathBN.eq(items[0].quantity, p.quantity) || !orderItem || !MathBN.eq(orderItem.fulfilled_quantity, p.quantity) ||
      !MathBN.eq(orderItem.shipped_quantity, 0)) throw operationConflict()
}

export async function verifyPersistedAllocation(db: Database, order: VerifiedDispatchOrder) {
  // The routing-only proof can run without installing the dispatch fixture.
  if (!await db.schema.hasTable(dispatchRequests)) throw operationConflict()
  const request = await db<DispatchRequest>(dispatchRequests).where({ order_id: order.payload.orderId }).first()
  if (!request) throw operationConflict()
  await verifyAllocation(db, order, request)
}
