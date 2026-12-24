import { randomUUID } from 'node:crypto'
import type { MedusaContainer } from '@medusajs/framework'
import { MathBN, MedusaError } from '@medusajs/framework/utils'
import { createOrderFulfillmentWorkflow } from '@medusajs/medusa/core-flows'
import { mockSupplierAdapter } from './adapters/mock'
import type { MockReceipt, SupplierAdapter } from './adapters/types'
import { database, type Database } from './import-audit'
import { proofC6, proofProfile, type Profile } from '../proof-profile'
import { shouldFailSubmit } from '../order-state/thresholds'
import { verifiedSupplierDispatchOrder } from './proof-checkout'
import { dispatchRequests, payloadDigest, requestKey, verifyAllocation, type DispatchPayload, type DispatchRequest } from './proof-dispatch-allocation'
import { operationConflict, withProofGate, withProofOwnership } from './proof-ownership'
import { gateForProfile, precheckOutcome, recheckDecision, whereOrderCaptured, PAYMENT_NOT_VERIFIED, type GateReading } from './proof-payment-gate'
import { proofChannelName, proofSupplier, proofSupplierCode } from './routing-proof'
import { supplierDispatchProofEnabled } from './routing-proof-target'

type Attempt = { request_key: string; number: number; digest: string; receipt: MockReceipt | null }
type Submit = SupplierAdapter['submitFulfillment']
export const dispatchAttempts = 'supplier_proof_dispatch_attempt'
export const merchantRetries = 'supplier_proof_merchant_retry'
const scanCursors = 'supplier_proof_dispatch_cursor'
const maxScanPage = 24
export const maxDispatchAttempts = 3
export const isBlockedDispatch = (error: unknown) => error instanceof MedusaError &&
  [MedusaError.Types.CONFLICT, MedusaError.Types.NOT_FOUND, MedusaError.Types.INVALID_DATA].includes(error.type)
// D4: a payment that has not been captured yet is not an error and creates nothing; the caller answers `waiting`.
class PaymentWaiting extends Error {}
const rowsOf = (db: Database) => async (sql: string, params: unknown[] = []) => (await db.raw(sql, params as never)).rows as Record<string, unknown>[]
// The D2 gate as a reading. A read failure is `unreadable`, never an implied yes.
async function readGate(profile: Profile, db: Database, orderId: string): Promise<GateReading> {
  try {
    const result = await gateForProfile(profile, rowsOf(db), orderId)
    return result === null || result.ok ? 'ok' : 'fail'
  } catch {
    return 'unreadable'
  }
}
const inventoryLevel = (db: Database, p: DispatchPayload) => db('inventory_level')
  .where({ inventory_item_id: p.inventoryId, location_id: p.locationId }).whereNull('deleted_at')
  .first('stocked_quantity', 'reserved_quantity')

