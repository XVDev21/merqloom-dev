import 'server-only'

import { createHmac } from 'node:crypto'
import type { StoreRegion } from '@medusajs/types'
import type { OrderSummary } from './session'

export type CartLine = {
  id: string; product_handle: string; variant_id: string; variant_sku?: string | null; title: string; variant_title: string
  quantity: number; unit_price: number; total: number
}
export type Cart = {
  id: string; completed_at: string | null; items: CartLine[]
  customer?: { id:string } | null
  email?: string | null; shipping_address?: Partial<Address> | null
  item_subtotal: number; shipping_total: number; tax_total: number; total: number
  shipping_methods: { shipping_option_id: string }[]
  payment_collection?: { amount: number; currency_code: string; payment_sessions: { amount: number; currency_code: string; provider_id: string; status: string }[] }
}
export type Address = { first_name: string; last_name: string; address_1: string; city: string; postal_code: string; country_code: 'ph' }
type Order = {
  id?: string
  display_id: number; currency_code: string; item_subtotal: number; shipping_total: number; tax_total: number; total: number
  items: { title: string; variant_title: string; quantity: number; total: number }[]
}
export type BuyerAccess = {publishableKey:string; buyerToken:string}
export class StoreFailure extends Error {
  constructor(public status: number) { super('Store request failed') }
}

export async function native<T>(resource: string, body?: unknown, method = body === undefined ? 'GET' : 'POST',
  auth?: Partial<BuyerAccess> & {completionProof?:string}): Promise<T> {
  const url = new URL('/store/' + resource, process.env.MEDUSA_BACKEND_URL)
  const response = await fetch(url, {
    method, cache: 'no-store', signal: AbortSignal.timeout(20000),
    headers: {
      'x-publishable-api-key': auth?.publishableKey ?? process.env.MEDUSA_PUBLISHABLE_KEY ?? '', 'content-type': 'application/json',
      ...(auth?.completionProof && {'x-merqloom-checkout-proof':auth.completionProof}),
      ...(auth?.buyerToken && {authorization:`Bearer ${auth.buyerToken}`}),
    },
    ...(auth && {redirect:'error'}),
    ...(body !== undefined && { body: JSON.stringify(body) }),
  })
  if (!response.ok) throw new StoreFailure(response.status)
  return response.json() as Promise<T>
}

export async function createCart(access?: BuyerAccess, firstLine?: {variant_id:string;quantity:number}) {
  const { regions } = await native<{ regions: StoreRegion[] }>('regions', undefined, 'GET', access)
  const region = regions.find(r => r.currency_code === 'php' && r.countries?.some(c => c.iso_2 === 'ph'))
  if (!region) throw new Error('Philippine region unavailable')
  return (await native<{ cart: Cart }>('carts', { region_id: region.id, ...(firstLine && {items:[firstLine]}) }, 'POST', access)).cart
}
export async function getCart(id: string, access?: BuyerAccess) {
  return (await native<{ cart: Cart }>(`carts/${encodeURIComponent(id)}?fields=%2Bitems.total`, undefined, 'GET', access)).cart
}
export async function supplierAvailable(publishableKey: string, variantId: string, quantity: number) {
  const params = new URLSearchParams({variant_id:variantId,quantity:String(quantity)})
  const {available} = await native<{available:boolean}>(`supplier-proof/availability?${params}`, undefined, 'GET', {publishableKey})
  return available
}
export async function prepareCart(id: string, email: string, address: Address, access?: BuyerAccess) {
  let { cart } = await native<{ cart: Cart }>(`carts/${id}`, { email, shipping_address: address, billing_address: address }, 'POST', access)
  const { shipping_options } = await native<{ shipping_options: { id: string; name: string }[] }>(`shipping-options?cart_id=${encodeURIComponent(id)}`, undefined, 'GET', access)
  const option = shipping_options.find(item => item.name === (access ? 'Simulated supplier shipping' : 'Simulated shipping'))
  if (!option) throw new Error('Simulated shipping unavailable')
  if (!cart.shipping_methods?.some(item => item.shipping_option_id === option.id)) {
    ;({ cart } = await native<{ cart: Cart }>(`carts/${id}/shipping-methods`, { option_id: option.id }, 'POST', access))
  }
  const { payment_collection } = await native<{ payment_collection: { id: string } }>('payment-collections', { cart_id: id }, 'POST', access)
  await native(`payment-collections/${payment_collection.id}/payment-sessions`, { provider_id: 'pp_system_default' }, 'POST', access)
  return getCart(id, access)
}
async function directCompletion(id: string) {
  const key = process.env.MEDUSA_PUBLISHABLE_KEY
  const secret = process.env.MERQLOOM_CHECKOUT_SECRET
  if (!key || !secret || !/^[a-f0-9]{64}$/.test(secret)) throw new Error('Checkout signing is unavailable')
  const expiry = Math.floor(Date.now() / 1000) + 60
  const mac = createHmac('sha256', Buffer.from(secret, 'hex'))
    .update(`merqloom:store:complete:v1\n${id}\n${key}\n${expiry}`).digest('hex')
  return native<{type:'order'|'cart';order?:Order}>(`carts/${encodeURIComponent(id)}/complete`, {}, 'POST', {completionProof:`${expiry}.${mac}`})
}

export async function completeCart(id: string, access?: BuyerAccess): Promise<OrderSummary | null> {
  const result = access
    ? await native<{type:'order';order:Order}>(`supplier-proof/carts/${encodeURIComponent(id)}/complete`, {}, 'POST', access)
    : await directCompletion(id)
  if (result.type !== 'order' || !result.order || result.order.currency_code !== 'php') return null
  const order = result.order
  if (access && (!order.id || !/^order_[A-Za-z0-9]{1,100}$/.test(order.id))) throw new Error('Supplier receipt unavailable')
  return {
    displayId: order.display_id,
    items: order.items.map(item => ({ title: item.title, variant: item.variant_title, quantity: item.quantity, total: item.total })),
    itemSubtotal: order.item_subtotal, shippingTotal: order.shipping_total, taxTotal: order.tax_total, total: order.total,
    ...(access && {orderId:order.id}),
  }
}
export const money = (amount: number) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', currencyDisplay: 'code' }).format(amount)
