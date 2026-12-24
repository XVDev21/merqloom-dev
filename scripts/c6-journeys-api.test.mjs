import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'

// C6-S (docs/handoffs/C6-JOURNEYS.md, D1 to D5).
//
// Stage `unit` (the default) is offline: no stack, no network, no clock. Every module under test is loaded per call inside its test, so a
// missing module fails that test by name and never crashes the file at load (the strict red relies on this).
process.env.TS_NODE_PROJECT = new URL('../apps/backend/tsconfig.json', import.meta.url).pathname
const require = createRequire(new URL('../apps/backend/package.json', import.meta.url))
require('ts-node/register/transpile-only')
const rules = () => require('./src/modules/order-state/rules.ts')
const thresholds = () => require('./src/modules/order-state/thresholds.ts')
const profile = () => require('./src/modules/proof-profile.ts')
const backend = path => readFileSync(new URL(`../apps/backend/src/${path}`, import.meta.url), 'utf8')
const storefront = path => readFileSync(new URL(`../apps/storefront/src/app/store/${path}`, import.meta.url), 'utf8')

const NOW = new Date('2026-12-24T12:00:00.000Z')
const PAST = new Date('2026-12-24T11:00:00.000Z')
const FUTURE = new Date('2026-12-24T13:00:00.000Z')
// A paid, quiet direct order. Each case overrides what it needs.
const base = {
  orderStatus: 'pending', provider: 'system', supplierLine: false, authorized: true, captured: 0, refunded: 0, amount: 100,
  paymentFailed: false, fulfillmentStatus: 'not_fulfilled', request: null, expectedBy: null, now: NOW,
}
const supplier = { ...base, provider: 'mq-sim', supplierLine: true, authorized: true, captured: 100 }
const accepted = { status: 'accepted', attempts: 1, errorCode: null }
const keys = [
  'refunded', 'partly_refunded', 'cancelled', 'payment_failed', 'awaiting_payment', 'delivered', 'partly_delivered', 'shipped',
  'partly_shipped', 'late', 'supplier_problem', 'paid_sending', 'retrying', 'preparing', 'confirmed',
]

test('deriveOrderState: one precedence table, first match wins (D1)', () => {
  const { deriveOrderState } = rules()
  const cases = [
    ['confirmed', base],
    ['confirmed', { ...base, captured: 100 }],
    ['awaiting_payment', { ...base, authorized: false }],
    ['awaiting_payment', { ...supplier, captured: 40 }],
    ['awaiting_payment', { ...supplier, captured: 0, authorized: false }],
    ['payment_failed', { ...supplier, captured: 0, paymentFailed: true }],
    ['paid_sending', supplier],
    ['retrying', { ...supplier, request: { status: 'pending', attempts: 1, errorCode: 'TRANSIENT_TRANSPORT' } }],
    ['retrying', { ...supplier, request: { status: 'pending', attempts: 0, errorCode: null } }],
    ['preparing', { ...supplier, request: accepted }],
    ['supplier_problem', { ...supplier, request: { status: 'failed', attempts: 1, errorCode: 'PAYMENT_NOT_VERIFIED' } }],
    ['supplier_problem', { ...supplier, request: { status: 'pending', attempts: 3, errorCode: 'TRANSIENT_TRANSPORT' } }],
    ['shipped', { ...supplier, request: accepted, fulfillmentStatus: 'shipped' }],
    ['partly_shipped', { ...supplier, request: accepted, fulfillmentStatus: 'partially_shipped' }],
    ['delivered', { ...supplier, request: accepted, fulfillmentStatus: 'delivered' }],
    ['partly_delivered', { ...supplier, request: accepted, fulfillmentStatus: 'partially_delivered' }],
    ['shipped', { ...base, fulfillmentStatus: 'shipped' }],
    ['refunded', { ...base, captured: 100, refunded: 100 }],
    ['partly_refunded', { ...base, captured: 100, refunded: 30 }],
    ['cancelled', { ...base, orderStatus: 'canceled' }],
  ]
  for (const [key, facts] of cases) assert.equal(deriveOrderState(facts).key, key, JSON.stringify(facts))
  assert.deepEqual([...new Set(cases.map(([key]) => key))].filter(key => !keys.includes(key)), [], 'only contract keys')
})

