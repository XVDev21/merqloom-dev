import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { createRequire } from 'node:module'
import { test } from 'node:test'

// C4-0-S (docs/handoffs/C4-0-PAYMENT-STATES.md, A1 to A11).
//
// Stage `unit` (the default, no C4_STAGE) is offline: the simulator helper only, no stack, no network, no clock.
// The stack stages run under scripts/c4-runner.mjs with C4_STAGE set and are added below the unit section. They never run on the owner host.
const stage = process.env.C4_STAGE ?? 'unit'

process.env.TS_NODE_PROJECT = new URL('../apps/backend/tsconfig.json', import.meta.url).pathname
const require = createRequire(new URL('../apps/backend/package.json', import.meta.url))
require('ts-node/register/transpile-only')
// Loaded per call so a missing module fails each case on its own.
const rules = () => require('./src/modules/payment-proof/rules.ts')

if (stage === 'unit') {
  const sim = () => import('./payment-proof-sim.mjs')
  const key = 'ab'.repeat(32)
  const body = {id:'evt_unit_1', type:'payment.authorized', sessionId:'payses_unit', amount:'25.00', currency:'USD', occurredAt:'2026-12-24T00:00:00.000Z'}

  test('signEvent signs "<t>.<rawBody>" with HMAC-SHA256 over the key bytes and returns the exact bytes to post (A8)', async () => {
    const { signEvent } = await sim()
    const signed = signEvent(key, body, 1766534400)
    assert.equal(typeof signed.rawBody, 'string')
    assert.deepEqual(JSON.parse(signed.rawBody), body)
    assert.deepEqual(Object.keys(JSON.parse(signed.rawBody)), ['id', 'type', 'sessionId', 'amount', 'currency', 'occurredAt'], 'the six fields in wire order')
    const expected = createHmac('sha256', Buffer.from(key, 'hex')).update(`1766534400.${signed.rawBody}`).digest('hex')
    assert.deepEqual(signed.headers, {'merqloom-sim-signature':`t=1766534400,v1=${expected}`, 'content-type':'application/json'})
  })

  test('the signature is deterministic, and any change to the key, the time or the body changes it', async () => {
    const { signEvent } = await sim()
    const base = signEvent(key, body, 1766534400)
    assert.deepEqual(signEvent(key, body, 1766534400), base)
    const sig = signed => signed.headers['merqloom-sim-signature']
    assert.notEqual(sig(signEvent('cd'.repeat(32), body, 1766534400)), sig(base))
    assert.notEqual(sig(signEvent(key, body, 1766534401)), sig(base))
    assert.notEqual(sig(signEvent(key, {...body, amount:'25.01'}, 1766534400)), sig(base))
  })

  test('a string body is signed exactly as given, so tests can post a body the simulator would never write', async () => {
    const { signEvent } = await sim()
    const raw = '{"id":"evt_x",  "extra":1}'
    const signed = signEvent(key, raw, 1766534400)
    assert.equal(signed.rawBody, raw)
    assert.match(signed.headers['merqloom-sim-signature'], /^t=1766534400,v1=[0-9a-f]{64}$/)
    assert.equal(signed.headers['merqloom-sim-signature'].split('v1=')[1],
      createHmac('sha256', Buffer.from(key, 'hex')).update(`1766534400.${raw}`).digest('hex'))
  })

  test('a malformed key or time is a programming error, never a silent weak signature', async () => {
    const { signEvent } = await sim()
    for (const bad of ['', 'ab'.repeat(31), 'zz'.repeat(32), 'ab'.repeat(33), Buffer.alloc(32), null, undefined, 7]) {
      assert.throws(() => signEvent(bad, body, 1766534400), TypeError, String(bad))
    }
    for (const bad of [1.5, -1, '1766534400', NaN, Infinity, null, undefined]) {
      assert.throws(() => signEvent(key, body, bad), TypeError, String(bad))
    }
    assert.throws(() => signEvent(key, null, 1766534400), TypeError)
    assert.throws(() => signEvent(key, 7, 1766534400), TypeError)
  })

  test('the accepted event types are exactly the three of A1, and eventBody builds the strict six-field body', async () => {
    const { EVENT_TYPES, eventBody } = await sim()
    assert.deepEqual([...EVENT_TYPES], ['payment.authorized', 'payment.captured', 'payment.failed'])
    const made = eventBody({id:'evt_2', type:'payment.captured', sessionId:'payses_2', amount:'10.50', currency:'USD'})
    assert.deepEqual(Object.keys(made), ['id', 'type', 'sessionId', 'amount', 'currency', 'occurredAt'])
    assert.match(made.occurredAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)
    assert.equal(eventBody({id:'a', type:'payment.failed', sessionId:'s', amount:'1', currency:'USD', occurredAt:'2026-01-01T00:00:00.000Z'}).occurredAt, '2026-01-01T00:00:00.000Z')
    assert.throws(() => eventBody({id:'a', type:'payment.canceled', sessionId:'s', amount:'1', currency:'USD'}), TypeError, 'payment.canceled is not a simulator event')
    assert.throws(() => eventBody({id:'a', type:'payment.captured', sessionId:'s', amount:25, currency:'USD'}), TypeError, 'amounts are decimal strings (A4)')
    assert.throws(() => eventBody({id:'a', type:'payment.captured', sessionId:'s', amount:'1,5', currency:'USD'}), TypeError)
  })

  // --- Pure rules (A1 to A5, A10, A11) ---------------------------------------------------------------------------------------
  const sigKey = 'ab'.repeat(32)
  const goodBody = () => ({id:'evt_1', type:'payment.authorized', sessionId:'payses_1', amount:'25.00', currency:'USD', occurredAt:'2026-12-24T00:00:00.000Z'})

  test('the signature header value is exactly t=<digits>,v1=<64 hex> and nothing else', async () => {
    const { parseSignatureHeader } = rules()
    assert.deepEqual(parseSignatureHeader(`t=1766534400,v1=${'a'.repeat(64)}`), {t:1766534400, v1:'a'.repeat(64)})
    for (const bad of [undefined, null, 7, '', 't=1,v1=ab', `t=,v1=${'a'.repeat(64)}`, `t=1.5,v1=${'a'.repeat(64)}`, `t=-1,v1=${'a'.repeat(64)}`,
      `v1=${'a'.repeat(64)},t=1`, `t=1,v1=${'A'.repeat(64)}`, `t=1,v1=${'a'.repeat(64)},v0=x`, `t=1, v1=${'a'.repeat(64)}`, ` t=1,v1=${'a'.repeat(64)}`,
      `t=99999999999999999999,v1=${'a'.repeat(64)}`, `t=1,v1=${'a'.repeat(63)}`, `t=1,v1=${'a'.repeat(65)}`]) {
      assert.equal(parseSignatureHeader(bad), null, String(bad))
    }
  })

  test('a signature verifies only for the same key, time and exact bytes, and agrees with the simulator helper', async () => {
    const { verifySignature } = rules()
    const { signEvent } = await sim()
    const signed = signEvent(sigKey, goodBody(), 1766534400)
    const v1 = signed.headers['merqloom-sim-signature'].split('v1=')[1]
    assert.equal(verifySignature(sigKey, 1766534400, signed.rawBody, v1), true)
    assert.equal(verifySignature('cd'.repeat(32), 1766534400, signed.rawBody, v1), false)
    assert.equal(verifySignature(sigKey, 1766534401, signed.rawBody, v1), false)
    assert.equal(verifySignature(sigKey, 1766534400, signed.rawBody + ' ', v1), false)
    assert.equal(verifySignature(sigKey, 1766534400, signed.rawBody, 'f'.repeat(64)), false)
    assert.equal(verifySignature(sigKey, 1766534400, signed.rawBody, 'zz'), false, 'a malformed value is false, never a throw')
  })

  test('the event body has exactly the six fields, each strictly shaped (A10)', async () => {
    const { parseEventBody } = rules()
    const ok = parseEventBody(JSON.stringify(goodBody()))
    assert.deepEqual(ok, {ok:true, event:goodBody()})
    for (const type of ['payment.authorized', 'payment.captured', 'payment.failed']) assert.equal(parseEventBody(JSON.stringify({...goodBody(), type})).ok, true, type)
    const bad = [
      'not json', '[]', 'null', '7', '{}', JSON.stringify({...goodBody(), extra:1}), JSON.stringify({...goodBody(), type:'payment.canceled'}),
      JSON.stringify({...goodBody(), type:'payment.refunded'}), JSON.stringify({...goodBody(), id:''}), JSON.stringify({...goodBody(), id:'x'.repeat(129)}),
      JSON.stringify({...goodBody(), id:'bad id'}), JSON.stringify({...goodBody(), sessionId:'a b'}), JSON.stringify({...goodBody(), amount:25}),
      JSON.stringify({...goodBody(), amount:'25,00'}), JSON.stringify({...goodBody(), amount:'-1'}), JSON.stringify({...goodBody(), amount:'1.1234567'}),
      JSON.stringify({...goodBody(), amount:''}), JSON.stringify({...goodBody(), currency:'US'}), JSON.stringify({...goodBody(), currency:'USDX'}),
      JSON.stringify({...goodBody(), currency:5}), JSON.stringify({...goodBody(), occurredAt:'yesterday'}), JSON.stringify({...goodBody(), occurredAt:7}),
    ]
    for (const raw of bad) assert.equal(parseEventBody(raw).ok, false, raw)
    const dropped = goodBody(); delete dropped.currency
    assert.equal(parseEventBody(JSON.stringify(dropped)).ok, false, 'a missing field')
  })

  test('amounts compare as exact decimals and currencies ignore case (A4)', async () => {
    const { decimalEquals, currencyEquals } = rules()
    for (const [a, b] of [['25.00', '25'], ['25', 25], ['25.50', '25.5'], ['0.10', '0.1'], ['0', '0.00'], ['1234567.123456', '1234567.123456'], [25, '25.000000']]) {
      assert.equal(decimalEquals(a, b), true, `${a} ${b}`)
    }
    for (const [a, b] of [['25.00', '25.01'], ['25', '250'], ['0.1', '0.10001'], ['1', '-1'], ['abc', '1'], ['1', ''], [null, '1'], ['25', undefined]]) {
      assert.equal(decimalEquals(a, b), false, `${a} ${b}`)
    }
    assert.equal(decimalEquals('0.1', 0.1 + 0.2 - 0.2), false, 'no float rescue: 0.1 + 0.2 - 0.2 is not exactly 0.1')
    assert.equal(currencyEquals('USD', 'usd'), true)
    assert.equal(currencyEquals('USD', 'PHP'), false)
    assert.equal(currencyEquals('USD', undefined), false)
  })

  test('the signature time is within 300 seconds of the database time, in both directions (A3)', async () => {
    const { timestampFresh } = rules()
    assert.equal(timestampFresh(1000, 1000), true)
    assert.equal(timestampFresh(700, 1000), true, '300 s old is accepted')
    assert.equal(timestampFresh(699, 1000), false)
    assert.equal(timestampFresh(1300, 1000), true, '300 s ahead is accepted')
    assert.equal(timestampFresh(1301, 1000), false, 'the future is refused too')
  })

  test('a replay changes nothing unless the earlier delivery failed and has settled for more than 30 seconds (A3, A11)', async () => {
    const { decideReplay } = rules()
    const base = {digestMatches:true, firstDecision:'accepted', effectShown:false, secondsSinceLast:31}
    assert.equal(decideReplay(base), 'repeat', 'accepted, no effect, settled: the same action again')
    assert.equal(decideReplay({...base, secondsSinceLast:30}), 'not_supported', 'exactly 30 s is still inside the window')
    assert.equal(decideReplay({...base, secondsSinceLast:0}), 'not_supported', 'a concurrent duplicate runs nothing')
    assert.equal(decideReplay({...base, effectShown:true}), 'not_supported', 'the effect is already native')
    assert.equal(decideReplay({...base, firstDecision:'refused'}), 'not_supported')
    assert.equal(decideReplay({...base, digestMatches:false}), 'conflict', 'same id, other bytes')
    assert.equal(decideReplay({...base, digestMatches:false, firstDecision:'refused'}), 'conflict')
  })

  test('the provider answers from the strongest accepted event, and a failed event never beats it (A2, A11)', async () => {
    const { strongestAcceptedEvent } = rules()
    assert.equal(strongestAcceptedEvent([]), null)
    assert.equal(strongestAcceptedEvent(['payment.failed']), null, 'failed is not an authorization')
    assert.equal(strongestAcceptedEvent(['payment.authorized']), 'authorized')
    assert.equal(strongestAcceptedEvent(['payment.failed', 'payment.authorized']), 'authorized')
    assert.equal(strongestAcceptedEvent(['payment.authorized', 'payment.captured', 'payment.failed']), 'captured')
    assert.equal(strongestAcceptedEvent(['payment.captured', 'payment.authorized']), 'captured', 'order never matters')
  })

  const facts = (over = {}) => ({orderCanceled:false, paymentCanceled:false, collectionCanceled:false, paymentExists:false, captured:'0', refunded:'0',
    acceptedStrong:false, acceptedFailed:false, ...over})

  test('the state table of A5, in precedence order', async () => {
    const { derivePaymentState } = rules()
    const state = over => derivePaymentState(facts(over))
    assert.deepEqual(state(), {state:'pending', partiallyRefunded:false}, 'nothing at all')
    assert.deepEqual(state({acceptedFailed:true}), {state:'failed', partiallyRefunded:false})
    assert.deepEqual(state({acceptedFailed:true, acceptedStrong:true}), {state:'pending', partiallyRefunded:false}, 'an accepted authorization beats failed even before the cart completes')
    assert.deepEqual(state({acceptedFailed:true, paymentExists:true}), {state:'verified', partiallyRefunded:false})
    assert.deepEqual(state({paymentExists:true}), {state:'verified', partiallyRefunded:false})
    assert.deepEqual(state({paymentExists:true, captured:'25'}), {state:'verified', partiallyRefunded:false})
    assert.deepEqual(state({paymentExists:true, captured:'25', refunded:'10'}), {state:'verified', partiallyRefunded:true})
    assert.deepEqual(state({paymentExists:true, captured:'25', refunded:'25'}), {state:'refunded', partiallyRefunded:false})
    assert.deepEqual(state({paymentExists:true, captured:'25.00', refunded:'25'}), {state:'refunded', partiallyRefunded:false}, 'exact decimals')
    assert.deepEqual(state({paymentExists:true, captured:'25', refunded:'30'}), {state:'refunded', partiallyRefunded:false}, 'never less than refunded')
    assert.deepEqual(state({paymentExists:true, refunded:'0', captured:'0'}), {state:'verified', partiallyRefunded:false}, 'an authorization with no capture is not refunded')
    for (const cancel of [{orderCanceled:true}, {paymentCanceled:true}, {collectionCanceled:true}]) {
      assert.deepEqual(state({...cancel, paymentExists:true}), {state:'cancelled', partiallyRefunded:false}, JSON.stringify(cancel))
      assert.deepEqual(state({...cancel, acceptedFailed:true}), {state:'cancelled', partiallyRefunded:false}, 'cancelled beats failed')
    }
    assert.equal(state({orderCanceled:true, paymentExists:true, captured:'25'}).state, 'verified', 'a captured payment is not cancelled')
    assert.equal(state({orderCanceled:true, paymentExists:true, captured:'25', refunded:'25'}).state, 'refunded', 'a native cancel that refunded a capture is refunded')
  })

  test('a late authorized or captured event is refused once the session is cancelled (A10)', async () => {
    const { transitionRefused } = rules()
    for (const type of ['payment.authorized', 'payment.captured']) {
      assert.equal(transitionRefused(type, {cancelled:true}), true, type)
      assert.equal(transitionRefused(type, {cancelled:false}), false, type)
    }
    assert.equal(transitionRefused('payment.failed', {cancelled:true}), false, 'failed is recorded either way and changes nothing')
  })

  test('the ledger digest is the sha256 of the signed raw body, and nothing else', async () => {
    const { digestOf } = rules()
    assert.equal(digestOf('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    assert.notEqual(digestOf('abc'), digestOf('abc '))
  })
}

