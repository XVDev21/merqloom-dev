// B2-Q: offline structure for the cart-prices live plan (scripts/cart-prices-live.mjs). The live run is not part of this set.
import assert from 'node:assert/strict'
import test from 'node:test'
import { journeys, readBack, repricePlan, taxBasis } from './cart-prices-live.mjs'

test('the four journeys are independent and named, and journey A waits for the notice UI rather than passing', () => {
  assert.deepEqual(journeys.map(item => item.id), ['A', 'B', 'C', 'D'])
  assert.equal(new Set(journeys.map(item => item.id)).size, 4)
  assert.equal(journeys.find(item => item.id === 'A').status, 'waits-for-U-ui')
  for (const item of journeys.filter(item => item.id !== 'A')) assert.equal(item.status, 'enabled')
})

test('the evidence for checkout and confirmation is read back from the database, by line id and cart id', () => {
  assert.match(readBack.line, /from cart_line_item where id = \$1/)
  assert.match(readBack.line, /unit_price/)
  assert.match(readBack.line, /metadata/)
  assert.match(readBack.payments, /payment_collection where cart_id = \$1/)
  assert.match(readBack.orders, /"order" where cart_id = \$1/)
})

test('the reprice goes through the native Admin API, for one variant and currency', () => {
  assert.deepEqual(repricePlan('variant_1', 12, 'usd'), { variantId: 'variant_1', newAmount: 12, currency: 'usd', via: 'admin-api' })
})

test('the tax basis is compared for tax-inclusive and tax-exclusive regions, and a difference is reported, not hidden', () => {
  assert.deepEqual(taxBasis({ unitPrice: 12, calculatedAmount: 12, inclusive: true }), { inclusive: true, basis: 'unit-price-equals-calculated', same: true })
  assert.deepEqual(taxBasis({ unitPrice: 12, calculatedAmount: 10, inclusive: false }), { inclusive: false, basis: 'unit-price-differs', same: false })
  assert.equal(taxBasis({ unitPrice: '12', calculatedAmount: 12, inclusive: false }).same, true)
})
