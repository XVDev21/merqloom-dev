import type { AuthenticatedMedusaRequest, MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import type { OrderDTO } from '@medusajs/framework/types'
import type { MedusaContainer } from '@medusajs/framework'
import { MathBN } from '@medusajs/framework/utils'
import { readOrderViews, wordingFor, type OrderView } from '../../../modules/order-state/read'

// The state comes from the order-state module (native payment, request and item facts), not from the workflow's fulfilment fields.
export const buyerOrderFields = ['id', 'status', 'display_id', 'currency_code', 'total', 'sales_channel_id']

export function buyerOrderScope(req: AuthenticatedMedusaRequest) {
  const actor = req.auth_context
  const channels = req.publishable_key_context?.sales_channel_ids
  if (actor?.actor_type !== 'customer' || !actor.actor_id || !channels?.length) return null
  return { customer_id:actor.actor_id, is_draft_order:false, sales_channel_id:channels }
}

type BuyerOrder = Pick<OrderDTO, 'id' | 'display_id' | 'currency_code' | 'total' | 'status'>

// The older `status` word, kept for existing readers. The new `state` is the one source for both buyer and merchant wording.
function legacyStatus(view: OrderView) {
  switch (view.key) {
    case 'cancelled': return 'canceled'
    case 'shipped': return 'shipped'
    case 'partly_shipped': return 'partially_shipped'
    case 'delivered': return 'delivered'
    case 'partly_delivered': return 'partially_delivered'
    case 'preparing': case 'retrying': case 'late': return 'preparing'
    default: return 'placed'
  }
}

export function projectBuyerOrder(order: BuyerOrder, view: OrderView) {
  const words = wordingFor(view, 'buyer')
  return {
    id:order.id, display_id:order.display_id, currency_code:order.currency_code,
    total:MathBN.convert(view.total ?? order.total).toFixed(), status:legacyStatus(view),
    state:{
      key:view.key, label:words.label, next:words.next, expected_by:view.key === 'late' ? view.expectedBy : null,
      refunded:view.refunded > 0 ? MathBN.convert(view.refunded).toFixed() : null, refund_pending:view.refundPending,
    },
  }
}

export async function projectBuyerOrders(container: MedusaContainer, orders: BuyerOrder[]) {
  const totals = new Map(orders.map(order => [order.id, Number(MathBN.convert(order.total).toFixed())]))
  const views = await readOrderViews(container, orders.map(order => order.id), totals)
  return orders.flatMap(order => { const view = views.get(order.id); return view ? [projectBuyerOrder(order, view)] : [] })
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
