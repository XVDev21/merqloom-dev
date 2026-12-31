import { NextRequest } from 'next/server'
import { PRIVATE_CACHE, privateResponse, sameOrigin } from '../../form-security'
import { readSession } from '../../session'
import { appOrigin, buyerAuth } from '../auth0'
import { buyerSubject, shopperSaved } from '../ownership'
import { parseSavedRequest } from './request'

// B1: the catalog's saved list for a signed-in shopper, from the same page by script. Signed out, or with the account list off,
// the answer is 404 and the page keeps the list on this device. Nothing is kept in the session, a cookie or the address.
// 200 handles of up to 128 characters fit; the backend takes them in batches so each signed header stays small.
const limit = 32 * 1024
const batch = 25
const answer = (status: number, body: object) => Response.json(body, { status, headers: { 'Cache-Control': PRIVATE_CACHE } })

export async function POST(request: NextRequest) {
  const site = request.headers.get('sec-fetch-site')
  if (!sameOrigin(request) || request.headers.get('origin') !== appOrigin()?.origin || (site && site !== 'same-origin')) return privateResponse(403, 'Forbidden')
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return privateResponse(415, 'Unsupported Media Type')
  const text = await request.text().catch(() => null)
  if (text === null || text.length > limit) return privateResponse(413, 'Payload Too Large')
  let query: ReturnType<typeof parseSavedRequest> = null
  try { query = parseSavedRequest(JSON.parse(text)) } catch { query = null }
  if (!query) return answer(400, { code: 'INVALID' })
  try {
    const current = await readSession()
    const sdk = current.token ? await buyerAuth()?.getSession().catch(() => null) : null
    // Signed out, or a sign-in this browser session was not linked to: the list stays on this device.
    if (!sdk || current.session?.account?.subject !== buyerSubject(sdk.user.sub)) return answer(404, { code: 'DEVICE' })
    const buyer = { sub: sdk.user.sub, sid: sdk.internal.sid }
    let result: Awaited<ReturnType<typeof shopperSaved>> = 'unavailable'
    if (query.purpose === 'saved-merge') {
      // Batches in order. The account keeps every batch that was accepted; a refused one answers unavailable.
      for (let start = 0; start < query.handles.length; start += batch) {
        result = await shopperSaved(buyer, { purpose: 'saved-merge', handles: query.handles.slice(start, start + batch) })
        if (result === 'unavailable') break
      }
    } else result = await shopperSaved(buyer, query)
    return result === 'unavailable' ? answer(503, { code: 'UNAVAILABLE' }) : answer(200, result)
  } catch {
    return answer(503, { code: 'UNAVAILABLE' })
  }
}

const notAllowed = () => {
  const response = privateResponse(405, 'Method Not Allowed')
  response.headers.set('Allow', 'POST')
  return response
}
export { notAllowed as GET, notAllowed as PUT, notAllowed as PATCH, notAllowed as DELETE }
