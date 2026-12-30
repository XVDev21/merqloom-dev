import { NextRequest } from 'next/server'
import { privateResponse, redirectForm, sameOrigin } from '../../form-security'
import { readCappedForm } from '../../body-limit'
import { readSession } from '../../session'
import { appOrigin, buyerAuth } from '../auth0'
import { buyerSubject, retrySavedCart } from '../ownership'

// F4: "Try again" on the account page. One lookup per press for the signed-in buyer, then back to the account page, whatever
// the answer. No fields are read and no reason goes in the address.
export async function POST(request: NextRequest) {
  const site = request.headers.get('sec-fetch-site')
  if (!sameOrigin(request) || request.headers.get('origin') !== appOrigin()?.origin || (site && site !== 'same-origin')) {
    return privateResponse(403, 'Forbidden')
  }
  // The shared storefront form cap applies; the form carries no fields and any it has are ignored.
  // An unreadable or missing form counts as an empty one.
  if (await readCappedForm(request).catch(() => undefined) === null) return privateResponse(413, 'Payload Too Large')
  try {
    const current = await readSession()
    const sdk = current.token ? await buyerAuth()?.getSession().catch(() => null) : null
    if (current.token && sdk && current.session?.account?.subject === buyerSubject(sdk.user.sub)) {
      await retrySavedCart(current.token, { sub: sdk.user.sub, email: sdk.user.email, sid: sdk.internal.sid, createdAt: sdk.internal.createdAt })
    }
  } catch {}
  return redirectForm(request, '/store/account/saved-cart')
}

const notAllowed = () => {
  const response = privateResponse(405, 'Method Not Allowed')
  response.headers.set('Allow', 'POST')
  return response
}
export { notAllowed as GET, notAllowed as PUT, notAllowed as PATCH, notAllowed as DELETE }
