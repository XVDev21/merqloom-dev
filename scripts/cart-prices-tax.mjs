// B2-Q: the tax fixture for the cart-prices phase. The cart is in the PH region, and Medusa allows a country in one region only,
// so the fixture changes that one region's tax-inclusive flag in two passes, instead of creating a second region. Pure data;
// the live run applies each pass through the Admin API and reads unit_price back per pass.
export function taxPasses() {
  return [
    { region: 'ph', is_tax_inclusive: true, update: { is_tax_inclusive: true, automatic_taxes: true } },
    { region: 'ph', is_tax_inclusive: false, update: { is_tax_inclusive: false, automatic_taxes: true } },
  ]
}