test('deriveOrderState: refund rows come before everything, shipped then refunded reads Refunded (D1)', () => {
  const { deriveOrderState } = rules()
  assert.equal(deriveOrderState({ ...supplier, request: accepted, fulfillmentStatus: 'delivered', captured: 100, refunded: 100 }).key, 'refunded')
  assert.equal(deriveOrderState({ ...supplier, request: accepted, fulfillmentStatus: 'shipped', captured: 100, refunded: 100 }).key, 'refunded')
  assert.equal(deriveOrderState({ ...base, orderStatus: 'canceled', captured: 100, refunded: 100 }).key, 'refunded')
  assert.equal(deriveOrderState({ ...base, orderStatus: 'canceled', captured: 100, refunded: 40 }).key, 'partly_refunded')
})

test('deriveOrderState: a cancelled order keeps its state whatever was captured, and says when a refund is pending (D1)', () => {
  const { deriveOrderState } = rules()
  const paid = deriveOrderState({ ...supplier, orderStatus: 'canceled', request: accepted, captured: 100, refunded: 0 })
  assert.equal(paid.key, 'cancelled')
  assert.equal(paid.refundPending, true)
  const none = deriveOrderState({ ...base, orderStatus: 'canceled', captured: 0, refunded: 0 })
  assert.equal(none.key, 'cancelled')
  assert.equal(none.refundPending, false)
  assert.equal(deriveOrderState({ ...base, captured: 100, refunded: 0 }).refundPending, false)
})

test('deriveOrderState: a paid supplier order with no request row is never Preparing or Confirmed (D1)', () => {
  const { deriveOrderState } = rules()
  assert.equal(deriveOrderState(supplier).key, 'paid_sending')
  assert.equal(deriveOrderState({ ...supplier, fulfillmentStatus: 'not_fulfilled' }).key, 'paid_sending')
  // past the threshold from capture it becomes a supplier problem
  assert.equal(deriveOrderState({ ...supplier, expectedBy: PAST }).key, 'supplier_problem')
  assert.equal(deriveOrderState({ ...supplier, expectedBy: FUTURE }).key, 'paid_sending')
})

test('deriveOrderState: an allocated fulfilment never makes a failed or unanswered request Preparing (D1)', () => {
  const { deriveOrderState } = rules()
  const failed = { status: 'failed', attempts: 1, errorCode: 'PAYMENT_NOT_VERIFIED' }
  assert.equal(deriveOrderState({ ...supplier, request: failed, fulfillmentStatus: 'not_fulfilled' }).key, 'supplier_problem')
  assert.equal(deriveOrderState({ ...supplier, request: { status: 'pending', attempts: 1, errorCode: null } }).key, 'retrying')
})

test('deriveOrderState: late needs a date, a past date, no shipment, and an accepted request or a confirmed direct order (D1, D4)', () => {
  const { deriveOrderState } = rules()
  const late = deriveOrderState({ ...supplier, request: accepted, expectedBy: PAST })
  assert.equal(late.key, 'late')
  assert.equal(late.expectedBy.toISOString(), PAST.toISOString())
  assert.equal(deriveOrderState({ ...supplier, request: accepted, expectedBy: FUTURE }).key, 'preparing')
  assert.equal(deriveOrderState({ ...supplier, request: accepted, expectedBy: null }).key, 'preparing')
  assert.equal(deriveOrderState({ ...base, expectedBy: PAST }).key, 'late')
  assert.equal(deriveOrderState({ ...base, expectedBy: null }).key, 'confirmed')
  // a shipment clears it
  assert.equal(deriveOrderState({ ...supplier, request: accepted, expectedBy: PAST, fulfillmentStatus: 'shipped' }).key, 'shipped')
  assert.equal(deriveOrderState({ ...base, expectedBy: PAST, fulfillmentStatus: 'delivered' }).key, 'delivered')
})

