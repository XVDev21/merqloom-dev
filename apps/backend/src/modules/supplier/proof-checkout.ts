import type { MedusaContainer } from '@medusajs/framework'
import type { BigNumberInput } from '@medusajs/framework/types'
import { ContainerRegistrationKeys, MathBN, MedusaError } from '@medusajs/framework/utils'
import { cancelOrderWorkflow, completeCartWorkflow } from '@medusajs/medusa/core-flows'
import { getSupplierEligibility } from './eligibility'
import { database, type Database } from './import-audit'
import { singleManagedItem } from './native-inventory'
import { verifyPersistedAllocation, type VerifiedDispatchOrder } from './proof-dispatch-allocation'
import { operationConflict, recordProofStockExpiry, withProofOwnership } from './proof-ownership'
import { isProofChannel, proofSupplier, proofTopology, validateSupplierProofCart } from './routing-proof'

type Line = { id: string; variant_id: string; quantity: BigNumberInput; unit_price: BigNumberInput }
type CommerceRecord = { id: string; total: BigNumberInput; currency_code: string; items: Line[] }
type ProofCart = CommerceRecord & { sales_channel_id: string; customer_id: string; completed_at?: string }
type ProofOrder = CommerceRecord & {
  sales_channel_id: string; customer_id: string; status: string; shipping_methods: { shipping_option_id: string }[]
}

const cartUnavailable = () => new MedusaError(MedusaError.Types.NOT_FOUND, 'Supplier cart unavailable.')
const systemProvider = 'pp_system_default'
const commerceFields = ['id', 'sales_channel_id', 'customer_id', 'currency_code', 'total',
  'items.id', 'items.variant_id', 'items.quantity', 'items.unit_price']

async function cartForProof(container: MedusaContainer, id: string) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({ entity: 'cart', filters: { id },
    fields: [...commerceFields, 'completed_at'] })
  const cart = data[0] as ProofCart | undefined
  if (!cart || !await isProofChannel(database(container), cart.sales_channel_id)) throw cartUnavailable()
  return cart
}

async function linkedOrder(container: MedusaContainer, cart: ProofCart) {
  const db = database(container)
  const links = await db('order_cart').where({ cart_id: cart.id }).whereNull('deleted_at').select('order_id')
  if (!links.length) return undefined
  if (links.length !== 1) throw operationConflict()
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({ entity: 'order', filters: { id: links[0].order_id },
    fields: [...commerceFields, 'status', 'shipping_methods.shipping_option_id'] })
  const order = data[0] as ProofOrder | undefined
  if (!order || order.sales_channel_id !== cart.sales_channel_id || order.customer_id !== cart.customer_id) throw operationConflict()
  return order
}

const paymentState = (db: Database, cartId: string) => db('cart_payment_collection as cp')
  .join('payment_collection as pc', 'pc.id', 'cp.payment_collection_id')
  .join('payment_session as ps', 'ps.payment_collection_id', 'pc.id')
  .leftJoin('payment as p', function () { this.on('p.payment_session_id', '=', 'ps.id').onNull('p.deleted_at') })
  .where({ 'cp.cart_id': cartId }).whereNull('cp.deleted_at').whereNull('pc.deleted_at').whereNull('ps.deleted_at')
  .select('pc.id as collection_id', 'pc.status as collection_status',
    'pc.amount as collection_amount', 'pc.currency_code as collection_currency',
    'ps.status', 'ps.amount as session_amount', 'ps.currency_code as session_currency', 'ps.provider_id as session_provider',
    'p.id as payment_id', 'p.amount as payment_amount', 'p.currency_code as payment_currency',
    'p.payment_collection_id as payment_collection_id', 'p.provider_id as payment_provider', 'p.canceled_at', 'p.captured_at')

const matchesCartPayment = (cart: ProofCart, state: Awaited<ReturnType<typeof paymentState>>[number]) =>
  state.session_provider === systemProvider && state.session_currency === cart.currency_code &&
  state.collection_currency === cart.currency_code && MathBN.gt(cart.total, 0) &&
  MathBN.eq(state.session_amount, cart.total) && MathBN.eq(state.collection_amount, cart.total)

const reservations = (db: Database, order: ProofOrder) => db('reservation_item')
  .whereIn('line_item_id', order.items.map(item => item.id)).whereNull('deleted_at')
  .select('id', 'line_item_id', 'location_id', 'inventory_item_id', 'quantity')

