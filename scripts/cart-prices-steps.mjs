// B2-Q: the database-side steps of the cart-prices phase. Pure: no network, no database. The live run applies these to the
// disposable stack. Admin requests are built here and sent by the live step, with the existing price id read first.

// The price id for one currency. A missing or ambiguous id stops the step: the reprice must update the existing price.
export function readPriceId(prices, currency) {
  const match = prices.filter(price => price.currency_code === currency)
  if (match.length === 0) throw new Error(`no price in ${currency}`)
  if (match.length > 1) throw new Error(`more than one price in ${currency}`)
  return match[0].id
}

// POST /admin/products/:id/variants/:variant_id body: the existing price updated to the new amount.
export function repriceBody(priceId, currency, amount) {
  if (!priceId) throw new Error('the reprice needs the existing price id')
  return { prices: [{ id: priceId, currency_code: currency, amount }] }
}

// A freshly added line: its unit_price comes from the add, so it is the basis to compare with calculated_amount.
export function freshLineCheck({ addedUnit, calculatedAmount, inclusive }) {
  const same = Number(addedUnit) === Number(calculatedAmount)
  return { inclusive, basis: same ? 'unit-price-equals-calculated' : 'unit-price-differs', same }
}

// An untouched old line keeps its old unit_price after a reprice (no force_refresh). The gate is expected to flag it: that is
// recorded as stale, and it is not a tax-basis failure.
export function untouchedLine({ unit, calculatedAmount }) {
  const stale = Number(unit) !== Number(calculatedAmount)
  return { stale, basisFailure: false }
}

// Cleanup is verified, not assumed: every id the phase created must be gone afterwards.
export function verifyCleanup(created, remaining) {
  const left = created.filter(id => remaining.includes(id))
  return { ok: left.length === 0, left }
}
