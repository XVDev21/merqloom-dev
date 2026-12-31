// B2-Q: the tax fixture for the cart-prices phase. The cart is in the PH region, and Medusa allows a country in one region only,
// so the fixture changes that one region's tax-inclusive flag in two passes, instead of creating a second region. Pure data;
// the live run applies each pass through the Admin API and reads unit_price back per pass.
export function taxPasses() {
  return [
    { region: 'ph', is_tax_inclusive: true, update: { is_tax_inclusive: true, automatic_taxes: true } },
    { region: 'ph', is_tax_inclusive: false, update: { is_tax_inclusive: false, automatic_taxes: true } },
  ]
}

// The region's tax-inclusive flag is a price preference in Medusa 2.25.1 (pricing module model price-preference: attribute, value,
// is_tax_inclusive), with attribute 'region_id' and value the region id. The original is read from that row before the first pass.
// No row means the flag was never set: cleanup then soft-deletes the row the passes created.
export const preferenceQuery = "select id, is_tax_inclusive from price_preference where attribute = 'region_id' and value = $1 and deleted_at is null"

export function originalPreference(rows) {
  if (!rows || rows.length === 0) return { exists: false, is_tax_inclusive: null }
  if (rows.length > 1) return { ok: false, error: 'more than one tax preference for the region' }
  return { exists: true, id: rows[0].id, is_tax_inclusive: rows[0].is_tax_inclusive === true }
}

// Cleanup's verify: the current preference matches the original. A null original means no live row remains.
export function preferenceMatches(current, original) {
  if (!original || original.ok === false) return { ok: false, error: 'no original tax preference recorded' }
  if (!original.exists) return { ok: current.length === 0, error: current.length === 0 ? null : 'a tax preference remains where none was set' }
  if (current.length !== 1) return { ok: false, error: `expected one tax preference, found ${current.length}` }
  return { ok: current[0].is_tax_inclusive === original.is_tax_inclusive, error: current[0].is_tax_inclusive === original.is_tax_inclusive ? null : 'the tax flag differs from the original' }
}
