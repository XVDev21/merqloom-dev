import 'server-only'

import { createHmac } from 'node:crypto'
import type { StoreRegion } from '@medusajs/types'
import { isSimulationCheckout } from './checkout-mode'
import type { OrderSummary, StoreCurrency } from './session'

export type CartLine = {
  id: string; product_handle: string; variant_id: string; variant_sku?: string | null; title: string; variant_title: string
  quantity: number; unit_price: number; total: number
  // B2: native line metadata; carries the price the line was added at (cart/price-change.ts).
  metadata?: Record<string, unknown> | null
}
export type Cart = {
  id: string; currency_code: string; completed_at: string | null; items: CartLine[]
  customer?: { id:string } | null
  // Default store cart fields, read by F4's check of a retrieved cart (savedCartView).
  region_id?: string; sales_channel_id?: string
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
  // code: only the C1-EDIT-1 backstop's CART_TOTALS_UNCONFIRMED (a 409 for a cart whose totals are unconfirmed). Every other
  // failure carries none, as before.
  constructor(public status: number, public code?: 'CART_TOTALS_UNCONFIRMED') { super('Store request failed') }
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
  if (response.status === 409) {
    const body = await response.json().catch(() => null) as { code?: unknown } | null
    throw new StoreFailure(409, body?.code === 'CART_TOTALS_UNCONFIRMED' ? 'CART_TOTALS_UNCONFIRMED' : undefined)
  }
  if (!response.ok) throw new StoreFailure(response.status)
  return response.json() as Promise<T>
}

export async function createCart(access?: BuyerAccess, firstLine?: {variant_id:string;quantity:number;metadata?:Record<string,string>}) {
  const { regions } = await native<{ regions: StoreRegion[] }>('regions', undefined, 'GET', access)
  const region = selectPhilippineRegion(regions, checkoutCurrency(access))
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

export async function completeCart(id: string, currency: StoreCurrency, access?: BuyerAccess): Promise<OrderSummary | null> {
  const result = access
    ? await native<{type:'order';order:Order}>(`supplier-proof/carts/${encodeURIComponent(id)}/complete`, {}, 'POST', access)
    : await directCompletion(id)
  if (result.type === 'cart') return null
  const order = result.order
  if (!order || order.currency_code !== currency) throw new Error('Receipt currency could not be verified')
  if (access && (!order.id || !/^order_[A-Za-z0-9]{1,100}$/.test(order.id))) throw new Error('Supplier receipt unavailable')
  return {
    currency, displayId: order.display_id,
    items: order.items.map(item => ({ title: item.title, variant: item.variant_title, quantity: item.quantity, total: item.total })),
    itemSubtotal: order.item_subtotal, shippingTotal: order.shipping_total, taxTotal: order.tax_total, total: order.total,
    ...(access && {orderId:order.id}),
  }
}
// Disposable account-mode proof: the public flow ends at the signed-in cart, so checkout stays unavailable here.
function disposableAccountMode() {
  return process.env.MERQLOOM_CHECKOUT_MODE === 'account' && process.env.MERQLOOM_TEST_DISPOSABLE === 'yes'
}

// Direct commercial carts use native PH USD in the disposable simulation or account-mode proof. Supplier-proof purchases, demo and
// other profiles stay PHP, except in the disposable C6 journey proof (MERQLOOM_C6_JOURNEY_PROOF on this app), whose single Philippine
// region is USD: there the supplier path and the catalog follow it. The flag only chooses which existing region to select; the
// backend still checks the cart currency against its own region.
function c6JourneyProof() {
  return process.env.MERQLOOM_C6_JOURNEY_PROOF === 'yes' && process.env.MERQLOOM_TEST_DISPOSABLE === 'yes'
}

export function checkoutCurrency(access?: BuyerAccess): StoreCurrency {
  if (process.env.MERQLOOM_BOOTSTRAP_PROFILE !== 'commercial') return 'php'
  if (access) return c6JourneyProof() ? 'usd' : 'php'
  return isSimulationCheckout() || disposableAccountMode() || c6JourneyProof() ? 'usd' : 'php'
}

export function selectPhilippineRegion(regions: StoreRegion[], currency: StoreCurrency) {
  const matches = regions.filter(region => region.currency_code === currency && region.countries?.some(country => country.iso_2 === 'ph'))
  if (matches.length !== 1) throw new Error('Philippine region unavailable')
  return matches[0]
}

export function isStoreCurrency(value: unknown): value is StoreCurrency {
  return value === 'php' || value === 'usd'
}

export function money(amount: number, currency: StoreCurrency = 'php') {
  return new Intl.NumberFormat('en-PH', { style: 'currency', currency, currencyDisplay: 'code' }).format(amount)
}
