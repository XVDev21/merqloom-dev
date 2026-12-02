import { createHash, randomUUID } from 'node:crypto'
import type { MedusaContainer } from '@medusajs/framework'
import { MathBN, MedusaError } from '@medusajs/framework/utils'
import { createOrderFulfillmentWorkflow } from '@medusajs/medusa/core-flows'
import { mockSupplierAdapter } from './adapters/mock'
import type { MockReceipt, SupplierAdapter } from './adapters/types'
import { database, type Database } from './import-audit'
import { verifiedSupplierDispatchOrder } from './proof-checkout'
import { operationConflict, withProofGate, withProofOwnership } from './proof-ownership'
import { proofChannelName, proofSupplier, proofSupplierCode } from './routing-proof'
import { supplierDispatchProofEnabled } from './routing-proof-target'

type VerifiedOrder = Awaited<ReturnType<typeof verifiedSupplierDispatchOrder>>
type Payload = VerifiedOrder['payload'] & { reservationId: string }
type State = 'pending' | 'accepted' | 'failed'
type Request = {
  order_id: string; supplier_id: string; request_key: string; payload: Payload; digest: string
  fulfillment_id: string | null; status: State; attempts: number; lease_token: string | null
  lease_until: Date | null; next_attempt_at: Date; receipt_reference: string | null; error_code: string | null
}
type Attempt = { request_key: string; number: number; digest: string; receipt: MockReceipt | null }
type Submit = SupplierAdapter['submitFulfillment']
const requests = 'supplier_proof_dispatch'
const attempts = 'supplier_proof_dispatch_attempt'
const maxAttempts = 3
const hash = (values: unknown[]) => createHash('sha256').update(JSON.stringify(values)).digest('hex')
const requestKey = (supplierId: string, orderId: string) => hash(['supplier-proof', 'submit-fulfillment', supplierId, orderId])
const payloadDigest = (p: Payload) => hash([1, p.supplierId, p.mappingId, p.externalSku, p.orderId, p.cartId, p.lineId,
  p.variantId, p.inventoryId, p.locationId, p.optionId, p.quantity, p.reservationId, p.currency, p.total])
const isBlocked = (error: unknown) => error instanceof MedusaError &&
  [MedusaError.Types.CONFLICT, MedusaError.Types.NOT_FOUND, MedusaError.Types.INVALID_DATA].includes(error.type)
const inventoryLevel = (db: Database, p: Payload) => db('inventory_level')
  .where({ inventory_item_id: p.inventoryId, location_id: p.locationId }).whereNull('deleted_at')
  .first('stocked_quantity', 'reserved_quantity')