test('deriveOrderState: payment rows (D1)', () => {
  const { deriveOrderState } = rules()
  assert.equal(deriveOrderState({ ...base, authorized: false, paymentFailed: true }).key, 'payment_failed')
  assert.equal(deriveOrderState({ ...base, authorized: false }).key, 'awaiting_payment')
  assert.equal(deriveOrderState({ ...supplier, captured: 99.99 }).key, 'awaiting_payment')
  assert.equal(deriveOrderState({ ...supplier, captured: 100 }).key, 'paid_sending')
  // an accepted request means the supplier already took a verified order
  assert.equal(deriveOrderState({ ...supplier, captured: 0, request: accepted }).key, 'preparing')
})

test('deriveOrderState is pure: same facts, same answer, input untouched (D1)', () => {
  const { deriveOrderState } = rules()
  const facts = Object.freeze({ ...supplier, request: Object.freeze({ ...accepted }) })
  assert.deepEqual(deriveOrderState(facts), deriveOrderState(facts))
})

test('wording: every state has a buyer and a merchant label and a next step, from the contract (D1)', () => {
  const { orderWording, ORDER_STATE_KEYS } = rules()
  assert.deepEqual([...ORDER_STATE_KEYS].sort(), [...keys].sort())
  const buyer = {
    refunded: 'Refunded', cancelled: 'Cancelled', payment_failed: "Payment didn't go through", awaiting_payment: 'Waiting for payment',
    delivered: 'Delivered', partly_delivered: 'Partly delivered', shipped: 'On its way', partly_shipped: 'Partly on its way',
    late: 'Taking longer than expected', supplier_problem: "We're checking your order", paid_sending: 'Preparing with supplier',
    retrying: 'Preparing with supplier', preparing: 'Preparing with supplier', confirmed: 'Order confirmed',
  }
  const merchant = {
    refunded: 'Refunded', partly_refunded: 'Partly refunded', cancelled: 'Cancelled', payment_failed: 'Payment failed',
    awaiting_payment: 'Waiting for capture', delivered: 'Delivered', partly_delivered: 'Partly delivered', shipped: 'Shipped',
    partly_shipped: 'Partly shipped', late: 'Late', paid_sending: 'Paid; not yet sent', retrying: 'Retrying',
    preparing: 'With supplier', confirmed: 'Ready to fulfil',
  }
  for (const key of keys) {
    for (const [view, map] of [['buyer', buyer], ['merchant', merchant]]) {
      const words = orderWording(key, view, {})
      assert.equal(typeof words.label, 'string', `${view} ${key}`)
      assert.ok(words.label.length > 0, `${view} ${key}`)
      assert.equal(typeof words.next, 'string', `${view} ${key} next`)
      if (map[key]) assert.ok(words.label.startsWith(map[key]), `${view} ${key}: ${words.label}`)
    }
  }
  assert.equal(orderWording('partly_refunded', 'buyer', { refunded: 'USD 30.00', total: 'USD 100.00' }).label,
    'Partly refunded: USD 30.00 of USD 100.00 returned')
  assert.equal(orderWording('cancelled', 'buyer', { refundPending: true }).label, 'Cancelled (refund pending)')
  assert.equal(orderWording('cancelled', 'merchant', { refundPending: true }).label, 'Cancelled (refund pending)')
  assert.equal(orderWording('cancelled', 'buyer', { refundPending: false }).label, 'Cancelled')
  assert.equal(orderWording('confirmed', 'merchant', {}).next, 'Fulfil in Admin')
  assert.equal(orderWording('awaiting_payment', 'merchant', {}).next, 'Capture the payment')
  assert.equal(orderWording('preparing', 'merchant', {}).next, 'Mark shipped when sent')
  assert.equal(orderWording('shipped', 'merchant', {}).next, 'Mark delivered when received')
  assert.match(orderWording('late', 'merchant', { expectedBy: '2026-12-24' }).label, /Late: no shipment by 2026-12-24/)
  assert.match(orderWording('late', 'buyer', { expectedBy: '2026-12-24' }).label, /expected by 2026-12-24 \(simulated\)/)
  assert.match(orderWording('late', 'buyer', {}).label, /^Taking longer than expected/)
})