async function verifiedOrderState(db: Database, cart: ProofCart, order: ProofOrder) {
  if (!cart.completed_at || order.currency_code !== cart.currency_code ||
      !MathBN.eq(order.total, cart.total) || order.items.length !== 1 || cart.items.length !== 1) throw operationConflict()
  const [cartLine] = cart.items
  const [line] = order.items
  if (line.variant_id !== cartLine.variant_id || !MathBN.eq(line.quantity, cartLine.quantity) ||
      !MathBN.eq(line.unit_price, cartLine.unit_price)) throw operationConflict()

  const payments = await paymentState(db, cart.id)
  const payment = payments[0]
  if (payments.length !== 1 || !matchesCartPayment(cart, payment)) throw operationConflict()
  const orderCollections = await db('order_payment_collection').where({ order_id: order.id })
    .whereNull('deleted_at').select('payment_collection_id')
  if (orderCollections.length !== 1 || orderCollections[0].payment_collection_id !== payment.collection_id) throw operationConflict()
  const collectionPayments = await db('payment').where({ payment_collection_id: payment.collection_id }).whereNull('deleted_at').select('id')
  if (payment.payment_id) {
    const capture = await db('capture').where({ payment_id: payment.payment_id }).whereNull('deleted_at').first('id')
    if (collectionPayments.length !== 1 || collectionPayments[0].id !== payment.payment_id || capture || payment.captured_at ||
        payment.payment_provider !== systemProvider || payment.payment_collection_id !== payment.collection_id ||
        payment.payment_currency !== order.currency_code || !MathBN.eq(payment.payment_amount, order.total)) throw operationConflict()
  } else if (collectionPayments.length) throw operationConflict()
  const fulfillments = await db('order_fulfillment').where({ order_id: order.id }).whereNull('deleted_at').select('fulfillment_id')
  const topology = await proofTopology(db, cart.sales_channel_id)
  const inventoryId = await singleManagedItem(db, line.variant_id)
  if (!inventoryId) throw operationConflict()
  const rows = await reservations(db, order)
  const exactReservation = rows.length === 1 && rows[0].line_item_id === line.id && rows[0].location_id === topology.locationId &&
    rows[0].inventory_item_id === inventoryId && MathBN.eq(rows[0].quantity, line.quantity)
  return { payment, exactReservation, reservationId: exactReservation ? String(rows[0].id) : undefined,
    noReservations: rows.length === 0, topology, inventoryId, fulfillments }
}

const pendingAuthorization = (payment: Awaited<ReturnType<typeof paymentState>>[number]) =>
  payment.status === 'pending' && !payment.payment_id

const hasAuthorization = (payment: Awaited<ReturnType<typeof paymentState>>[number]) =>
  payment.status === 'authorized' && Boolean(payment.payment_id)

function requireAuthorizedOrder(order: ProofOrder, payment: Awaited<ReturnType<typeof paymentState>>[number]) {
  if (order.status !== 'pending' || !hasAuthorization(payment) ||
      payment.collection_status !== 'authorized' || payment.canceled_at) throw operationConflict()
}

async function readyOrder(db: Database, cart: ProofCart, order: ProofOrder, allowAllocatedReplay = false) {
  const state = await verifiedOrderState(db, cart, order)
  requireAuthorizedOrder(order, state.payment)
  if (!state.exactReservation || state.fulfillments.length) {
    if (!allowAllocatedReplay || !state.noReservations || state.fulfillments.length !== 1) throw operationConflict()
    await verifyPersistedAllocation(db, await dispatchOrderState(db, cart, order, state))
  }
  return { id: order.id, total: order.total, currency_code: order.currency_code }
}

export async function verifiedSupplierDispatchOrder(container: MedusaContainer, orderId: string) {
  const db = database(container)
  const links = await db('order_cart').where({ order_id: orderId }).whereNull('deleted_at').select('cart_id')
  if (links.length !== 1) throw operationConflict()
  const cart = await cartForProof(container, links[0].cart_id)
  const order = await linkedOrder(container, cart)
  if (order?.id !== orderId) throw operationConflict()
  const state = await verifiedOrderState(db, cart, order)
  requireAuthorizedOrder(order, state.payment)
  if (!(await getSupplierEligibility(container, state.topology)).eligible) throw operationConflict()
  return dispatchOrderState(db, cart, order, state)
}

