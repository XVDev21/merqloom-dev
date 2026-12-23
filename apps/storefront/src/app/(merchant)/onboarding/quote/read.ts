// C3-I · strict reading of the quote request service. Pure functions only, so scripts/merchant-quote-read.test.mjs can load them.
// The service is trusted for nothing: any response outside the contract (docs/handoffs/C3-PLATFORM.json) is refused.
import {
  catalogSizes, launchWindows, stockSources,
  type CloseReason, type QuoteFeedback, type QuoteInput, type QuoteSummary, type QuoteView,
} from './view'

const uuid4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const requestId = /^mqr_[0-9A-Z]{20,40}$/
const isoMs = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const reasons: readonly CloseReason[] = ['quoted', 'declined', 'withdrawn', 'no-response']
const inputKeys = ['requestKey', 'businessName', 'productSummary', 'catalogSize', 'stockSource', 'launchWindow', 'note', 'consent'] as const
const serverFields = new Set(['businessName', 'productSummary', 'catalogSize', 'stockSource', 'launchWindow', 'note', 'consent', 'requestKey', 'form'])
// The backend body limit (bodyParser 8kb).
export const quoteBodyLimit = 8192

type Record_ = Record<string, unknown>
const fail = (what: string): never => { throw new Error('Unexpected quote response: ' + what) }
function exact(value: unknown, keys: readonly string[]): value is Record_ {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const actual = Object.keys(value).sort()
  const expected = [...keys].sort()
  return actual.length === expected.length && actual.every((key, index) => key === expected[index])
}
const member = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === 'string' && (list as readonly string[]).includes(value)
const instant = (value: unknown): value is string => typeof value === 'string' && isoMs.test(value) && new Date(value).toISOString() === value
const nullableInstant = (value: unknown): value is string | null => value === null || instant(value)
// Stored text must already be in the server's presentation form: well formed, NFC, trimmed, no control or separator characters.
function text(value: unknown, min: number, max: number, lines: boolean): value is string {
  if (typeof value !== 'string' || !value.isWellFormed() || value.normalize('NFC') !== value || value.trim() !== value) return false
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(lines ? value.replaceAll('\n', '') : value)) return false
  const count = [...value].length
  return count >= min && count <= max
}

function summary(value: unknown, state: 'open' | 'contacted' | 'closed'): QuoteSummary {
  const keys = ['id', 'status', 'revision', 'createdAt', 'contactedAt', 'closedAt', 'closeReason', 'businessName', 'productSummary',
    'catalogSize', 'stockSource', 'launchWindow', 'note']
  if (!exact(value, keys)) return fail('request keys')
  const r = value
  if (typeof r.id !== 'string' || !requestId.test(r.id)) fail('request id')
  if (r.status !== state) fail('request status')
  if (!Number.isSafeInteger(r.revision) || (r.revision as number) < 1 || (r.revision as number) > 2147483647) fail('revision')
  if (!instant(r.createdAt) || !nullableInstant(r.contactedAt) || !nullableInstant(r.closedAt)) fail('times')
  if (state === 'contacted' && r.contactedAt === null) fail('contacted time')
  if ((state === 'closed') !== (r.closedAt !== null) || (state === 'closed') !== (r.closeReason !== null)) fail('closure')
  if (r.closeReason !== null && !member(reasons, r.closeReason)) fail('close reason')
  if (!text(r.businessName, 2, 80, false) || !text(r.productSummary, 10, 280, true) || !text(r.note, 0, 1000, true)) fail('text')
  if (!member(catalogSizes, r.catalogSize) || !member(stockSources, r.stockSource) || !member(launchWindows, r.launchWindow)) fail('choices')
  return r as QuoteSummary
}

function allowance(r: Record_) {
  if (typeof r.requestKey !== 'string' || !uuid4.test(r.requestKey)) fail('request key')
  if (typeof r.canRequest !== 'boolean' || !nullableInstant(r.nextAt) || r.canRequest !== (r.nextAt === null)) fail('allowance')
}

export function decodeQuoteView(value: unknown): QuoteView {
  const state = value && typeof value === 'object' ? (value as Record_).state : undefined
  const keys = state === 'none' ? ['state', 'contactEmail', 'requestKey', 'canRequest', 'nextAt']
    : state === 'open' || state === 'contacted' ? ['state', 'contactEmail', 'request']
    : state === 'closed' ? ['state', 'contactEmail', 'requestKey', 'canRequest', 'nextAt', 'request'] : null
  if (!keys || !exact(value, keys)) return fail('view keys')
  const v = value
  if (typeof v.contactEmail !== 'string' || v.contactEmail.length > 320 || !/^[^\s@]+@[^\s@]+$/.test(v.contactEmail)) fail('contact')
  if ('requestKey' in v) allowance(v)
  if (state !== 'none') summary(v.request, state as 'open' | 'contacted' | 'closed')
  return v as QuoteView
}

