import 'server-only'

import { createHash, createHmac } from 'node:crypto'
import type { NextRequest, NextResponse } from 'next/server'
import { getCart, type Cart } from '../cart-native'
import {
  browserSession, browserSessionActive, disconnectSession, newToken, revokedBuyerKey, saveSession, sessionCookie, sessionCookieOptions, sessionRedis, takeExpiryNotice, validSessionToken, withSessionLock,
  type BuyerLink, type Session,
} from '../session'

export type VerifiedBuyer = { sub: string; email?: string; sid: string; createdAt: number }

const lifetime = 3600
const revokedKey = (sid: string) => revokedBuyerKey(hash(sid))
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export const buyerSubject = hash

// Private server-to-server settings. Any one missing leaves adoption off and the account as before.
function settings() {
  const { MERQLOOM_C1_CART_TRANSFER_PROOF: proof, MERQLOOM_C1_BINDING_SECRET: secret, MERQLOOM_C1_BINDING_ISSUER: issuer,
    MERQLOOM_C1_BINDING_STORE: store, MERQLOOM_C1_BINDING_CHANNEL: channel, MEDUSA_BACKEND_URL: backend } = process.env
  if (proof !== 'yes' || !secret || !/^[a-f0-9]{64}$/.test(secret) || !issuer || !store || !channel || !backend ||
    issuer !== `https://${process.env.AUTH0_DOMAIN?.trim()}/`) return null
  return { secret, issuer, store, channel, backend }
}
export const ownershipEnabled = () => Boolean(settings())

async function call(config: NonNullable<ReturnType<typeof settings>>, route: 'session' | 'transfer' | 'orders' | 'cart', claims: object,
  timeout = 20000) {
  const payload = 'v1.' + Buffer.from(JSON.stringify({ iss: config.issuer, aud: 'merqloom:buyer', store: config.store,
    channel: config.channel, nonce: newToken(), exp: Math.floor(Date.now() / 1000) + 45, ...claims })).toString('base64url')
  const mac = createHmac('sha256', Buffer.from(config.secret, 'hex')).update(payload).digest('hex')
  return fetch(new URL('/internal/buyer/' + route, config.backend), {
    method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeout),
    headers: { 'content-type': 'application/json', authorization: `Merqloom-Buyer ${payload}.${mac}` }, body: '{}',
  })
}

// The customer this verified subject is bound to right now, or null on any doubt.
async function resolve(config: NonNullable<ReturnType<typeof settings>>, buyer: VerifiedBuyer) {
  try {
    const response = await call(config, 'session', { sub: buyer.sub, purpose: 'resolve', session: newToken(), email: buyer.email })
    const body = response.ok ? await response.json() as { customerId?: unknown } : null
    return typeof body?.customerId === 'string' ? body.customerId : null
  } catch { return null }
}

export type OrderQuery = { purpose: 'orders'; offset: number } | { purpose: 'order'; order: string }

// The signed-in shopper's own orders. The backend finds the customer from the signed subject alone.
export async function shopperOrders(buyer: Pick<VerifiedBuyer, 'sub' | 'sid'>, query: OrderQuery):
  Promise<{ status: 'ok'; body: unknown } | { status: 'denied' | 'unavailable' | 'signed-out' }> {
  const config = settings()
  if (!config) return { status: 'denied' }
  try {
    if (await buyerRevoked(buyer.sid)) return { status: 'signed-out' }
    const response = await call(config, 'orders', { sub: buyer.sub, ...query })
    if (response.ok) return { status: 'ok', body: await response.json() }
    return { status: response.status === 404 ? 'denied' : 'unavailable' }
  } catch {
    return { status: 'unavailable' }
  }
}

function disconnect(session: Session) {
  delete session.cartId
  delete session.reviewed
  if (session.account) {
    delete session.account.adopted
    delete session.account.transfer
    delete session.account.retrieved
  }
  session.phase = 'open'
}

