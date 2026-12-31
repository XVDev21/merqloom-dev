import { NextRequest } from 'next/server'
import { privateResponse, redirectForm, sameOrigin } from '../../../form-security'
import { readCappedForm } from '../../../body-limit'
import { readSession } from '../../../session'
import { appOrigin, buyerAuth } from '../../auth0'
import { buyerSubject, shopperProfile } from '../../ownership'
import { parseProfile } from '../../profile-fields'

// PROFILE: the shopper saves their own details. The address bar carries only the outcome and, for refused input, the names of
// the fields to re-enter. No typed value is kept in the session, a cookie or the address, or logged.
const account = '/store/account'
const fieldNames = ['firstName', 'lastName', 'phone', 'work', 'company', 'line1', 'line2', 'city', 'province', 'postal']

export async function POST(request: NextRequest) {
  const site = request.headers.get('sec-fetch-site')
  if (!sameOrigin(request) || request.headers.get('origin') !== appOrigin()?.origin || (site && site !== 'same-origin')) {
    return privateResponse(403, 'Forbidden')
  }
  const form = await readCappedForm(request).catch(() => undefined)
  if (form === null) return privateResponse(413, 'Payload Too Large')
  const back = (query: string) => redirectForm(request, query ? account + '?' + query : account)
  if (!form) return back('profile=invalid')
  try {
    // The current sign-in, and the browser session it was linked to. Anyone else is sent to the account page, which says why.
    const current = await readSession()
    const sdk = current.token ? await buyerAuth()?.getSession().catch(() => null) : null
    if (!sdk || current.session?.account?.subject !== buyerSubject(sdk.user.sub)) return back('')
    const parsed = parseProfile(form)
    if ('errors' in parsed) {
      const named = Object.keys(parsed.errors).filter(name => fieldNames.includes(name))
      return back(new URLSearchParams({ profile: 'invalid', ...(named.length && { fields: named.join() }) }).toString())
    }
    const answer = await shopperProfile({ sub: sdk.user.sub, sid: sdk.internal.sid }, { purpose: 'profile-update', profile: parsed })
    // Saved only for a stored profile; every other answer, including one this route does not know, is unavailable.
    return back('profile=' + (typeof answer === 'object' && answer !== null && 'profile' in answer ? 'saved' : 'unavailable'))
  } catch {
    return back('profile=unavailable')
  }
}

const notAllowed = () => {
  const response = privateResponse(405, 'Method Not Allowed')
  response.headers.set('Allow', 'POST')
  return response
}
export { notAllowed as GET, notAllowed as PUT, notAllowed as PATCH, notAllowed as DELETE }
