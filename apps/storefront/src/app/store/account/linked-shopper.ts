import 'server-only'

// B1-U2: the shopper whose sign-in this browser session was linked to, as the profile form requires.
import { readSession } from '../session'
import { buyerAuth } from './auth0'
import { buyerSubject } from './ownership'

export async function linkedShopper(): Promise<{ sub: string; sid: string } | 'signed-out' | 'unlinked'> {
  const current = await readSession()
  const sdk = await buyerAuth()?.getSession().catch(() => null)
  if (!sdk) return 'signed-out'
  if (!current.token || current.session?.account?.subject !== buyerSubject(sdk.user.sub)) return 'unlinked'
  return { sub: sdk.user.sub, sid: sdk.internal.sid }
}
