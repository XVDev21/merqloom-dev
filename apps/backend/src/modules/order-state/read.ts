import type { MedusaContainer } from '@medusajs/framework'
import { database, type Database } from '../supplier/import-audit'
import { dispatchRequests } from '../supplier/proof-dispatch-allocation'
import { MQ_SIM_PROVIDER } from '../supplier/proof-payment-gate'
import { c4Enabled } from '../payment-proof/gate'
import { nativeFacts, sessionsOfOrder, type Query } from '../payment-proof/ledger'
import { derivePaymentState } from '../payment-proof/rules'
import { proofC6 } from '../proof-profile'
import {
  deriveOrderState, maxRequestAttempts, merchantReason, orderWording, originalTotal, paymentFailedFact, type OrderFacts, type OrderStateKey, type RequestFacts, type Wording,
} from './rules'
import { expectedByDate, lateSeconds } from './thresholds'

const attemptsTable = 'supplier_proof_dispatch_attempt'
const live = (table: string, alias = table) => `${table} as ${alias}`
const num = (value: unknown) => Number(value ?? 0)
const iso = (value: unknown) => (value ? new Date(value as string | Date) : null)

// What the routes and the Suppliers page need, derived once per order. No buyer detail: only ids, the state and its two wordings.
export type OrderView = {
  orderId: string
  displayId: number
  currencyCode: string
  key: OrderStateKey
  refundPending: boolean
  expectedBy: string | null
  refunded: number
  total: number | null
  attempts: number
  reason: string | null
  facts: OrderFacts
}

const money = (currency: string, value: number) => `${currency.toUpperCase()} ${value.toFixed(2)}`

export function wordingFor(view: OrderView, side: 'buyer' | 'merchant'): Wording {
  return orderWording(view.key, side, {
    refunded: view.refunded > 0 ? money(view.currencyCode, view.refunded) : undefined,
    total: view.total === null ? undefined : money(view.currencyCode, view.total),
    refundPending: view.refundPending,
    expectedBy: view.expectedBy?.slice(0, 10),
    reason: side === 'merchant' ? view.reason : null,
  })
}

// Same status words Medusa computes from item quantities, because MQ-203 expects partially_shipped at item level.
function fulfillmentStatus(rows: { quantity: unknown; fulfilled: unknown; shipped: unknown; delivered: unknown }[]) {
  const total = rows.reduce((sum, row) => sum + num(row.quantity), 0)
  const sum = (key: 'fulfilled' | 'shipped' | 'delivered') => rows.reduce((acc, row) => acc + num(row[key]), 0)
  if (!total) return 'not_fulfilled'
  const delivered = sum('delivered'), shipped = sum('shipped'), fulfilled = sum('fulfilled')
  if (delivered >= total) return 'delivered'
  if (delivered > 0) return 'partially_delivered'
  if (shipped >= total) return 'shipped'
  if (shipped > 0) return 'partially_shipped'
  if (fulfilled >= total) return 'fulfilled'
  return fulfilled > 0 ? 'partially_fulfilled' : 'not_fulfilled'
}

const group = <T extends Record<string, any>>(rows: T[], key: keyof T) => {
  const map = new Map<string, T[]>()
  for (const row of rows) map.set(String(row[key]), [...(map.get(String(row[key])) ?? []), row])
  return map
}

