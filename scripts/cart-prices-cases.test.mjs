// B2-Q: the cart-prices journeys B, C and D as separate cases, with database read-back (scripts/cart-prices-cases.mjs). Offline:
// the fakes stand for the storefront form posts and the database. The live run is not part of this set.
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseB, caseC, caseD, formBody } from './cart-prices-cases.mjs'

// A fake cart: one line, with the stored price and metadata, and a session phase. post() applies the write a form would make.
function world({ unit = 10, metadata = { merqloom_added_price: '10', merqloom_added_currency: 'usd', note: 'kept' }, phase = 'open',
  payments = 0, orders = 0, failWrite = false } = {}) {
  const state = { line: { id: 'li_1', unit_price: unit, metadata: { ...metadata } }, payments, orders, phase, posts: [] }
  const db = {
    line: async id => (id === 'li_1' ? { ...state.line, metadata: { ...state.line.metadata } } : null),
    count: async (name) => (name === 'payment' ? state.payments : state.orders),
  }
  const session = { phase: async () => state.phase }
  return { state, db, session }
}

test('form bodies carry only the named fields, in order', () => {
  assert.equal(formBody('accept-prices', { next: '/store/checkout', prices: 'li_1=12' }).toString(), 'action=accept-prices&next=%2Fstore%2Fcheckout&prices=li_1%3D12')
})

test('B: checkout refuses before confirmation; nothing is prepared, the session stays open, and the database is unchanged', async () => {
  const { state, db, session } = world({ unit: 10 })
  const post = async () => { state.posts.push('prepare'); return { location: '/store/cart?error=prices' } }
  const result = await caseB({ post, db, session, cart: 'cart_1' })
  assert.equal(result.id, 'B')
  assert.deepEqual(result.findings, [])
  assert.equal(result.ok, true)
})

test('B: a refusal that still writes a payment collection is a finding, whatever the browser answered', async () => {
  const { state, db, session } = world({ unit: 10, payments: 0 })
  const post = async () => { state.payments = 1; return { location: '/store/cart?error=prices' } }
  const result = await caseB({ post, db, session, cart: 'cart_1' })
  assert.equal(result.ok, false)
  assert.ok(result.findings.some(finding => finding.includes('payment')))
})

test('B: a session that leaves the open phase is a finding', async () => {
  const { state, db, session } = world({ phase: 'open' })
  const post = async () => { state.phase = 'ready'; return { location: '/store/cart?error=prices' } }
  const result = await caseB({ post, db, session: { phase: async () => state.phase }, cart: 'cart_1' })
  assert.equal(result.ok, false)
  assert.ok(result.findings.some(finding => finding.includes('phase')))
})

test('C: confirming reprices the line in the database: unit_price and the agreed price read back, other metadata kept', async () => {
  const { state, db } = world({ unit: 10 })
  const post = async (body) => {
    assert.equal(body.get('action'), 'accept-prices')
    state.line.unit_price = 12
    state.line.metadata = { ...state.line.metadata, merqloom_added_price: '12' }
    return { location: '/store/checkout' }
  }
  const result = await caseC({ post, db, cart: 'cart_1', lineId: 'li_1', next: '/store/checkout', token: 'li_1=12', expect: { unit: 12, agreed: '12', currency: 'usd' } })
  assert.equal(result.ok, true, result.findings.join('; '))
})

test('C: a browser that says the price was confirmed, while the database still holds the old price, fails', async () => {
  const { db } = world({ unit: 10 })
  const post = async () => ({ location: '/store/checkout' })
  const result = await caseC({ post, db, cart: 'cart_1', lineId: 'li_1', next: '/store/checkout', token: 'li_1=12', expect: { unit: 12, agreed: '12', currency: 'usd' } })
  assert.equal(result.ok, false)
  assert.ok(result.findings.some(finding => finding.includes('unit_price')))
})

test('C: a lost other metadata key (note) is a finding', async () => {
  const { state, db } = world({ unit: 10 })
  const post = async () => { state.line.unit_price = 12; state.line.metadata = { merqloom_added_price: '12', merqloom_added_currency: 'usd' }; return { location: '/store/checkout' } }
  const result = await caseC({ post, db, cart: 'cart_1', lineId: 'li_1', next: '/store/checkout', token: 'li_1=12', expect: { unit: 12, agreed: '12', currency: 'usd', keep: { note: 'kept' } } })
  assert.equal(result.ok, false)
  assert.ok(result.findings.some(finding => finding.includes('note')))
})

test('D: a stale confirmation writes nothing: the database keeps the old price, and the cart is shown again', async () => {
  const { state, db } = world({ unit: 10 })
  const post = async () => ({ location: '/store/cart?error=prices' })
  const before = await db.line('li_1')
  const result = await caseD({ post, db, cart: 'cart_1', lineId: 'li_1', next: '/store/checkout', token: 'li_1=11', before })
  assert.equal(result.ok, true, result.findings.join('; '))
  assert.equal((await db.line('li_1')).unit_price, state.line.unit_price)
})

test('D: a stale confirmation that changes the database is a finding', async () => {
  const { state, db } = world({ unit: 10 })
  const post = async () => { state.line.unit_price = 11; return { location: '/store/cart?error=prices' } }
  const before = await db.line('li_1')
  const result = await caseD({ post, db, cart: 'cart_1', lineId: 'li_1', next: '/store/checkout', token: 'li_1=11', before })
  assert.equal(result.ok, false)
})

test('the three cases are independent: a failure in one does not stop the others', async () => {
  const { db, session } = world({ unit: 10 })
  const bad = async () => { throw new Error('store down') }
  const b = await caseB({ post: bad, db, session, cart: 'cart_1' }).catch(error => ({ id: 'B', ok: false, findings: [error.message] }))
  const d = await caseD({ post: async () => ({ location: '/store/cart?error=prices' }), db, cart: 'cart_1', lineId: 'li_1', next: '/store/checkout', token: 'li_1=11', before: await db.line('li_1') })
  assert.equal(b.ok, false)
  assert.equal(d.ok, true)
})

import { caseA } from './cart-prices-cases.mjs'

test('A: the changed line shows "Price changed from X to Y" once, and no other line shows it', () => {
  const page = '<li>Tray</li><p>Price changed from ₱10.00 to ₱12.00</p><li>Mug</li>'
  const result = caseA({ page, lineName: 'Tray', from: '₱10.00', to: '₱12.00' })
  assert.equal(result.ok, true, result.findings.join('; '))
})

test('A: a notice on the wrong line, or shown twice, is a finding', () => {
  const page = '<li>Tray</li><li>Mug</li><p>Price changed from ₱10.00 to ₱12.00</p><p>Price changed from ₱10.00 to ₱12.00</p>'
  const result = caseA({ page, lineName: 'Tray', from: '₱10.00', to: '₱12.00' })
  assert.equal(result.ok, false)
  assert.ok(result.findings.some(finding => finding.includes('2 times')))
})

test('A: a missing notice is a finding', () => {
  const result = caseA({ page: '<li>Tray</li>', lineName: 'Tray', from: '₱10.00', to: '₱12.00' })
  assert.equal(result.ok, false)
})
