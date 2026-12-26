import { createHash, randomUUID } from 'node:crypto'
import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys, type createPgConnection } from '@medusajs/framework/utils'

// DX-P supplier applications. Served only in the verified disposable proof: collecting real applicants' details waits for
// Xyrel's approval of privacy and retention terms. An application creates no account, supplier or commitment, and sends
// no email.

type Database = ReturnType<typeof createPgConnection>
type Row = Record<string, any>

export const supplierApplicationMarker = 'merqloom.dxp_supplier=enabled'
export const supplierApplicationDatabase = 'mq_dxp'
// New applications in any rolling 24 hours, for the whole installation. Interim bound until G-W2-3 gets a request rate limit.
export const applicationLimit = 50
const limits = { businessName:[2, 80], contactName:[2, 80], country:[2, 56], categories:[2, 200], fulfilment:[10, 280], message:[0, 1000] } as const
const multiline = new Set(['fulfilment', 'message'])
const textFields = Object.keys(limits) as (keyof typeof limits)[]
const submitKeys = [...textFields, 'consent', 'contactEmail', 'requestKey'].sort().join()
const uuid4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const emailShape = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export type Fields = { businessName:string; contactName:string; contactEmail:string; country:string; categories:string
  fulfilment:string; message:string }
export type Submission = Fields & { requestKey:string }
export type Status = 'received' | 'contacted' | 'accepted' | 'declined'
export type Action = 'contacted' | 'accept' | 'decline'

// --- Gate ------------------------------------------------------------------------------------------------------------

export function supplierApplicationProofEnabled(env:NodeJS.ProcessEnv = process.env) {
  if (env.MERQLOOM_SUPPLIER_APPLICATION_PROOF !== 'yes') return false
  const target = URL.parse(env.DATABASE_URL ?? '')
  return !!target && ['postgres:', 'postgresql:'].includes(target.protocol) && target.pathname === '/' + supplierApplicationDatabase
}

const database = (container:MedusaContainer) => container.resolve<Database>(ContainerRegistrationKeys.PG_CONNECTION)

// The marker (setrole 0) on the connected proof database; a session override never counts. The answer is cached for the
// life of the process: the marker is a deployment setting. Only a failed query is retried.
let verification:Promise<boolean> | undefined
export function supplierApplicationDatabaseVerified(container:MedusaContainer) {
  verification ??= database(container).raw(`
    select current_database() = ? and exists (
      select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
      where d.datname = current_database() and s.setrole = 0 and ? = any(s.setconfig)
    ) as verified`, [supplierApplicationDatabase, supplierApplicationMarker])
    .then(({ rows }:{ rows:Row[] }) => rows[0]?.verified === true)
    .catch(() => { verification = undefined; return false })
  return verification
}

export async function supplierApplicationEnabled(container:MedusaContainer) {
  return supplierApplicationProofEnabled() && await supplierApplicationDatabaseVerified(container)
}

// --- Pure rules ------------------------------------------------------------------------------------------------------

// NFC, trimmed, no control, format or separator characters (line feed allowed only in multi-line fields after CRLF
// normalisation), well-formed UTF-16, length in code points.
function text(raw:unknown, min:number, max:number, lines = false):string | null {
  if (typeof raw !== 'string' || /[\uD800-\uDFFF]/u.test(raw)) return null
  const value = (lines ? raw.replaceAll('\r\n', '\n') : raw).normalize('NFC')
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(lines ? value.replaceAll('\n', '') : value)) return null
  const trimmed = value.trim()
  const length = [...trimmed].length
  return length >= min && length <= max ? trimmed : null
}

// Every key present, no extra keys, no coercion, consent literally true. Consent is checked and not stored.
export function parseSubmission(body:unknown):{ ok:true; value:Submission } | { ok:false; fields:string[] } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok:false, fields:['form'] }
  const input = body as Record<string, unknown>
  if (Object.keys(input).sort().join() !== submitKeys) return { ok:false, fields:['form'] }
  const fields:string[] = []
  if (typeof input.requestKey !== 'string' || !uuid4.test(input.requestKey)) fields.push('requestKey')
  const value = { requestKey:input.requestKey } as Record<string, unknown>
  for (const name of textFields) {
    const [min, max] = limits[name]
    value[name] = text(input[name], min, max, multiline.has(name))
    if (value[name] === null) fields.push(name)
  }
  const email = text(input.contactEmail, 3, 254)
  if (email === null || !emailShape.test(email)) fields.push('contactEmail')
  value.contactEmail = email
  if (input.consent !== true) fields.push('consent')
  return fields.length ? { ok:false, fields } : { ok:true, value:value as Submission }
}

