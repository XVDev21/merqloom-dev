import 'server-only'
import { cookies } from 'next/headers'
import { buyerAuth } from './auth0'
import { buyerRevoked, ownershipEnabled } from './ownership'
import { reviewPath, reviewSignInPath } from './return-path'

// SETTINGS: where account mode sends a shopper instead of checkout. A current, unrevoked sign-in goes to the read-only review
// of the signed-in cart; anyone else signs in first and returns there. Anything doubtful reads as signed out.
export async function accountReviewPath() {
  await cookies()
  const auth = buyerAuth()
  if (!auth) return reviewSignInPath
  try {
    const session = await auth.getSession()
    if (!session || (ownershipEnabled() && await buyerRevoked(session.internal.sid))) return reviewSignInPath
    return reviewPath
  } catch {
    return reviewSignInPath
  }
}