test('wording: a supplier problem shows the reason to the merchant and never to the buyer (D1)', () => {
  const { orderWording } = rules()
  const merchant = orderWording('supplier_problem', 'merchant', { reason: 'supplier not answering' })
  assert.equal(merchant.label, 'Problem: supplier not answering')
  const buyer = orderWording('supplier_problem', 'buyer', { reason: 'supplier not answering' })
  assert.equal(buyer.label, "We're checking your order")
  assert.ok(!JSON.stringify(buyer).includes('supplier not answering'))
})

test('merchantReason maps a few codes to plain text and everything else to a generic line, never the raw code (D1, D2.3)', () => {
  const { merchantReason } = rules()
  assert.equal(merchantReason('PAYMENT_NOT_VERIFIED'), 'payment not captured; capture it, then retry')
  assert.equal(merchantReason('TRANSIENT_TRANSPORT'), 'supplier not answering')
  assert.equal(merchantReason('UNKNOWN_SKU'), 'supplier item not recognised; check the mapping')
  assert.equal(merchantReason('SOMETHING_NEW'), 'submission failed; contact your operator')
  assert.equal(merchantReason(null), null)
  assert.equal(merchantReason(undefined), null)
  for (const code of ['PAYMENT_NOT_VERIFIED', 'TRANSIENT_TRANSPORT', 'UNKNOWN_SKU', 'SOMETHING_NEW']) {
    assert.ok(!merchantReason(code).includes(code), code)
  }
  // a request that ran out of attempts reads "supplier not answering", whatever its last code
  assert.equal(merchantReason('TRANSIENT_TRANSPORT', { attemptsExhausted: true }), 'supplier not answering')
})

test('originalTotal: after a refund order.total reads 0, so the cart total is the amount shown (D1)', () => {
  const { originalTotal } = rules()
  assert.equal(originalTotal({ orderTotal: 100, cartTotal: 100, refunded: 0 }), 100)
  assert.equal(originalTotal({ orderTotal: 0, cartTotal: 100, refunded: 100 }), 100)
  assert.equal(originalTotal({ orderTotal: 0, cartTotal: 100, refunded: 30 }), 100)
  assert.equal(originalTotal({ orderTotal: 0, cartTotal: null, refunded: 100 }), null)
})

test('late and sending thresholds exist only under the C6 guard, clamped to 30 s .. 1 day (D4)', () => {
  const { lateSeconds, FAIL_ENV, LATE_ENV } = thresholds()
  assert.equal(LATE_ENV, 'MERQLOOM_C6_LATE_SECONDS')
  assert.equal(FAIL_ENV, 'MERQLOOM_C6_FAIL_SUBMITS')
  assert.equal(lateSeconds(false, { [LATE_ENV]: '120' }), null, 'guard off')
  assert.equal(lateSeconds(true, {}), null, 'no default threshold')
  assert.equal(lateSeconds(true, { [LATE_ENV]: '120' }), 120)
  assert.equal(lateSeconds(true, { [LATE_ENV]: '5' }), 30)
  assert.equal(lateSeconds(true, { [LATE_ENV]: '999999' }), 86400)
  for (const bad of ['', 'abc', '1.5', '-10', '0x20', ' 60', '60 ', 'NaN', 'Infinity']) {
    assert.equal(lateSeconds(true, { [LATE_ENV]: bad }), null, JSON.stringify(bad))
  }
})