// Scalar-binding reads of native facts (the order, its payments, captures and refunds, its items, and the optional dispatch request).
// `orderTotals` is the native order total per order (as the buyer routes already read it); the payment amount stands in for the cart
// total when a refund has made order.total read 0.
export async function readOrderViews(container: MedusaContainer, orderIds: string[], orderTotals: Map<string, number> = new Map()) {
  const views = new Map<string, OrderView>()
  if (!orderIds.length) return views
  const db: Database = database(container)
  const guard = await proofC6(container)
  const seconds = lateSeconds(guard)
  const hasRequests = await db.schema.hasTable(dispatchRequests)

  const orders = await db('order').whereIn('id', orderIds).whereNull('deleted_at')
    .select('id', 'display_id', 'status', 'currency_code', 'created_at', 'version')
  const payments = await db(live('order_payment_collection', 'opc')).join(live('payment', 'p'), 'p.payment_collection_id', 'opc.payment_collection_id')
    .whereIn('opc.order_id', orderIds).whereNull('opc.deleted_at').whereNull('p.deleted_at')
    .select('opc.order_id as order_id', 'p.id as id', 'p.provider_id as provider', 'p.amount as amount', 'p.canceled_at as canceled_at')
  const captures = await db(live('capture', 'cap')).join(live('payment', 'p'), 'p.id', 'cap.payment_id')
    .join(live('order_payment_collection', 'opc'), 'opc.payment_collection_id', 'p.payment_collection_id')
    .whereIn('opc.order_id', orderIds).whereNull('cap.deleted_at').whereNull('p.deleted_at').whereNull('opc.deleted_at')
    .select('opc.order_id as order_id', 'cap.amount as amount', 'cap.created_at as created_at')
  const refunds = await db(live('refund', 'ref')).join(live('payment', 'p'), 'p.id', 'ref.payment_id')
    .join(live('order_payment_collection', 'opc'), 'opc.payment_collection_id', 'p.payment_collection_id')
    .whereIn('opc.order_id', orderIds).whereNull('ref.deleted_at').whereNull('p.deleted_at').whereNull('opc.deleted_at')
    .select('opc.order_id as order_id', 'ref.amount as amount')
  const items = await db(live('order_item', 'oi')).join(live('order', 'o'), function () { this.on('o.id', 'oi.order_id').andOn('o.version', 'oi.version') })
    .join(live('order_line_item', 'li'), 'li.id', 'oi.item_id')
    .leftJoin(live('product', 'pr'), 'pr.id', 'li.product_id')
    .whereIn('oi.order_id', orderIds).whereNull('oi.deleted_at')
    .select('oi.order_id as order_id', 'oi.quantity as quantity', 'oi.fulfilled_quantity as fulfilled', 'oi.shipped_quantity as shipped',
      'oi.delivered_quantity as delivered', db.raw("coalesce(pr.metadata->>'source' = 'supplier', false) as supplier"))
  const requests = hasRequests ? await db(dispatchRequests).whereIn('order_id', orderIds).select('order_id', 'status', 'attempts', 'error_code') : []
  const acks = hasRequests ? await db(live(attemptsTable, 'a')).join(live(dispatchRequests, 'r'), 'r.request_key', 'a.request_key')
    .whereIn('r.order_id', orderIds).whereNotNull('a.receipt').groupBy('r.order_id').select('r.order_id as order_id').min('a.created_at as at') : []
  const { rows: [{ now }] } = await db.raw('select clock_timestamp() as now')
  // D1: the C4-0 derived payment state, only where the C4 gate is active (mq_c4 and mq_c5b). Scalar bindings through the existing reads.
  const proofStates = new Map<string, string>()
  if (await c4Enabled(container)) {
    const query: Query = async (sql, params = []) => (await db.raw(sql, params as never[])).rows
    for (const order of orders) {
      const scope = await sessionsOfOrder(query, order.id)
      if (!scope.found || !scope.sessionIds.length) continue
      const facts = await nativeFacts(query, scope.sessionIds, scope.collectionIds)
      // derivePaymentState reads `verified` whenever a payment row exists, so the failed event is taken from the facts themselves.
      proofStates.set(order.id, facts.acceptedFailed && !facts.acceptedStrong ? 'failed' : derivePaymentState(facts).state)
    }
  }

  const byOrder = {
    payments: group(payments, 'order_id'), captures: group(captures, 'order_id'), refunds: group(refunds, 'order_id'),
    items: group(items, 'order_id'), requests: group(requests, 'order_id'), acks: group(acks as { order_id: string; at: unknown }[], 'order_id'),
  }
  for (const order of orders) {
    const mine = (name: keyof typeof byOrder) => (byOrder[name].get(order.id) ?? []) as Record<string, any>[]
    const livePayments = mine('payments').filter(payment => !payment.canceled_at)
    const captured = mine('captures').reduce((sum, row) => sum + num(row.amount), 0)
    const refunded = mine('refunds').reduce((sum, row) => sum + num(row.amount), 0)
    const row = mine('requests')[0]
    const request: RequestFacts | null = row ? { status: row.status, attempts: num(row.attempts), errorCode: row.error_code ?? null } : null
    const supplierLine = mine('items').some(item => item.supplier === true)
    const provider = mine('payments').some(payment => payment.provider === MQ_SIM_PROVIDER) ? 'mq-sim' as const : 'system' as const
    // D4: the start is the supplier acknowledgement, the capture (a paid order with no request), or the order for a direct order.
    const firstCapture = mine('captures').map(capture => iso(capture.created_at)).filter(Boolean).sort((a, b) => a!.getTime() - b!.getTime())[0] ?? null
    const start = request?.status === 'accepted' ? iso(mine('acks')[0]?.at)
      : supplierLine ? firstCapture : iso(order.created_at)
    const facts: OrderFacts = {
      orderStatus: order.status, provider, supplierLine, authorized: livePayments.length > 0, captured, refunded,
      amount: livePayments.length ? livePayments.reduce((sum, payment) => sum + num(payment.amount), 0) : Number.POSITIVE_INFINITY,
      paymentFailed: paymentFailedFact({
        paymentCount: mine('payments').length, livePaymentCount: livePayments.length, captured, orderStatus: order.status,
        proofState: proofStates.get(order.id) ?? null,
      }),
      fulfillmentStatus: fulfillmentStatus(mine('items') as never), request, expectedBy: expectedByDate(start, seconds), now: new Date(now),
    }
    const state = deriveOrderState(facts)
    const paid = mine('payments').reduce((sum, payment) => sum + num(payment.amount), 0)
    const attemptsExhausted = request?.status === 'pending' && request.attempts >= maxRequestAttempts
    views.set(order.id, {
      orderId: order.id, displayId: num(order.display_id), currencyCode: String(order.currency_code), key: state.key,
      refundPending: state.refundPending, expectedBy: state.expectedBy?.toISOString() ?? null, refunded,
      total: originalTotal({ orderTotal: orderTotals.get(order.id) ?? paid, cartTotal: paid || null, refunded }),
      attempts: request?.attempts ?? 0, reason: request ? merchantReason(request.errorCode, { attemptsExhausted }) : null, facts,
    })
  }
  return views
}
