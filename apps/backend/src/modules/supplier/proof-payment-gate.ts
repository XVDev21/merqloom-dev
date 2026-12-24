import type { Knex } from '@medusajs/framework/mikro-orm/knex'
import { MathBN } from '@medusajs/framework/utils'
import { nativeFacts, sessionsOfOrder, type Query } from '../payment-proof/ledger'
import { decimalCompare, derivePaymentState, type PaymentFacts } from '../payment-proof/rules'
import type { Profile } from '../proof-profile'

// C5b-0 (docs/handoffs/C5B-0-PAYMENT-DISPATCH.md, D2 to D5). Pure decisions first, then the reads that feed them. The `default` branch of
// every predicate is the MQ-203 code on main, moved here unchanged; only `combined` differs, and `refused` fails closed.
export const SYSTEM_PROVIDER = 'pp_system_default'
export const MQ_SIM_PROVIDER = 'pp_mq-sim_mq-sim'
export const PAYMENT_NOT_VERIFIED = 'PAYMENT_NOT_VERIFIED'

// The row proof-checkout.ts selects for a cart's payment (paymentState).
export type PaymentRow = {
  collection_id: string; collection_status: string; collection_amount: unknown; collection_currency: string
  status: string; session_amount: unknown; session_currency: string; session_provider: string
  payment_id: string | null; payment_amount: unknown; payment_currency: string | null; payment_collection_id: string | null
  payment_provider: string | null; canceled_at: unknown; captured_at: unknown
}
type Money = {currency_code: string; total: unknown}

const unpaidStatuses = ['pending', 'pending_authorization']
const isSim = (payment: PaymentRow) => payment.session_provider === MQ_SIM_PROVIDER

export function matchesCartPayment(profile: Profile, cart: Money, payment: PaymentRow) {
  if (profile === 'refused') return false
  const providers = profile === 'combined' ? [SYSTEM_PROVIDER, MQ_SIM_PROVIDER] : [SYSTEM_PROVIDER]
  return providers.includes(payment.session_provider) && payment.session_currency === cart.currency_code &&
    payment.collection_currency === cart.currency_code && MathBN.gt(cart.total as never, 0) &&
    MathBN.eq(payment.session_amount as never, cart.total as never) && MathBN.eq(payment.collection_amount as never, cart.total as never)
}

export function pendingAuthorization(profile: Profile, payment: PaymentRow) {
  if (profile === 'refused') return false
  if (profile === 'combined' && isSim(payment)) {
    return (unpaidStatuses.includes(payment.status) && !payment.payment_id) ||
      (['authorized', 'captured'].includes(payment.status) && Boolean(payment.payment_id))
  }
  return payment.status === 'pending' && !payment.payment_id
}

// requireAuthorizedOrder, as a boolean. The explicit order status check stays in every profile: C4-0 derives `verified` for a cancelled
// order whose payment was captured, so the order status is what keeps it out.
export function orderPaymentReady(profile: Profile, order: {status: string}, payment: PaymentRow) {
  if (profile === 'refused') return false
  if (order.status !== 'pending') return false
  if (profile === 'combined' && isSim(payment)) {
    if (payment.canceled_at) return false
    if (!payment.payment_id) return unpaidStatuses.includes(payment.status) && ['not_paid', 'awaiting'].includes(payment.collection_status)
    return ['authorized', 'captured'].includes(payment.status) && !['canceled', 'failed'].includes(payment.collection_status)
  }
  return Boolean(payment.payment_id) && payment.status === 'authorized' && payment.collection_status === 'authorized' && !payment.canceled_at
}

// The payment part of verifiedOrderState, as a boolean (true is a conflict). A combined mq-sim payment may be captured or refunded:
// that is what makes an acknowledged request accept after a later refund.
export function paymentConflict(profile: Profile, input: {
  payment: PaymentRow; collectionPaymentIds: string[]; hasCapture: boolean; order: {currency_code: string; total: unknown}
}) {
  if (profile === 'refused') return true
  const { payment, collectionPaymentIds, hasCapture, order } = input
  if (!payment.payment_id) return collectionPaymentIds.length > 0
  const lenient = profile === 'combined' && isSim(payment)
  return collectionPaymentIds.length !== 1 || collectionPaymentIds[0] !== payment.payment_id ||
    (!lenient && (hasCapture || Boolean(payment.captured_at))) ||
    payment.payment_provider !== (lenient ? MQ_SIM_PROVIDER : SYSTEM_PROVIDER) || payment.payment_collection_id !== payment.collection_id ||
    payment.payment_currency !== order.currency_code || !MathBN.eq(payment.payment_amount as never, order.total as never)
}

// Completion preflight, combined only (sequence 6). Medusa refunds a webhook-first capture and recreates the session; the new session
// then looks pending with no payment while the old payment is still in the collection. Completing would create an order that
// verifiedOrderState then refuses, leaving a fence. Refuse before completeCartWorkflow instead.
export function preflightPaymentConflict(profile: Profile, payment: PaymentRow, collectionPaymentIds: string[]) {
  if (profile === 'refused') return true
  if (profile !== 'combined') return false
  return collectionPaymentIds.some(id => id !== payment.payment_id) || (Boolean(payment.payment_id) && Boolean(payment.canceled_at))
}

