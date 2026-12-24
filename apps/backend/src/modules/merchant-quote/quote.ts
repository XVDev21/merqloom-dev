import { createHash, randomUUID } from 'node:crypto'
import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys, type createPgConnection } from '@medusajs/framework/utils'
import { liveAssignment } from '../merchant-applicant/activation'

// C3 v1 quote requests (docs/handoffs/C3-PLATFORM.md with Amendment 1, examples in C3-PLATFORM.json).
// Served only in the verified disposable proof, to a verified applicant who is waiting or assigned. A request never
// assigns a store, publishes, charges or commits; it never touches native commerce, activation or presentation data.

type Database = ReturnType<typeof createPgConnection>
type Row = Record<string, any>

export const quoteMarker = 'merqloom.c3_quote=enabled'
export const quoteDatabases = ['mq_c2_setup'] as const
export const catalogSizes = ['1-10', '11-50', '51-200', 'over-200'] as const
export const stockSources = ['held', 'supplier', 'both', 'unsure'] as const
export const launchWindows = ['within-1-month', '1-3-months', 'later', 'unsure'] as const
export const closeReasons = ['quoted', 'declined', 'withdrawn', 'no-response'] as const
export const operatorReasons = ['quoted', 'declined', 'no-response'] as const
export const requestLimit = 3
export const windowMs = 24 * 60 * 60 * 1000
export const maxRevision = 2147483647
const submitKeys = ['businessName', 'catalogSize', 'consent', 'launchWindow', 'note', 'productSummary', 'requestKey', 'stockSource']
const withdrawKeys = ['id', 'revision']
const textLimits = { businessName:[2, 80], productSummary:[10, 280], note:[0, 1000] } as const
const multiline = new Set(['productSummary', 'note'])
const uuid4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const requestId = /^mqr_[0-9A-Z]{20,40}$/

export type Fields = { businessName:string; productSummary:string; catalogSize:typeof catalogSizes[number]
  stockSource:typeof stockSources[number]; launchWindow:typeof launchWindows[number]; note:string }
export type Submission = Fields & { requestKey:string }
export type Summary = Fields & { id:string; status:'open' | 'contacted' | 'closed'; revision:number; createdAt:string
  contactedAt:string | null; closedAt:string | null; closeReason:typeof closeReasons[number] | null }
export type View =
  | { state:'none'; contactEmail:string; requestKey:string; canRequest:boolean; nextAt:string | null }
  | { state:'open' | 'contacted'; contactEmail:string; request:Summary }
  | { state:'closed'; contactEmail:string; requestKey:string; canRequest:boolean; nextAt:string | null; request:Summary }
export type Failure = { status:number; body:{ code:string; fields?:string[] } }
export type Outcome<T> = { ok:true; result:T } | { ok:false; failure:Failure }

// Any failure to read or decide reliably, including unsafe stored content, is 503 with no data.
export class QuoteUnavailable extends Error {}
const unavailable = (why:string):never => { throw new QuoteUnavailable(why) }
const fail = (status:number, code:string, fields?:string[]):{ ok:false; failure:Failure } =>
  ({ ok:false, failure:{ status, body:{ code, ...(fields && { fields }) } } })

// --- Gate ------------------------------------------------------------------------------------------------------------

export function quoteProofEnabled(env:NodeJS.ProcessEnv = process.env) {
  if (env.MERQLOOM_C3_QUOTE_PROOF !== 'yes') return false
  const target = URL.parse(env.DATABASE_URL ?? '')
  return !!target && ['postgres:', 'postgresql:'].includes(target.protocol) &&
    (quoteDatabases as readonly string[]).includes(target.pathname.slice(1))
}

const database = (container:MedusaContainer) => container.resolve<Database>(ContainerRegistrationKeys.PG_CONNECTION)

// The quote marker (setrole 0) on the connected proof database; a session override never counts.
let verification:Promise<boolean> | undefined
// The answer, positive or negative, is cached for the life of the process: the marker is a deployment setting, so adding
// or removing it takes effect at the next restart. Only a failed query is not cached; it answers false and is retried.
export function quoteDatabaseVerified(container:MedusaContainer) {
  verification ??= database(container).raw(`
    select current_database() = any(?) as named, exists (
      select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
      where d.datname = current_database() and s.setrole = 0 and ? = any(s.setconfig)
    ) as marked`, [[...quoteDatabases], quoteMarker])
    .then(({ rows }:{ rows:Row[] }) => rows[0]?.named === true && rows[0]?.marked === true)
    .catch(() => { verification = undefined; return false })
  return verification
}