// Whether this session's cart belongs to the account, and if so whether this buyer may see it now.
// An owned cart that cannot be verified is disconnected from the browser. Nothing is deleted in the store.
export async function ownedCart(token: string, session: Session, buyer: VerifiedBuyer): Promise<{ cart: Cart } | 'refused' | null> {
  const link = session.account
  // F4: a retrieved pointer is checked by its own lookup, never by the guest or adopted path below.
  if (link?.retrieved) {
    const view = await savedCartView(token, session, buyer)
    return view?.kind === 'saved' ? { cart: view.cart } : 'refused'
  }
  if (!link || !session.cartId || !['open', 'ready'].includes(session.phase)) return null
  const cart = await getCart(session.cartId).catch(() => null)
  const owned = link.adopted || Boolean(link.customerId && cart?.customer?.id === link.customerId)
  if (!owned) return null
  const config = settings()
  const allowed = config && cart && link.subject === hash(buyer.sub) && !await buyerRevoked(buyer.sid) &&
    await resolve(config, buyer) === link.customerId && cart.customer?.id === link.customerId
  if (allowed && await browserSessionActive(token)) return { cart }
  disconnect(session)
  await saveSession(token, session)
  return 'refused'
}

// One signed attempt. A lost or unrecognised answer is left for the buyer's next sign-in.
async function adopt(config: NonNullable<ReturnType<typeof settings>>, token: string, session: Session, buyer: VerifiedBuyer) {
  const link = session.account!
  const customerId = await resolve(config, buyer)
  if (!customerId) return 'denied'
  link.customerId = customerId
  if (!session.cartId || session.supplierBuyerId || link.retrieved || !['open', 'ready'].includes(session.phase)) return 'linked'
  const cart = await getCart(session.cartId) as Awaited<ReturnType<typeof getCart>> & { region_id?: string }
  if (cart.completed_at || !cart.items?.length) return 'linked'
  if (link.transfer?.cartId !== session.cartId) link.transfer = { cartId: session.cartId, intent: newToken(), reference: newToken() }
  // Saved before the call, so a lost response can be repeated with the same intent.
  await saveSession(token, session)
  const response = await call(config, 'transfer', { sub: buyer.sub, purpose: 'transfer', session: link.transfer.reference,
    intent: link.transfer.intent, cart: cart.id, region: cart.region_id, currency: cart.currency_code })
  const body = await response.json().catch(() => null) as { state?: string; code?: string } | null
  if (response.status === 200 && body?.state === 'adopted') return 'adopted'
  if (response.status === 409 && body?.code === 'BUYER_CART_CONFLICT') return 'conflict'
  return 'denied'
}

async function stored(token: string | undefined) {
  const existing = await browserSession(token)
  return existing.expired ? undefined : existing.session
}
function publish(response: NextResponse, token: string) {
  response.cookies.set(sessionCookie, token, sessionCookieOptions())
}

// Runs after the SDK verified the login: link this browser session, adopt its guest cart, then rotate its token.
export async function buyerSignedIn(request: NextRequest, response: NextResponse, buyer: VerifiedBuyer) {
  const config = settings()
  if (!config || !buyer.sid || await buyerRevoked(buyer.sid)) return
  const old = request.cookies.get(sessionCookie)?.value
  const subject = hash(buyer.sub)
  const link = (previous?: BuyerLink): BuyerLink => ({ subject, expiresAt: buyer.createdAt + lifetime, signIn: hash(buyer.sid), state: 'linked',
    adopted: previous?.adopted, customerId: previous?.customerId, transfer: previous?.transfer, retrieved: previous?.retrieved })
  const rotate = async () => {
    const source = await stored(old)
    let session = source ?? { phase: 'open' } as Session
    const previous = session.account?.subject === subject ? session.account : undefined
    // Another buyer's uncertain order stays where it is. This buyer does not take it over.
    const leave = session.phase === 'completing' && !previous
    // Another buyer, or an expired sign-in, leaves nothing behind for this one.
    if (leave || (session.phase !== 'completing' && session.account &&
      (!previous || previous.expiresAt <= Date.now() / 1000))) session = { phase: 'open' }
    delete session.entry
    delete session.priorExpiry
    const next = link(session.account && previous)
    session.account = next
    const token = newToken()
    try {
      next.state = await adopt(config, old && !leave && await stored(old) ? old : token, session, buyer)
    } catch {
      next.state = 'denied'
    }
    if (next.state === 'adopted') next.adopted = true
    // F4: an account signing in where this browser holds no cart looks for the cart it saved on another device.
    if (next.state === 'linked' && !session.cartId && !session.supplierBuyerId && session.phase === 'open' && !next.retrieved) {
      await discoverSavedCart(config, session, buyer)
    }
    // A refused attempt must not keep an owned cart connected without a current check.
    if (await buyerRevoked(buyer.sid) || (old && source?.account && !await browserSessionActive(old))) return
    await saveSession(token, session)
    if (next.state !== 'adopted' && !next.retrieved) await ownedCart(token, session, buyer)
    if (old && source && (!leave || source.account)) await disconnectSession(old)
    if (await buyerRevoked(buyer.sid)) {
      await disconnectSession(token)
      return
    }
    publish(response, token)
    return next.state
  }
  const held = await stored(old)
  if (!old || !held) return rotate()
  const locked = await withSessionLock(old, rotate)
  if (!locked.busy) return locked.value
  // A request is in flight on the earlier session. Never leave it in another buyer's browser.
  if (held.account?.subject === subject || (!held.account && held.phase !== 'completing')) return
  const token = newToken()
  if (held.account) await disconnectSession(old)
  await saveSession(token, { phase: 'open', account: link() })
  publish(response, token)
}