// The order total an mq-sim order is checked against (sequence 11). An admin refund can set order.total to 0; the cart total and the
// original payment amount do not change, so they stay the reference. Anything else keeps the order total as on main.
export function proofOrderTotal<T>(profile: Profile, payment: PaymentRow, order: {total: T}, cart: {total: T}): T {
  return profile === 'combined' && isSim(payment) ? cart.total : order.total
}

export type GateResult = {ok: boolean; code: typeof PAYMENT_NOT_VERIFIED | null}
const verified: GateResult = {ok: true, code: null}
const notVerified: GateResult = {ok: false, code: PAYMENT_NOT_VERIFIED}

// D2 (Xyrel: keep capture). One mq-sim session; C4-0 derives `verified` with no partial refund; the order is not cancelled; and the
// captured total is at least the session amount. Pending and failed refunds are not counted by the C4-0 facts, so they still dispatch.
export function evaluatePaymentGate(input: {sessionIds: string[]; sessionAmount: string | null; facts: PaymentFacts}): GateResult {
  if (input.sessionIds.length !== 1 || input.sessionAmount === null || input.facts.orderCanceled) return notVerified
  const derived = derivePaymentState(input.facts)
  if (derived.state !== 'verified' || derived.partiallyRefunded) return notVerified
  const captured = decimalCompare(input.facts.captured, input.sessionAmount)
  return captured === null || captured < 0 ? notVerified : verified
}

export type GateReading = 'ok' | 'fail' | 'unreadable'

// D5, in the send transaction before verifyAllocation. An acknowledgement already committed means the request was sent, so it is never
// failed afterwards; the default profile never rechecks; refused refuses; an unreadable gate defers (the caller throws and retries).
export function recheckDecision(input: {profile: Profile; acknowledged: boolean; gate: GateReading}): 'proceed' | 'refuse' | 'fail-request' | 'defer' {
  if (input.profile === 'refused') return 'refuse'
  if (input.profile === 'default' || input.acknowledged || input.gate === 'ok') return 'proceed'
  return input.gate === 'fail' ? 'fail-request' : 'defer'
}

// D4, before any lock or request row. `waiting` creates nothing; an unreadable gate fails closed as `blocked`.
// An existing request row always continues: it must reach the send recheck (D5), which fails it when the payment is no longer verified.
export function precheckOutcome(profile: Profile, gate: GateReading, hasRequest = false): 'continue' | 'waiting' | 'blocked' {
  if (profile === 'refused') return 'blocked'
  if (profile === 'default' || gate === 'ok' || hasRequest) return 'continue'
  return gate === 'fail' ? 'waiting' : 'blocked'
}

// The C4-0 reads (scalar bindings only), composed the way the owner route composes them, plus the session's own amount.
export async function readOrderPaymentGate(query: Query, orderId: string): Promise<GateResult> {
  const scope = await sessionsOfOrder(query, orderId)
  let sessionAmount: string | null = null
  if (scope.sessionIds.length === 1) {
    const rows = await query('select amount::text as amount from payment_session where id = ? and deleted_at is null', [scope.sessionIds[0]])
    sessionAmount = rows[0]?.amount === undefined ? null : String(rows[0].amount)
  }
  const facts = await nativeFacts(query, scope.sessionIds, scope.collectionIds)
  return evaluatePaymentGate({sessionIds: scope.sessionIds, sessionAmount, facts})
}

// default and refused never read a payment table (A12); only combined does. A read failure is the caller's to classify.
export async function gateForProfile(profile: Profile, query: Query, orderId: string): Promise<GateResult | null> {
  return profile === 'combined' ? readOrderPaymentGate(query, orderId) : null
}

// payment.captured carries {id: <payment id>} (core-flows capture-payment). null unless exactly one order links.
export async function orderIdForPayment(query: Query, paymentId: string): Promise<string | null> {
  if (!/^pay_[A-Za-z0-9]+$/.test(paymentId)) return null
  const rows = await query(`select oc.order_id as order_id from payment p
    join order_payment_collection oc on oc.payment_collection_id = p.payment_collection_id
    where p.id = ? and p.deleted_at is null and oc.deleted_at is null`, [paymentId])
  return rows.length === 1 && typeof rows[0].order_id === 'string' ? rows[0].order_id : null
}

// Reconciliation prefilter: only orders whose payment collection has a native capture, so waiting orders do not use the 24-row pages.
// Looser than the authoritative gate on purpose; the gate still decides.
export function whereOrderCaptured<T extends Knex.QueryBuilder>(builder: T, orderColumn: string): T {
  return builder.whereExists(function (this: Knex.QueryBuilder) {
    this.select(this.client.raw('1')).from('order_payment_collection as opc')
      .join('payment as pay', 'pay.payment_collection_id', 'opc.payment_collection_id')
      .join('capture as cap', 'cap.payment_id', 'pay.id')
      .whereRaw('?? = ??', ['opc.order_id', orderColumn])
      .whereNull('opc.deleted_at').whereNull('pay.deleted_at').whereNull('cap.deleted_at')
  }) as T
}