async function dispatchOrderState(
  db: Database, cart: ProofCart, order: ProofOrder, state: Awaited<ReturnType<typeof verifiedOrderState>>,
): Promise<VerifiedDispatchOrder> {
  const [line] = order.items
  const quantity = MathBN.convert(line.quantity).toNumber()
  const { topology } = state
  const mapping = await db('product_product_variant_supplier_supplier_mapping')
    .where({ supplier_mapping_id: topology.mappingId, product_variant_id: line.variant_id }).whereNull('deleted_at').first('id')
  const optionId = order.shipping_methods?.length === 1 ? order.shipping_methods[0].shipping_option_id : undefined
  const option = optionId && await db('shipping_option as o').join('service_zone as z', 'z.id', 'o.service_zone_id')
    .join('location_fulfillment_set as l', 'l.fulfillment_set_id', 'z.fulfillment_set_id')
    .where({ 'o.id': optionId, 'o.provider_id': 'manual_manual', 'l.stock_location_id': topology.locationId })
    .whereNull('o.deleted_at').whereNull('z.deleted_at').whereNull('l.deleted_at').first('o.id')
  if (!mapping || !option || !optionId || !Number.isSafeInteger(quantity) || quantity < 1) throw operationConflict()
  return {
    payload: { orderId: order.id, cartId: cart.id, ...topology, inventoryId: state.inventoryId, lineId: line.id,
      variantId: line.variant_id, quantity, optionId, currency: order.currency_code,
      total: MathBN.convert(order.total).toFixed() },
    reservationId: state.reservationId,
    noReservations: state.noReservations,
    fulfillmentIds: state.fulfillments.map(link => String(link.fulfillment_id)),
  }
}

export async function completeSupplierProofCart(
  container: MedusaContainer, input: { cartId: string; customerId: string; channels: string[] },
) {
  const db = database(container)
  const authorize = async () => {
    const cart = await cartForProof(container, input.cartId)
    if (!input.customerId || cart.customer_id !== input.customerId || !input.channels.includes(cart.sales_channel_id)) throw cartUnavailable()
    return cart
  }
  await authorize()
  const supplier = await proofSupplier(db)
  if (!supplier) throw cartUnavailable()
  return withProofOwnership(container, { supplier_id: supplier.id, kind: 'checkout', target: input.cartId }, async (settle, owner) => {
    const cart = await authorize()
    const existing = await linkedOrder(container, cart)
    if (existing) {
      // Reading an existing order cannot create another one. An interrupted
      // checkout is fenced before reaching this branch by its durable owner.
      settle()
      return readyOrder(db, cart, existing, true)
    }
    const preflight = await (async () => {
      try {
        const payments = await paymentState(db, cart.id)
        if (cart.completed_at || cart.items.length !== 1 || payments.length !== 1 ||
            !pendingAuthorization(payments[0]) || !matchesCartPayment(cart, payments[0])) {
          throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Supplier cart payment does not match the order total.')
        }
        const observation = await validateSupplierProofCart(container, cart.sales_channel_id, cart.items)
        if (!observation || observation.supplierId !== supplier.id) throw operationConflict()
        return observation
      } catch (error) {
        settle()
        throw error
      }
    })()
    const { result } = await completeCartWorkflow(container).run({ input: { id: cart.id } })
    const completed = await authorize()
    const order = await linkedOrder(container, completed)
    if (!order || order.id !== result.id) throw operationConflict()
    const receipt = await readyOrder(db, completed, order)
    const latest = await getSupplierEligibility(container, preflight)
    if (latest.observedAt !== preflight.observedAt) throw operationConflict()
    if (!latest.eligible) {
      if (latest.reason === 'STALE') await recordProofStockExpiry(db, owner.id)
      throw operationConflict()
    }
    settle()
    return receipt
  })
}

// Only while all other proof executors are stopped. Recover a known linked
// outcome using Medusa cancellation. Missing links require manual inspection.
export async function cancelInterruptedProofCheckout(container: MedusaContainer, cartId: string) {
  const db = database(container)
  const supplier = await proofSupplier(db)
  if (!supplier) throw cartUnavailable()
  return withProofOwnership(container, { supplier_id: supplier.id, kind: 'checkout', target: cartId }, async (settle, owner) => {
    const cart = await cartForProof(container, cartId)
    const order = await linkedOrder(container, cart)
    if (!order) throw operationConflict()
    if (order.status !== 'canceled') {
      const { payment, exactReservation, fulfillments } = await verifiedOrderState(db, cart, order)
      const recoverable = owner.stock_expired
        ? hasAuthorization(payment) && payment.collection_status === 'authorized' && !payment.canceled_at
        : pendingAuthorization(payment) && ['not_paid', 'awaiting'].includes(payment.collection_status)
      if (order.status !== 'pending' || !exactReservation || fulfillments.length || !recoverable) throw operationConflict()
      await cancelOrderWorkflow(container).run({ input: { order_id: order.id } })
    }
    const canceled = await linkedOrder(container, cart)
    if (canceled?.id !== order.id || canceled.status !== 'canceled') throw operationConflict()
    const { payment, noReservations, fulfillments } = await verifiedOrderState(db, cart, canceled)
    const canceledPayment = owner.stock_expired ? hasAuthorization(payment) && Boolean(payment.canceled_at) : pendingAuthorization(payment)
    if (!noReservations || fulfillments.length || payment.collection_status !== 'canceled' || !canceledPayment) throw operationConflict()
    settle()
    return canceled.id
  }, true)
}
