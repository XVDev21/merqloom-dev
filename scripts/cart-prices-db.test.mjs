// B2-Q: the database steps of the cart-prices phase (scripts/cart-prices-db.mjs), offline with fakes. Written before the module.
import assert from 'node:assert/strict'
import test from 'node:test'
import { checkConfirm, checkNoWrite, db0, db1, db1b, db2, snapshotLine } from './cart-prices-db.mjs'

const line = (over = {}) => ({ id: 'li_1', unit_price: 10, metadata: { merqloom_added_price: '10', merqloom_added_currency: 'usd', note: 'kept' },
  updated_at: '2026-12-31T10:00:00Z', ...over })

test('a line snapshot keeps the unit price, the metadata and updated_at, and reads the price as a number', () => {
  assert.deepEqual(snapshotLine(line({ unit_price: '10' })), { unit_price: 10, metadata: line().metadata, updated_at: '2026-12-31T10:00:00Z' })
})

test('no write between two snapshots is checked on unit price, metadata and updated_at together', () => {
  const a = snapshotLine(line()), b = snapshotLine(line())
  assert.deepEqual(checkNoWrite(a, b), [])
  assert.match(checkNoWrite(a, snapshotLine(line({ updated_at: '2026-12-31T10:00:01Z' })))[0], /updated_at/)
  assert.match(checkNoWrite(a, snapshotLine(line({ unit_price: 11 })))[0], /unit_price/)
  assert.match(checkNoWrite(a, snapshotLine(line({ metadata: {} })))[0], /metadata/)
})

test('the confirmation is checked: unit price is the new amount, the agreed price is recorded, and the other keys are kept', () => {
  const after = line({ unit_price: 12, metadata: { merqloom_added_price: '12', merqloom_added_currency: 'usd', note: 'kept' } })
  assert.deepEqual(checkConfirm({ after, to: 12, currency: 'usd', keep: { note: 'kept' } }), [])
  assert.match(checkConfirm({ after: line(), to: 12, currency: 'usd', keep: {} }).join(), /unit_price is 10, expected 12/)
  assert.match(checkConfirm({ after: { ...after, metadata: { ...after.metadata, note: 'lost' } }, to: 12, currency: 'usd', keep: { note: 'kept' } }).join(), /note was not kept/)
})

test('db-0 chooses one direct, published, managed-inventory product through the store and writes the handle and variant to the state', async () => {
  const writes = []
  const result = await db0({
    listProducts: async () => [
      { handle: 'mug', metadata: { source: 'direct' }, variants: [{ id: 'variant_mug', manage_inventory: false, inventory_quantity: 9 }] },
      { handle: 'tray', metadata: { source: 'direct' }, variants: [{ id: 'variant_tray', manage_inventory: true, inventory_quantity: 9, calculated_price: { currency_code: 'usd', calculated_amount: 10 } }] },
    ],
    write: async (file, data) => { writes.push({ file, data }) },
  })
  assert.equal(result.ok, true)
  assert.deepEqual(writes, [{ file: 'state-partial', data: { handle: 'tray', variantId: 'variant_tray' } }])
})

test('db-0 refuses when no direct, managed-inventory product exists', async () => {
  const result = await db0({ listProducts: async () => [{ handle: 'mug', metadata: { source: 'supplier' }, variants: [] }], write: async () => {} })
  assert.equal(result.ok, false)
})

test('db-1 reads the line the buyer added, reprices it through the admin to from plus two, and writes the full state and the before mark', async () => {
  const writes = []
  const result = await db1({
    findCart: async () => ({ id: 'cart_1' }),
    readLine: async () => ({ id: 'li_1', unit_price: 10, metadata: { note: 'kept' }, updated_at: 't0' }),
    readPriceId: async () => 'price_usd',
    operator: async () => 'admin-token',
    adminPost: async (path, body, token) => { writes.push({ path, body, token }); return { ok: true } },
    write: async (file, data) => { writes.push({ file, data }) },
    customerId: 'cus_1', handle: 'tray', productId: 'prod_1', variantId: 'variant_tray',
  })
  assert.equal(result.ok, true)
  assert.equal(writes[0].path, '/admin/products/prod_1/variants/variant_tray')
  assert.deepEqual(writes[0].body, { prices: [{ id: 'price_usd', currency_code: 'usd', amount: 12 }] })
  assert.equal(writes[0].token, 'admin-token')
  const state = writes.find(item => item.file === 'state')
  assert.deepEqual(Object.keys(state.data).sort(), ['customerId', 'from', 'handle', 'priceId', 'productId', 'to', 'variantId'])
  assert.equal(state.data.from, 10)
  assert.equal(state.data.to, 12)
})

test('db-1b records the line after D, and db-2 checks no write between D and C, then B, then C', async () => {
  const before = snapshotLine(line())
  const afterD = snapshotLine(line())
  assert.deepEqual(checkNoWrite(before, afterD), [], 'D changed nothing')
  const final = line({ unit_price: 12, metadata: { merqloom_added_price: '12', merqloom_added_currency: 'usd', note: 'kept' } })
  const findings = await db2({ marks: { before, afterD }, line: final, to: 12, currency: 'usd', keep: { note: 'kept' },
    counts: { payments: 0, orders: 0 } })
  assert.deepEqual(findings.filter(item => !item.ok), [])
  assert.deepEqual(findings.map(item => item.id), ['D-no-write', 'B-nothing-prepared', 'C-confirmed'])
})

test('db-1b keeps the snapshot it reads; a db-2 that sees D changed the line reports it as D-no-write', async () => {
  const before = snapshotLine(line())
  const afterD = snapshotLine(line({ unit_price: 11 }))
  const findings = await db2({ marks: { before, afterD }, line: line({ unit_price: 12 }), to: 12, currency: 'usd', keep: {}, counts: { payments: 0, orders: 0 } })
  const d = findings.find(item => item.id === 'D-no-write')
  assert.equal(d.ok, false)
})

test('db-1b reads through the same snapshot rule', async () => {
  const result = await db1b({ readLine: async () => line() })
  assert.deepEqual(result.afterD, snapshotLine(line()))
})

import { taxStep } from './cart-prices-db.mjs'

test('a tax pass sets the region flag, adds a fresh line, and compares its unit price with calculated_amount', async () => {
  const pass = { region: 'ph', is_tax_inclusive: true, update: { is_tax_inclusive: true, automatic_taxes: true } }
  const calls = []
  const result = await taxStep({ pass, setRegion: async (region, update) => calls.push(['region', region, update]),
    addFresh: async () => { calls.push(['add']); return { id: 'li_fresh', unit_price: 12 } }, calculated: async () => 12, cleanupId: 'li_fresh' })
  assert.deepEqual(calls.map(item => item[0]), ['region', 'add'])
  assert.equal(result.basis.same, true)
  assert.equal(result.basis.inclusive, true)
  assert.deepEqual(result.created, ['li_fresh'])
})

test('a tax pass that finds a different basis reports it, and an untouched old line is not counted as a basis failure', async () => {
  const pass = { region: 'ph', is_tax_inclusive: false, update: { is_tax_inclusive: false, automatic_taxes: true } }
  const result = await taxStep({ pass, setRegion: async () => {}, addFresh: async () => ({ id: 'li_fresh', unit_price: 10 }),
    calculated: async () => 12, cleanupId: 'li_fresh' })
  assert.equal(result.basis.same, false)
  assert.equal(result.basis.inclusive, false)
})