// The form as a browser sends it, with or without JavaScript. React may add its own $ACTION_ entries; anything else is refused.
export function readQuoteForm(form: FormData): { ok: boolean; input: QuoteInput } {
  let ok = true
  const field = (name: string) => {
    const values = form.getAll(name)
    if (values.length > 1 || (values.length === 1 && typeof values[0] !== 'string')) ok = false
    return typeof values[0] === 'string' ? values[0] : ''
  }
  for (const key of form.keys()) if (!key.startsWith('$ACTION_') && !(inputKeys as readonly string[]).includes(key)) ok = false
  const consent = field('consent')
  if (consent !== '' && consent !== 'true') ok = false
  const requestKey = field('requestKey')
  const input: QuoteInput = {
    // A tampered key is replaced so that the corrected form can still be sent; the server never sees an invalid key twice.
    requestKey: uuid4.test(requestKey) ? requestKey : crypto.randomUUID(),
    businessName: field('businessName'), productSummary: field('productSummary'), catalogSize: field('catalogSize'),
    stockSource: field('stockSource'), launchWindow: field('launchWindow'), note: field('note'), consent: consent === 'true',
  }
  if (!uuid4.test(requestKey)) ok = false
  return { ok, input }
}

// The exact body the service expects. Every key is always present.
export const quoteBody = (input: QuoteInput) => ({
  requestKey: input.requestKey, businessName: input.businessName, productSummary: input.productSummary, catalogSize: input.catalogSize,
  stockSource: input.stockSource, launchWindow: input.launchWindow, note: input.note, consent: input.consent,
})
export const quoteBodyTooLarge = (input: QuoteInput) => new TextEncoder().encode(JSON.stringify(quoteBody(input))).length > quoteBodyLimit

// A stored uncertain attempt is read back only if it still has the exact input shape.
export function readStoredInput(raw: string | null): QuoteInput | undefined {
  try {
    const value: unknown = raw === null ? null : JSON.parse(raw)
    if (!exact(value, inputKeys) || value.consent !== true || typeof value.requestKey !== 'string' || !uuid4.test(value.requestKey)) return
    if (inputKeys.some(key => key !== 'consent' && typeof value[key] !== 'string')) return
    return value as QuoteInput
  } catch { return }
}

export type SubmitOutcome =
  | { kind: 'done' } | { kind: 'conflict' } | { kind: 'expired' } | { kind: 'unavailable' } | { kind: 'service' } | { kind: 'uncertain' }
  | { kind: 'feedback'; feedback: QuoteFeedback }

// Definitive answers name what happened. Anything else may have been written, so it is uncertain and keeps the retry.
export function submitOutcome(status: number, body: unknown, input: QuoteInput): SubmitOutcome {
  const code = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record_).code : undefined
  if (status === 200) return exact(body, ['id', 'status']) && typeof body.id === 'string' && requestId.test(body.id) && body.status === 'open'
    ? { kind: 'done' } : { kind: 'uncertain' }
  if (status === 400) {
    const fields = exact(body, ['code', 'fields']) && code === 'INVALID' && Array.isArray(body.fields) && body.fields.length > 0
      && body.fields.length <= serverFields.size && body.fields.every(name => typeof name === 'string' && serverFields.has(name))
      ? body.fields as string[] : ['form']
    return { kind: 'feedback', feedback: { error: 'invalid', fields, input: fields.includes('requestKey') ? { ...input, requestKey: crypto.randomUUID() } : input } }
  }
  if (status === 413) return { kind: 'feedback', feedback: { error: 'large', input } }
  if (status === 429) return { kind: 'feedback', feedback: { error: 'limit', input, nextAt: null } }
  if (status === 409) return { kind: 'conflict' }
  if (status === 401) return { kind: 'expired' }
  if (status === 403) return { kind: 'unavailable' }
  // The routes are an empty 404 while the proof is off on the backend: nothing was written.
  if (status === 404) return { kind: 'service' }
  return { kind: 'uncertain' }
}

// Withdraw: only a stale or closed request needs a notice; every other answer reloads the status, which is the truth.
export function readWithdrawForm(form: FormData): { id: string; revision: number } | null {
  for (const key of form.keys()) if (!key.startsWith('$ACTION_') && key !== 'id' && key !== 'revision') return null
  const id = form.getAll('id')
  const revision = form.getAll('revision')
  if (id.length !== 1 || revision.length !== 1 || typeof id[0] !== 'string' || typeof revision[0] !== 'string') return null
  if (!requestId.test(id[0]) || !/^[1-9]\d{0,9}$/.test(revision[0]) || Number(revision[0]) > 2147483647) return null
  return { id: id[0], revision: Number(revision[0]) }
}
