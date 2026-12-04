import type { AuthenticatedMedusaRequest, MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import type { OrderDTO } from '@medusajs/framework/types'
import { MathBN } from '@medusajs/framework/utils'

export const buyerOrderFields = [
  'id', 'status', 'display_id', 'currency_code', 'total', 'sales_channel_id',
  'fulfillments.canceled_at', 'items.raw_quantity', 'items.detail.raw_fulfilled_quantity',
]

export function buyerOrderScope(req: AuthenticatedMedusaRequest) {
  const actor = req.auth_context
  const channels = req.publishable_key_context?.sales_channel_ids
  if (actor?.actor_type !== 'customer' || !actor.actor_id || !channels?.length) return null
  return { customer_id:actor.actor_id, is_draft_order:false, sales_channel_id:channels }
}

type BuyerOrder = Pick<OrderDTO, 'id' | 'display_id' | 'currency_code' | 'total' | 'status'> & {
  fulfillment_status?: string
  fulfillments?: { canceled_at?: Date | string | null }[]
}

export function projectBuyerOrder(order: BuyerOrder) {
  const fulfillment = order.fulfillment_status
  const shipped = fulfillment === 'shipped' || fulfillment === 'partially_shipped' ||
    fulfillment === 'delivered' || fulfillment === 'partially_delivered'
  const status = order.status === 'canceled' ? 'canceled' : shipped ? fulfillment :
    order.fulfillments?.some(item => !item.canceled_at) ? 'preparing' : 'placed'

  return {
    id:order.id, display_id:order.display_id, currency_code:order.currency_code,
    total:MathBN.convert(order.total).toFixed(), status,
  }
}

export function privateOrderResponse(res: MedusaResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
}

export function orderUnavailable(res: MedusaResponse, status: 400 | 404 | 503 = 404) {
  privateOrderResponse(res)
  res.status(status).json({ error: { code: 'ORDER_UNAVAILABLE' } })
}

// Store transfers need their own approved ownership and redemption contract.
export function rejectStoreTransfer(_req: MedusaRequest, res: MedusaResponse) {
  orderUnavailable(res)
}