// Logout revokes this sign-in and disconnects the browser's cart and receipt. Nothing is deleted in the store.
export async function buyerSignedOut(request: NextRequest, sid: string | undefined) {
  const token = request.cookies.get(sessionCookie)?.value
  if (!settings()) {
    // AUTH-02. The default account mode never ties the cart to the account, so the browser's cart is the signed-in shopper's:
    // an explicit sign-out disconnects it for this browser, and the next person here starts with nothing. The marker also
    // stops a late write from reconnecting it. Nothing is deleted in the store. Without a sign-in session (a guest following a
    // link to this route) the guest cart is kept. sid is '' for a current session whose ID token named none, or for no
    // readable session while the sign-in cookie is still sent (a cleanup signal only); undefined for neither. When the session
    // store fails, true still drops the cart cookie, but no marker guards a late write.
    if (sid === undefined || !validSessionToken(token)) return
    await disconnectSession(token).catch(() => {})
    return true
  }
  const session = await stored(token)
  if (sid) await buyerRevoke(sid)
  // A browser that never signed in keeps its guest cart, so a link to this route cannot discard it.
  if (!validSessionToken(token) || !session?.account) return
  await disconnectSession(token)
  return true
}

// The SDK session is a self-contained cookie, so ending it early needs a server-side record.
export async function buyerRevoke(sid: string) {
  await sessionRedis().set(revokedKey(sid), '1', 'EX', lifetime)
}

export async function buyerRevoked(sid: string) {
  return Boolean(await sessionRedis().exists(revokedKey(sid)))
}

export async function buyerAccountExpired(
  browser: Awaited<ReturnType<typeof browserSession>>,
  buyer?: Pick<VerifiedBuyer, 'sub' | 'sid'>,
) {
  const expiry = browser.expiredAccount
  if (!expiry) return false
  if (buyer?.sid && expiry.subject === buyerSubject(buyer.sub) &&
    (!expiry.signIn || expiry.signIn === hash(buyer.sid))) await buyerRevoke(buyer.sid)
  return takeExpiryNotice(expiry)
}

// A cancelled sign-in changes no cart. It only leaves a one-time view behind.
export async function buyerCancelled(request: NextRequest, response: NextResponse) {
  if (!settings()) return false
  let token = request.cookies.get(sessionCookie)?.value
  let session = await stored(token)
  if (!token || !session) {
    token = newToken()
    session = { phase: 'open' }
    publish(response, token)
  }
  session.entry = 'cancelled'
  await saveSession(token, session)
  return true
}

// ---- F4: the cart an account saved on another device ----

type CartAnswer = { state: 'found'; cart: string; region: string; currency: 'php' | 'usd'; channel: string } |
  { state: 'none' } | { state: 'unavailable' } | { state: 'revoked' }

