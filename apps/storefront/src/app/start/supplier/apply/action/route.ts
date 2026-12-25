import { NextRequest } from 'next/server'
import { readCappedForm } from '../../../../store/body-limit'
import { privateResponse, redirectForm, sameOrigin } from '../../../../store/form-security'
import { supplierApplicationsEnabled } from '../enabled'

const form = '/start/supplier/apply'
const errors: Record<number, string> = { 400:'fields', 409:'resent', 413:'fields', 429:'full' }
const fields = ['requestKey', 'businessName', 'contactName', 'contactEmail', 'country', 'categories', 'fulfilment', 'message']

export async function POST(request: NextRequest) {
  if (!supplierApplicationsEnabled()) return privateResponse(404)
  if (!sameOrigin(request)) return privateResponse(403, 'Forbidden')
  try {
    const posted = await readCappedForm(request)
    if (!posted) return privateResponse(413, 'Payload Too Large')
    const body = { ...Object.fromEntries(fields.map(name => [name, posted.get(name) ?? ''])), consent:posted.get('consent') === 'yes' }
    const response = await fetch(new URL('/store/supplier-application', process.env.MEDUSA_BACKEND_URL), {
      method:'POST', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(20000),
      headers:{ 'content-type':'application/json', 'x-publishable-api-key':process.env.MEDUSA_PUBLISHABLE_KEY ?? '' },
      body:JSON.stringify(body),
    })
    return redirectForm(request, response.ok ? `${form}?sent=1` : `${form}?error=${errors[response.status] ?? 'service'}`)
  } catch {
    return redirectForm(request, `${form}?error=service`)
  }
}
