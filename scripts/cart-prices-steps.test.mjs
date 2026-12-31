// B2-Q: the database-side steps of the cart-prices phase (scripts/cart-prices-steps.mjs), offline. The live steps are not part
// of this set. Written before the module.
import assert from 'node:assert/strict'
import test from 'node:test'
import { freshLineCheck, readPriceId, repriceBody, untouchedLine, verifyCleanup } from './cart-prices-steps.mjs'

test('the reprice reuses the existing price id for the currency, and refuses a missing or ambiguous one', () => {
  const prices = [{ id: 'price_usd', currency_code: 'usd', amount: 10 }, { id: 'price_php', currency_code: 'php', amount: 500 }]
  assert.equal(readPriceId(prices, 'usd'), 'price_usd')
  assert.throws(() => readPriceId(prices, 'eur'), /no price in eur/)
  assert.throws(() => readPriceId([...prices, { id: 'price_usd_2', currency_code: 'usd', amount: 11 }], 'usd'), /more than one/)
  assert.deepEqual(repriceBody('price_usd', 'usd', 12), { prices: [{ id: 'price_usd', currency_code: 'usd', amount: 12 }] })
  assert.throws(() => repriceBody(undefined, 'usd', 12), /price id/)
})

test('a freshly added line is compared with calculated_amount, and an agreeing basis passes', () => {
  assert.deepEqual(freshLineCheck({ addedUnit: 12, calculatedAmount: 12, inclusive: true }), { inclusive: true, basis: 'unit-price-equals-calculated', same: true })
  assert.equal(freshLineCheck({ addedUnit: 12, calculatedAmount: 10, inclusive: false }).same, false)
})

test('an untouched old line is recorded as stale, not as a basis failure', () => {
  const old = untouchedLine({ unit: 10, calculatedAmount: 12 })
  assert.equal(old.stale, true)
  assert.equal(old.basisFailure, false)
  assert.equal(untouchedLine({ unit: 12, calculatedAmount: 12 }).stale, false)
})

test('cleanup is verified: every created id is gone, and the verdict names what is left', () => {
  assert.deepEqual(verifyCleanup(['cart_1', 'li_1'], []), { ok: true, left: [] })
  assert.deepEqual(verifyCleanup(['cart_1', 'li_1'], ['li_1']), { ok: false, left: ['li_1'] })
})
