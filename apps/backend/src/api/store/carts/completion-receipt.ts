import type { MedusaContainer } from '@medusajs/framework'
import type { OrderDTO, OrderLineItemDTO } from '@medusajs/framework/types'
import { ContainerRegistrationKeys } from '@medusajs/framework/utils'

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

export async function completionReceipt(scope: MedusaContainer, id: unknown, channels: string[]) {
  if (!channels.length || typeof id !== 'string' || !/^order_[A-Za-z0-9]{1,100}$/.test(id)) return
  const query = scope.resolve(ContainerRegistrationKeys.QUERY)
  const {data} = await query.graph({entity:'order', fields:receiptFields, filters:{id, sales_channel_id:channels}})
  const order: ReceiptOrder | undefined = data[0]
  const items = order?.items?.filter(item => item != null)
  if (!order || !items?.length || items.length !== order.items?.length) return
  return {
    display_id:order.display_id, currency_code:order.currency_code, item_subtotal:order.item_subtotal,
    shipping_total:order.shipping_total, tax_total:order.tax_total, total:order.total,
    items:items.map(({title, variant_title, quantity, total}) => ({title, variant_title, quantity, total})),
  }
}
