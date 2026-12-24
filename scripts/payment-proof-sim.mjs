import { createHmac } from 'node:crypto'

// C4-0 simulator helper (docs/handoffs/C4-0-PAYMENT-STATES.md, A8). Owned by C4-0-S and imported by the producer suite and by the
// sequence suite. It only builds and signs synthetic events; it never talks to a network and holds no key of its own.
//
// Wire format: the body is a JSON object with exactly the six fields below, in this order. The signature is
// HMAC-SHA256 over `<t>.<rawBody>` with the key bytes (the key file holds 32 random bytes as 64 hex characters), sent as
// `merqloom-sim-signature: t=<unix seconds>,v1=<hex>`. `rawBody` is the exact string that was signed: post it as is.
export const EVENT_TYPES = Object.freeze(['payment.authorized', 'payment.captured', 'payment.failed'])
export const SIGNATURE_HEADER = 'merqloom-sim-signature'
const FIELDS = ['id', 'type', 'sessionId', 'amount', 'currency', 'occurredAt']
const decimal = /^\d{1,15}(\.\d{1,6})?$/

function keyBytes(key) {
  if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) throw new TypeError('The simulator key must be 32 bytes as 64 lower-case hex characters')
  return Buffer.from(key, 'hex')
}

// Builds the strict six-field body. Amounts are decimal strings in major units (A4); canceled is not an event (A1).
export function eventBody({ id, type, sessionId, amount, currency, occurredAt = new Date().toISOString() }) {
  if (!EVENT_TYPES.includes(type)) throw new TypeError(`Unsupported simulator event type: ${type}`)
  if (typeof amount !== 'string' || !decimal.test(amount)) throw new TypeError('The amount must be a decimal string in major units')
  for (const [name, value] of Object.entries({ id, sessionId, currency, occurredAt })) {
    if (typeof value !== 'string' || value === '') throw new TypeError(`${name} must be a non-empty string`)
  }
  return { id, type, sessionId, amount, currency, occurredAt }
}

// A string body is signed exactly as given, so a test can post a body the simulator would never write.
export function signEvent(key, body, t) {
  const bytes = keyBytes(key)
  if (!Number.isSafeInteger(t) || t < 0) throw new TypeError('t must be a non-negative integer of unix seconds')
  let rawBody
  if (typeof body === 'string') rawBody = body
  else if (body !== null && typeof body === 'object' && !Array.isArray(body)) {
    // The six wire fields come first, in wire order; any other key a test adds (to prove strict parsing) follows them.
    const known = FIELDS.filter(name => name in body).map(name => [name, body[name]])
    const extra = Object.entries(body).filter(([name]) => !FIELDS.includes(name))
    rawBody = JSON.stringify(Object.fromEntries([...known, ...extra]))
  } else throw new TypeError('The body must be an object or a string')
  const signature = createHmac('sha256', bytes).update(`${t}.${rawBody}`).digest('hex')
  return { rawBody, headers: { [SIGNATURE_HEADER]: `t=${t},v1=${signature}`, 'content-type': 'application/json' } }
}
