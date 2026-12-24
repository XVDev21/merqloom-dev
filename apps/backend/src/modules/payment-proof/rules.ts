import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

// C4-0 pure rules (docs/handoffs/C4-0-PAYMENT-STATES.md, A1 to A5, A10, A11). No database, no clock, no environment: the provider and
// the owner route feed these facts in, so every decision here is testable offline.
export const SIGNATURE_TOLERANCE_SECONDS = 300
export const SETTLE_SECONDS = 30
export const EVENT_TYPES = ['payment.authorized', 'payment.captured', 'payment.failed'] as const
export type EventType = typeof EVENT_TYPES[number]
export type SimEvent = {id: string; type: EventType; sessionId: string; amount: string; currency: string; occurredAt: string}

export function parseSignatureHeader(value: unknown): {t: number; v1: string} | null {
  if (typeof value !== 'string') return null
  const match = /^t=(\d{1,15}),v1=([0-9a-f]{64})$/.exec(value)
  if (!match) return null
  const t = Number(match[1])
  return Number.isSafeInteger(t) ? {t, v1:match[2]} : null
}

// HMAC-SHA256 over `<t>.<rawBody>` with the key bytes (the key is 64 hex characters), compared in constant time.
export function verifySignature(keyHex: string, t: number, rawBody: string, v1: string) {
  if (!/^[0-9a-f]{64}$/.test(keyHex) || !/^[0-9a-f]{64}$/.test(v1)) return false
  const expected = createHmac('sha256', Buffer.from(keyHex, 'hex')).update(`${t}.${rawBody}`).digest()
  return timingSafeEqual(expected, Buffer.from(v1, 'hex'))
}

export const timestampFresh = (t: number, databaseSeconds: number) => Math.abs(t - databaseSeconds) <= SIGNATURE_TOLERANCE_SECONDS
export const digestOf = (rawBody: string) => createHash('sha256').update(rawBody, 'utf8').digest('hex')

const FIELDS = ['id', 'type', 'sessionId', 'amount', 'currency', 'occurredAt']
const isoInstant = (value: string) => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?Z$/.test(value) && Number.isFinite(Date.parse(value))

// Exactly the six fields of E3 and no others (A10). Amounts are decimal strings in major units (A4).
export function parseEventBody(raw: string): {ok: true; event: SimEvent} | {ok: false} {
  let value: unknown
  try { value = JSON.parse(raw) } catch { return {ok:false} }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {ok:false}
  const record = value as Record<string, unknown>
  const keys = Object.keys(record)
  if (keys.length !== FIELDS.length || !FIELDS.every(name => keys.includes(name))) return {ok:false}
  const { id, type, sessionId, amount, currency, occurredAt } = record
  if (typeof id !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(id)) return {ok:false}
  if (typeof type !== 'string' || !(EVENT_TYPES as readonly string[]).includes(type)) return {ok:false}
  if (typeof sessionId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(sessionId)) return {ok:false}
  if (typeof amount !== 'string' || !/^\d{1,15}(\.\d{1,6})?$/.test(amount)) return {ok:false}
  if (typeof currency !== 'string' || !/^[A-Za-z]{3}$/.test(currency)) return {ok:false}
  if (typeof occurredAt !== 'string' || !isoInstant(occurredAt)) return {ok:false}
  return {ok:true, event:{id, type:type as EventType, sessionId, amount, currency, occurredAt}}
}

// Exact decimal comparison with no floats: both sides become a scaled integer string.
function scaled(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  // A fractional JS number is never exact, so only whole numbers are accepted as numbers; decimals travel as strings.
  const text = typeof value === 'number' ? (Number.isSafeInteger(value) ? String(value) : '') : value
  const match = /^(\d{1,15})(?:\.(\d{1,6}))?$/.exec(text)
  if (!match) return null
  return `${BigInt(match[1])}.${(match[2] ?? '').padEnd(6, '0')}`
}
export function decimalEquals(a: unknown, b: unknown) {
  const left = scaled(a), right = scaled(b)
  return left !== null && right !== null && left === right
}
// Operates on the same normalised form, for the refund and capture totals.
export function decimalCompare(a: unknown, b: unknown): number | null {
  const left = scaled(a), right = scaled(b)
  if (left === null || right === null) return null
  const l = BigInt(left.replace('.', '')), r = BigInt(right.replace('.', ''))
  return l === r ? 0 : l < r ? -1 : 1
}
export const currencyEquals = (a: unknown, b: unknown) => typeof a === 'string' && typeof b === 'string' && a.toUpperCase() === b.toUpperCase()

// A repeated event id (A3, A11). `repeat` runs the same action again; everything else changes nothing.
export function decideReplay(input: {digestMatches: boolean; firstDecision: 'accepted' | 'refused'; effectShown: boolean; secondsSinceLast: number}): 'conflict' | 'not_supported' | 'repeat' {
  if (!input.digestMatches) return 'conflict'
  if (input.firstDecision === 'refused' || input.effectShown) return 'not_supported'
  return input.secondsSinceLast > SETTLE_SECONDS ? 'repeat' : 'not_supported'
}

// The provider answers from the strongest accepted event; `failed` never counts as an authorization (A2, A11).
export function strongestAcceptedEvent(types: readonly string[]): 'authorized' | 'captured' | null {
  if (types.includes('payment.captured')) return 'captured'
  if (types.includes('payment.authorized')) return 'authorized'
  return null
}

// A late authorized or captured event after a cancellation is refused (A10): Medusa's autocapture branch would otherwise authorize
// and capture a session that has no payment.
export const transitionRefused = (type: string, context: {cancelled: boolean}) => context.cancelled && (type === 'payment.authorized' || type === 'payment.captured')

export type PaymentFacts = {
  orderCanceled: boolean; paymentCanceled: boolean; collectionCanceled: boolean
  paymentExists: boolean; captured: string; refunded: string
  acceptedStrong: boolean; acceptedFailed: boolean
}
export type PaymentState = 'pending' | 'verified' | 'failed' | 'cancelled' | 'refunded'

// A5, in precedence order: cancelled, refunded, verified, failed, pending. Computed on every read; nothing is stored.
export function derivePaymentState(facts: PaymentFacts): {state: PaymentState; partiallyRefunded: boolean} {
  const captured = decimalCompare(facts.captured, '0') === 1
  const refunds = decimalCompare(facts.refunded, '0') === 1
  const cancelled = facts.orderCanceled || facts.paymentCanceled || facts.collectionCanceled
  if (cancelled && !captured) return {state:'cancelled', partiallyRefunded:false}
  if (captured && refunds && (decimalCompare(facts.refunded, facts.captured) ?? -1) >= 0) return {state:'refunded', partiallyRefunded:false}
  if (facts.paymentExists) return {state:'verified', partiallyRefunded:captured && refunds}
  if (facts.acceptedFailed && !facts.acceptedStrong) return {state:'failed', partiallyRefunded:false}
  return {state:'pending', partiallyRefunded:false}
}