test('the fault knob fails a submit while the request attempts are below N, and only under the guard (D4)', () => {
  const { shouldFailSubmit, FAIL_ENV } = thresholds()
  const env = { [FAIL_ENV]: '3' }
  assert.equal(shouldFailSubmit(false, env, 0), false, 'guard off')
  assert.equal(shouldFailSubmit(true, {}, 0), false, 'knob unset')
  assert.equal(shouldFailSubmit(true, env, 0), true)
  assert.equal(shouldFailSubmit(true, env, 2), true)
  assert.equal(shouldFailSubmit(true, env, 3), false, 'attempts reached N')
  assert.equal(shouldFailSubmit(true, { [FAIL_ENV]: '1' }, 0), true)
  assert.equal(shouldFailSubmit(true, { [FAIL_ENV]: '1' }, 1), false)
  assert.equal(shouldFailSubmit(true, { [FAIL_ENV]: '0' }, 0), false)
  for (const bad of ['', 'abc', '-1', '1.5', '4', '99']) assert.equal(shouldFailSubmit(true, { [FAIL_ENV]: bad }, 0), false, JSON.stringify(bad))
})

test('the C6 guard needs the flag, the combined profile and the marker, and is separate from missingFlags (D4)', () => {
  const p = profile()
  assert.equal(p.C6_FLAG, 'MERQLOOM_C6_JOURNEY_PROOF')
  assert.equal(p.C6_MARKER, 'merqloom.c6_journeys=enabled')
  assert.equal(p.c6Requested({ MERQLOOM_C6_JOURNEY_PROOF: 'yes' }), true)
  for (const value of ['true', 'YES', '1', '', ' yes', undefined]) assert.equal(p.c6Requested({ MERQLOOM_C6_JOURNEY_PROOF: value }), false, String(value))
  const on = { MERQLOOM_C6_JOURNEY_PROOF: 'yes' }
  assert.equal(p.decideC6({ env: on, profile: 'combined', marker: true }), true)
  assert.equal(p.decideC6({ env: on, profile: 'combined', marker: false }), false, 'marker missing')
  assert.equal(p.decideC6({ env: {}, profile: 'combined', marker: true }), false, 'flag off')
  assert.equal(p.decideC6({ env: on, profile: 'default', marker: true }), false, 'default profile ignores it')
  assert.equal(p.decideC6({ env: on, profile: 'refused', marker: true }), false, 'refused profile ignores it')
})

test('the C6 flag does not enter missingFlags or the C5b-0 combined rule (D4)', () => {
  const { missingFlags, decideProfile } = profile()
  const url = 'postgres://fixture:invalid@127.0.0.1:5432/mq_c5b'
  const env = {
    MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'yes', MERQLOOM_C4_PAYMENT_PROOF: 'yes', MERQLOOM_MQ203A_DISPOSABLE: 'yes',
    MERQLOOM_SUPPLIER_ROUTING_PROOF: 'true', MERQLOOM_SUPPLIER_DISPATCH_PROOF: 'true', MQ203A_PROOF_DATABASE_URL: url, DATABASE_URL: url,
  }
  assert.deepEqual(missingFlags(env), [])
  assert.deepEqual(missingFlags({ ...env, MERQLOOM_C6_JOURNEY_PROOF: 'yes' }), [])
  assert.equal(decideProfile({ env, database: 'mq_c5b', c4Marker: true, c5bMarker: true }), 'combined')
  assert.equal(decideProfile({ env: { ...env, MERQLOOM_C6_JOURNEY_PROOF: 'yes' }, database: 'mq_c5b', c4Marker: true, c5bMarker: true }), 'combined')
})

test('the dispatch submit path asks the knob only through the guard and the request attempts (D4)', () => {
  const source = backend('modules/supplier/proof-dispatch.ts')
  assert.match(source, /shouldFailSubmit/)
  assert.match(source, /proofC6|c6Active/)
  assert.doesNotMatch(source, /process\.env\.MERQLOOM_C6/, 'no direct env read outside the thresholds module')
  assert.doesNotMatch(source, /let\s+\w*fail\w*\s*=\s*0/i, 'no process counter')
})

