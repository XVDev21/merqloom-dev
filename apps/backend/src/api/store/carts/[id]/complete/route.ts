import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import type { OrderDTO, OrderLineItemDTO } from '@medusajs/framework/types'
import { ContainerRegistrationKeys, MedusaError, Modules } from '@medusajs/framework/utils'
import { completeCartWorkflowId } from '@medusajs/medusa/core-flows'
import { checkoutUnavailable, hasCompletionProof } from '../../completion-access'

const receiptFields = [
  'display_id', 'currency_code', 'item_subtotal', 'shipping_total', 'tax_total', 'total',
  'items.title', 'items.variant_title', 'items.quantity', 'items.total',
]
type ReceiptLine = Pick<OrderLineItemDTO, 'title' | 'variant_title' | 'quantity'> & {
  total: OrderLineItemDTO['total'] | null
}
type ReceiptOrder = Pick<OrderDTO, 'currency_code' | 'item_subtotal' | 'shipping_total' | 'tax_total' | 'total'> & {
  display_id: OrderDTO['display_id'] | string | null
  items?: (ReceiptLine | null)[] | null
}

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  const channels = req.publishable_key_context?.sales_channel_ids
  if (!channels?.length || !hasCompletionProof(req)) {
    checkoutUnavailable(res)
    return
  }

  const id = req.params.id
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const {data:[cart]} = await query.graph({entity:'cart', fields:['sales_channel_id'], filters:{id}})
  if (!cart?.sales_channel_id || !channels.includes(cart.sales_channel_id)) {
    checkoutUnavailable(res)
    return
  }

  const engine = req.scope.resolve(Modules.WORKFLOW_ENGINE)
  const input = {id, merqloom_sales_channel_id:cart.sales_channel_id}
  const {errors, result, transaction} = await engine.run(completeCartWorkflowId, {input, throwOnError:false})
  if (!transaction.hasFinished()) {
    checkoutUnavailable(res, 409)
    return
  }
  if (errors?.length) {
    const error = errors[0].error
    if (error?.type !== MedusaError.Types.PAYMENT_AUTHORIZATION_ERROR && error?.type !== MedusaError.Types.PAYMENT_REQUIRES_MORE_ERROR) throw error
    res.json({type:'cart'})
    return
  }

  const orderId = result?.id
  if (typeof orderId !== 'string' || !/^order_[A-Za-z0-9]{1,100}$/.test(orderId)) {
    checkoutUnavailable(res, 503)
    return
  }
  const {data} = await query.graph({entity:'order', fields:receiptFields,
    filters:{id:orderId, sales_channel_id:cart.sales_channel_id}})
  const order: ReceiptOrder | undefined = data[0]
  const items = order?.items?.filter(item => item != null)
  if (!order || !items?.length || items.length !== order.items?.length) {
    checkoutUnavailable(res, 503)
    return
  }
  res.json({type:'order', order:{
    display_id:order.display_id, currency_code:order.currency_code, item_subtotal:order.item_subtotal,
    shipping_total:order.shipping_total, tax_total:order.tax_total, total:order.total,
    items:items.map(({title, variant_title, quantity, total}) => ({title, variant_title, quantity, total})),
  }})
}
