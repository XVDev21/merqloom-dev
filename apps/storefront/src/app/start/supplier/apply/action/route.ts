import { NextRequest, NextResponse } from 'next/server'
import { readCappedForm } from '../../../../store/body-limit'
import { PRIVATE_CACHE, privateResponse, redirectForm, sameOrigin } from '../../../../store/form-security'
import { supplierApplicationsEnabled } from '../enabled'
import { issueReceipt, receiptCookie, receiptCookieOptions } from '../receipt'

const form = '/start/supplier/apply'
const fields = ['requestKey', 'businessName', 'contactName', 'contactEmail', 'country', 'categories', 'fulfilment', 'message']
// The fields a person can correct. The backend may also name requestKey or form, which only a broken page can cause.
const correctable = new Set(['businessName', 'contactName', 'contactEmail', 'country', 'categories', 'fulfilment', 'message', 'consent'])

type Code = 'fields' | 'resent' | 'full' | 'service'
const refusals: Record<Code, { status: number; retryable: boolean }> = {
  fields: { status: 400, retryable: true }, resent: { status: 409, retryable: true },
  full: { status: 429, retryable: false }, service: { status: 502, retryable: true },
}
const codes: Record<number, Code> = { 400: 'fields', 409: 'resent', 413: 'fields', 429: 'full' }

// The backend's answer, read strictly: only {"status":"received"} on a 2xx is a success.
async function outcome(response: Response): Promise<{ code: 'received' } | { code: Code; fieldErrors?: Record<string, 'invalid'> }> {
  const body = await response.json().catch(() => null) as unknown
  if (response.ok) {
    const plain = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null
    return plain && Object.keys(plain).length === 1 && plain.status === 'received' ? { code: 'received' } : { code: 'service' }
  }
  const code = codes[response.status] ?? 'service'
  const named = response.status === 400 && body && typeof body === 'object' && Array.isArray((body as { fields?: unknown }).fields)
    ? ((body as { fields: unknown[] }).fields).filter((name): name is string => typeof name === 'string' && correctable.has(name)) : []
  return named.length ? { code, fieldErrors: Object.fromEntries(named.map(name => [name, 'invalid' as const])) } : { code }
}

function refuse(request: NextRequest, script: boolean, code: Code, fieldErrors?: Record<string, 'invalid'>) {
  if (!script) return redirectForm(request, `${form}?error=${code}`)
  const { status, retryable } = refusals[code]
  return NextResponse.json({ ok: false, code, retryable, ...(fieldErrors ? { fieldErrors } : {}) },
    { status, headers: { 'Cache-Control': PRIVATE_CACHE } })
}

export async function POST(request: NextRequest) {
  if (!supplierApplicationsEnabled()) return privateResponse(404)
  if (!sameOrigin(request)) return privateResponse(403, 'Forbidden')
  // The page's script asks for JSON so it can keep what was typed; a plain form post gets a redirect.
  const script = (request.headers.get('accept') ?? '').includes('application/json')
  try {
    const posted = await readCappedForm(request)
    if (!posted) return privateResponse(413, 'Payload Too Large')
    const body = { ...Object.fromEntries(fields.map(name => [name, posted.get(name) ?? ''])), consent: posted.get('consent') === 'yes' }
    const response = await fetch(new URL('/store/supplier-application', process.env.MEDUSA_BACKEND_URL), {
      method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { 'content-type': 'application/json', 'x-publishable-api-key': process.env.MEDUSA_PUBLISHABLE_KEY ?? '' },
      body: JSON.stringify(body),
    })
    const result = await outcome(response)
    if (result.code !== 'received') return refuse(request, script, result.code, 'fieldErrors' in result ? result.fieldErrors : undefined)
    // Received. Without a stored receipt the page could not confirm it, so say "cannot confirm": a retry with the same request
    // key and fields returns the first result and stores nothing new.
    const token = await issueReceipt()
    if (!token) return refuse(request, script, 'service')
    const answer = script
      ? NextResponse.json({ ok: true, next: `${form}?sent=1` }, { headers: { 'Cache-Control': PRIVATE_CACHE } })
      : redirectForm(request, `${form}?sent=1`)
    answer.cookies.set(receiptCookie, token, receiptCookieOptions())
    return answer
  } catch {
    return refuse(request, script, 'service')
  }
}
