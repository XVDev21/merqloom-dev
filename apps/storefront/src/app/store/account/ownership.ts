import 'server-only'

import { createHash, createHmac } from 'node:crypto'
import type { NextRequest, NextResponse } from 'next/server'
import { getCart, type Cart } from '../cart-native'
import {
  browserSession, browserSessionActive, disconnectSession, newToken, revokedBuyerKey, saveSession, sessionCookie, sessionCookieOptions, sessionKey, sessionRedis, takeExpiryNotice, validSessionToken, withSessionLock,
  type BuyerLink, type EditCode, type EditNotice, type EditOutcome, type PendingEdit, type Session, type TotalsCode,
} from '../session'

import type { ShopperProfile } from './profile-fields'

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

async function call(config: NonNullable<ReturnType<typeof settings>>,
  route: 'session' | 'transfer' | 'orders' | 'profile' | 'saved' | 'addresses' | 'cart' | 'cart/edit' | 'cart/outcome' | 'cart/totals', claims: object,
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

export type ProfileQuery = { purpose: 'profile' } | { purpose: 'profile-update'; profile: ShopperProfile }

// The signed-in shopper's own details. The backend finds the customer from the signed subject alone; the values travel inside the signature.
// Contract: docs/verification/ACCOUNT-PROFILE.openapi.json. The backend answers every refusal, a refused value included, with the
// same 404, so there is no separate invalid answer here: anything but a stored profile is 'unavailable'.
export async function shopperProfile(buyer: Pick<VerifiedBuyer, 'sub' | 'sid'>, query: ProfileQuery):
  Promise<{ profile: ShopperProfile } | 'unavailable'> {
  const config = settings()
  if (!config) return 'unavailable'
  try {
    if (await buyerRevoked(buyer.sid)) return 'unavailable'
    // The action has already checked the values with parseProfile, and the backend checks them again against the same rules.
    // Only a type is imported from profile-fields, so this module gains no runtime import.
    const claims = query.purpose === 'profile' ? { purpose: 'profile' as const } : { purpose: 'profile-update' as const, profile: query.profile }
    const response = await call(config, 'profile', { sub: buyer.sub, ...claims })
    if (!response.ok) return 'unavailable'
    const body = await response.json() as { profile?: unknown }
    // Only an object can be a profile; any other answer is not read as a success.
    return body.profile && typeof body.profile === 'object' && !Array.isArray(body.profile) ? { profile: body.profile as ShopperProfile } : 'unavailable'
  } catch {
    return 'unavailable'
  }
}

// B1-U2: the signed call for the address book (store/account/addresses.ts). The subject comes from the verified buyer only;
// a revoked sign-in or a switched-off binding answers null before anything is sent.
export async function callBuyer(buyer: Pick<VerifiedBuyer, 'sub' | 'sid'>, route: 'addresses', claims: object): Promise<Response | null> {
  const config = settings()
  if (!config) return null
  if (await buyerRevoked(buyer.sid)) return null
  return call(config, route, { ...claims, sub: buyer.sub })
}

export type SavedQuery = { purpose: 'saved' } | { purpose: 'saved-merge'; handles: string[] } | { purpose: 'saved-remove'; handle: string }

// B1: the signed-in shopper's saved product handles, kept on the account (docs/product/MILESTONE-B-STANDARDS.md section 4).
// Identity is the signed subject alone. Anything but a clean list of handles is 'unavailable'.
export async function shopperSaved(buyer: Pick<VerifiedBuyer, 'sub' | 'sid'>, query: SavedQuery): Promise<{ saved: string[] } | 'unavailable'> {
  const config = settings()
  if (!config) return 'unavailable'
  try {
    if (await buyerRevoked(buyer.sid)) return 'unavailable'
    const response = await call(config, 'saved', { sub: buyer.sub, ...query })
    if (!response.ok) return 'unavailable'
    const body = await response.json() as { saved?: unknown }
    return Array.isArray(body.saved) && body.saved.every(item => typeof item === 'string' && /^[a-z0-9-]{1,128}$/.test(item))
      ? { saved: body.saved as string[] } : 'unavailable'
  } catch {
    return 'unavailable'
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
  const state = await ownedCartState(token, session, buyer)
  return state === 'unconfirmed' ? 'refused' : state
}

// ownedCart with C1-EDIT-1's unconfirmed: the backstop refused the native read because this cart's totals are unconfirmed. Only
// after every access check passed; the pointer and any pendingEdit stay, and no amount is shown.
export async function ownedCartState(token: string, session: Session, buyer: VerifiedBuyer):
  Promise<{ cart: Cart } | 'refused' | 'unconfirmed' | null> {
  const link = session.account
  // F4: a retrieved pointer is checked by its own lookup, never by the guest or adopted path below.
  if (link?.retrieved) {
    const view = await savedCartView(token, session, buyer)
    return view?.kind === 'saved' ? { cart: view.cart } : view?.kind === 'unconfirmed' ? 'unconfirmed' : 'refused'
  }
  if (!link || !session.cartId || !['open', 'ready'].includes(session.phase)) return null
  let unconfirmed = false
  const cart = await getCart(session.cartId).catch(error => { unconfirmed = totalsUnconfirmed(error); return null })
  const owned = link.adopted || Boolean(link.customerId && cart?.customer?.id === link.customerId)
  if (!owned) return null
  const config = settings()
  if (unconfirmed && config && link.subject === hash(buyer.sub) && link.signIn === hash(buyer.sid) && !await buyerRevoked(buyer.sid) &&
    await resolve(config, buyer) === link.customerId && await browserSessionActive(token)) return 'unconfirmed'
  const allowed = config && cart && link.subject === hash(buyer.sub) && !await buyerRevoked(buyer.sid) &&
    await resolve(config, buyer) === link.customerId && cart.customer?.id === link.customerId
  if (allowed && await browserSessionActive(token)) return { cart }
  disconnect(session)
  await saveSession(token, session)
  return 'refused'
}

// F4: sessions whose cart adopt() read as a possible empty guest cart during this sign-in.
const emptyGuestCarts = new WeakSet<Session>()

// F4: what a native read of a guest pointer shows. owned: any owner evidence (relation or id). lines: an ownerless open cart
// with lines. empty: an ownerless open empty cart. uncertain: anything else, the cart unreadable included.
export function pointerEvidence(cart: Cart | null, pointer: string): 'owned' | 'lines' | 'empty' | 'uncertain' {
  if (!cart || cart.id !== pointer || cart.completed_at !== null || !Array.isArray(cart.items)) return 'uncertain'
  const { customer, customer_id: customerId } = cart as Cart & { customer_id?: unknown }
  if ((customer != null && typeof customer.id === 'string') || typeof customerId === 'string') return 'owned'
  if (customer != null || customerId != null) return 'uncertain'
  return cart.items.length ? 'lines' : 'empty'
}

// F4 v1.1: a native read that may be an empty, ordinary guest cart. Medusa's default store fields omit the customer of a
// guest cart, so an absent or null customer only makes it a candidate: the signed lookup confirms it (guestCart).
function emptyGuestCandidate(cart: Cart | null, session: Session) {
  const link = session.account
  const owner = cart as (Cart & { customer_id?: unknown }) | null
  return Boolean(cart && link && cart.id === session.cartId && cart.completed_at === null && Array.isArray(cart.items) &&
    cart.items.length === 0 && cart.customer == null && owner!.customer_id == null && session.phase === 'open' &&
    !session.supplierBuyerId && !link.adopted && !link.transfer && !link.retrieved)
}

// One signed attempt. A lost or unrecognised answer is left for the buyer's next sign-in.
async function adopt(config: NonNullable<ReturnType<typeof settings>>, token: string, session: Session, buyer: VerifiedBuyer) {
  const link = session.account!
  const customerId = await resolve(config, buyer)
  if (!customerId) return 'denied'
  link.customerId = customerId
  if (!session.cartId || session.supplierBuyerId || link.retrieved || !['open', 'ready'].includes(session.phase)) return 'linked'
  const cart = await getCart(session.cartId) as Awaited<ReturnType<typeof getCart>> & { region_id?: string }
  // An answer without a line list is not understood: no transfer, no discovery, and the pointer stays as it is.
  if (!Array.isArray(cart.items)) return 'linked'
  // F4: only a candidate. The backend confirms it is empty and ownerless in its snapshot before anything replaces it.
  if (emptyGuestCandidate(cart, session)) emptyGuestCarts.add(session)
  if (cart.completed_at || !cart.items.length) return 'linked'
  if (link.transfer?.cartId !== session.cartId) link.transfer = { cartId: session.cartId, intent: newToken(), reference: newToken() }
  // Saved before the call, so a lost response can be repeated with the same intent.
  await saveSession(token, session)
  const response = await call(config, 'transfer', { sub: buyer.sub, purpose: 'transfer', session: link.transfer.reference,
    intent: link.transfer.intent, cart: cart.id, region: cart.region_id, currency: cart.currency_code })
  const body = await response.json().catch(() => null) as { state?: string; code?: string } | null
  if (response.status === 200 && body?.state === 'adopted') return 'adopted'
  if (response.status === 409 && body?.code === 'BUYER_CART_CONFLICT') return 'conflict'
  // F4-R1: the backend confirmed a registered account other than this buyer's owns the pointer. Nothing was written.
  if (response.status === 409 && body?.code === 'BUYER_CART_FOREIGN') return 'foreign'
  return 'denied'
}

// F4-R1: a refused sign-in keeps a pointer that shows an owner, or cannot be read, fenced (cartLookup) until a retry
// classifies it. An ownerless guest cart is left in ordinary use.
async function fenceRefused(session: Session) {
  const link = session.account
  if (!link || !session.cartId || session.supplierBuyerId || link.adopted || link.retrieved) return
  const evidence = pointerEvidence(await getCart(session.cartId).catch(() => null), session.cartId)
  if (evidence === 'owned' || evidence === 'uncertain') link.cartLookup = 'unavailable'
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
    let adoption: Awaited<ReturnType<typeof adopt>>
    try {
      adoption = await adopt(config, old && !leave && await stored(old) ? old : token, session, buyer)
    } catch {
      adoption = 'denied'
    }
    // F4-R1: another registered account owns the pointer. Only the local reference goes: nothing is written natively, the
    // sign-in stays, and nothing is looked up now. The account offers Try again without the pointer.
    const foreignOwned = adoption === 'foreign'
    if (foreignOwned) {
      disconnect(session)
      next.cartLookup = 'unavailable'
    }
    next.state = adoption === 'foreign' ? 'linked' : adoption
    if (next.state === 'denied') await fenceRefused(session)
    if (next.state === 'adopted') next.adopted = true
    // F4: an account signing in where this browser holds no cart looks for the cart it saved on another device.
    if (next.state === 'linked' && !foreignOwned && (!session.cartId || emptyGuestCarts.has(session)) && !session.supplierBuyerId &&
      session.phase === 'open' && !next.retrieved && !next.adopted) {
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
    // SETTINGS: a saved cart found for this sign-in is reported as 'retrieved' so the callback can show it. Only the answer
    // differs; the stored link stays 'linked'.
    return next.state === 'linked' && next.retrieved ? 'retrieved' as const : next.state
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
  const cleanup = async () => {
    const session = await stored(token)
    if (sid) await buyerRevoke(sid)
    // A browser that never signed in keeps its guest cart, so a link to this route cannot discard it.
    if (!validSessionToken(token) || !session?.account) return
    await disconnectSession(token)
    return true
  }
  // C1-EDIT-1 sign-out B: ordered with an owner edit of this session through its lock; the sign-in is read again after the lock
  // is taken. Contention, expiry or a store failure never skips the cleanup. An edit in flight then ends with an unknown outcome
  // in a session no browser can reach; the backend's lease records what happened.
  if (ownerEditEnabled() && validSessionToken(token)) {
    const locked = await withSessionLock(token, cleanup).catch(() => ({ busy: true as const }))
    if (!locked.busy) return locked.value
  }
  return cleanup()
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
  const token = request.cookies.get(sessionCookie)?.value
  const browser = await browserSession(token)
  // An ended session (signed out, rotated, revoked or expired) is never written, and no new session replaces this browser's
  // cookie: a newer session may hold it, and an expiry notice outranks this view.
  if (browser.detached) return true
  if (validSessionToken(token) && browser.session) {
    // Through the lock on a fresh read, so an action's newer change (a pending edit, the cart) is never overwritten. Held,
    // or ended meanwhile: nothing is written.
    await withSessionLock(token, async () => {
      const current = await stored(token)
      if (!current || current.entry === 'expired') return
      current.entry = 'cancelled'
      await saveSession(token, current)
    }).catch(() => {})
    return true
  }
  const fresh = newToken()
  await saveSession(fresh, { phase: 'open', entry: 'cancelled' })
  publish(response, fresh)
  return true
}

// ---- F4: the cart an account saved on another device ----

type CartAnswer = { state: 'found'; cart: string; region: string; currency: 'php' | 'usd'; channel: string; guest?: true } |
  { state: 'none'; guest?: true } | { state: 'unavailable' } | { state: 'revoked' }

// One signed, read-only lookup. Anything but a well-formed answer for this store's channel is unavailable.
// guestCart (v1.1): the empty guest cart this lookup may replace, from the locked server session only. Its found or none
// answer must then carry exactly guest: 'empty'; a guest marker anywhere else makes the answer unavailable.
async function lookupCart(config: NonNullable<ReturnType<typeof settings>>, buyer: VerifiedBuyer, guestCart?: string):
  Promise<CartAnswer> {
  try {
    const response = await call(config, 'cart', { sub: buyer.sub, purpose: 'cart', session: newToken(), ...(guestCart && { guestCart }) },
      2000)
    if (!response.ok) return { state: 'unavailable' }
    const body = await response.json() as Record<string, unknown> | null
    const marked = body?.guest === 'empty'
    if (body && 'guest' in body && (!marked || !guestCart || (body.state !== 'found' && body.state !== 'none'))) {
      return { state: 'unavailable' }
    }
    if (guestCart && !marked && (body?.state === 'found' || body?.state === 'none')) return { state: 'unavailable' }
    const guest = marked ? { guest: true as const } : {}
    if (body?.state === 'none') return { state: 'none', ...guest }
    if (body?.state === 'revoked' || body?.state === 'unavailable') return { state: body.state }
    if (body?.state === 'found' && typeof body.cart === 'string' && /^cart_[A-Za-z0-9]{1,100}$/.test(body.cart) &&
      body.cart !== guestCart && typeof body.region === 'string' && /^reg_[A-Za-z0-9]{1,100}$/.test(body.region) &&
      (body.currency === 'php' || body.currency === 'usd') && body.channel === config.channel) {
      return { state: 'found', cart: body.cart, region: body.region, currency: body.currency, channel: body.channel, ...guest }
    }
  } catch {}
  return { state: 'unavailable' }
}

// F4-R1: a retry's classification of a kept pointer. One signed, read-only lookup; only foreign or guest is an answer.
async function classifyPointer(config: NonNullable<ReturnType<typeof settings>>, buyer: VerifiedBuyer, pointer: string):
  Promise<'foreign' | 'guest' | 'revoked' | 'unavailable'> {
  try {
    const response = await call(config, 'cart', { sub: buyer.sub, purpose: 'cart', session: newToken(), pointer }, 2000)
    if (!response.ok) return 'unavailable'
    const body = await response.json() as Record<string, unknown> | null
    if (body?.state === 'revoked' && Object.keys(body).length === 1) return 'revoked'
    if (body?.state === 'pointer' && Object.keys(body).length === 2 && (body.owner === 'foreign' || body.owner === 'guest')) {
      return body.owner
    }
  } catch {}
  return 'unavailable'
}

// Ends this browser's current sign-in only, and only while this session still belongs to it: never another device's sign-in, a
// newer sign-in, or the Auth0 session. Every page then shows this browser as signed out (buyerRevoked), across reloads.
// token undefined: the session is being created by this very sign-in and is not saved yet.
async function revokeCurrent(token: string | undefined, session: Session, buyer: VerifiedBuyer) {
  const link = session.account
  if (!link || link.subject !== hash(buyer.sub) || link.signIn !== hash(buyer.sid)) return
  if (token && !await browserSessionActive(token)) return
  await buyerRevoke(buyer.sid)
}

// Applies a lookup to a session that holds no cart, or a candidate guest cart the lookup confirmed empty (left in the store as
// it is). Only a found answer replaces a pointer; none and unavailable keep it. The pointer is marked owner-only; it is shown
// only after its check. The backend's revoked ends the current sign-in and takes priority.
async function applyLookup(token: string | undefined, session: Session, answer: CartAnswer, buyer: VerifiedBuyer) {
  const link = session.account!
  delete link.cartLookup
  if (answer.state === 'found') {
    disconnect(session)
    session.cartId = answer.cart
    link.retrieved = true
    return
  }
  if (answer.state === 'revoked') {
    disconnect(session)
    await revokeCurrent(token, session, buyer)
  } else if (answer.state === 'unavailable') {
    // Not confirmable now. Any guest pointer stays; the account offers the retry.
    link.cartLookup = 'unavailable'
  } else if (!session.cartId) link.cartLookup = 'none'
}

async function discoverSavedCart(config: NonNullable<ReturnType<typeof settings>>, session: Session, buyer: VerifiedBuyer) {
  if (!session.account?.customerId) return
  const guestCart = session.cartId && emptyGuestCarts.has(session) ? session.cartId : undefined
  if (session.cartId && !guestCart) return
  // A failed lookup never fails sign-in itself: it leaves the account with a retry.
  await applyLookup(undefined, session, await lookupCart(config, buyer, guestCart), buyer)
}

export type SavedCartView = { kind: 'saved'; cart: Cart } | { kind: 'none' } | { kind: 'unavailable' } | { kind: 'revoked' } |
  { kind: 'unconfirmed' }
export const cartLookupPath = '/store/account/cart-lookup'
export const retrievedCart = (session: Session | undefined) => Boolean(session?.account?.retrieved)

// The account view of a saved cart. null: this browser is not in a retrieval state (no lookup, no native read), and the
// guest, adopted and conflict paths apply as before. A retrieved pointer is checked again on every call: one signed lookup,
// then the native cart must match it exactly. Any doubt disconnects the pointer (nothing is deleted in the store).
export async function savedCartView(token: string, session: Session, buyer: VerifiedBuyer): Promise<SavedCartView | null> {
  const config = settings()
  const link = session.account
  if (!config || !link || link.subject !== hash(buyer.sub)) return null
  if (!link.retrieved) {
    const shown = link.cartLookup === 'unavailable' || (link.cartLookup === 'none' && !session.cartId)
    return shown && link.signIn === hash(buyer.sid) ? { kind: link.cartLookup! } : null
  }
  const drop = async (view: SavedCartView) => {
    disconnect(session)
    if (view.kind === 'none' || view.kind === 'unavailable') link.cartLookup = view.kind
    await saveSession(token, session)
    return view
  }
  if (await buyerRevoked(buyer.sid)) return drop({ kind: 'revoked' })
  // Another sign-in of this account, or an inactive session: nothing is shown and nothing is looked up for it.
  if (link.signIn !== hash(buyer.sid) || !session.cartId || !['open', 'ready'].includes(session.phase) ||
    !await browserSessionActive(token)) return drop({ kind: 'unavailable' })
  const answer = await lookupCart(config, buyer)
  if (answer.state === 'revoked') {
    await revokeCurrent(token, session, buyer)
    return drop({ kind: 'revoked' })
  }
  if (answer.state !== 'found') return drop({ kind: answer.state })
  if (answer.cart !== session.cartId) return drop({ kind: 'unavailable' })
  // Medusa's default store cart fields include region_id and sales_channel_id (Cart in cart-native.ts).
  let unconfirmed = false
  const cart = await getCart(session.cartId).catch(error => { unconfirmed = totalsUnconfirmed(error); return null })
  // C1-EDIT-1: totals alone are no reason to let the pointer go. Access is checked again first.
  if (unconfirmed) {
    if (await buyerRevoked(buyer.sid) || !await browserSessionActive(token)) return drop({ kind: 'revoked' })
    return { kind: 'unconfirmed' }
  }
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
    if (!current || !link || link.subject !== hash(buyer.sub) || link.signIn !== hash(buyer.sid) || link.retrieved ||
      link.cartLookup !== 'unavailable' || current.supplierBuyerId || current.phase !== 'open' || !link.customerId) return
    // A guest pointer is checked again now, and never replaced unless it is still an empty guest candidate.
    if (current.cartId) {
      const cart = await getCart(current.cartId).catch(() => null)
      const evidence = pointerEvidence(cart, current.cartId)
      // Unreadable, malformed or completed: nothing changes, and the pointer stays guarded (getSessionCart, the actions).
      if (evidence === 'uncertain') return
      if (evidence !== 'empty' || !emptyGuestCandidate(cart, current)) {
        // F4-R1: only the backend's positive classification changes anything; a retry never transfers. foreign: the local
        // reference goes (no native write, the sign-in stays). guest: ordinary use again. Anything else: still fenced.
        const owner = await classifyPointer(config, buyer, current.cartId)
        if (owner === 'revoked') {
          await revokeCurrent(token, current, buyer)
          return
        }
        if (owner === 'unavailable') return
        if (owner === 'foreign') disconnect(current)
        else delete link.cartLookup
        await saveSession(token, current)
        return
      }
    }
    await applyLookup(token, current, await lookupCart(config, buyer, current.cartId), buyer)
    await saveSession(token, current)
  })
}

// ---- C1-EDIT-1: owner quantity edits of the saved cart (proof only) ----

export const ownerEditEnabled = () => Boolean(settings()) && process.env.MERQLOOM_C1_OWNER_EDIT_PROOF === 'yes'
export type { EditCode, EditNotice, EditOutcome, TotalsCode }
export type CartTotals = 'verified' | 'pending' | 'unknown'
export type EditLine = { id: string; title: string; variantTitle: string; sku: string | null; quantity: number }
export type PricedLine = EditLine & { total: number }
// While an edit is unresolved only this is said: this submission was refused by the session lock and sent nothing.
export type BusyNotice = { action: 'edit'; outcome: 'no-write'; code: 'busy' } | { action: 'totals'; code: 'busy' }
export type OwnerCartEditView =
  | { state: 'ready'; totals: 'verified'; revision: string; currency: 'php' | 'usd'; lines: PricedLine[]; subtotal: number;
      adopted: boolean; notice?: EditNotice }
  | { state: 'ready'; totals: 'pending'; revision: string; lines: EditLine[]; adopted: boolean; notice?: EditNotice }
  | { state: 'unknown'; lines: EditLine[]; notice?: BusyNotice }
  | { state: 'updating'; notice?: BusyNotice }
  | { state: 'read-failed'; pendingEdit: boolean; notice?: EditNotice }
  | { state: 'access' }

const totalsUnconfirmed = (error: unknown) =>
  (error as { status?: unknown; code?: unknown } | null)?.status === 409 &&
  (error as { code?: unknown }).code === 'CART_TOTALS_UNCONFIRMED'

type EditDetails = { totals: CartTotals; revision: string; lines: EditLine[] }
const revisionPattern = /^(0|[1-9][0-9]{0,17})$/
const linePattern = /^cali_[A-Za-z0-9]{1,100}$/

// The edit fields of a found answer. undefined: none sent (the backend is not editing). null: sent but not understood.
function editDetails(body: Record<string, unknown>): EditDetails | null | undefined {
  if (!('totals' in body) && !('revision' in body) && !('lines' in body)) return undefined
  const { totals, revision, lines } = body
  if ((totals !== 'verified' && totals !== 'pending' && totals !== 'unknown') || typeof revision !== 'string' ||
    !revisionPattern.test(revision) || !Array.isArray(lines) || lines.length > 100) return null
  const parsed: EditLine[] = []
  for (const line of lines as Record<string, unknown>[]) {
    if (!line || typeof line.id !== 'string' || !linePattern.test(line.id) || !Number.isSafeInteger(line.quantity) ||
      (line.quantity as number) < 1 || typeof line.title !== 'string' || typeof line.variantTitle !== 'string' ||
      (line.sku !== null && typeof line.sku !== 'string')) return null
    parsed.push({ id: line.id, quantity: line.quantity as number, title: line.title, variantTitle: line.variantTitle,
      sku: line.sku as string | null })
  }
  return { totals, revision, lines: parsed }
}

// One signed lookup for the edit view: the F4 answer plus its edit fields.
async function editLookup(config: NonNullable<ReturnType<typeof settings>>, buyer: VerifiedBuyer) {
  try {
    const response = await call(config, 'cart', { sub: buyer.sub, purpose: 'cart', session: newToken() }, 2000)
    if (!response.ok) return { state: 'unavailable' as const }
    const body = await response.json() as Record<string, unknown> | null
    if (body?.state === 'revoked') return { state: 'revoked' as const }
    if (body?.state === 'none') return { state: 'none' as const }
    if (body?.state !== 'found' || typeof body.cart !== 'string' || typeof body.region !== 'string' ||
      (body.currency !== 'php' && body.currency !== 'usd') || body.channel !== config.channel || 'guest' in body) {
      return { state: 'unavailable' as const }
    }
    return { state: 'found' as const, cart: body.cart, region: body.region, currency: body.currency as 'php' | 'usd',
      edit: editDetails(body) }
  } catch {
    return { state: 'unavailable' as const }
  }
}

// Session writes from a page render go through the lock and a fresh read, so a render never overwrites an action's pendingEdit.
async function changeSession(token: string, change: (session: Session) => boolean) {
  await withSessionLock(token, async () => {
    const current = await stored(token)
    if (current && change(current)) await saveSession(token, current)
  }).catch(() => {})
}

// C1-EDIT-1 R1. Each submission's answer belongs to that submission alone. It is kept server-side under a fresh opaque value
// that only its own redirect carries: bound to this browser session and the current sign-in, short-lived, and taken once.
// There is no session-wide notice or busy marker to fall back to, so another tab, a reload, a later sign-in or an invalid value
// never acquires another submission's answer.
const feedbackPattern = /^[a-f0-9]{64}$/
const feedbackSeconds = 120
const feedbackKey = (token: string, correlation: string) => `${sessionKey(token)}:feedback:${hash(correlation)}`
type Feedback = { subject: string; signIn: string; notice: EditNotice }
const busyAnswer = (notice: EditNotice) => notice.action !== 'check' && notice.code === 'busy'
const anyAnswer = () => true

async function leaveFeedback(token: string, buyer: VerifiedBuyer, notice: EditNotice | undefined): Promise<string | undefined> {
  if (!notice) return undefined
  const correlation = newToken()
  const feedback: Feedback = { subject: hash(buyer.sub), signIn: hash(buyer.sid), notice }
  const stored = await sessionRedis().set(feedbackKey(token, correlation), JSON.stringify(feedback), 'EX', feedbackSeconds, 'NX')
    .catch(() => null)
  return stored === 'OK' ? correlation : undefined
}

// The answer for the view about to be shown, only if that view shows it: looked at first, then taken once. A value that is not
// this submission's, or was left under another sign-in, is neither shown nor taken.
async function takeFeedback(token: string, link: BuyerLink, buyer: VerifiedBuyer, correlation: unknown,
  shows: (notice: EditNotice) => boolean): Promise<EditNotice | undefined> {
  if (typeof correlation !== 'string' || !feedbackPattern.test(correlation)) return undefined
  const key = feedbackKey(token, correlation)
  const raw = await sessionRedis().get(key).catch(() => null)
  let feedback: Feedback | null = null
  try { feedback = raw ? JSON.parse(raw) as Feedback : null } catch {}
  if (!feedback?.notice || typeof feedback.notice.action !== 'string' || feedback.subject !== hash(buyer.sub) ||
    feedback.signIn !== hash(buyer.sid) || link.subject !== feedback.subject || link.signIn !== feedback.signIn ||
    !shows(feedback.notice)) return undefined
  return await sessionRedis().getdel(key).catch(() => null) === raw ? feedback.notice : undefined
}

const quantities = (lines: { id: string; quantity: number }[]) =>
  JSON.stringify(lines.map(line => [line.id, Number(line.quantity)]).sort(([a], [b]) => String(a).localeCompare(String(b))))

// The account view of an owner cart under the transfer proof. null: not an owner cart, or the edit is off with nothing pending;
// the F4 and adopted paths then apply as before. Access loss wins before anything else; a failed read keeps the pointer and the
// pendingEdit; amounts only from a native read between two signed lookups that agree on a verified revision and quantities.
export async function ownerCartEditView(token: string, session: Session, buyer: VerifiedBuyer, correlation?: string):
  Promise<OwnerCartEditView | null> {
  const config = settings()
  const link = session.account
  if (!config || !link || link.subject !== hash(buyer.sub)) return null
  const pending = link.pendingEdit
  const owner = Boolean(session.cartId && (link.retrieved || link.adopted) && ['open', 'ready'].includes(session.phase) &&
    !session.supplierBuyerId)
  // Edit off with nothing pending: today's reads exactly. Otherwise access loss wins before anything else.
  if ((!owner || !ownerEditEnabled()) && !pending) return null
  if (link.signIn !== hash(buyer.sid) || await buyerRevoked(buyer.sid) || !await browserSessionActive(token)) return { state: 'access' }
  if (!ownerEditEnabled()) return { state: 'read-failed', pendingEdit: true }
  const target = pending?.cart ?? session.cartId!
  const first = await editLookup(config, buyer)
  if (first.state === 'revoked') {
    await revokeCurrent(token, session, buyer)
    await changeSession(token, current => { disconnect(current); return true })
    return { state: 'access' }
  }
  const answer = (shows: (notice: EditNotice) => boolean) => takeFeedback(token, link, buyer, correlation, shows)
  // While an edit is unresolved only a busy answer is shown: this submission was refused and sent nothing.
  const held = async () => { const notice = await answer(busyAnswer); return notice ? { notice: notice as BusyNotice } : {} }
  if (first.state === 'unavailable') {
    return { state: 'read-failed', pendingEdit: Boolean(pending), notice: await answer(pending ? busyAnswer : anyAnswer) }
  }
  if (first.state === 'none' || first.cart !== target) {
    // Definitive: this account's saved cart is not this pointer. The pointer goes (nothing is deleted in the store); a pending
    // edit stays until its own outcome is known.
    if (owner) await changeSession(token, current => {
      if (current.cartId !== session.cartId) return false
      disconnect(current)
      if (current.account) current.account.cartLookup = first.state === 'none' ? 'none' : 'unavailable'
      return true
    })
    return pending ? { state: 'unknown', lines: [], ...await held() } : null
  }
  if (first.edit === null) {
    return { state: 'read-failed', pendingEdit: Boolean(pending), notice: await answer(pending ? busyAnswer : anyAnswer) }
  }
  if (first.edit === undefined) return pending ? { state: 'read-failed', pendingEdit: true, notice: await answer(busyAnswer) } : null
  const { totals, revision, lines } = first.edit
  if (pending) return { state: 'unknown', lines, ...await held() }
  if (totals === 'unknown') return { state: 'updating', ...await held() }
  const adopted = Boolean(link.adopted)
  if (totals === 'pending') return { state: 'ready', totals, revision, lines, adopted, notice: await answer(anyAnswer) }
  const cart = await getCart(target).catch(() => null)
  if (!cart || cart.id !== target || cart.completed_at || !link.customerId || cart.customer?.id !== link.customerId ||
    cart.region_id !== first.region || cart.currency_code !== first.currency || cart.sales_channel_id !== config.channel ||
    !Array.isArray(cart.items) || quantities(cart.items) !== quantities(lines)) {
    return { state: 'read-failed', pendingEdit: false, notice: await answer(anyAnswer) }
  }
  const second = await editLookup(config, buyer)
  if (second.state === 'revoked') {
    await revokeCurrent(token, session, buyer)
    return { state: 'access' }
  }
  if (second.state !== 'found' || second.cart !== target || !second.edit || second.edit.totals !== 'verified' ||
    second.edit.revision !== revision || quantities(second.edit.lines) !== quantities(lines)) {
    return { state: 'read-failed', pendingEdit: false, notice: await answer(anyAnswer) }
  }
  if (await buyerRevoked(buyer.sid) || !await browserSessionActive(token)) return { state: 'access' }
  const notice = await answer(anyAnswer)
  return { state: 'ready', totals, revision, currency: first.currency, adopted, notice, subtotal: cart.item_subtotal,
    lines: cart.items.map(item => ({ id: item.id, title: item.title, variantTitle: item.variant_title, sku: item.variant_sku ?? null,
      quantity: item.quantity, total: item.total })) }
}

const editOutcomes: Record<EditOutcome, EditCode[]> = {
  written: ['updated', 'saved'], 'no-write': ['stock', 'stale', 'unavailable', 'cart', 'busy'], unknown: ['unknown'],
}

// The current owner session for an edit action, under its lock. null: nothing may be sent.
async function editSession(token: string, buyer: VerifiedBuyer) {
  const current = await stored(token)
  const link = current?.account
  if (!current || !link || link.subject !== hash(buyer.sub) || link.signIn !== hash(buyer.sid) || await buyerRevoked(buyer.sid) ||
    !await browserSessionActive(token)) return null
  return { current, link }
}

const ownerCart = (session: Session) => Boolean(session.cartId && (session.account?.retrieved || session.account?.adopted) &&
  ['open', 'ready'].includes(session.phase) && !session.supplierBuyerId)

export type EditFields = { line?: string; shown?: string; revision?: string; quantity?: string }

// Edit: one positive quantity for one line, never automatically repeated. The pendingEdit (server-generated lease and session
// reference) is saved before the call; a failed save sends nothing. Only a definitive answer clears it. Answers the opaque value
// for this submission's own answer, if it has one; a pending edit already held sends nothing and has none of its own.
export async function submitCartEdit(token: string, buyer: VerifiedBuyer, fields: EditFields): Promise<string | undefined> {
  const config = settings()
  if (!config || !ownerEditEnabled()) return
  let notice: EditNotice | undefined
  const locked = await withSessionLock(token, async () => {
    const owned = await editSession(token, buyer)
    if (!owned || owned.link.pendingEdit || !ownerCart(owned.current)) return
    const { current, link } = owned
    const shown = Number(fields.shown), quantity = Number(fields.quantity)
    if (!fields.line || !linePattern.test(fields.line) || !fields.revision || !revisionPattern.test(fields.revision) ||
      !/^[1-9][0-9]{0,5}$/.test(fields.shown ?? '')) return
    // Refused here, before any lease exists: nothing is sent.
    const refusal: EditCode | null = !/^[0-9]{1,4}$/.test(fields.quantity ?? '') || quantity < 1 || quantity > 999 ? 'quantity'
      : quantity === shown ? 'unchanged' : null
    if (refusal) {
      notice = { action: 'edit', outcome: 'no-write', code: refusal }
      return
    }
    const pending: PendingEdit = { lease: newToken(), reference: newToken(), cart: current.cartId!, line: fields.line, shown, quantity,
      revision: fields.revision }
    link.pendingEdit = pending
    await saveSession(token, current)
    if (await buyerRevoked(buyer.sid) || !await browserSessionActive(token)) return
    let answer: { outcome: EditOutcome; code: EditCode } | null = null
    try {
      const response = await call(config, 'cart/edit', { sub: buyer.sub, purpose: 'cart-edit', session: pending.reference,
        cart: pending.cart, line: pending.line, shown, quantity, revision: pending.revision, lease: pending.lease })
      const body = response.status === 200 ? await response.json() as Record<string, unknown> | null : null
      const outcome = body?.outcome as EditOutcome
      if (body && Object.hasOwn(editOutcomes, outcome) && editOutcomes[outcome].includes(body.code as EditCode)) {
        answer = { outcome, code: body.code as EditCode }
      }
    } catch {}
    if (answer && answer.outcome !== 'unknown') delete link.pendingEdit
    // An unknown outcome keeps the pending edit, and the unresolved view says so; it gets no answer of its own, so a reload
    // after it is resolved elsewhere cannot repeat it.
    if (answer && answer.outcome !== 'unknown') notice = { action: 'edit', ...answer }
    await saveSession(token, current)
  })
  // Another request of this session holds it (a second tab): nothing was sent, and nothing is said about the other edit.
  if (locked.busy) notice = { action: 'edit', outcome: 'no-write', code: 'busy' }
  return leaveFeedback(token, buyer, notice)
}

// Check again: the backend resolver makes this session's pending outcome definitive (cancelling a grant never used), or it
// stays unknown. Never repeats the edit.
export async function checkPendingEdit(token: string, buyer: VerifiedBuyer): Promise<string | undefined> {
  const config = settings()
  if (!config || !ownerEditEnabled()) return
  let notice: EditNotice | undefined
  await withSessionLock(token, async () => {
    const owned = await editSession(token, buyer)
    const pending = owned?.link.pendingEdit
    if (!owned || !pending) return
    let outcome: EditOutcome = 'unknown'
    try {
      const response = await call(config, 'cart/outcome', { sub: buyer.sub, purpose: 'cart-outcome', session: pending.reference,
        cart: pending.cart, lease: pending.lease })
      const body = response.status === 200 ? await response.json() as Record<string, unknown> | null : null
      if (body?.outcome === 'written' || body?.outcome === 'no-write') outcome = body.outcome
    } catch {}
    if (outcome === 'unknown') return
    delete owned.link.pendingEdit
    notice = { action: 'check', outcome }
    await saveSession(token, owned.current)
  })
  return leaveFeedback(token, buyer, notice)
}

// Update totals: the explicit native refresh, for recovery only. No quantity, no lease, no replay.
export async function refreshTotals(token: string, buyer: VerifiedBuyer, revision: string | undefined): Promise<string | undefined> {
  const config = settings()
  if (!config || !ownerEditEnabled() || !revision || !revisionPattern.test(revision)) return
  let notice: EditNotice | undefined
  const locked = await withSessionLock(token, async () => {
    const owned = await editSession(token, buyer)
    if (!owned || owned.link.pendingEdit || !ownerCart(owned.current)) return
    let code: TotalsCode = 'unknown'
    try {
      const response = await call(config, 'cart/totals', { sub: buyer.sub, purpose: 'cart-totals', session: newToken(),
        cart: owned.current.cartId, revision })
      const body = response.status === 200 ? await response.json() as Record<string, unknown> | null : null
      if (['refreshed', 'pending', 'busy', 'unknown'].includes(body?.totals as string)) code = body!.totals as TotalsCode
    } catch {}
    notice = { action: 'totals', code }
  })
  if (locked.busy) notice = { action: 'totals', code: 'busy' }
  return leaveFeedback(token, buyer, notice)
}
