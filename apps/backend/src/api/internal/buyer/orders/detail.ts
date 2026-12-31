import { MathBN } from '@medusajs/framework/utils'

// B3 (Opus): the order detail contract for the bound buyer's own order (docs/product/MILESTONE-B-STANDARDS.md section 2).
// Native Medusa fields only, read through getOrderDetailWorkflow with the same customer and channel filters as the list.
// The list stays light (buyerOrderFields); only purpose 'order' reads these. Tracking is shown only when a fulfillment
// label carries it: no label means an empty list, and the page says "No tracking yet". Nothing is invented.
export const detailFields = [
  'item_subtotal', 'shipping_total',
  'items.id', 'items.title', 'items.variant_title', 'items.quantity', 'items.unit_price', 'items.total',
  'shipping_address.first_name', 'shipping_address.last_name', 'shipping_address.address_1', 'shipping_address.address_2',
  'shipping_address.city', 'shipping_address.province', 'shipping_address.postal_code', 'shipping_address.phone',
  'fulfillments.shipped_at', 'fulfillments.delivered_at', 'fulfillments.canceled_at',
  'fulfillments.labels.tracking_number', 'fulfillments.labels.tracking_url',
]

type Amount = unknown
type Raw = {
  item_subtotal?: Amount; shipping_total?: Amount
  items?: Array<{ id: string; title?: string | null; variant_title?: string | null; quantity?: Amount; unit_price?: Amount; total?: Amount }> | null
  shipping_address?: Record<string, string | null | undefined> | null
  fulfillments?: Array<{ shipped_at?: string | Date | null; delivered_at?: string | Date | null; canceled_at?: string | Date | null
    labels?: Array<{ tracking_number?: string | null; tracking_url?: string | null }> | null }> | null
}

const number = (value: Amount) => {
  if (value === null || value === undefined) return 0
  const converted = Number(MathBN.convert(value as never).toFixed())
  return Number.isFinite(converted) ? converted : 0
}
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null)
const iso = (value: string | Date | null | undefined) => (value ? new Date(value).toISOString() : null)
// Only an http(s) tracking link is passed on; anything else is dropped rather than rendered as a link.
const link = (value: unknown) => {
  const url = text(value)
  if (!url) return null
  try { return ['https:', 'http:'].includes(new URL(url).protocol) ? url : null } catch { return null }
}
const sorted = (dates: Array<string | null>) => dates.filter((date): date is string => Boolean(date)).sort()
const earliest = (dates: Array<string | null>) => sorted(dates)[0] ?? null
const latest = (dates: Array<string | null>) => sorted(dates).at(-1) ?? null

export function detailOf(raw: Raw) {
  const live = (raw.fulfillments ?? []).filter(fulfillment => !fulfillment.canceled_at)
  const address = raw.shipping_address
  const seen = new Set<string>()
  const tracking = live.flatMap(fulfillment => fulfillment.labels ?? []).flatMap(label => {
    const value = text(label.tracking_number)
    if (!value || seen.has(value)) return []
    seen.add(value)
    return [{ number: value, url: link(label.tracking_url) }]
  })
  return {
    item_subtotal: number(raw.item_subtotal),
    shipping_total: number(raw.shipping_total),
    items: (raw.items ?? []).map(item => ({
      id: item.id, title: text(item.title) ?? 'Item', variant_title: text(item.variant_title),
      quantity: number(item.quantity), unit_price: number(item.unit_price), total: number(item.total),
    })),
    shipping_address: address && text(address.address_1) ? {
      first_name: text(address.first_name), last_name: text(address.last_name), address_1: text(address.address_1)!,
      address_2: text(address.address_2), city: text(address.city), province: text(address.province),
      postal_code: text(address.postal_code), phone: text(address.phone),
    } : null,
    shipped_at: earliest(live.map(fulfillment => iso(fulfillment.shipped_at))),
    delivered_at: live.length && live.every(fulfillment => fulfillment.delivered_at)
      ? latest(live.map(fulfillment => iso(fulfillment.delivered_at))) : null,
    tracking,
  }
}
