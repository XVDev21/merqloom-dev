import { NextRequest } from 'next/server'
import { privateResponse, redirectForm, sameOrigin } from '../../../form-security'
import { readCappedForm } from '../../../body-limit'
import { appOrigin } from '../../auth0'
import { linkedShopper } from '../../linked-shopper'
import { parseAddress } from '../../address-fields'
import { addressBook, type AddressQuery } from '../../addresses'

// B1-U2: every change to the address book is a plain form post. The address bar carries only the outcome, an opaque address
// reference and the names of refused fields. No typed value is kept or logged.
const page = '/store/account/addresses'
const reference = /^[A-Za-z0-9_]{1,80}$/

export async function POST(request: NextRequest) {
  const site = request.headers.get('sec-fetch-site')
  if (!sameOrigin(request) || request.headers.get('origin') !== appOrigin()?.origin || (site && site !== 'same-origin')) {
    return privateResponse(403, 'Forbidden')
  }
  const form = await readCappedForm(request).catch(() => undefined)
  if (form === null) return privateResponse(413, 'Payload Too Large')
  const back = (query: Record<string, string>) => redirectForm(request, page + '?' + new URLSearchParams(query))
  try {
    const buyer = await linkedShopper()
    if (typeof buyer === 'string') return redirectForm(request, '/store/account')
    const action = String(form?.get('action') ?? ''), id = String(form?.get('id') ?? '')
    let query: AddressQuery
    if (action === 'add' || (action === 'edit' && reference.test(id))) {
      const parsed = parseAddress(form!)
      if ('fields' in parsed) {
        const where: Record<string, string> = action === 'add' ? { add: '1' } : { edit: id }
        return redirectForm(request, page + '?' + new URLSearchParams({ ...where, result: 'invalid', fields: parsed.fields.join() }))
      }
      query = action === 'add' ? { purpose: 'address-add', makeDefault: form!.get('makeDefault') === 'yes', address: parsed.address }
        : { purpose: 'address-edit', id, address: parsed.address }
    } else if ((action === 'delete' || action === 'default') && reference.test(id)) {
      query = { purpose: action === 'delete' ? 'address-delete' : 'address-default', id }
    } else return back({ result: 'refused' })
    const answer = await addressBook(buyer, query)
    return back({ result: typeof answer === 'string' ? answer : 'saved' })
  } catch {
    return back({ result: 'unavailable' })
  }
}

const notAllowed = () => {
  const response = privateResponse(405, 'Method Not Allowed')
  response.headers.set('Allow', 'POST')
  return response
}
export { notAllowed as GET, notAllowed as PUT, notAllowed as PATCH, notAllowed as DELETE }
