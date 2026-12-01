import { MathBN, MedusaError } from '@medusajs/framework/utils'
import {
  addToCartWorkflow, completeCartWorkflow, createCartWorkflow, updateCartWorkflow, updateLineItemInCartWorkflow,
} from '@medusajs/medusa/core-flows'
import { database } from '../../modules/supplier/import-audit'
import { supplierRoutingProofEnabled } from '../../modules/supplier/routing-proof-target'
import {
  proofChannelName, validateSupplierProofCart, type RoutingLine,
} from '../../modules/supplier/routing-proof'

type CartLine = RoutingLine & { id: string }

// The normal deployment keeps the accepted browse-only behavior. These hooks
// are only registered in a disposable backend started with the proof flag.
if (supplierRoutingProofEnabled()) {
  createCartWorkflow.hooks.validate(async ({ cart }, { container }) => {
    await validateSupplierProofCart(container, cart.sales_channel_id, cart.items ?? [])
  })

  addToCartWorkflow.hooks.validate(async ({ cart, input }, { container }) => {
    await validateSupplierProofCart(container, cart.sales_channel_id, [...(cart.items ?? []), ...(input.items ?? [])])
  })

  updateLineItemInCartWorkflow.hooks.validate(async ({ cart, input }, { container }) => {
    const lines = ((cart.items ?? []) as CartLine[]).map(line => line.id === input.item_id
      ? { ...line, quantity: input.update.quantity ?? line.quantity }
      : line).filter(line => !MathBN.eq(line.quantity, 0))
    await validateSupplierProofCart(container, cart.sales_channel_id, lines)
  })

  updateCartWorkflow.hooks.validate(async ({ cart, input }, { container }) => {
    if (!input.sales_channel_id || input.sales_channel_id === cart.sales_channel_id) return
    const channels = [cart.sales_channel_id, input.sales_channel_id].filter(Boolean)
    const changesProofChannel = await database(container)('sales_channel').whereIn('id', channels)
      .where({ name: proofChannelName }).whereNull('deleted_at').first()
    if (changesProofChannel) throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Use a separate cart for supplier products.')
  })

  completeCartWorkflow.hooks.validate(async ({ cart }, { container }) => {
    // The native workflow runs this hook before checking for an existing order.
    // A lost HTTP response must still recover that order after the stock expires.
    if (cart.completed_at) {
      const linkedOrder = await database(container)('order_cart as link').join('order as o', 'o.id', 'link.order_id')
        .where({ 'link.cart_id': cart.id }).whereNull('link.deleted_at').whereNull('o.deleted_at').first()
      if (linkedOrder) return
    }
    await validateSupplierProofCart(container, cart.sales_channel_id, cart.items ?? [])
  })
}
