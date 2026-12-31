// B3 (Opus): the order detail contract the backend 'order' purpose answers with (internal/buyer/orders/detail.ts).
// readDetail checks the shape it receives and never invents a value: a missing or wrong field becomes null or an empty
// list, so the page shows "No tracking yet" or leaves the address out rather than a made-up one.
export type OrderDetailItem = { id: string; title: string; variant_title: string | null; quantity: number; unit_price: number; total: number }
export type OrderDetailAddress = {
  first_name: string | null; last_name: string | null; address_1: string; address_2: string | null
  city: string | null; province: string | null; postal_code: string | null; phone: string | null
}
export type OrderTracking = { number: string; url: string | null }
export type OrderDetail = {
  item_subtotal: number; shipping_total: number; created_at: string | null
  items: OrderDetailItem[]; shipping_address: OrderDetailAddress | null
  shipped_at: string | null; delivered_at: string | null; tracking: OrderTracking[]
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value : null)
const date = (value: unknown) => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null)
const https = (value: unknown) => {
  const url = str(value)
  if (!url) return null
  try { return ['https:', 'http:'].includes(new URL(url).protocol) ? url : null } catch { return null }
}

export function readDetail(order: unknown): OrderDetail {
  const raw = isRecord(order) ? order : {}
  const items = Array.isArray(raw.items) ? raw.items.filter(isRecord).flatMap(item => {
    const id = str(item.id)
    return id ? [{ id, title: str(item.title) ?? 'Item', variant_title: str(item.variant_title), quantity: num(item.quantity),
      unit_price: num(item.unit_price), total: num(item.total) }] : []
  }) : []
  const address = isRecord(raw.shipping_address) && str(raw.shipping_address.address_1) ? raw.shipping_address : null
  return {
    item_subtotal: num(raw.item_subtotal), shipping_total: num(raw.shipping_total), created_at: date(raw.created_at), items,
    shipping_address: address ? {
      first_name: str(address.first_name), last_name: str(address.last_name), address_1: str(address.address_1)!,
      address_2: str(address.address_2), city: str(address.city), province: str(address.province),
      postal_code: str(address.postal_code), phone: str(address.phone),
    } : null,
    shipped_at: date(raw.shipped_at), delivered_at: date(raw.delivered_at),
    tracking: Array.isArray(raw.tracking) ? raw.tracking.filter(isRecord).flatMap(entry => {
      const number = str(entry.number)
      return number ? [{ number, url: https(entry.url) }] : []
    }) : [],
  }
}
