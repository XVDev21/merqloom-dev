import 'server-only'

import { randomBytes } from 'node:crypto'
import { cookies } from 'next/headers'
import Redis from 'ioredis'

export type StoreCurrency = 'php' | 'usd'

export type OrderSummary = {
  currency: StoreCurrency
  displayId: number
  items: { title: string; variant: string; quantity: number; total: number }[]
  itemSubtotal: number
  shippingTotal: number
  taxTotal: number
  total: number
  orderId?: string
}
export type Session = {
  cartId?: string
  supplierBuyerId?: string
  phase: 'open' | 'ready' | 'completing' | 'complete'
  reviewed?: { currency: StoreCurrency; total: number }
  order?: Omit<OrderSummary, 'currency'> & { currency?: StoreCurrency }
  // Set once a verified buyer has used this browser session. Logout and expiry discard it.
  account?: BuyerLink
  // A one-time account view for the next visit, after the session it described is gone.
  entry?: 'cancelled' | 'expired'
  priorExpiry?: AccountExpiry
}

type AccountExpiry = { token: string; subject: string; signIn?: string }
type BrowserSession = { session?: Session; expired: boolean; detached?: boolean; expiredAccount?: AccountExpiry }
export type BuyerLink = {
  subject: string
  expiresAt: number
  signIn?: string
  // The outcome of the latest sign-in attempt. It decides the account view only.
  state: 'linked' | 'adopted' | 'conflict' | 'denied'
  // Set once the cart is known to belong to the account. It stays read-only whatever later attempts answer.
  adopted?: boolean
  // The native customer this subject resolved to, for checking who owns the cart.
  customerId?: string
  // Kept so that a later sign-in can repeat the same transfer intent after a lost response.
  transfer?: { cartId: string; intent: string; reference: string }
  // F4. The cart pointer was found for this account on another device. It is owner-only: never read as a guest cart, and
  // shown only after a signed lookup and a native check in the same request.
  retrieved?: true
  // F4. The latest lookup, when no saved cart is held: confirmed none, or not confirmable now (the account offers a retry).
  cartLookup?: 'none' | 'unavailable'
  // C1-EDIT-1. An owner edit whose outcome is not yet definitive. Saved before its call and kept until the backend answers
  // written or no-write; never replaced while it stands. lease and reference are server-generated and never leave the server.
  pendingEdit?: PendingEdit
  // C1-EDIT-1. The answer to this session's last edit action, shown once.
  editNotice?: EditNotice
}
export type PendingEdit = { lease: string; reference: string; cart: string; line: string; shown: number; quantity: number; revision: string }
export type EditOutcome = 'written' | 'no-write' | 'unknown'
export type EditCode = 'updated' | 'saved' | 'unchanged' | 'quantity' | 'stock' | 'stale' | 'unavailable' | 'cart' | 'busy' | 'unknown'
export type TotalsCode = 'refreshed' | 'pending' | 'busy' | 'unknown'
export type EditNotice =
  | { action: 'edit'; outcome: EditOutcome; code: EditCode }
  | { action: 'check'; outcome: 'written' | 'no-write' }
  | { action: 'totals'; code: TotalsCode }

export const sessionCookie = 'merqloom_session'
const ttl = 60 * 60 * 24 * 30
const globalRedis = globalThis as typeof globalThis & { merqloomRedis?: Redis }

export function sessionRedis() {
  if (!process.env.MERQLOOM_REDIS_URL) throw new Error('Session store is unavailable')
  if (!globalRedis.merqloomRedis) {
    const client = new Redis(process.env.MERQLOOM_REDIS_URL, { maxRetriesPerRequest: 1, connectTimeout: 5000 })
    client.on('error', () => {})
    globalRedis.merqloomRedis = client
  }
  return globalRedis.merqloomRedis
}
export const sessionKey = (token: string) => `merqloom:checkout:session:${token}`