// Field order fixed, the request key excluded, so a resend of the same form matches.
export function digest(fields:Fields) {
  const canonical = JSON.stringify([fields.businessName, fields.contactName, fields.contactEmail, fields.country, fields.categories,
    fields.fulfilment, fields.message])
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

// `priorDigest` belongs to the request key, which only its sender holds. `duplicate` says the same fields arrived under some
// key in the last 24 hours: it is looked at after the daily limit, so its answer is always the one a new application gets.
export function decide({ priorDigest, digest, recent, duplicate }:{ priorDigest:string | undefined; digest:string; recent:number
  duplicate?:boolean }) {
  if (priorDigest !== undefined) return priorDigest === digest ? 'repeat' : 'reused'
  if (recent >= applicationLimit) return 'full'
  return duplicate ? 'repeat' : 'insert'
}

const target = { contacted:'contacted', accept:'accepted', decline:'declined' } as const
const from:Record<Action, Status[]> = { contacted:['received'], accept:['contacted'], decline:['received', 'contacted'] }
export function nextStatus(status:Status, action:Action):Status | null {
  return from[action].includes(status) ? target[action] : null
}

// --- Persistence -----------------------------------------------------------------------------------------------------

const applications = (db:any) => db('supplier_application')
const newId = () => 'sap_' + randomUUID().replaceAll('-', '').toUpperCase().slice(0, 26)

export async function submitApplication(container:MedusaContainer, submission:Submission):Promise<'received' | 'reused' | 'full'> {
  const { requestKey, ...fields } = submission
  const bodyDigest = digest(fields)
  return database(container).transaction(async (trx:any) => {
    // One submission at a time, so the daily count, the request key and copies are decided on settled rows.
    await trx.raw('select pg_advisory_xact_lock(hashtextextended(?, 0))', ['supplier_application'])
    const lastDay = () => applications(trx).whereRaw("created_at > now() - interval '24 hours'")
    const prior = await applications(trx).where({ request_key:requestKey }).first('body_digest')
    const { n } = await lastDay().count({ n:'*' }).first()
    const copy = await lastDay().where({ body_digest:bodyDigest }).first('id')
    const decision = decide({ priorDigest:prior?.body_digest, digest:bodyDigest, recent:Number(n), duplicate:!!copy })
    if (decision === 'reused' || decision === 'full') return decision
    if (decision === 'insert') {
      await applications(trx).insert({ id:newId(), request_key:requestKey, body_digest:bodyDigest, status:'received',
        business_name:fields.businessName, contact_name:fields.contactName, contact_email:fields.contactEmail, country:fields.country,
        categories:fields.categories, fulfilment:fields.fulfilment, message:fields.message, revision:1 })
    }
    return 'received' as const
  })
}

// --- Operator command (deployment shell only) ------------------------------------------------------------------------

const summary = (row:Row) => ({ id:row.id as string, createdAt:new Date(row.created_at).toISOString(), status:row.status as Status,
  revision:row.revision as number, businessName:row.business_name as string, country:row.country as string })

export async function operatorList(container:MedusaContainer) {
  const rows:Row[] = await applications(database(container)).whereIn('status', ['received', 'contacted']).whereNull('deleted_at')
    .orderBy([{ column:'created_at', order:'asc' }, { column:'id', order:'asc' }]).select('*')
  return rows.map(summary)
}

export async function operatorShow(container:MedusaContainer, id:string) {
  const row = await applications(database(container)).where({ id }).whereNull('deleted_at').first('*')
  return row ? { ...summary(row), contactName:row.contact_name, contactEmail:row.contact_email, categories:row.categories,
    fulfilment:row.fulfilment, message:row.message } : null
}

// Exact revision required. Repeating the exact step that produced the current state is safe and writes nothing.
export async function operatorTransition(container:MedusaContainer, id:string, revision:number, action:Action) {
  return database(container).transaction(async (trx:any) => {
    const row = await applications(trx).where({ id }).whereNull('deleted_at').forUpdate().first('status', 'revision')
    if (!row) return 'not-found' as const
    if (row.revision === revision + 1 && row.status === target[action]) return 'repeated' as const
    if (row.revision !== revision) return 'stale' as const
    const status = nextStatus(row.status, action)
    if (!status) return 'invalid' as const
    await applications(trx).where({ id }).update({ status, updated_at:trx.fn.now(), revision:revision + 1 })
    return 'applied' as const
  })
}
