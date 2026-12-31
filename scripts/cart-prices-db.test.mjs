// B2-Q: the database steps of the cart-prices phase (scripts/cart-prices-db.mjs), offline with fakes. Written before the module.
import assert from 'node:assert/strict'
import test from 'node:test'
import { checkConfirm, checkNoWrite, db0, db1, db1b, db2, phRegion, snapshotLine } from './cart-prices-db.mjs'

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

test('db-0 chooses one direct, published, managed-inventory product in the stack currency and writes the handle, variant and currency', async () => {
  const writes = []
  const result = await db0({ currency: 'usd', since: '2026-12-31 10:00:00+00',
    listProducts: async () => [
      { handle: 'mug', metadata: { source: 'direct' }, variants: [{ id: 'variant_mug', manage_inventory: false, inventory_quantity: 9 }] },
      { id: 'prod_tray', handle: 'tray', title: 'Birch desk tray', metadata: { source: 'direct' }, variants: [{ id: 'variant_tray', manage_inventory: true, inventory_quantity: 9, calculated_price: { currency_code: 'usd', calculated_amount: 10 } }] },
    ],
    write: async (file, data) => { writes.push({ file, data }) },
  })
  assert.equal(result.ok, true)
  assert.deepEqual(writes, [{ file: 'state-partial', data: { handle: 'tray', title: 'Birch desk tray', productId: 'prod_tray', variantId: 'variant_tray', currency: 'usd', since: '2026-12-31 10:00:00+00' } }])
  assert.equal(writes[0].data.productId, 'prod_tray', 'the partial state carries the product id the admin URLs need')
})

test('db-0 in a PHP stack chooses a product priced in php, and never one in usd', async () => {
  const writes = []
  const result = await db0({ currency: 'php',
    listProducts: async () => [
      { handle: 'tray-usd', metadata: { source: 'direct' }, variants: [{ id: 'variant_usd', manage_inventory: true, inventory_quantity: 9, calculated_price: { currency_code: 'usd', calculated_amount: 10 } }] },
      { handle: 'tray-php', metadata: { source: 'direct' }, variants: [{ id: 'variant_php', manage_inventory: true, inventory_quantity: 9, calculated_price: { currency_code: 'php', calculated_amount: 500 } }] },
    ],
    write: async (file, data) => { writes.push(data) } })
  assert.equal(result.ok, true)
  assert.equal(writes[0].handle, 'tray-php')
  assert.equal(writes[0].currency, 'php')
})

test('db-0 refuses with an error when no direct, managed-inventory product exists', async () => {
  const result = await db0({ currency: 'usd', listProducts: async () => [{ handle: 'mug', metadata: { source: 'supplier' }, variants: [] }], write: async () => {} })
  assert.equal(result.ok, false)
  assert.match(result.error, /no direct, managed-inventory product priced in usd/)
})

test('the PH region is found by country and carries its own currency: php in the non-commercial stack, usd in the commercial one', () => {
  assert.deepEqual(phRegion([{ id: 'reg_ph', currency_code: 'php' }]), { ok: true, id: 'reg_ph', currency: 'php' })
  assert.deepEqual(phRegion([{ id: 'reg_ph', currency_code: 'usd' }]), { ok: true, id: 'reg_ph', currency: 'usd' })
})

test('a stack with no PH region gives a clear error, never a TypeError', () => {
  assert.deepEqual(phRegion([]), { ok: false, error: 'no PH region' })
  assert.deepEqual(phRegion(undefined), { ok: false, error: 'no PH region' })
  assert.deepEqual(phRegion([{ id: 'reg_x', currency_code: 'PHP' }]), { ok: false, error: 'no PH region' })
})

test('db-1 reads the line the buyer added, reprices it through the admin to from plus two, and writes the full state and the before mark', async () => {
  const writes = []
  const result = await db1({
    findCart: async () => ({ id: 'cart_1' }),
    readLine: async () => ({ id: 'li_1', unit_price: 10, metadata: { note: 'kept' }, updated_at: 't0' }),
    readPriceId: async (variantId, currency) => { assert.equal(currency, 'php'); return 'price_php' },
    operator: async () => 'admin-token',
    adminPost: async (path, body, token) => { writes.push({ path, body, token }); return { ok: true } },
    write: async (file, data) => { writes.push({ file, data }) },
    customerId: 'cus_1', handle: 'tray', productId: 'prod_1', variantId: 'variant_tray', currency: 'php',
  })
  assert.equal(result.ok, true)
  assert.equal(writes[0].path, '/admin/products/prod_1/variants/variant_tray')
  assert.deepEqual(writes[0].body, { prices: [{ id: 'price_php', currency_code: 'php', amount: 12 }] })
  assert.equal(writes[0].token, 'admin-token')
  assert.equal(writes[0].body.prices[0].currency_code, 'php')
  const state = writes.find(item => item.file === 'state')
  assert.deepEqual(Object.keys(state.data).sort(), ['currency', 'customerId', 'from', 'handle', 'priceId', 'productId', 'since', 'to', 'variantId'])
  assert.equal(state.data.currency, 'php')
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

import { listingAnswer, listingFields, reasonsOf } from './cart-prices-db.mjs'
import { readFileSync } from 'node:fs'

test('the listing asks for the storefront price fields, including the inventory quantity the storefront asks for', () => {
  const catalog = readFileSync(new URL('../apps/storefront/src/app/store/catalog.ts', import.meta.url), 'utf8')
  const priceFields = /const priceFields = "([^"]+)"/.exec(catalog)[1]
  assert.ok(listingFields.endsWith(priceFields), 'the storefront price fields are part of the listing')
  assert.ok(listingFields.includes('variants.inventory_quantity'))
  assert.ok(listingFields.includes('*variants.calculated_price'))
  assert.ok(listingFields.includes('handle') && listingFields.includes('metadata'))
})

