import 'server-only'
import { cookies } from 'next/headers'
import { newToken, sessionRedis } from '../../../store/session'

// DX-P-R1 · proof that this browser's application was received. The token is random and says nothing about the application;
// what it proves is kept on the server, for ten minutes, and can be used once. A query string alone never confirms.
export const receiptCookie = 'merqloom_supplier_receipt'
export const receiptSeconds = 600
const shape = /^[a-f0-9]{64}$/
const receiptKey = (token: string) => `merqloom:supplier:receipt:${token}`

export const receiptCookieOptions = () => ({
  httpOnly: true, sameSite: 'strict' as const, secure: process.env.MERQLOOM_LOOPBACK_HTTP !== 'true',
  path: '/start/supplier/apply', maxAge: receiptSeconds,
})

// Called only after the backend answered that it received the application. Null when the receipt could not be kept.
export async function issueReceipt() {
  try {
    const token = newToken()
    return await sessionRedis().set(receiptKey(token), '1', 'EX', receiptSeconds, 'NX') === 'OK' ? token : null
  } catch {
    return null
  }
}

// True once for a fresh receipt held by this browser. Missing, forged, expired, used or unreadable is false.
export async function confirmReceipt() {
  try {
    const token = (await cookies()).get(receiptCookie)?.value
    if (!token || !shape.test(token)) return false
    return await sessionRedis().getdel(receiptKey(token)) === '1'
  } catch {
    return false
  }
}
