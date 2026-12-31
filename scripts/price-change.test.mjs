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
const { addedPrice, priceChange, priceChanges, addedKey } = load()

test('the added price is the shown calculated amount and its currency, as text', () => {
  assert.deepEqual(addedPrice({ calculated_price: { currency_code: 'usd', calculated_amount: 12.5 } }), { [addedKey]: '12.5', merqloom_added_currency: 'usd' })
  assert.equal(addedPrice({ calculated_price: null }), undefined)
  assert.equal(addedPrice({ calculated_price: { currency_code: 'usd', calculated_amount: Number.NaN } }), undefined)
})

test('a line shows a change only when its stored added price differs from its current unit price in the same currency', () => {
  const line = (unit, meta) => ({ id: 'li_1', unit_price: unit, metadata: meta })
  assert.deepEqual(priceChange(line(15, { [addedKey]: '12.5', merqloom_added_currency: 'usd' }), 'usd'), { id: 'li_1', from: 12.5, to: 15 })
  assert.deepEqual(priceChange(line(10, { [addedKey]: '12.5', merqloom_added_currency: 'usd' }), 'usd'), { id: 'li_1', from: 12.5, to: 10 })
  assert.equal(priceChange(line(12.5, { [addedKey]: '12.5', merqloom_added_currency: 'usd' }), 'usd'), null)
  // A line added before B2, an unreadable value, or another currency shows nothing rather than a guess.
  for (const meta of [undefined, {}, { [addedKey]: 'abc', merqloom_added_currency: 'usd' }, { [addedKey]: '12.5', merqloom_added_currency: 'php' }])
    assert.equal(priceChange(line(15, meta), 'usd'), null)
})

test('the cart lists every changed line, in cart order', () => {
  const items = [
    { id: 'a', unit_price: 5, metadata: { [addedKey]: '5', merqloom_added_currency: 'usd' } },
    { id: 'b', unit_price: 8, metadata: { [addedKey]: '6', merqloom_added_currency: 'usd' } },
    { id: 'c', unit_price: 3, metadata: null },
  ]
  assert.deepEqual(priceChanges({ currency_code: 'usd', items }), [{ id: 'b', from: 6, to: 8 }])
  assert.deepEqual(priceChanges({ currency_code: 'usd', items: undefined }), [])
})

test('the add action stores the added price on a new line and keeps it on an existing line', () => {
  const route = readFileSync(path.join(root, 'apps', 'storefront', 'src', 'app', 'store', 'cart', 'action', 'route.ts'), 'utf8')
  assert.match(route, /import \{ addedPrice \} from '\.\.\/price-change'/)
  assert.match(route, /const same = cart\.items\?\.find\(item => item\.variant_id === variantId\)/)
  // A repeat add sends the existing line's metadata, so the native add merges into it and keeps the first added price.
  assert.match(route, /const metadata = same \? same\.metadata \?\? undefined : addedPrice\(variant!\)/)
  assert.match(route, /\{ variant_id: variantId, quantity, \.\.\.\(metadata && \{ metadata \}\) \}/)
})