async function verifyAllocation(db: Database, order: VerifiedOrder, request: Request) {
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

async function allocate(container: MedusaContainer, supplierId: string, orderId: string) {
  const db = database(container)
  const existing = await db<Request>(requests).where({ order_id: orderId }).first()
  if (existing?.fulfillment_id) return existing
  return withProofOwnership(container, { supplier_id: supplierId, kind: 'dispatch', target: orderId }, async (settle, _owner, gate) => {
    const previous = await gate<Request>(requests).where({ order_id: orderId }).first()
    if (previous) {
      // A worker that reached native allocation may have committed effects.
      // Keep its intent fenced until the native state can be inspected.
      if (!previous.fulfillment_id) throw operationConflict()
      settle()
      return previous
    }
    let payload: Payload
    let before
    try {
      const order = await verifiedSupplierDispatchOrder(container, orderId)
      if (order.payload.supplierId !== supplierId || !order.reservationId || order.fulfillmentIds.length) throw operationConflict()
      payload = { ...order.payload, reservationId: order.reservationId }
      before = await inventoryLevel(db, payload)
      if (!before || MathBN.lt(before.reserved_quantity, payload.quantity)) throw operationConflict()
    } catch (error) {
      settle()
      throw error
    }
    const key = requestKey(supplierId, orderId)
    // Commit intent before crossing the native workflow boundary. Any lost
    // native result leaves the owner and intent in place. Creation is one-shot.
    const [request] = await db<Request>(requests).insert({
      order_id: orderId, supplier_id: supplierId, request_key: key, payload, digest: payloadDigest(payload),
    }).returning('*')
    const { result } = await createOrderFulfillmentWorkflow(container).run({ input: {
      order_id: orderId, location_id: payload.locationId, shipping_option_id: payload.optionId,
      items: [{ id: payload.lineId, quantity: payload.quantity }], no_notification: true,
      metadata: { merqloom_proof_dispatch: key },
    } })
    request.fulfillment_id = result.id
    await verifyAllocation(db, await verifiedSupplierDispatchOrder(container, orderId), request)
    const after = await inventoryLevel(db, payload)
    if (!after || !MathBN.eq(after.stocked_quantity, MathBN.sub(before.stocked_quantity, payload.quantity)) ||
        !MathBN.eq(after.reserved_quantity, MathBN.sub(before.reserved_quantity, payload.quantity))) throw operationConflict()
    const changed = await gate<Request>(requests).where({ request_key: key, fulfillment_id: null }).update({ fulfillment_id: result.id })
    if (changed !== 1) throw operationConflict()
    settle()
    return request
  })
}

async function dispatchGate<T>(container: MedusaContainer, request: Request, run: (gate: Database) => Promise<T>) {
  return withProofGate(container, request.supplier_id, async gate => {
    if (await gate('supplier_proof_operation').where({ supplier_id: request.supplier_id }).first('id')) throw operationConflict()
    return run(gate)
  })
}

const pending = (db: Database, request: Request) =>
  db<Request>(requests).where({ request_key: request.request_key, status: 'pending' })

async function claim(container: MedusaContainer, request: Request) {
  return dispatchGate(container, request, async gate => {
    const token = randomUUID()
    const changed = await pending(gate, request).whereRaw('next_attempt_at <= clock_timestamp()')
      .where(builder => builder.whereNull('lease_until').orWhereRaw('lease_until <= clock_timestamp()'))
      .update({ lease_token: token, lease_until: gate.raw("clock_timestamp() + interval '45 seconds'") })
    return changed === 1 ? token : undefined
  })
}

function ownedClaim(db: Database, request: Request, token: string) {
  return pending(db, request).where({ lease_token: token }).whereRaw('lease_until > clock_timestamp()')
}

async function acknowledged(db: Database, request: Request) {
  const ack = await db<Attempt>(attempts).where({ request_key: request.request_key }).whereNotNull('receipt').first()
  if (ack && (ack.digest !== request.digest || ack.receipt?.requestKey !== request.request_key ||
      !mockSupplierAdapter.getFulfillmentStatus({ supplierCode: proofSupplierCode, receipt: ack.receipt }).ok)) throw operationConflict()
  return ack?.receipt
}

async function send(container: MedusaContainer, request: Request, token: string, submit: Submit) {
  return dispatchGate(container, request, async gate => {
    const current = await ownedClaim(gate, request, token).forUpdate().first()
    if (!current) throw operationConflict()
    await verifyAllocation(gate, await verifiedSupplierDispatchOrder(container, request.order_id), current)
    if (await acknowledged(gate, current)) return 'acknowledged' as const
    if (current.attempts >= maxAttempts) throw operationConflict()

    const number = current.attempts + 1
    await gate(attempts).insert({ request_key: current.request_key, number, digest: current.digest, outcome: 'started' })
    let result
    try {
      // The offline adapter has no side effects. The committed receipt in the
      // attempt journal is the simulated supplier acknowledgement.
      result = submit({ supplierCode: proofSupplierCode, requestKey: current.request_key,
        lines: [{ externalSku: current.payload.externalSku, quantity: current.payload.quantity }] })
    } catch {
      result = undefined
    }
    const receipt = result?.ok ? result.value : null
    const errorCode = result?.ok ? null : result?.reason ?? 'TRANSIENT_TRANSPORT'
    await gate(attempts).where({ request_key: current.request_key, number }).update({
      outcome: receipt ? 'acknowledged' : result ? 'rejected' : 'retryable', receipt, error_code: errorCode,
    })

    const status = !receipt && (result || number === maxAttempts) ? 'failed' : 'pending'
    const changed = await ownedClaim(gate, current, token).update(receipt
      ? { attempts: number }
      : { attempts: number, status, error_code: errorCode, lease_token: null, lease_until: null,
          next_attempt_at: gate.raw("clock_timestamp() + (? * interval '1 second')", [2 ** number]) })
    if (changed !== 1) throw operationConflict()
    return receipt ? 'acknowledged' as const : status
  })
}

async function accept(container: MedusaContainer, request: Request, token: string) {
  return dispatchGate(container, request, async gate => {
    const current = await ownedClaim(gate, request, token).forUpdate().first()
    if (!current) throw operationConflict()
    await verifyAllocation(gate, await verifiedSupplierDispatchOrder(container, request.order_id), current)
    const receipt = await acknowledged(gate, current)
    if (!receipt) throw operationConflict()
    const changed = await ownedClaim(gate, current, token).update({
      status: 'accepted', receipt_reference: receipt.reference, lease_until: null, lease_token: null, error_code: null,
    })
    if (changed !== 1) throw operationConflict()
    return 'accepted' as const
  })
}

export async function dispatchSupplierProofOrder(container: MedusaContainer, orderId: string, submit = mockSupplierAdapter.submitFulfillment) {
  if (!supplierDispatchProofEnabled() || !/^order_[A-Za-z0-9]+$/.test(orderId)) return 'blocked'
  try {
    const supplier = await proofSupplier(database(container))
    if (!supplier) return 'blocked'
    const request = await allocate(container, supplier.id, orderId)
    if (request.status !== 'pending') return request.status
    const token = await claim(container, request)
    if (!token) return 'pending'
    const result = await send(container, request, token, submit)
    return result === 'acknowledged' ? await accept(container, request, token) : result
  } catch (error) {
    if (isBlocked(error)) return 'blocked'
    throw error
  }
}

export async function reconcileSupplierProofDispatch(container: MedusaContainer, limit = 24) {
  if (!supplierDispatchProofEnabled()) return
  const db = database(container)
  const supplier = await proofSupplier(db)
  if (!supplier) return
  // Verify the database target before scanning. Process a bounded batch and
  // let the same candidate validation govern events, retries, and the scan.
  const orders = await withProofGate(container, supplier.id, gate => gate('order as o')
    .join('sales_channel as s', 's.id', 'o.sales_channel_id')
    .join('order_cart as oc', 'oc.order_id', 'o.id')
    .join('cart as c', 'c.id', 'oc.cart_id')
    .leftJoin(requests + ' as r', 'r.order_id', 'o.id')
    .where({ 's.name': proofChannelName, 'o.status': 'pending' })
    .whereNull('o.deleted_at').whereNull('s.deleted_at').whereNull('oc.deleted_at').whereNull('c.deleted_at')
    .whereNotNull('c.completed_at')
    .where(q => q.whereNull('r.order_id').orWhere(n => n.where('r.status', 'pending').whereNotNull('r.fulfillment_id')
      .whereRaw('r.next_attempt_at <= clock_timestamp()')
      .where(lease => lease.whereNull('r.lease_until').orWhereRaw('r.lease_until <= clock_timestamp()'))))
    .orderBy('o.id').limit(limit).select('o.id'))
  for (const { id } of orders) await dispatchSupplierProofOrder(container, id)
}
