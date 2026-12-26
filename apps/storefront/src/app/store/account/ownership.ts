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

async function call(config: NonNullable<ReturnType<typeof settings>>, route: 'session' | 'transfer' | 'orders', claims: object) {
  const payload = 'v1.' + Buffer.from(JSON.stringify({ iss: config.issuer, aud: 'merqloom:buyer', store: config.store,
    channel: config.channel, nonce: newToken(), exp: Math.floor(Date.now() / 1000) + 45, ...claims })).toString('base64url')
  const mac = createHmac('sha256', Buffer.from(config.secret, 'hex')).update(payload).digest('hex')
  return fetch(new URL('/internal/buyer/' + route, config.backend), {
    method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000),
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
  }
  session.phase = 'open'
}

// Whether this session's cart belongs to the account, and if so whether this buyer may see it now.
// An owned cart that cannot be verified is disconnected from the browser. Nothing is deleted in the store.
export async function ownedCart(token: string, session: Session, buyer: VerifiedBuyer): Promise<{ cart: Cart } | 'refused' | null> {
  const link = session.account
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
  if (!session.cartId || session.supplierBuyerId || !['open', 'ready'].includes(session.phase)) return 'linked'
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
    adopted: previous?.adopted, customerId: previous?.customerId, transfer: previous?.transfer })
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
    // A refused attempt must not keep an owned cart connected without a current check.
    if (await buyerRevoked(buyer.sid) || (old && source?.account && !await browserSessionActive(old))) return
    await saveSession(token, session)
    if (next.state !== 'adopted') await ownedCart(token, session, buyer)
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
