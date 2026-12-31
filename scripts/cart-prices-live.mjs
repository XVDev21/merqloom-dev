// B2-Q (live plan, offline part): the dx-light cart-prices phase. Pure: the journey list, the database read-back and the tax-basis
// comparison. No network and no database here; the live run (not part of the offline set) drives the disposable stack.
// Base: feat/b2-o at 93dffe3. Journeys are independent: each one's assertions stand alone, so one failure does not hide another.

// Journey A waits for U's B2 notice UI. It is listed, but never counted as passed until that UI is on the base.
export const journeys = [
  { id: 'A', name: 'the cart shows "Price changed from X to Y" for the repriced line only', status: 'waits-for-U-ui' },
  { id: 'B', name: 'checkout refuses before confirmation: error=prices, nothing prepared or completed, session phase stays open', status: 'enabled' },
  { id: 'C', name: 'accept-prices reprices the changed line in the DB: unit_price and metadata read back', status: 'enabled' },
  { id: 'D', name: 'a stale confirmation (price moved again after render) writes nothing', status: 'enabled' },
]

// The evidence is the database, read back by these queries. The browser's answer is never the evidence for C and D.
export const readBack = {
  // The line's stored unit price and metadata, by line id.
  line: 'select id, unit_price, metadata from cart_line_item where id = $1',
  // The payment collection and order rows, to show checkout wrote nothing on a refused B.
  payments: 'select count(*)::int as count from payment_collection where cart_id = $1',
  orders: 'select count(*)::int as count from "order" where cart_id = $1',
}

// Reprice through the native Admin API, as a real price change would. The request shapes are set by the live run against
// Medusa 2.25.1; this plan records only which change is intended and which variant it is for.
export function repricePlan(variantId, newAmount, currency) {
  return { variantId, newAmount, currency, via: 'admin-api' }
}

// The tax basis, checked for both kinds of region: does line.unit_price match the variant's calculated amount in this region?
// `inclusive` is the region's tax setting. The stack's basis is recorded as observed, never assumed.
export function taxBasis({ unitPrice, calculatedAmount, inclusive }) {
  const same = Number(unitPrice) === Number(calculatedAmount)
  return { inclusive, basis: same ? 'unit-price-equals-calculated' : 'unit-price-differs', same }
}
