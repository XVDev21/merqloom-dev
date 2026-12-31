// B2 (Opus): the cart remembers the price each line was added at, so a later change is shown, never silent
// (docs/product/MILESTONE-B-STANDARDS.md section 3). Offline: the pure helpers in store/cart/price-change.ts.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const file = path.join(root, 'apps', 'storefront', 'src', 'app', 'store', 'cart', 'price-change.ts')
const ts = createRequire(new URL('../apps/storefront/package.json', import.meta.url))('typescript')
const load = () => {
  const out = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
  const module = { exports: {} }
  new Function('module', 'exports', 'require', out)(module, module.exports, () => ({}))
  return module.exports
}
const { addedPrice, priceChange, priceChanges, addedKey, currentPrices, readCurrentPrices, priceGate, pricesToken, confirmedMetadata, confirmedPath } = load()
const meta = (price, currency = 'usd') => ({ [addedKey]: price, merqloom_added_currency: currency })
const line = (unit, metadata, extra = {}) => ({ id: 'li_1', variant_id: 'variant_1', product_handle: 'cable-keeper', quantity: 2, unit_price: unit, metadata, ...extra })

test('the added price is the shown calculated amount and its currency, as text, and reads back even in exponent form', () => {
  assert.deepEqual(addedPrice({ calculated_price: { currency_code: 'usd', calculated_amount: 12.5 } }), meta('12.5'))
  assert.equal(addedPrice({ calculated_price: null }), undefined)
  assert.equal(addedPrice({ calculated_price: { currency_code: 'usd', calculated_amount: Number.NaN } }), undefined)
  const tiny = addedPrice({ calculated_price: { currency_code: 'usd', calculated_amount: 1e-7 } })
  assert.equal(tiny[addedKey], '1e-7')
  assert.deepEqual(priceChange(line(1e-7, tiny), 'usd', 2), { id: 'li_1', from: 1e-7, to: 2 })
})

test('a catalog change on an untouched line is shown: the line keeps its stale unit price, the variant has a new current price', () => {
  // Medusa 2.25.1 leaves unit_price as added until the line changes, so the current price comes from the variant.
  assert.deepEqual(priceChange(line(12.5, meta('12.5')), 'usd', 15), { id: 'li_1', from: 12.5, to: 15 })
  assert.deepEqual(priceChange(line(12.5, meta('12.5')), 'usd', 10), { id: 'li_1', from: 12.5, to: 10 })
  assert.equal(priceChange(line(12.5, meta('12.5')), 'usd', 12.5), null)
})

test('a line Medusa repriced on a repeat add or quantity update is shown against the agreed price', () => {
  assert.deepEqual(priceChange(line(15, meta('12.5')), 'usd', 15), { id: 'li_1', from: 12.5, to: 15 })
  // Without a readable current price, the line's own unit price stands in.
  assert.deepEqual(priceChange(line(15, meta('12.5')), 'usd', undefined), { id: 'li_1', from: 12.5, to: 15 })
})

test('a line that would be charged a price other than the current one counts as changed even if the agreed price matches', () => {
  assert.deepEqual(priceChange(line(14, meta('12.5')), 'usd', 12.5), { id: 'li_1', from: 14, to: 12.5 })
})

test('a line added before B2, an unreadable record, or a record in another currency compares the unit price with the current one', () => {
  for (const metadata of [undefined, null, {}, meta('abc'), meta('12.5', 'php'), meta('-1')]) {
    assert.equal(priceChange(line(15, metadata), 'usd', 15), null)
    assert.deepEqual(priceChange(line(15, metadata), 'usd', 18), { id: 'li_1', from: 15, to: 18 })
  }
  assert.equal(priceChange(line(null, meta('12.5')), 'usd', 15), null)
})

test('the cart lists every changed line in cart order, using each variant\'s current price', () => {
  const items = [
    line(5, meta('5'), { id: 'a', variant_id: 'v_a' }),
    line(6, meta('6'), { id: 'b', variant_id: 'v_b' }),
    line(3, null, { id: 'c', variant_id: 'v_c' }),
  ]
  assert.deepEqual(priceChanges({ currency_code: 'usd', items }, { v_a: 5, v_b: 8, v_c: 3 }), [{ id: 'b', from: 6, to: 8 }])
  assert.deepEqual(priceChanges({ currency_code: 'usd', items }), [])
  assert.deepEqual(priceChanges({ currency_code: 'usd', items: undefined }), [])
})