// One signed, read-only lookup. Anything but a well-formed answer for this store's channel is unavailable.
async function lookupCart(config: NonNullable<ReturnType<typeof settings>>, buyer: VerifiedBuyer): Promise<CartAnswer> {
  try {
    const response = await call(config, 'cart', { sub: buyer.sub, purpose: 'cart', session: newToken() }, 2000)
    if (!response.ok) return { state: 'unavailable' }
    const body = await response.json() as Record<string, unknown> | null
    if (body?.state === 'none' || body?.state === 'revoked' || body?.state === 'unavailable') return { state: body.state }
    if (body?.state === 'found' && typeof body.cart === 'string' && /^cart_[A-Za-z0-9]{1,100}$/.test(body.cart) &&
      typeof body.region === 'string' && /^reg_[A-Za-z0-9]{1,100}$/.test(body.region) &&
      (body.currency === 'php' || body.currency === 'usd') && body.channel === config.channel) {
      return { state: 'found', cart: body.cart, region: body.region, currency: body.currency, channel: body.channel }
    }
  } catch {}
  return { state: 'unavailable' }
}

// Applies a lookup to a session that holds no cart. The pointer is marked owner-only; it is shown only after its check.
function applyLookup(session: Session, answer: CartAnswer) {
  const link = session.account!
  delete link.cartLookup
  if (answer.state === 'found') {
    session.cartId = answer.cart
    session.phase = 'open'
    link.retrieved = true
  } else if (answer.state !== 'revoked') link.cartLookup = answer.state
}

async function discoverSavedCart(config: NonNullable<ReturnType<typeof settings>>, session: Session, buyer: VerifiedBuyer) {
  if (!session.account?.customerId) return
  // Never a reason for sign-in itself to fail: an error leaves the account with a retry.
  applyLookup(session, await lookupCart(config, buyer).catch(() => ({ state: 'unavailable' as const })))
}

export type SavedCartView = { kind: 'saved'; cart: Cart } | { kind: 'none' } | { kind: 'unavailable' } | { kind: 'revoked' }
export const cartLookupPath = '/store/account/cart-lookup'
export const retrievedCart = (session: Session | undefined) => Boolean(session?.account?.retrieved)

// The account view of a saved cart. null: this browser is not in a retrieval state (no lookup, no native read), and the
// guest, adopted and conflict paths apply as before. A retrieved pointer is checked again on every call: one signed lookup,
// then the native cart must match it exactly. Any doubt disconnects the pointer (nothing is deleted in the store).
export async function savedCartView(token: string, session: Session, buyer: VerifiedBuyer): Promise<SavedCartView | null> {
  const config = settings()
  const link = session.account
  if (!config || !link || link.subject !== hash(buyer.sub)) return null
  if (!link.retrieved) return link.cartLookup && !session.cartId ? { kind: link.cartLookup } : null
  const drop = async (view: SavedCartView) => {
    disconnect(session)
    if (view.kind === 'none' || view.kind === 'unavailable') link.cartLookup = view.kind
    await saveSession(token, session)
    return view
  }
  if (await buyerRevoked(buyer.sid)) return drop({ kind: 'revoked' })
  if (!session.cartId || !['open', 'ready'].includes(session.phase)) return drop({ kind: 'unavailable' })
  const answer = await lookupCart(config, buyer)
  if (answer.state !== 'found') return drop({ kind: answer.state })
  if (answer.cart !== session.cartId) return drop({ kind: 'unavailable' })
  // Medusa's default store cart fields include region_id and sales_channel_id (Cart in cart-native.ts).
  const cart = await getCart(session.cartId).catch(() => null)
  if (!cart || cart.id !== answer.cart || !link.customerId || cart.customer?.id !== link.customerId || cart.completed_at ||
    cart.region_id !== answer.region || cart.currency_code !== answer.currency || cart.sales_channel_id !== answer.channel) {
    return drop({ kind: 'unavailable' })
  }
  if (await buyerRevoked(buyer.sid) || !await browserSessionActive(token)) return drop({ kind: 'revoked' })
  return { kind: 'saved', cart }
}

// The account page's retry: exactly one lookup for a signed-in buyer whose last lookup could not be confirmed. Nothing else.
export async function retrySavedCart(token: string, buyer: VerifiedBuyer) {
  const config = settings()
  if (!config || await buyerRevoked(buyer.sid)) return
  await withSessionLock(token, async () => {
    const current = await stored(token)
    const link = current?.account
    if (!current || !link || link.subject !== hash(buyer.sub) || link.retrieved || link.cartLookup !== 'unavailable' ||
      current.cartId || current.supplierBuyerId || current.phase !== 'open' || !link.customerId) return
    applyLookup(current, await lookupCart(config, buyer))
    await saveSession(token, current)
  })
}