test('the buyer projection derives its state from the order-state module and keeps the scope (D1, D5)', () => {
  const access = backend('api/store/orders/access.ts')
  assert.match(access, /order-state/)
  assert.match(access, /state/)
  assert.match(access, /is_draft_order:false/)
  assert.match(access, /customer_id:actor\.actor_id/)
  assert.doesNotMatch(access, /order\.fulfillments\?\.some\(item => !item\.canceled_at\) \? 'preparing'/, 'a fulfilment alone no longer means preparing')
  for (const file of ['api/store/orders/route.ts', 'api/store/orders/[id]/route.ts']) {
    assert.match(backend(file), /orderUnavailable/, file)
  }
})

test('the list route keeps its scope after the caller filters, so an id or customer filter cannot widen it (D5)', () => {
  const route = backend('api/store/orders/route.ts')
  assert.match(route, /filters:\{ \.\.\.req\.filterableFields, \.\.\.scope \}/)
})

test('the merchant orders read is grant scoped and returns the same states, the reason and no buyer detail (D2.3, D5)', () => {
  const source = backend('api/admin/supplier/orders/route.ts')
  assert.match(source, /order-state/)
  assert.match(source, /orderUnavailable|supplierGrant|grant/i)
  assert.match(source, /Cache-Control/)
  assert.doesNotMatch(source, /email|first_name|last_name|shipping_address|payment_id|customer_id/)
})

test('request reads expose the whitelisted reason, never the raw code (D2.3)', () => {
  const requests = backend('api/admin/supplier/requests.ts')
  assert.match(requests, /merchantReason/)
  assert.match(requests, /reason/)
  assert.doesNotMatch(requests, /errorCode:\s*request\.error_code|error_code:\s*request\.error_code/, 'raw error_code stays out of the projection')
})

test('the status page shows the order currency and the derived state, and the PHP-only gate is gone (D2.1, D2.2)', () => {
  const page = storefront('account/orders/[id]/page.tsx')
  assert.doesNotMatch(page, /currency_code !== 'php'/)
  assert.match(page, /isStoreCurrency/)
  assert.match(page, /money\(Number\(order\.total\), order\.currency_code\)/)
  assert.match(page, /data-order-state/)
  assert.match(page, /state/)
})

test('checkoutCurrency follows the C6 storefront flag for the supplier-proof path and still defaults to PHP (D2.1)', () => {
  const source = storefront('cart-native.ts')
  const body = source.slice(source.indexOf('function c6JourneyProof'), source.indexOf('export function selectPhilippineRegion'))
  assert.match(body, /MERQLOOM_C6_JOURNEY_PROOF/)
  assert.match(body, /'php'/)
  assert.match(body, /access/)
})

test('the product page shows a simulation notice keyed on metadata.synthetic, not on the checkout mode (D2.4)', () => {
  const page = storefront('[handle]/page.tsx')
  assert.match(page, /data-simulation-notice/)
  assert.match(page, /metadata\??\.synthetic/)
  const notice = page.slice(page.indexOf('data-simulation-notice') - 200, page.indexOf('data-simulation-notice') + 400)
  assert.doesNotMatch(notice, /isSimulationCheckout/)
})

