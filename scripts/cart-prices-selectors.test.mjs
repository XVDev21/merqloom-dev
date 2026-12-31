// B2-Q: every selector the cart-prices browser spec will use must exist in the storefront source on this base. Read from the
// source, not guessed. Offline: reads the files, runs nothing live.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { selectors } from './cart-prices-selectors.mjs'

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

test('every selector the spec uses appears in the storefront source it is read from', () => {
  for (const [name, { file, text }] of Object.entries(selectors)) {
    assert.ok(read(file).includes(text), `${name}: "${text}" not found in ${file}`)
  }
})

test('the confirmation form posts action=accept-prices with the hidden prices token on the cart page and on the review page', () => {
  assert.ok(read('apps/storefront/src/app/store/cart/page.tsx').includes('name="prices"'))
  assert.ok(read('apps/storefront/src/app/store/cart/review/page.tsx').includes('name="prices"'))
  assert.ok(read('apps/storefront/src/app/store/cart/review/page.tsx').includes('value="accept-prices"'))
})

test('the checkout form posts to the checkout action, which is the B step target', () => {
  assert.ok(read('apps/storefront/src/app/store/checkout/checkout-form.tsx').includes('action="/store/checkout/action"'))
})