export async function quoteEnabled(container:MedusaContainer) {
  return quoteProofEnabled() && await quoteDatabaseVerified(container)
}

// --- Pure rules ------------------------------------------------------------------------------------------------------

// NFC, trimmed, no control, format or separator characters (line feed allowed only in multi-line fields after CRLF
// normalisation), well-formed UTF-16, length in code points.
export function quoteText(field:keyof typeof textLimits, raw:unknown):string | null {
  if (typeof raw !== 'string' || /[\uD800-\uDFFF]/u.test(raw)) return null
  const lines = multiline.has(field)
  const value = (lines ? raw.replaceAll('\r\n', '\n') : raw).normalize('NFC')
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(lines ? value.replaceAll('\n', '') : value)) return null
  const text = value.trim()
  const [min, max] = textLimits[field]
  const length = [...text].length
  return length >= min && length <= max ? text : null
}

const member = <T extends string>(list:readonly T[], value:unknown):value is T => typeof value === 'string' && (list as readonly string[]).includes(value)

// Exactly the example submission: every key present, no extra keys, no coercion, consent literally true.
export function parseSubmission(body:unknown):{ ok:true; value:Submission } | { ok:false; fields:string[] } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok:false, fields:['form'] }
  const input = body as Record<string, unknown>
  if (Object.keys(input).sort().join() !== submitKeys.join()) return { ok:false, fields:['form'] }
  const fields:string[] = []
  if (typeof input.requestKey !== 'string' || !uuid4.test(input.requestKey)) fields.push('requestKey')
  const businessName = quoteText('businessName', input.businessName)
  if (businessName === null) fields.push('businessName')
  const productSummary = quoteText('productSummary', input.productSummary)
  if (productSummary === null) fields.push('productSummary')
  if (!member(catalogSizes, input.catalogSize)) fields.push('catalogSize')
  if (!member(stockSources, input.stockSource)) fields.push('stockSource')
  if (!member(launchWindows, input.launchWindow)) fields.push('launchWindow')
  const note = quoteText('note', input.note)
  if (note === null) fields.push('note')
  if (input.consent !== true) fields.push('consent')
  if (fields.length) return { ok:false, fields }
  return { ok:true, value:{ requestKey:input.requestKey as string, businessName:businessName!, productSummary:productSummary!,
    catalogSize:input.catalogSize as Fields['catalogSize'], stockSource:input.stockSource as Fields['stockSource'],
    launchWindow:input.launchWindow as Fields['launchWindow'], note:note! } }
}

export function parseWithdraw(body:unknown):{ id:string; revision:number } | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const input = body as Record<string, unknown>
  if (Object.keys(input).sort().join() !== withdrawKeys.join()) return null
  const { id, revision } = input
  if (typeof id !== 'string' || !requestId.test(id)) return null
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1 || revision > maxRevision) return null
  return { id, revision }
}

