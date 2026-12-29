import { MathBN, MedusaError } from '@medusajs/framework/utils'
import {
  addShippingMethodToCartWorkflow, addToCartWorkflow, completeCartWorkflow, createCartWorkflow, transferCartCustomerWorkflow, updateCartWorkflow, updateLineItemInCartWorkflow,
} from '@medusajs/medusa/core-flows'
import { database } from '../../modules/supplier/import-audit'
import { supplierRoutingProofEnabled } from '../../modules/supplier/routing-proof-target'
import {
  isProofChannel, proofChannelName, proofSupplier, validateSupplierProofCart, type RoutingLine,
} from '../../modules/supplier/routing-proof'
import { assertProofOwnership, operationConflict } from '../../modules/supplier/proof-ownership'

import { admitNativeTransfer, guardTransferCartMutation, transferProofRequested } from '../../modules/buyer-ownership/service'
import { admitOwnerEdit, carriesReservedKey } from '../../modules/buyer-ownership/owner-edit'

type CartLine = RoutingLine & { id: string }
const proofEnabled = supplierRoutingProofEnabled()

// C1-EDIT-1: the owner edit's reserved key is never accepted from a new line, in the transfer proof only.
const refuseReservedLines = (items: unknown) => {
  if (transferProofRequested() && Array.isArray(items) && items.some(item => carriesReservedKey(item?.metadata))) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Reserved field.')
  }
}

// Supplier-only cart validation runs on the disposable proof backend.
if (proofEnabled || transferProofRequested()) {
  createCartWorkflow.hooks.validate(async ({ cart, input }, { container }) => {
    refuseReservedLines((input as { items?: unknown })?.items)
    if (!proofEnabled) return
    await validateSupplierProofCart(container, cart.sales_channel_id, cart.items ?? [])
  })
}

if (proofEnabled || transferProofRequested()) {
  addToCartWorkflow.hooks.validate(async ({ cart, input }, { container }) => {
    refuseReservedLines(input.items)
    await guardTransferCartMutation(container, cart.id)
    if (!proofEnabled) return
    await validateSupplierProofCart(container, cart.sales_channel_id, [...(cart.items ?? []), ...(input.items ?? [])])
  })

  updateLineItemInCartWorkflow.hooks.validate(async ({ cart, input }, { container }) => {
    // C1-EDIT-1: only a matching owner edit grant, checked inside the cart lock, skips the protection guard, for that cart alone.
    if (!await admitOwnerEdit(container, cart, input)) await guardTransferCartMutation(container, cart.id)
    if (!proofEnabled) return
    const lines = ((cart.items ?? []) as CartLine[]).map(line => line.id === input.item_id
      ? { ...line, quantity: input.update.quantity ?? line.quantity }
      : line).filter(line => !MathBN.eq(line.quantity, 0))
    await validateSupplierProofCart(container, cart.sales_channel_id, lines)
  })

  updateCartWorkflow.hooks.validate(async ({ cart, input }, { container }) => {
    await guardTransferCartMutation(container, cart.id)
    if (transferProofRequested() && ((input.customer_id && input.customer_id !== cart.customer_id) ||
      (input.sales_channel_id && input.sales_channel_id !== cart.sales_channel_id))) {
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Cart transfer unavailable.')
    }
    if (!proofEnabled) return
    if (input.customer_id && input.customer_id !== cart.customer_id && await isProofChannel(database(container), cart.sales_channel_id)) {
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Supplier proof cart ownership cannot change.')
    }
    if (!input.sales_channel_id || input.sales_channel_id === cart.sales_channel_id) return
    const channels = [cart.sales_channel_id, input.sales_channel_id].filter(Boolean)
    const changesProofChannel = await database(container)('sales_channel').whereIn('id', channels)
      .where({ name: proofChannelName }).whereNull('deleted_at').first()
    if (changesProofChannel) throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Use a separate cart for supplier products.')
  })

  transferCartCustomerWorkflow.hooks.validate(async ({ cart, input }, { container }) => {
    await admitNativeTransfer(container, cart.id, input.customer_id, input.additional_data?.c1_buyer_transfer)
    if (!proofEnabled) return
    if (cart.customer_id === input.customer_id) return
    const db = database(container)
    const row = await db('cart').where({ id: cart.id }).whereNull('deleted_at').first('sales_channel_id')
    if (await isProofChannel(db, row?.sales_channel_id)) {
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Supplier proof cart ownership cannot change.')
    }
  })
}

if (transferProofRequested()) {
  addShippingMethodToCartWorkflow.hooks.validate(async ({ cart }, { container }) => {
    await guardTransferCartMutation(container, cart.id)
  })
}

completeCartWorkflow.hooks.validate(async ({ cart, input }, { container }) => {
  await guardTransferCartMutation(container, input.id)
  // The direct route's trusted channel claim must match Medusa's locked cart snapshot.
  if ('merqloom_sales_channel_id' in input && input.merqloom_sales_channel_id !== cart.sales_channel_id) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, 'Checkout unavailable.')
  }
  if (!proofEnabled) return
  const db = database(container)
  if (await isProofChannel(db, cart.sales_channel_id)) {
    const supplier = await proofSupplier(db)
    if (!supplier) throw operationConflict()
    await assertProofOwnership(db, { supplier_id: supplier.id, kind: 'checkout', target: cart.id })
  }
  await validateSupplierProofCart(container, cart.sales_channel_id, cart.items ?? [])
})
