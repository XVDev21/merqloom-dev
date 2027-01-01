// Milestone B section 3: which cart lines can't be bought now, by the same facts checkout checks
// (checkout/action/route.ts, available), plus a price in the cart's currency. A read that fails says nothing.
type Variant = { id?: string; manage_inventory?: boolean | null; inventory_quantity?: number | null; calculated_price?: { currency_code: string } | null }
type Product = { variants?: Variant[] | null }
type Line = { id: string; variant_id?: string | null; product_handle?: string | null; quantity: number }
// 'short' still sells, just not this many: the buyer can lower the quantity.
export type LineStock = 'unavailable' | 'short'

export async function lineStock<P extends Product>(line: Line, currency: string, lookup: (handle: string) => Promise<P | null | undefined>,
  sold: (product: P) => boolean, supplier?: (variantId: string, quantity: number) => Promise<boolean>): Promise<LineStock | undefined> {
  if (!line.product_handle || !line.variant_id) return undefined
  try {
    const product = await lookup(line.product_handle)
    const variant = product?.variants?.find(item => item.id === line.variant_id)
    if (!product || !variant || !sold(product) || !variant.manage_inventory || typeof variant.inventory_quantity !== 'number' ||
      variant.inventory_quantity <= 0 || variant.calculated_price?.currency_code !== currency) return 'unavailable'
    if (variant.inventory_quantity < line.quantity || (supplier && !await supplier(line.variant_id, line.quantity))) return 'short'
  } catch { return undefined }
  return undefined
}