// The canonical validated body: field order fixed, the key excluded, so a resend of the same reviewed form matches.
export function digest(fields:Fields) {
  const canonical = JSON.stringify([fields.businessName, fields.productSummary, fields.catalogSize, fields.stockSource,
    fields.launchWindow, fields.note])
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

const iso = (value:unknown) => {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(String(value))
  return Number.isNaN(date.getTime()) ? unavailable('stored date') : date.toISOString()
}

// A stored row becomes a response only if every value still satisfies the contract; otherwise the read fails closed.
export function summary(row:Row):Summary {
  const fields = { businessName:quoteText('businessName', row.business_name), productSummary:quoteText('productSummary', row.product_summary),
    note:quoteText('note', row.note) }
  if (!requestId.test(row.id) || fields.businessName !== row.business_name || fields.productSummary !== row.product_summary ||
      fields.note !== row.note || !member(catalogSizes, row.catalog_size) || !member(stockSources, row.stock_source) ||
      !member(launchWindows, row.launch_window) || !['open', 'contacted', 'closed'].includes(row.status) ||
      (row.close_reason !== null && !member(closeReasons, row.close_reason)) ||
      !Number.isSafeInteger(row.revision) || row.revision < 1) unavailable('stored request')
  return { id:row.id, status:row.status, revision:row.revision, createdAt:iso(row.created_at)!, contactedAt:iso(row.contacted_at),
    closedAt:iso(row.closed_at), closeReason:row.close_reason, businessName:row.business_name, productSummary:row.product_summary,
    catalogSize:row.catalog_size, stockSource:row.stock_source, launchWindow:row.launch_window, note:row.note }
}

// Three new requests per applicant in any rolling 24 hours, withdrawn ones included. nextAt is when the oldest of the
// counted requests leaves the window.
export function allowance(createdAt:Date[], now:Date) {
  const recent = createdAt.filter(date => now.getTime() - date.getTime() < windowMs).sort((a, b) => a.getTime() - b.getTime())
  if (recent.length < requestLimit) return { canRequest:true, nextAt:null }
  return { canRequest:false, nextAt:new Date(recent[recent.length - requestLimit].getTime() + windowMs).toISOString() }
}

// --- Persistence -----------------------------------------------------------------------------------------------------

const requests = (db:any) => db('merchant_quote_request')
// Serialises every write for one applicant (submit, withdraw, operator transitions) inside its transaction.
const lockApplicant = (trx:any, applicantId:string) => trx.raw('select pg_advisory_xact_lock(hashtextextended(?, 3))', [applicantId])
const newId = () => 'mqr_' + randomUUID().replaceAll('-', '').toUpperCase().slice(0, 26)

// Waiting and assigned applicants may request; revoked or otherwise unavailable access may not.
async function access(container:MedusaContainer, applicantId:string) {
  const assignment = await liveAssignment(container, applicantId)
  return assignment.status !== 'unavailable'
}

async function windowRows(db:any, applicantId:string, now:Date):Promise<Date[]> {
  const rows:Row[] = await requests(db).where({ applicant_id:applicantId }).whereNull('deleted_at')
    .where('created_at', '>', new Date(now.getTime() - windowMs)).select('created_at')
  return rows.map(row => new Date(row.created_at))
}

export async function readView(container:MedusaContainer, applicantId:string, contactEmail:string):Promise<Outcome<View>> {
  if (!await access(container, applicantId)) return fail(403, 'FORBIDDEN')
  const db = database(container)
  // The database clock, the same one submitRequest enforces the allowance with, so the view and the limit never disagree.
  const now = new Date((await db.raw('select now() as now')).rows[0].now)
  const [latest] = await requests(db).where({ applicant_id:applicantId }).whereNull('deleted_at')
    .orderBy([{ column:'created_at', order:'desc' }, { column:'id', order:'desc' }]).limit(1).select('*')
  if (latest && latest.status !== 'closed') {
    return { ok:true, result:{ state:latest.status, contactEmail, request:summary(latest) } }
  }
  const { canRequest, nextAt } = allowance(await windowRows(db, applicantId, now), now)
  const base = { contactEmail, requestKey:randomUUID(), canRequest, nextAt }
  return { ok:true, result:latest ? { state:'closed', ...base, request:summary(latest) } : { state:'none', ...base } }
}

export async function submitRequest(container:MedusaContainer, applicantId:string, submission:Submission):Promise<Outcome<{ id:string; status:'open' }>> {
  if (!await access(container, applicantId)) return fail(403, 'FORBIDDEN')
  const db = database(container)
  const { requestKey, ...fields } = submission
  const bodyDigest = digest(fields)
  return db.transaction(async (trx:any) => {
    await lockApplicant(trx, applicantId)
    // The key is looked up before any other rule: the same reviewed submission always returns its original result.
    const prior = await requests(trx).where({ request_key:requestKey }).first('id', 'applicant_id', 'body_digest')
    if (prior) {
      if (prior.applicant_id !== applicantId || prior.body_digest !== bodyDigest) return fail(409, 'REQUEST_REUSED')
      return { ok:true as const, result:{ id:prior.id as string, status:'open' as const } }
    }
    const active = await requests(trx).where({ applicant_id:applicantId }).whereIn('status', ['open', 'contacted'])
      .whereNull('deleted_at').first('id')
    if (active) return fail(409, 'ALREADY_OPEN')
    const now = new Date((await trx.raw('select now() as now')).rows[0].now)
    if (!allowance(await windowRows(trx, applicantId, now), now).canRequest) return fail(429, 'TOO_MANY')
    const id = newId()
    await requests(trx).insert({ id, applicant_id:applicantId, request_key:requestKey, body_digest:bodyDigest, status:'open',
      business_name:fields.businessName, product_summary:fields.productSummary, catalog_size:fields.catalogSize,
      stock_source:fields.stockSource, launch_window:fields.launchWindow, note:fields.note, revision:1 })
    return { ok:true as const, result:{ id, status:'open' as const } }
  })
}

export async function withdrawRequest(container:MedusaContainer, applicantId:string, input:{ id:string; revision:number }):Promise<Outcome<{ id:string; status:'closed'; closeReason:'withdrawn' }>> {
  if (!await access(container, applicantId)) return fail(403, 'FORBIDDEN')
  const db = database(container)
  return db.transaction(async (trx:any) => {
    await lockApplicant(trx, applicantId)
    const row = await requests(trx).where({ id:input.id, applicant_id:applicantId }).whereNull('deleted_at').first('status', 'revision')
    if (!row) return fail(404, 'NOT_FOUND')
    if (row.status === 'closed') return fail(409, 'CLOSED')
    if (row.revision !== input.revision) return fail(409, 'REVISION_CONFLICT')
    await requests(trx).where({ id:input.id }).update({ status:'closed', close_reason:'withdrawn', closed_at:trx.fn.now(),
      updated_at:trx.fn.now(), revision:row.revision + 1 })
    return { ok:true as const, result:{ id:input.id, status:'closed' as const, closeReason:'withdrawn' as const } }
  })
}

// --- Operator command (deployment shell only) ------------------------------------------------------------------------

export async function operatorList(container:MedusaContainer) {
  const rows:Row[] = await requests(database(container)).whereIn('status', ['open', 'contacted']).whereNull('deleted_at')
    .orderBy([{ column:'created_at', order:'asc' }, { column:'id', order:'asc' }]).select('*')
  return rows.map(row => {
    const item = summary(row)
    return { id:item.id, createdAt:item.createdAt, status:item.status, revision:item.revision, businessName:item.businessName,
      catalogSize:item.catalogSize, stockSource:item.stockSource, launchWindow:item.launchWindow }
  })
}

export async function operatorShow(container:MedusaContainer, id:string) {
  const db = database(container)
  const row = await requests(db).where({ id }).whereNull('deleted_at').first('*')
  if (!row) return null
  const identity = await db('auth_identity as a').join('provider_identity as p', 'p.auth_identity_id', 'a.id')
    .whereRaw("a.app_metadata->>'merchant_applicant_id' = ?", [row.applicant_id])
    .whereNull('a.deleted_at').whereNull('p.deleted_at').select('p.provider', 'p.entity_id', 'p.user_metadata')
  const contact = identity.length === 1
    ? identity[0].provider === 'merchant-emailpass' ? { email:identity[0].entity_id, verified:false }
      : identity[0].provider === 'merchant-google' && typeof identity[0].user_metadata?.email === 'string'
        ? { email:identity[0].user_metadata.email, verified:true } : null
    : null
  return { ...summary(row), contact }
}

export type Transition = { action:'contacted' } | { action:'close'; reason:typeof operatorReasons[number] }

// Exact revision required. Repeating the exact transition that produced the current state is safe and writes nothing.
export async function operatorTransition(container:MedusaContainer, id:string, revision:number, transition:Transition) {
  const db = database(container)
  return db.transaction(async (trx:any) => {
    const owner = await requests(trx).where({ id }).whereNull('deleted_at').first('applicant_id')
    if (!owner) return 'not-found' as const
    await lockApplicant(trx, owner.applicant_id)
    const row = await requests(trx).where({ id }).first('status', 'close_reason', 'revision')
    const target = transition.action === 'contacted' ? { status:'contacted', reason:null } : { status:'closed', reason:transition.reason }
    if (row.revision === revision + 1 && row.status === target.status && row.close_reason === target.reason) return 'repeated' as const
    if (row.revision !== revision) return 'stale' as const
    if (transition.action === 'contacted') {
      if (row.status !== 'open') return 'invalid' as const
      await requests(trx).where({ id }).update({ status:'contacted', contacted_at:trx.fn.now(), updated_at:trx.fn.now(), revision:revision + 1 })
    } else {
      if (row.status === 'closed') return 'invalid' as const
      // no-response means the merchant did not answer the operator's contact, so the request must have been contacted.
      if (transition.reason === 'no-response' && row.status !== 'contacted') return 'invalid' as const
      await requests(trx).where({ id }).update({ status:'closed', close_reason:transition.reason, closed_at:trx.fn.now(),
        updated_at:trx.fn.now(), revision:revision + 1 })
    }
    return 'applied' as const
  })
}
