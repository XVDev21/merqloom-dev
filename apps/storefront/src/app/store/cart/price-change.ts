// B2: each cart line remembers the price it was added at, so a later change is shown and never silent
// (docs/product/MILESTONE-B-STANDARDS.md section 3). The order always uses the server's current price; these values only
// decide whether the buyer is shown "Price changed from X to Y". A forged value can only change that notice on the
// buyer's own cart, never what is charged.
export const addedKey = 'merqloom_added_price'
const currencyKey = 'merqloom_added_currency'

type Priced = { calculated_price?: { currency_code: string; calculated_amount: number } | null }
type Line = { id: string; unit_price?: number | string | null; metadata?: Record<string, unknown> | null }

// Line metadata for a new line: the calculated amount the buyer was shown, and its currency.
export function addedPrice(variant: Priced): Record<string, string> | undefined {
  const price = variant.calculated_price
  if (!price || !Number.isFinite(price.calculated_amount) || !/^[a-z]{3}$/.test(price.currency_code)) return undefined
  return { [addedKey]: String(price.calculated_amount), [currencyKey]: price.currency_code }
}

// The change on one line, or null when there is none or nothing reliable to compare (lines added before B2 included).
export function priceChange(line: Line, currency: string): { id: string; from: number; to: number } | null {
  const raw = line.metadata?.[addedKey]
  if (typeof raw !== 'string' || !/^\d+(\.\d+)?$/.test(raw) || line.metadata?.[currencyKey] !== currency) return null
  const from = Number(raw)
  const to = Number(line.unit_price)
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === to) return null
  return { id: line.id, from, to }
}

export function priceChanges(cart: { currency_code: string; items?: Line[] | null }) {
  return (cart.items ?? []).map(line => priceChange(line, cart.currency_code)).filter(change => change !== null)
}
