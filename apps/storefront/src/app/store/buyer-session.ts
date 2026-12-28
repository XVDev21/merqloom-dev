import 'server-only'

import { randomBytes } from 'node:crypto'
import { cookies } from 'next/headers'
import { getCart, native, StoreFailure, type BuyerAccess, type Cart } from './cart-native'
import { sessionRedis, type Session } from './session'
import { supplierProofKey } from './supplier-config'

const name = 'merqloom_buyer'
const ttl = 30 * 60
const namespace = 'merqloom:buyer:session:'
type Customer = { id: string; email: string }

async function verifiedBuyer(publishableKey: string, buyerToken: string) {
  try {
    const {customer} = await native<{customer:Customer}>('customers/me?fields=id,email', undefined, 'GET', {publishableKey,buyerToken})
    if (!customer?.id || !customer.email) return null
    return {customer, access:{publishableKey,buyerToken}}
  } catch (error) {
    if (error instanceof StoreFailure && [401,403,404].includes(error.status)) return null
    throw error
  }
}

export async function readBuyer() {
  const publishableKey = supplierProofKey()
  if (!publishableKey) return null
  const id = (await cookies()).get(name)?.value
  if (!id || !/^[a-f0-9]{64}$/.test(id)) return null
  const token = await sessionRedis().get(namespace + id)
  return token ? verifiedBuyer(publishableKey, token) : null
}

export async function signInBuyer(email: string, password: string) {
  const publishableKey = supplierProofKey()
  if (!publishableKey) return false
  const response = await fetch(new URL('/auth/customer/emailpass', process.env.MEDUSA_BACKEND_URL), {
    method:'POST', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(10000),
    headers:{'content-type':'application/json'}, body:JSON.stringify({email,password}),
  })
  if ([400,401,403].includes(response.status)) return false
  if (!response.ok) throw new Error('Sign-in unavailable')
  const {token} = await response.json() as {token?:string}
  if (!token || !await verifiedBuyer(publishableKey, token)) return false

  const jar = await cookies()
  const old = jar.get(name)?.value
  const id = randomBytes(32).toString('hex')
  await sessionRedis().set(namespace + id, token, 'EX', ttl)
  if (old && /^[a-f0-9]{64}$/.test(old)) await sessionRedis().del(namespace + old)
  jar.set(name, id, {httpOnly:true, sameSite:'lax', secure:process.env.MERQLOOM_LOOPBACK_HTTP !== 'true', path:'/store', maxAge:ttl})
  return true
}

export function signInPath(next: string) {
  return `/store/account/sign-in?${new URLSearchParams({next})}`
}

export function buyerReturn(value: unknown) {
  if (typeof value !== 'string') return '/store'
  if (/^\/store(?:\/[a-z0-9-]{1,128}(?:\?variant=variant_[A-Za-z0-9]{1,100})?)?$/.test(value)) return value
  if (/^\/store\/account\/orders\/order_[A-Za-z0-9]{1,100}$/.test(value)) return value
  return '/store'
}

export async function buyerForCart(session: Session) {
  if (!session.supplierBuyerId) return undefined
  const buyer = await readBuyer()
  if (buyer?.customer.id !== session.supplierBuyerId) throw new StoreFailure(401)
  return buyer
}

export function checkCartOwner(cart: Cart, buyerId: string | undefined) {
  if (buyerId && cart.customer?.id !== buyerId) throw new StoreFailure(404)
  return cart
}

// F4: a guest pointer this browser kept while its saved-cart lookup could not be confirmed (cartLookup set).
export const unconfirmedPointer = (session: Session) => Boolean(session.cartId && session.account?.cartLookup && !session.supplierBuyerId)

// F4: the only native read an unconfirmed pointer may show or change: that exact cart, explicitly open, with a real line
// list and no owner evidence at all (the 'lines' and 'empty' outcomes of pointerEvidence in account/ownership.ts).
export function unconfirmedGuestCart(cart: Cart, pointer: string) {
  const { customer, customer_id: customerId } = cart as Cart & { customer_id?: unknown }
  return cart.id === pointer && cart.completed_at === null && Array.isArray(cart.items) && customer == null && customerId == null
}

export async function getSessionCart(session: Session, access?: BuyerAccess) {
  if (!session.cartId) throw new StoreFailure(404)
  // A cart owned by a buyer account is published only by the account page, after a current check.
  // F4: a cart found for the account on another device is never read here, whoever owns it natively now.
  if (session.account?.adopted || session.account?.retrieved) throw new StoreFailure(403)
  const cart = checkCartOwner(await getCart(session.cartId, access), session.supplierBuyerId)
  if (session.account?.customerId && cart.customer?.id === session.account.customerId) throw new StoreFailure(403)
  // F4: a guest pointer kept while a saved-cart lookup is unconfirmed is shown or changed only as that same open guest cart.
  if (unconfirmedPointer(session) && !unconfirmedGuestCart(cart, session.cartId)) throw new StoreFailure(403)
  return cart
}
