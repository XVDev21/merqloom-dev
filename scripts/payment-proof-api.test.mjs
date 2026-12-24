import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test } from 'node:test'

// C4-0-S (docs/handoffs/C4-0-PAYMENT-STATES.md, A1 to A11).
//
// Stage `unit` (the default, no C4_STAGE) is offline: the simulator helper only, no stack, no network, no clock.
// The stack stages run under scripts/c4-runner.mjs with C4_STAGE set and are added below the unit section. They never run on the owner host.
const stage = process.env.C4_STAGE ?? 'unit'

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
}
