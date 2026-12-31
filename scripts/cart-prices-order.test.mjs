// B2-Q: the step order, the browser-2 journey order, the state file shape, and the open-cart rule for the cart-prices phase
// (scripts/cart-prices-order.mjs). Offline. Written before the module.
import assert from 'node:assert/strict'
import test from 'node:test'
import { checkBrowserTwo, checkStepOrder, findOpenCart, marksError, stateFileError } from './cart-prices-order.mjs'

const state = { currency: 'php', handle: 'tray', title: 'Birch desk tray', productId: 'prod_1', variantId: 'variant_1', since: '2026-12-31 10:00:00+00', priceId: 'price_1', from: 10, to: 12 }

test('the state file has exactly the agreed keys, with numeric from and to that differ', () => {
  assert.equal(stateFileError(state), null)
  assert.match(stateFileError({ ...state, extra: 1 }), /unexpected key extra/)
  assert.match(stateFileError({ ...state, priceId: undefined }), /missing priceId/)
  assert.match(stateFileError({ ...state, from: '10' }), /from must be a number/)
  assert.match(stateFileError({ ...state, currency: 'PHP' }), /currency must be a three-letter code/)
  assert.equal(stateFileError({ ...state, customerId: 'cus_1' }), null, 'the customer is optional')
  assert.match(stateFileError({ ...state, customerId: '' }), /customerId must be a non-empty string/)
  assert.match(stateFileError({ ...state, since: undefined }), /missing since/)
  assert.match(stateFileError({ ...state, to: 10 }), /from and to must differ/)
})

test('the steps run in order: browser-1, db-1, browser-2a, db-1b, browser-2b, db-2, tax-1, tax-2, cleanup', () => {
  const agreed = ['db-0', 'browser-1', 'db-1', 'browser-2a', 'db-1b', 'browser-2b', 'db-2', 'tax-1', 'tax-2', 'cleanup']
  assert.equal(checkStepOrder(agreed), null)
  assert.match(checkStepOrder(['db-0', 'db-1', 'browser-1', 'browser-2a', 'db-1b', 'browser-2b', 'db-2', 'tax-1', 'tax-2', 'cleanup']), /browser-1 must come before db-1/)
  assert.match(checkStepOrder(['browser-1', 'db-0', 'db-1', 'browser-2a', 'db-1b', 'browser-2b', 'db-2', 'tax-1', 'tax-2', 'cleanup']), /db-0 must come before browser-1/)
  assert.match(checkStepOrder(['db-0', 'browser-1', 'db-1', 'browser-2a', 'browser-2b', 'db-1b', 'db-2', 'tax-1', 'tax-2', 'cleanup']), /db-1b must come before browser-2b/)
  assert.match(checkStepOrder(agreed.filter(step => step !== 'tax-2')), /missing tax-2/)
  assert.match(checkStepOrder([...agreed, 'db-1']), /db-1 runs more than once/)
})

test('browser 2a runs A, B, D; browser 2b runs C alone; D is before C because C changes the price', () => {
  assert.equal(checkBrowserTwo(['A', 'B', 'D'], ['C']), null)
  assert.match(checkBrowserTwo(['A', 'C', 'D'], ['B']), /C must not run in 2a/)
  assert.match(checkBrowserTwo(['A', 'B'], ['C']), /missing D/)
  assert.match(checkBrowserTwo(['A', 'B', 'D'], []), /missing C/)
  assert.match(checkBrowserTwo(['B', 'A', 'D'], ['C']), /A must come before B/)
})

test('the open cart is found by the bound customer: exactly one open row, or the step stops', () => {
  assert.deepEqual(findOpenCart([{ id: 'cart_1', completed_at: null }]), { id: 'cart_1' })
  assert.throws(() => findOpenCart([]), /no open cart/)
  assert.throws(() => findOpenCart([{ id: 'cart_1', completed_at: null }, { id: 'cart_2', completed_at: null }]), /more than one open cart/)
})

test('db-2 refuses a missing mark with a clear answer, and accepts both marks', () => {
  assert.equal(marksError({ before: {}, afterD: {} }), null)
  assert.match(marksError({ before: {} }), /missing mark afterD/)
  assert.match(marksError({}), /missing mark before/)
  assert.match(marksError(undefined), /missing mark before/)
})
