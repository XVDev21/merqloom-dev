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
}
export type BuyerLink = {
  subject: string
  expiresAt: number
  // The outcome of the latest sign-in attempt. It decides the account view only.
  state: 'linked' | 'adopted' | 'conflict' | 'denied'
  // Set once the cart is known to belong to the account. It stays read-only whatever later attempts answer.
  adopted?: boolean
  // The native customer this subject resolved to, for checking who owns the cart.
  customerId?: string
  // Kept so that a later sign-in can repeat the same transfer intent after a lost response.
  transfer?: { cartId: string; intent: string; reference: string }
}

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

export async function readSession() {
  const token = (await cookies()).get(sessionCookie)?.value
  if (!token) return { token: undefined, session: undefined, expired: false }
  if (!/^[a-f0-9]{64}$/.test(token)) return { token: undefined, session: undefined, expired: true }
  const data = await sessionRedis().get(sessionKey(token))
  return { token, session: data ? await current(token, JSON.parse(data) as Session) : undefined, expired: !data }
}

// An expired buyer sign-in takes its cart and receipt with it. An uncertain order stays recoverable.
async function current(token: string, session: Session): Promise<Session> {
  if (!session.account || session.account.expiresAt > Date.now() / 1000 || session.phase === 'completing') return session
  const emptied: Session = { phase: 'open', entry: 'expired' }
  await saveSession(token, emptied)
  return emptied
}

export const newToken = () => randomBytes(32).toString('hex')
export const sessionCookieOptions = () => ({
  httpOnly: true, sameSite: 'lax' as const, secure: process.env.MERQLOOM_LOOPBACK_HTTP !== 'true',
  path: '/', maxAge: ttl,
})

export async function createSession(account?: BuyerLink) {
  const token = newToken()
  const session: Session = { phase: 'open', ...(account && { account }) }
  await saveSession(token, session)
  ;(await cookies()).set(sessionCookie, token, sessionCookieOptions())
  return { token, session }
}

export async function saveSession(token: string, session: Session) {
  await sessionRedis().set(sessionKey(token), JSON.stringify(session), 'EX', ttl)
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
