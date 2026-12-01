import type { MedusaContainer } from '@medusajs/framework'
import type { BigNumberInput } from '@medusajs/framework/types'
import { ContainerRegistrationKeys, MathBN, MedusaError } from '@medusajs/framework/utils'
import { cancelOrderWorkflow, completeCartWorkflow } from '@medusajs/medusa/core-flows'
import { getSupplierEligibility } from './eligibility'
import { database, type Database } from './import-audit'
import { singleManagedItem } from './native-inventory'
import { operationConflict, withProofOwnership } from './proof-ownership'
import { isProofChannel, proofSupplier, proofTopology, validateSupplierProofCart } from './routing-proof'

type Line = { id: string; variant_id: string; quantity: BigNumberInput }
type CommerceRecord = { id: string; total: BigNumberInput; currency_code: string; items: Line[] }
type ProofCart = CommerceRecord & { sales_channel_id: string; customer_id: string; completed_at?: string }
type ProofOrder = CommerceRecord & { sales_channel_id: string; customer_id: string; status: string }

const cartUnavailable = () => new MedusaError(MedusaError.Types.NOT_FOUND, 'Supplier cart unavailable.')
const systemProvider = 'pp_system_default'

async function cartForProof(container: MedusaContainer, id: string) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({ entity: 'cart', filters: { id },
    fields: ['id', 'sales_channel_id', 'customer_id', 'completed_at', 'currency_code', 'total', 'items.id', 'items.variant_id', 'items.quantity'] })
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
    fields: ['id', 'sales_channel_id', 'customer_id', 'status', 'currency_code', 'total', 'items.id', 'items.variant_id', 'items.quantity'] })
  const order = data[0] as ProofOrder | undefined
  if (!order || order.sales_channel_id !== cart.sales_channel_id || order.customer_id !== cart.customer_id) throw operationConflict()
  return order
}

const paymentState = (db: Database, cartId: string) => db('cart_payment_collection as cp')
  .join('payment_collection as pc', 'pc.id', 'cp.payment_collection_id')
  .join('payment_session as ps', 'ps.payment_collection_id', 'pc.id')
  .leftJoin('payment as p', function () { this.on('p.payment_session_id', '=', 'ps.id').onNull('p.deleted_at') })
  .where({ 'cp.cart_id': cartId }).whereNull('cp.deleted_at').whereNull('pc.deleted_at').whereNull('ps.deleted_at')
  .select('pc.id as collection_id', 'pc.amount as collection_amount', 'pc.currency_code as collection_currency',
    'ps.status', 'ps.amount as session_amount', 'ps.currency_code as session_currency', 'ps.provider_id as session_provider',
    'p.id as payment_id', 'p.amount as payment_amount', 'p.currency_code as payment_currency',
    'p.payment_collection_id as payment_collection_id', 'p.provider_id as payment_provider', 'p.canceled_at', 'p.captured_at')

const matchesCartPayment = (cart: ProofCart, state: Awaited<ReturnType<typeof paymentState>>[number]) =>
  state.session_provider === systemProvider && state.session_currency === cart.currency_code &&
  state.collection_currency === cart.currency_code && MathBN.gt(cart.total, 0) &&
  MathBN.eq(state.session_amount, cart.total) && MathBN.eq(state.collection_amount, cart.total)

const reservations = (db: Database, order: ProofOrder) => db('reservation_item')
  .whereIn('line_item_id', order.items.map(item => item.id)).whereNull('deleted_at')
  .select('line_item_id', 'location_id', 'inventory_item_id', 'quantity')

async function readyOrder(db: Database, cart: ProofCart, order: ProofOrder) {
  if (!cart.completed_at || order.status !== 'pending' || order.currency_code !== cart.currency_code ||
      !MathBN.eq(order.total, cart.total) || order.items.length !== 1 || cart.items.length !== 1) throw operationConflict()
  const [cartLine] = cart.items
  const [line] = order.items
  if (line.variant_id !== cartLine.variant_id || !MathBN.eq(line.quantity, cartLine.quantity)) throw operationConflict()

  const payments = await paymentState(db, cart.id)
  const payment = payments[0]
  if (payments.length !== 1 || !matchesCartPayment(cart, payment) || payment.status !== 'authorized' ||
      !payment.payment_id || payment.canceled_at || payment.captured_at || payment.payment_provider !== systemProvider ||
      payment.payment_collection_id !== payment.collection_id || payment.payment_currency !== order.currency_code ||
      !MathBN.eq(payment.payment_amount, order.total)) throw operationConflict()
  const orderCollections = await db('order_payment_collection').where({ order_id: order.id })
    .whereNull('deleted_at').select('payment_collection_id')
  if (orderCollections.length !== 1 || orderCollections[0].payment_collection_id !== payment.collection_id) throw operationConflict()

  const { locationId } = await proofTopology(db, cart.sales_channel_id)
  const inventoryId = await singleManagedItem(db, line.variant_id)
  const rows = await reservations(db, order)
  if (!inventoryId || rows.length !== 1 || rows[0].line_item_id !== line.id || rows[0].location_id !== locationId ||
      rows[0].inventory_item_id !== inventoryId || !MathBN.eq(rows[0].quantity, line.quantity)) throw operationConflict()
  return { id: order.id, total: order.total, currency_code: order.currency_code }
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
  return withProofOwnership(container, { supplier_id: supplier.id, kind: 'checkout', target: input.cartId }, async settle => {
    const cart = await authorize()
    const existing = await linkedOrder(container, cart)
    if (existing) {
      // Reading an existing order cannot create another one. An interrupted
      // checkout is fenced before reaching this branch by its durable owner.
      settle()
      return readyOrder(db, cart, existing)
    }
    const preflight = await (async () => {
      try {
        const payments = await paymentState(db, cart.id)
        if (cart.completed_at || cart.items.length !== 1 || payments.length !== 1 || payments[0].payment_id ||
            payments[0].status !== 'pending' || !matchesCartPayment(cart, payments[0])) {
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
    if (!latest.eligible || latest.observedAt !== preflight.observedAt) throw operationConflict()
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
  return withProofOwnership(container, { supplier_id: supplier.id, kind: 'checkout', target: cartId }, async settle => {
    const cart = await cartForProof(container, cartId)
    const order = await linkedOrder(container, cart)
    if (!order) throw operationConflict()
    if (order.status !== 'canceled') await cancelOrderWorkflow(container).run({ input: { order_id: order.id } })
    const canceled = await linkedOrder(container, cart)
    const payments = await paymentState(db, cartId)
    if (canceled?.status !== 'canceled' || (await reservations(db, order)).length ||
        payments.some(payment => payment.payment_id && !payment.canceled_at)) throw operationConflict()
    settle()
    return canceled.id
  }, true)
}