test('a non-200 listing is its own error, with the status, and is never read as zero products', () => {
  assert.deepEqual(listingAnswer(500, { products: [] }), { ok: false, error: 'store listing answered 500', status: 500 })
  assert.deepEqual(listingAnswer(200, null), { ok: false, error: 'store listing had no products array', status: 200, count: 0 })
  assert.equal(listingAnswer(200, { products: [{ handle: 'tray' }] }).ok, true)
})

test('when no product is chosen, the result says why, for up to five products: source, managed inventory, quantity and currency', async () => {
  const products = [1, 2, 3, 4, 5, 6].map(n => ({ handle: 'p' + n, metadata: { source: n === 1 ? 'direct' : 'supplier' },
    variants: [{ id: 'v' + n, manage_inventory: n % 2 === 0, inventory_quantity: n === 1 ? undefined : 9, calculated_price: { currency_code: 'usd', calculated_amount: 10 } }] }))
  const result = await db0({ currency: 'php', listProducts: async () => products, write: async () => {} })
  assert.equal(result.ok, false)
  assert.equal(result.count, 6)
  assert.equal(result.reasons.length, 5)
  assert.deepEqual(result.reasons[0], { handle: 'p1', source: 'direct', manage_inventory: false, inventory_quantity: null, currency: 'usd' })
  assert.deepEqual(result.reasons[1], { handle: 'p2', source: 'supplier', manage_inventory: true, inventory_quantity: 9, currency: 'usd' })
})

test('the reasons never invent a value: a product with no variants shows nulls', () => {
  assert.deepEqual(reasonsOf([{ handle: 'bare' }]), [{ handle: 'bare', source: null, manage_inventory: null, inventory_quantity: null, currency: null }])
})

import { calculatedFromStore, lineCartOf } from './cart-prices-db.mjs'

test('db-1 finds the cart by its line: none, one and two open carts give a clear answer for none or several, and one cart is kept', () => {
  assert.deepEqual(lineCartOf([], 'profile-p@example.test'), { ok: false, error: 'no open cart with the line for the variant (profile-p@example.test)' })
  assert.deepEqual(lineCartOf([{ id: 'c0', completed_at: '2026-01-01', customer_id: 'cus_1' }]).ok, false)
  const two = lineCartOf([{ id: 'c1', completed_at: null, customer_id: null }, { id: 'c2', completed_at: null, customer_id: null }], 'profile-p@example.test')
  assert.equal(two.ok, false)
  assert.match(two.error, /more than one open cart with the line for the variant/)
  assert.deepEqual(lineCartOf([{ id: 'c1', completed_at: null, customer_id: null }, { id: 'c0', completed_at: '2026-01-01', customer_id: null }]),
    { ok: true, cart: { id: 'c1' }, customerId: undefined }, 'a cart with no customer is found by its line and carries no customer')
  assert.deepEqual(lineCartOf([{ id: 'c1', completed_at: null, customer_id: 'cus_1' }]), { ok: true, cart: { id: 'c1' }, customerId: 'cus_1' })
})

test('the calculated price is the store listing price for the variant, and a missing one is a clear error, never NaN', () => {
  const products = [{ id: 'prod_1', variants: [{ id: 'variant_1', calculated_price: { calculated_amount: '12' } }] }]
  assert.deepEqual(calculatedFromStore(products, 'variant_1'), { ok: true, amount: 12 })
  assert.equal(calculatedFromStore(products, 'variant_2').ok, false)
  assert.match(calculatedFromStore(products, 'variant_2').error, /no calculated price for variant_2/)
  assert.equal(calculatedFromStore([{ id: 'prod_1', variants: [{ id: 'variant_1' }] }], 'variant_1').ok, false)
  assert.equal(calculatedFromStore(undefined, 'variant_1').ok, false)
})