const detachedKey = (token: string) => `${sessionKey(token)}:detached`
export const validSessionToken = (token: string | undefined): token is string => Boolean(token && /^[a-f0-9]{64}$/.test(token))

export async function disconnectSession(token: string) {
  // A separate marker survives writes from a request already completing the native order.
  await sessionRedis().set(detachedKey(token), '1', 'EX', ttl)
}

export const revokedBuyerKey = (signIn: string) => `merqloom:buyer:revoked:${signIn}`

export async function takeExpiryNotice(expiry: AccountExpiry) {
  return await sessionRedis().set(detachedKey(expiry.token) + ':seen', '1', 'EX', ttl, 'NX') === 'OK'
}

export async function browserSession(token: string | undefined): Promise<BrowserSession> {
  if (!validSessionToken(token)) return { expired: Boolean(token) }
  const [data, detached] = await sessionRedis().mget(sessionKey(token), detachedKey(token))
  if (detached) return {
    expired: true, detached: true,
    ...(detached.startsWith('{') && { expiredAccount: JSON.parse(detached) as AccountExpiry }),
  }
  if (!data) return { expired: true }
  const session = JSON.parse(data) as Session
  const account = session.account
  if (account && !(account.expiresAt > Date.now() / 1000)) {
    const expiry = { token, subject: account.subject, signIn: account.signIn }
    const redis = sessionRedis()
    const saved = await redis.set(detachedKey(token), JSON.stringify(expiry), 'EX', ttl, 'NX')
    if (account.signIn) await redis.set(revokedBuyerKey(account.signIn), '1', 'EX', 3600)
    return { expired: true, detached: true, ...(saved && { expiredAccount: expiry }) }
  }
  if (account?.signIn && await sessionRedis().exists(revokedBuyerKey(account.signIn))) {
    await disconnectSession(token)
    return { expired: true, detached: true }
  }
  return { session, expired: false, expiredAccount: session.priorExpiry }
}

export async function readSession() {
  const token = (await cookies()).get(sessionCookie)?.value
  const result = await browserSession(token)
  return { ...result, token: result.expired ? undefined : token }
}

export async function browserSessionActive(token: string) {
  return !(await browserSession(token)).expired
}

export const newToken = () => randomBytes(32).toString('hex')
export const sessionCookieOptions = () => ({
  httpOnly: true, sameSite: 'lax' as const, secure: process.env.MERQLOOM_LOOPBACK_HTTP !== 'true',
  path: '/', maxAge: ttl,
})

export async function createSession(account?: BuyerLink, priorExpiry?: AccountExpiry) {
  const token = newToken()
  const session: Session = { phase: 'open', ...(account && { account }), ...(priorExpiry && { priorExpiry }) }
  await saveSession(token, session)
  ;(await cookies()).set(sessionCookie, token, sessionCookieOptions())
  return { token, session }
}

export async function saveSession(token: string, session: Session) {
  await sessionRedis().eval(
    "redis.call('set', KEYS[1], ARGV[1], 'EX', ARGV[2]); redis.call('expire', KEYS[2], ARGV[2])",
    2, sessionKey(token), detachedKey(token), JSON.stringify(session), ttl,
  )
}

export async function clearSession(token?: string) {
  if (token) await sessionRedis().del(sessionKey(token))
  ;(await cookies()).delete(sessionCookie)
}

// A persisted phase and this per-session lock prevent cart edits while completion is uncertain.
export async function withSessionLock<T>(token: string, operation: () => Promise<T>) {
  const lock = `${sessionKey(token)}:lock`
  const owner = randomBytes(24).toString('hex')
  const redis = sessionRedis()
  const acquired = await redis.set(lock, owner, 'EX', 120, 'NX')
  if (!acquired) return { busy: true as const }
  try {
    return { busy: false as const, value: await operation() }
  } finally {
    await redis.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, lock, owner)
  }
}
