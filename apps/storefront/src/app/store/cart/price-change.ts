// B2: a price change on a cart line is shown and confirmed, never silent (docs/product/MILESTONE-B-STANDARDS.md section 3).
// Each line remembers the price the buyer agreed to (metadata, set when the line is added or a change is confirmed).
// Medusa 2.25.1 keeps a line's unit_price until the line itself changes: a repeat add or a quantity update reprices it to the
// current calculated price (get-line-item-actions, prepareLineItemUpdateStep), while a catalog change on an untouched line
// leaves it stale. So the comparison is with the variant's current calculated price, read from the store API on each view.
// The order is always charged the line's stored unit_price, so a change is confirmed (the line is repriced) before checkout.
// A forged metadata value can only change this notice on the buyer's own cart, never what is charged.
export const addedKey = 'merqloom_added_price'
export const currencyKey = 'merqloom_added_currency'

type Priced = { id?: string; calculated_price?: { currency_code: string; calculated_amount: number } | null }
type Line = {
  id: string; variant_id?: string | null; product_handle?: string | null; quantity?: number
  unit_price?: number | string | null; metadata?: Record<string, unknown> | null
}
type PricedCart = { currency_code: string; items?: Line[] | null }
export type PriceChange = { id: string; from: number; to: number }
// The current calculated price of each variant on the cart, in the cart's currency, by variant id.
export type CurrentPrices = Record<string, number>

const amount = (value: unknown) => {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : typeof value === 'number' ? value : Number.NaN
  return Number.isFinite(number) && number >= 0 ? number : null
}

// Line metadata recording the price the buyer agreed to, in the given currency. String() of a very small amount can be in
// exponent form (1e-7); amount() reads that form back, so no value is silently ignored.
function agreed(value: number, currency: string): Record<string, string> | undefined {
  if (amount(value) === null || !/^[a-z]{3}$/.test(currency)) return undefined
  return { [addedKey]: String(value), [currencyKey]: currency }
}

// Line metadata for a new line: the calculated amount the buyer was shown, and its currency.
export function addedPrice(variant: Priced): Record<string, string> | undefined {
  const price = variant.calculated_price
  return price ? agreed(price.calculated_amount, price.currency_code) : undefined
}

// The change on one line, or null when there is none. The agreed price is the recorded one in the cart's currency, or the
// line's own unit price for a line without a record (added before B2). The new price is the variant's current price, or the
// line's unit price when the current price can't be read. A line also counts as changed when its stored unit price (what
// would be charged) differs from the current price, even if the agreed price matches.
export function priceChange(line: Line, currency: string, current?: number | null): PriceChange | null {
  const unit = amount(line.unit_price)
  if (unit === null) return null
  const recorded = line.metadata?.[currencyKey] === currency ? amount(line.metadata?.[addedKey]) : null
  const from = recorded ?? unit
  const to = amount(current) ?? unit
  if (from === to && unit === to) return null
  return { id: line.id, from: from !== to ? from : unit, to }
}

export function priceChanges(cart: PricedCart, current: CurrentPrices = {}): PriceChange[] {
  return (cart.items ?? []).map(line => priceChange(line, cart.currency_code, line.variant_id ? current[line.variant_id] : undefined))
    .filter(change => change !== null)
}

// Reads the current price of every variant on the cart through the store's product lookup (one call per product).
// complete is false when a product can't be read or a line's variant is missing from it: checkout and confirmation then fail
// closed (never assume "unchanged"). So is a variant with no price in the cart's currency: its current price is unknown.
export async function readCurrentPrices(cart: PricedCart, lookup: (handle: string) => Promise<{ variants?: Priced[] | null } | null | undefined>) {
  const lines = cart.items ?? []
  const handles = [...new Set(lines.map(line => line.product_handle).filter((handle): handle is string => Boolean(handle)))]
  const products = await Promise.all(handles.map(handle => lookup(handle).catch(() => undefined)))
  const variants = products.flatMap(product => product?.variants ?? [])
  const prices: CurrentPrices = {}
  for (const variant of variants) {
    const price = variant.calculated_price
    if (variant.id && price?.currency_code === cart.currency_code && amount(price.calculated_amount) !== null) prices[variant.id] = price.calculated_amount
  }
  const complete = products.every(Boolean) && lines.every(line => Boolean(line.product_handle && line.variant_id) && Object.hasOwn(prices, line.variant_id!))
  return { prices, complete }
}

// For showing the cart: the prices that could be read (a line without one compares with itself, for display only).
export async function currentPrices(cart: PricedCart, lookup: Parameters<typeof readCurrentPrices>[1]) {
  return (await readCurrentPrices(cart, lookup)).prices
}

// For checkout and confirmation: where to send the buyer, or null when every line is at its agreed, current price.
export async function priceGate(cart: PricedCart, lookup: Parameters<typeof readCurrentPrices>[1]) {
  const { prices, complete } = await readCurrentPrices(cart, lookup)
  if (!complete) return '/store/cart?error=unavailable'
  return priceChanges(cart, prices).length ? '/store/cart?error=prices' : null
}

// The prices the buyer was shown, sent back with "Review changes and continue": the confirmation applies only if nothing
// changed again in between.
export function pricesToken(changes: PriceChange[]) {
  return changes.map(change => `${change.id}=${change.to}`).sort().join(';')
}

// The metadata a confirmed line is updated with: everything it had, plus the newly agreed price.
export function confirmedMetadata(line: Line, to: number, currency: string) {
  return { ...(line.metadata ?? {}), ...agreed(to, currency) }
}

// Where a confirmation returns: one of the cart's forward destinations, or the cart.
const destinations: Record<string, string> = {
  '/store/cart': '/store/cart?notice=prices',
  '/store/cart/review': '/store/cart/review?notice=prices',
  '/store/checkout': '/store/checkout',
  '/store/account/auth/login?returnTo=%2Fstore%2Fcart%2Freview': '/store/account/auth/login?returnTo=%2Fstore%2Fcart%2Freview',
}
export function confirmedPath(next: unknown) {
  const key = String(next ?? '')
  return Object.hasOwn(destinations, key) ? destinations[key] : destinations['/store/cart']
}