test('the support page is static, honest and linked from the footer (D3)', () => {
  const page = storefront('support/page.tsx')
  assert.match(page, /Support and returns/)
  assert.ok(page.includes("This store hasn't confirmed its support contact and returns policy yet."))
  assert.doesNotMatch(page, /@|mailto:|tel:|\d{3}[-\s]\d{3}/, 'no invented contact')
  assert.doesNotMatch(page, /fetch\(|native\(|process\.env/, 'static: reads nothing')
  assert.match(storefront('layout.tsx'), /href="\/store\/support"/)
})

test('the Suppliers admin page lists orders with their state (D2.3)', () => {
  const page = readFileSync(new URL('../apps/backend/src/admin/routes/suppliers/page.tsx', import.meta.url), 'utf8')
  assert.match(page, /data-orders-list/)
  assert.match(page, /data-order-state/)
})

test('the merchant orders read lists the newest orders first, with the id as the tie-break (D2.3)', () => {
  const source = backend('api/admin/supplier/orders/route.ts')
  assert.match(source, /orderBy\(\[\{ column: 'o\.created_at', order: 'desc' \}, \{ column: 'o\.id', order: 'desc' \}\]\)/)
  assert.doesNotMatch(source, /orderBy\('o\.id'\)/)
})

test('the attempt ceiling has one source: rules.ts equals maxDispatchAttempts and read.ts holds no literal 3 (D1)', () => {
  const dispatch = backend('modules/supplier/proof-dispatch.ts')
  const ceiling = Number(/export const maxDispatchAttempts = (\d+)/.exec(dispatch)?.[1])
  assert.ok(Number.isInteger(ceiling) && ceiling > 0)
  assert.equal(rules().maxRequestAttempts, ceiling)
  assert.doesNotMatch(backend('modules/order-state/read.ts'), />=\s*3\b/)
  assert.match(backend('modules/order-state/read.ts'), /maxRequestAttempts/)
})

test('payment failed: an mq-sim failed fact on a session with no payment reads Payment failed, and the cancelled rule still holds (D1)', () => {
  const { paymentFailedFact, deriveOrderState, orderWording } = rules()
  // a signed failed event leaves the session pending_authorization: no payment row exists, so the old rule saw nothing wrong
  const failedSession = { paymentCount: 0, livePaymentCount: 0, captured: 0, orderStatus: 'pending', proofState: 'failed' }
  assert.equal(paymentFailedFact(failedSession), true)
  const key = deriveOrderState({ ...supplier, provider: 'mq-sim', authorized: false, captured: 0, paymentFailed: paymentFailedFact(failedSession) }).key
  assert.equal(key, 'payment_failed')
  assert.equal(orderWording(key, 'buyer', {}).label, "Payment didn't go through")
  assert.equal(orderWording(key, 'merchant', {}).label, 'Payment failed')
  // not failed: a pending session, a verified one, a cancelled one
  for (const proofState of ['pending', 'verified', 'cancelled', 'refunded', null]) {
    assert.equal(paymentFailedFact({ ...failedSession, proofState }), false, String(proofState))
  }
  // the existing rule: every payment cancelled, nothing captured, order not cancelled
  const cancelledPayment = { paymentCount: 1, livePaymentCount: 0, captured: 0, orderStatus: 'pending', proofState: null }
  assert.equal(paymentFailedFact(cancelledPayment), true)
  assert.equal(paymentFailedFact({ ...cancelledPayment, captured: 10 }), false)
  assert.equal(paymentFailedFact({ ...cancelledPayment, orderStatus: 'canceled' }), false)
  assert.equal(paymentFailedFact({ ...cancelledPayment, livePaymentCount: 1 }), false)
  // the native payment may stay live after a signed failed event: failed with nothing captured still reads failed
  assert.equal(paymentFailedFact({ ...failedSession, paymentCount: 1, livePaymentCount: 1 }), true)
  assert.equal(paymentFailedFact({ ...failedSession, paymentCount: 1, livePaymentCount: 1, captured: 10 }), false)
  assert.equal(paymentFailedFact({ ...failedSession, paymentCount: 1, livePaymentCount: 1, orderStatus: 'canceled' }), false)
  // a failed fact never beats a capture or a cancelled order
  assert.equal(paymentFailedFact({ ...failedSession, captured: 10 }), false)
  assert.equal(paymentFailedFact({ ...failedSession, orderStatus: 'canceled' }), false)
})

test('the order read takes the C4-0 derived payment state only where the C4 gate is active, with scalar bindings (D1)', () => {
  const source = backend('modules/order-state/read.ts')
  assert.match(source, /c4Enabled\(container\)/)
  assert.match(source, /sessionsOfOrder/)
  assert.match(source, /nativeFacts/)
  assert.match(source, /derivePaymentState/)
  assert.match(source, /paymentFailedFact\(/)
  // derivePaymentState says verified whenever a payment row exists, so the failed event is read from the facts themselves
  assert.match(source, /acceptedFailed && !facts\.acceptedStrong/)
  assert.doesNotMatch(source, /any\(\?\)/)
})

test('the storefront proxy lets /store/support through to its page (D3)', () => {
  const source = readFileSync(new URL('../apps/storefront/src/proxy.ts', import.meta.url), 'utf8')
  const set = /const storeRoutes = new Set\(\[([^\]]*)\]\)/.exec(source)?.[1] ?? ''
  assert.match(set, /"support"/)
  for (const route of ['account', 'cart', 'checkout', 'confirmation']) assert.match(set, new RegExp(`"${route}"`))
})

test('FU-3: a request read carries the order display number next to its whitelisted reason, never the raw code', () => {
  const { merchantRequest } = require('./src/api/admin/supplier/requests.ts')
  const row = {
    order_id: 'order_01R2EP4E10', display_id: 3, status: 'pending', attempts: 3, error_code: 'TRANSIENT_TRANSPORT', linked: true, canceled: false,
    lease_until: null, lease_active: null, queued: false, due: false, next_attempt_at: new Date('2026-12-25T00:00:00Z'),
  }
  const view = merchantRequest(row)
  assert.equal(view.displayId, 3)
  assert.equal(typeof view.reason, 'string')
  assert.doesNotMatch(JSON.stringify(view), /TRANSIENT_TRANSPORT/)
  assert.equal(merchantRequest({ ...row, display_id: '7' }).displayId, 7)
  const source = backend('api/admin/supplier/requests.ts')
  assert.match(source, /o\.display_id/)
})

test('FU-3: the Supplier requests panel shows the reason and the same Order # as the Orders panel', () => {
  const page = readFileSync(new URL('../apps/backend/src/admin/routes/suppliers/page.tsx', import.meta.url), 'utf8')
  const panel = page.slice(page.indexOf('<Panel title="Supplier requests">'), page.indexOf('<Panel title="Import history"'))
  assert.match(panel, /Order #\{request\.displayId\}/)
  assert.doesNotMatch(panel, /slice\(-8\)/)
  assert.match(panel, /requestLine\(request\)/)
  assert.doesNotMatch(panel, /requestStatus\[request\.status\]/)
  assert.match(page, /request\.reason && \['failed', 'retryable', 'reconcile'\]\.includes\(request\.status\) \? `Problem: \$\{request\.reason\}`/)
  assert.match(panel, /request for order #\$\{request\.displayId\}/)
  // the detail view says the same thing
  assert.match(page.slice(page.indexOf('function RequestDetail')), /requestLine\(request\)/)
})

test('FU-3: the MQ-302 demo finds the merchant row by the display number, as the panels now show it', () => {
  const script = readFileSync(new URL('./mq302-demo-browser.js', import.meta.url), 'utf8')
  assert.match(script, /const reference = 'Order #' \+ order\.display_id/)
  assert.doesNotMatch(script, /order\.id\.slice\(-8\)/)
})

test('FU-3: the MQ-302 demo waits for the D1 buyer wording its profile derives, not the pre-C6 labels', () => {
  const { deriveOrderState, orderWording } = rules()
  // MQ-302 profile: system provider, a supplier line, a live payment, no fulfilment yet
  const profile = { ...base, supplierLine: true, provider: 'system', authorized: true, captured: 0, amount: 330 }
  const buyer = facts => orderWording(deriveOrderState(facts).key, 'buyer', {}).label
  assert.equal(buyer(profile), 'Preparing with supplier') // right after checkout: paid_sending, no request row yet
  assert.equal(buyer({ ...profile, request: accepted }), 'Preparing with supplier') // after the mock supplier accepts
  assert.equal(buyer({ ...profile, request: accepted, fulfillmentStatus: 'shipped' }), 'On its way')
  const script = readFileSync(new URL('./mq302-demo-browser.js', import.meta.url), 'utf8')
  assert.doesNotMatch(script, /Order received|Order shipped|Preparing your order/)
  assert.match(script, /heading\(page, 'Preparing with supplier'\)\.waitFor\(\)/)
  assert.match(script, /const expected = stage === 'shipped' \? 'On its way' : 'Preparing with supplier'/)
})
