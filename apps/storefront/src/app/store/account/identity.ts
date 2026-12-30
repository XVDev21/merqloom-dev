import 'server-only'
import { cookies } from 'next/headers'
import { buyerAuth } from './auth0'
import { buyerRevoked, ownershipEnabled } from './ownership'

// Who the store header may name. Anything doubtful reads as signed out.
export async function shopperEmail() {
  // Read the request first, so no page is ever built ahead of time with a signed-out header.
  await cookies()
  const auth = buyerAuth()
  if (!auth) return null
  try {
    const session = await auth.getSession()
    if (!session || (ownershipEnabled() && await buyerRevoked(session.internal.sid))) return null
    // A sign-in that shared no email is still a sign-in: '' reads as signed in to the header and as no email elsewhere.
    return session.user.email ?? ''
  } catch {
    return null
  }
}