async function allocate(container: MedusaContainer, supplierId: string, orderId: string, profile: Profile) {
  const db = database(container)
  const existing = await db<DispatchRequest>(dispatchRequests).where({ order_id: orderId }).first()
  if (existing?.fulfillment_id) return existing
  return withProofOwnership(container, { supplier_id: supplierId, kind: 'dispatch', target: orderId }, async (settle, _owner, gate) => {
    const previous = await gate<DispatchRequest>(dispatchRequests).where({ order_id: orderId }).first()
    if (previous) {
      // A worker that reached native allocation may have committed effects.
      // Keep its intent fenced until the native state can be inspected.
      if (!previous.fulfillment_id) throw operationConflict()
      settle()
      return previous
    }
    let payload: DispatchPayload
    let before
    try {
      // The precheck ran without a lock; this is the authoritative check, before any request row exists.
      const outcome = precheckOutcome(profile, await readGate(profile, gate, orderId))
      if (outcome === 'waiting') throw new PaymentWaiting()
      if (outcome === 'blocked') throw operationConflict()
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
    const [request] = await db<DispatchRequest>(dispatchRequests).insert({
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
    const changed = await gate<DispatchRequest>(dispatchRequests).where({ request_key: key, fulfillment_id: null }).update({ fulfillment_id: result.id })
    if (changed !== 1) throw operationConflict()
    settle()
    return request
  })
}

export async function dispatchGate<T>(container: MedusaContainer, request: DispatchRequest, run: (gate: Database) => Promise<T>) {
  return withProofGate(container, request.supplier_id, async gate => {
    if (await gate('supplier_proof_operation').where({ supplier_id: request.supplier_id }).first('id')) throw operationConflict()
    return run(gate)
  })
}

const pending = (db: Database, request: DispatchRequest) =>
  db<DispatchRequest>(dispatchRequests).where({ request_key: request.request_key, status: 'pending' })

async function claim(container: MedusaContainer, request: DispatchRequest) {
  return dispatchGate(container, request, async gate => {
    const token = randomUUID()
    const changed = await pending(gate, request).whereRaw('next_attempt_at <= clock_timestamp()')
      .where(builder => builder.whereNull('lease_until').orWhereRaw('lease_until <= clock_timestamp()'))
      .update({ lease_token: token, lease_until: gate.raw("clock_timestamp() + interval '45 seconds'") })
    return changed === 1 ? token : undefined
  })
}

function ownedClaim(db: Database, request: DispatchRequest, token: string) {
  return pending(db, request).where({ lease_token: token }).whereRaw('lease_until > clock_timestamp()')
}

export async function acknowledged(db: Database, request: DispatchRequest) {
  const ack = await db<Attempt>(dispatchAttempts).where({ request_key: request.request_key }).whereNotNull('receipt').first()
  if (ack && (ack.digest !== request.digest || ack.receipt?.requestKey !== request.request_key ||
      !mockSupplierAdapter.getFulfillmentStatus({ supplierCode: proofSupplierCode, receipt: ack.receipt }).ok)) throw operationConflict()
  return ack?.receipt
}

async function send(container: MedusaContainer, request: DispatchRequest, token: string, submit: Submit, profile: Profile) {
  return dispatchGate(container, request, async gate => {
    const current = await ownedClaim(gate, request, token).forUpdate().first()
    if (!current) throw operationConflict()
    // D5: before anything is sent, the payment must still be verified. Skipped once an acknowledgement is committed (the request was
    // already sent); a check, not a lock.
    const sent = Boolean(await gate(dispatchAttempts).where({ request_key: current.request_key }).whereNotNull('receipt').first('request_key'))
    const decision = recheckDecision({ profile, acknowledged: sent, gate: sent ? 'ok' : await readGate(profile, gate, request.order_id) })
    if (decision === 'refuse') throw operationConflict()
    if (decision === 'defer') throw new MedusaError(MedusaError.Types.UNEXPECTED_STATE, 'Payment state could not be read; the request stays pending.')
    if (decision === 'fail-request') {
      const failed = await ownedClaim(gate, current, token).update({
        status: 'failed', error_code: PAYMENT_NOT_VERIFIED, lease_token: null, lease_until: null,
      })
      if (failed !== 1) throw operationConflict()
      return 'failed' as const
    }
    await verifyAllocation(gate, await verifiedSupplierDispatchOrder(container, request.order_id), current)
    if (await acknowledged(gate, current)) return 'acknowledged' as const
    if (current.attempts >= maxDispatchAttempts) throw operationConflict()

    const number = current.attempts + 1
    await gate(dispatchAttempts).insert({ request_key: current.request_key, number, digest: current.digest, outcome: 'started' })
    let result
    // C6 D4: under the guard only, the submit fails while this request's own attempt count is below N (never a process counter).
    const injected = shouldFailSubmit(await proofC6(container), process.env, current.attempts)
    try {
      // The offline adapter has no side effects. The committed receipt in the
      // attempt journal is the simulated supplier acknowledgement.
      result = injected ? undefined : submit({ supplierCode: proofSupplierCode, requestKey: current.request_key,
        lines: [{ externalSku: current.payload.externalSku, quantity: current.payload.quantity }] })
    } catch {
      result = undefined
    }
    const receipt = result?.ok ? result.value : null
    const errorCode = result?.ok ? null : result?.reason ?? 'TRANSIENT_TRANSPORT'
    await gate(dispatchAttempts).where({ request_key: current.request_key, number }).update({
      outcome: receipt ? 'acknowledged' : result ? 'rejected' : 'retryable', receipt, error_code: errorCode,
    })

    const status = !receipt && (result || number === maxDispatchAttempts) ? 'failed' : 'pending'
    const changed = await ownedClaim(gate, current, token).update(receipt
      ? { attempts: number }
      : { attempts: number, status, error_code: errorCode, lease_token: null, lease_until: null,
          next_attempt_at: gate.raw("clock_timestamp() + (? * interval '1 second')", [2 ** number]) })
    if (changed !== 1) throw operationConflict()
    return receipt ? 'acknowledged' as const : status
  })
}

async function accept(container: MedusaContainer, request: DispatchRequest, token: string) {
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
    const profile = await proofProfile(container)
    if (profile === 'refused') return 'blocked'
    const supplier = await proofSupplier(database(container))
    if (!supplier) return 'blocked'
    // D4: an unlocked precheck. `waiting` creates no request row and no owner row.
    const hasRequest = Boolean(await database(container)(dispatchRequests).where({ order_id: orderId }).first('request_key'))
    const early = precheckOutcome(profile, await readGate(profile, database(container), orderId), hasRequest)
    if (early === 'waiting') return 'waiting'
    if (early === 'blocked') return 'blocked'
    const request = await allocate(container, supplier.id, orderId, profile)
    if (request.status !== 'pending') return request.status
    const token = await claim(container, request)
    if (!token) return 'pending'
    const result = await send(container, request, token, submit, profile)
    return result === 'acknowledged' ? await accept(container, request, token) : result
  } catch (error) {
    if (error instanceof PaymentWaiting) return 'waiting'
    if (isBlockedDispatch(error)) return 'blocked'
    throw error
  }
}

export async function reconcileSupplierProofDispatch(container: MedusaContainer, limit = maxScanPage) {
  if (!supplierDispatchProofEnabled()) return
  const db = database(container)
  const profile = await proofProfile(container)
  if (profile === 'refused') return
  const supplier = await proofSupplier(db)
  if (!supplier) return
  const pageSize = Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, maxScanPage) : maxScanPage
  const orders = await withProofGate(container, supplier.id, async gate => {
    const page = (ceiling: string, after?: string) => gate('order as o')
      .join('sales_channel as s', 's.id', 'o.sales_channel_id')
      .join('order_cart as oc', 'oc.order_id', 'o.id')
      .join('cart as c', 'c.id', 'oc.cart_id')
      .leftJoin(dispatchRequests + ' as r', 'r.order_id', 'o.id')
      .where({ 's.name': proofChannelName, 'o.status': 'pending' })
      .whereNull('o.deleted_at').whereNull('s.deleted_at').whereNull('oc.deleted_at').whereNull('c.deleted_at')
      .whereNotNull('c.completed_at')
      .where('o.id', '<=', ceiling)
      // D4: only orders that have a native capture, so waiting orders do not use the 24-row pages.
      .modify(query => { if (profile === 'combined') whereOrderCaptured(query, 'o.id') })
      .modify(query => { if (after) query.where('o.id', '>', after) })
      .where(q => q.whereNull('r.order_id').orWhere(n => n.where('r.status', 'pending').whereNotNull('r.fulfillment_id')
        .whereRaw('r.next_attempt_at <= clock_timestamp()')
        .where(lease => lease.whereNull('r.lease_until').orWhereRaw('r.lease_until <= clock_timestamp()'))))
      .orderBy('o.id').limit(pageSize).distinct('o.id')
    const cursor = await gate(scanCursors).where({ supplier_id: supplier.id }).first('after_order_id', 'ceiling_order_id')
    let ceiling = cursor?.ceiling_order_id
    let batch: { id: string }[] = cursor ? await page(cursor.ceiling_order_id, cursor.after_order_id) : []
    if (!batch.length) {
      // Freeze this cycle's upper bound so a continuous stream of newer orders
      // cannot keep the scan from revisiting earlier blocked or not-yet-due ones.
      const lastOrder = await gate('order').orderBy('id', 'desc').first('id')
      if (!lastOrder) return []
      ceiling = lastOrder.id
      batch = await page(ceiling)
    }
    if (batch.length) await gate(scanCursors).insert({
      supplier_id: supplier.id, after_order_id: batch[batch.length - 1].id, ceiling_order_id: ceiling,
    }).onConflict('supplier_id').merge()
    return batch
  })
  for (const { id } of orders) await dispatchSupplierProofOrder(container, id)
}