test('current prices are read once per product, only in the cart currency, and a failed lookup leaves the line comparing with itself', async () => {
  const calls = []
  const products = {
    'cable-keeper': { variants: [{ id: 'v_1', calculated_price: { currency_code: 'usd', calculated_amount: 9 } }, { id: 'v_2', calculated_price: { currency_code: 'php', calculated_amount: 500 } }] },
  }
  const lookup = async handle => { calls.push(handle); if (handle === 'gone') throw new Error('down'); return products[handle] }
  const cart = { currency_code: 'usd', items: [
    line(9, null, { id: 'a', variant_id: 'v_1' }), line(9, null, { id: 'b', variant_id: 'v_2' }), line(4, null, { id: 'c', variant_id: 'v_3', product_handle: 'gone' }),
  ] }
  assert.deepEqual(await currentPrices(cart, lookup), { v_1: 9 })
  assert.deepEqual(calls.sort(), ['cable-keeper', 'gone'])
})

test('the confirmation carries the shown prices, keeps other metadata, and returns only to a known destination', () => {
  assert.equal(pricesToken([{ id: 'b', from: 1, to: 2 }, { id: 'a', from: 3, to: 4 }]), 'a=4;b=2')
  assert.deepEqual(confirmedMetadata(line(5, { other: 'kept', ...meta('5') }), 7, 'usd'), { other: 'kept', ...meta('7') })
  assert.equal(confirmedPath('/store/cart'), '/store/cart?notice=prices')
  assert.equal(confirmedPath('/store/cart/review'), '/store/cart/review?notice=prices')
  assert.equal(confirmedPath('/store/checkout'), '/store/checkout')
  for (const next of [null, '', 'https://evil.example', '//evil.example', '__proto__', 'constructor', '/store/checkout?x=1'])
    assert.equal(confirmedPath(next), '/store/cart?notice=prices')
})

test('the routes wire the guard: accept-prices in the cart action, and checkout refuses unconfirmed changes', () => {
  const store = path.join(root, 'apps', 'storefront', 'src', 'app', 'store')
  const route = readFileSync(path.join(store, 'cart', 'action', 'route.ts'), 'utf8')
  assert.match(route, /'add', 'update', 'remove', 'accept-prices'/)
  assert.match(route, /pricesToken\(changes\) !== String\(form\.get\('prices'\) \?\? ''\)\) return '\/store\/cart\?error=prices'/)
  assert.match(route, /\{ quantity: line\.quantity, metadata: confirmedMetadata\(line, change\.to, cart\.currency_code\) \}/)
  const checkout = readFileSync(path.join(store, 'checkout', 'action', 'route.ts'), 'utf8')
  assert.equal(checkout.match(/const gate = await repriced\(cart\)/g)?.length, 2)
  assert.match(readFileSync(path.join(store, 'checkout', 'page.tsx'), 'utf8'), /const gate = locked \? null : await priceGate\(cart, getProduct\)\n  if \(gate\) redirect\(gate\)/)
})

test('checkout fails closed: an unreadable product or a missing variant is unavailable, a changed price goes to confirmation', async () => {
  const product = { variants: [{ id: 'variant_1', calculated_price: { currency_code: 'usd', calculated_amount: 12.5 } }] }
  const cart = items => ({ currency_code: 'usd', items })
  const ok = async () => product
  assert.equal(await priceGate(cart([line(12.5, meta('12.5'))]), ok), null)
  assert.equal(await priceGate(cart([line(12.5, meta('10'))]), ok), '/store/cart?error=prices')
  assert.equal(await priceGate(cart([line(12.5, meta('12.5'))]), async () => { throw new Error('store down') }), '/store/cart?error=unavailable')
  assert.equal(await priceGate(cart([line(12.5, meta('12.5'))]), async () => null), '/store/cart?error=unavailable')
  assert.equal(await priceGate(cart([line(12.5, meta('12.5'), { variant_id: 'variant_gone' })]), ok), '/store/cart?error=unavailable')
  assert.equal(await priceGate(cart([line(12.5, meta('12.5'), { product_handle: null })]), ok), '/store/cart?error=unavailable')
  // A variant with no price in the cart's currency (another currency, none, or unreadable) has an unknown current price:
  // the gate fails closed, while the cart view compares the line with itself.
  for (const calculated_price of [{ currency_code: 'php', calculated_amount: 700 }, null, { currency_code: 'usd', calculated_amount: Number.NaN }]) {
    const lookup = async () => ({ variants: [{ id: 'variant_1', calculated_price }] })
    assert.deepEqual(await readCurrentPrices(cart([line(12.5, meta('12.5'))]), lookup), { prices: {}, complete: false })
    assert.equal(await priceGate(cart([line(12.5, meta('12.5'))]), lookup), '/store/cart?error=unavailable')
    assert.deepEqual(priceChanges(cart([line(12.5, meta('12.5'))]), await currentPrices(cart([line(12.5, meta('12.5'))]), lookup)), [])
  }
})
