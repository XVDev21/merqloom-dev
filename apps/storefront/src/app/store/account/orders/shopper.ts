import 'server-only'
import { cookies } from 'next/headers'
import { buyerAuth } from '../auth0'

// The signed-in shopper an order request is made for, or null. Whether the sign-in was ended elsewhere is checked with the request.
export async function signedInShopper() {
  // Read the request first, so no page is ever built ahead of time with a signed-out answer.
  await cookies()
  const session = await buyerAuth()?.getSession().catch(() => null)
  return session ? { sub:session.user.sub, sid:session.internal.sid } : null
}

export const shopperSignIn = (path:string) => '/store/account/auth/login?' + new URLSearchParams({ returnTo:path })
