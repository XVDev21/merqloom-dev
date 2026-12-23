import { randomUUID } from 'node:crypto'
import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys, type createPgConnection } from '@medusajs/framework/utils'
import { liveAssignment } from '../merchant-applicant/activation'
import { assemble, readCatalog, setupDatabaseName, setupDatabaseVerified, SetupUnavailable,
  type Catalog } from '../merchant-applicant/setup-view'
import { guardedRead, presentationDatabaseVerified, presentationProofEnabled, presentationText, presets, readDraft,
  type Fields, type Live, type Status } from '../merchant-presentation/presentation'

// C2-PUB v1 publish and restore of the shop introduction (docs/handoffs/C2-PUBLICATION.md and C2-PUBLICATION.json).
// Served only in the verified disposable proof, to the applicant with a live assignment and a saved shop name.
// Publication copies only name, tagline, introduction and preset. It never writes native commerce records.

type Database = ReturnType<typeof createPgConnection>
type Row = Record<string, any>

export const publicationMarker = 'merqloom.c2_publication=enabled'
export const policyFixture = 'merqloom.c2_policy_fixture'
export const blockerCodes = ['REGION_NOT_PH_USD', 'PRODUCT_REQUIRED', 'DRAFT_ONLY', 'PRICE_MISSING_USD', 'SOURCE_NOT_DIRECT',
  'STOCK_UNMANAGED', 'STOCK_BACKORDER', 'STOCK_NO_LOCATION', 'STOCK_NONE', 'SHIPPING_NONE_PH', 'SHIPPING_PRICE_NOT_USD',
  'SHIPPING_UNVERIFIED', 'POLICY_UNVERIFIED'] as const
export const fieldOrder = ['name', 'tagline', 'introduction', 'preset'] as const
export const maxNumber = 2147483647
export const historyLimit = 10
export const byteLimit = 16384

export type Content = { name:string; tagline:string; introduction:string; preset:Fields['preset'] }
export type Summary = { number:number; publishedAt:string; source:'publish' | 'restore'; restoredFrom:number | null }
export type Snapshot = Summary & Content
export type Overview = { version:1; status:'assigned'
  draft:{ nameRevision:number; revision:number } & Content
  liveRevision:number; live:Snapshot | null; differs:typeof fieldOrder[number][]
  canPublish:boolean; canRestore:boolean; blockers:string[]; history:Summary[] }
export type PublishRequest = { action:'publish'; requestId:string; nameRevision:number; draftRevision:number; liveRevision:number }
export type RestoreRequest = { action:'restore'; requestId:string; number:number; liveRevision:number }
export type Request = PublishRequest | RestoreRequest
export type Failure = { status:number; body:{ version:1; code:string; blockers?:string[] } }

// Any failure to read or decide reliably, including drift between checks or unsafe stored content, is 503 with no data.
export class PublicationUnavailable extends Error {}
const unavailable = (why:string):never => { throw new PublicationUnavailable(why) }
// Thrown inside the write transaction to roll back after an insert with a fixed response.
class Refused extends Error { constructor(readonly failure:Failure) { super(failure.body.code) } }

const fail = (status:number, code:string, blockers?:string[]):Failure =>
  ({ status, body:{ version:1, code, ...(blockers && { blockers }) } })

export function publicationProofEnabled(env:NodeJS.ProcessEnv = process.env) {
  return env.MERQLOOM_C2_PUBLICATION_PROOF === 'yes' && presentationProofEnabled(env)
}

const database = (container:MedusaContainer) => container.resolve<Database>(ContainerRegistrationKeys.PG_CONNECTION)

// The publication marker (setrole 0) on the connected proof database; a session override never counts.
let verification:Promise<boolean> | undefined
export function publicationDatabaseVerified(container:MedusaContainer) {
  verification ??= database(container).raw(`
    select current_database() = ? as named, exists (
      select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
      where d.datname = current_database() and s.setrole = 0 and ? = any(s.setconfig)
    ) as marked`, [setupDatabaseName, publicationMarker])
    .then(({ rows }:{ rows:Row[] }) => rows[0]?.named === true && rows[0]?.marked === true)
    .catch(() => { verification = undefined; return false })
  return verification
}

export async function publicationEnabled(container:MedusaContainer) {
  return publicationProofEnabled() && await setupDatabaseVerified(container) &&
    await presentationDatabaseVerified(container) && await publicationDatabaseVerified(container)
}

// --- Pure rules (unit tested against the built module) -------------------------------------------------------------

const integer = (value:unknown, min:number) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= maxNumber
const uuid4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const publishKeys = ['action', 'draftRevision', 'liveRevision', 'nameRevision', 'requestId'].join()
const restoreKeys = ['action', 'liveRevision', 'number', 'requestId'].join()

// Exactly the two example request shapes: no extra keys, no coercion, lowercase UUID v4, safe integers.
export function parseRequest(body:unknown):Request | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const input = body as Record<string, unknown>
  const keys = Object.keys(input).sort().join()
  if (typeof input.requestId !== 'string' || !uuid4.test(input.requestId) || !integer(input.liveRevision, 0)) return null
  if (input.action === 'publish' && keys === publishKeys && integer(input.nameRevision, 0) && integer(input.draftRevision, 0)) {
    return { action:'publish', requestId:input.requestId, nameRevision:input.nameRevision as number,
      draftRevision:input.draftRevision as number, liveRevision:input.liveRevision as number }
  }
  if (input.action === 'restore' && keys === restoreKeys && integer(input.number, 1)) {
    return { action:'restore', requestId:input.requestId, number:input.number as number, liveRevision:input.liveRevision as number }
  }
  return null
}

// An exact positive decimal version in the path: no sign, no leading zero, within the integer range.
export function parseNumber(raw:unknown):number | null {
  if (typeof raw !== 'string' || !/^[1-9][0-9]{0,9}$/.test(raw)) return null
  const value = Number(raw)
  return value <= maxNumber ? value : null
}

// The shop name rule of the activation route (trimmed, NFC, 2 to 80 UTF-16 units, no control or format characters),
// and the presentation text rules for the other fields. A stored value must already be in canonical form.
export function safeContent(content:Row):content is Content {
  const { name, tagline, introduction, preset } = content
  return typeof name === 'string' && name === name.trim().normalize() && name.length >= 2 && name.length <= 80 &&
    /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u.test(name) &&
    typeof tagline === 'string' && presentationText('tagline', tagline) === tagline &&
    typeof introduction === 'string' && presentationText('introduction', introduction) === introduction &&
    presets.includes(preset)
}

export const sameContent = (a:Content, b:Content) => fieldOrder.every(field => a[field] === b[field])
export const differsFrom = (draft:Content, live:Content | null) => live ? fieldOrder.filter(field => draft[field] !== live[field]) : []

// At most one code per unmet step in step order: region, product, price, stock, shipping, then policy. Repeated
// REGION_NOT_PH_USD and PRODUCT_REQUIRED are deduplicated; dependent PRICE_REQUIRED and STOCK_REQUIRED are omitted.
// Missing data never reads as ready.
export function readinessBlockers(catalog:Catalog, policy:boolean):string[] {
  const blockers:string[] = []
  const add = (code:string | null | undefined) => {
    if (!code || blockers.includes(code)) return
    if (!(blockerCodes as readonly string[]).includes(code)) unavailable('unexpected readiness code')
    blockers.push(code)
  }
  if (!catalog.regionOk) add('REGION_NOT_PH_USD')
  if (catalog.drafts + catalog.published === 0) add('PRODUCT_REQUIRED')
  if (catalog.price) add(catalog.price)
  else if (catalog.stock) add(catalog.stock)
  else if (!catalog.shipping) unavailable('shipping not read')
  else if (catalog.shipping.state !== 'done') add(catalog.shipping.reason ?? unavailable('shipping reason'))
  if (!policy) add('POLICY_UNVERIFIED')
  return blockers
}

// The qualifying native facts a publish decided on; a different value before commit is observed drift.
export function qualifyingFacts(catalog:Catalog) {
  return JSON.stringify([catalog.regionOk, catalog.price, catalog.stock, catalog.shipping, catalog.eligible,
    [...catalog.candidates].map(item => [item.id, item.amount]).sort()])
}

// Contract invariants for an assigned overview; a contradiction is never sent.
export function overviewConsistent(view:Overview) {
  const { live, history, liveRevision, blockers } = view
  if (view.canPublish !== (blockers.length === 0)) return false
  if (!blockers.every(code => (blockerCodes as readonly string[]).includes(code))) return false
  if (blockers.map(code => blockerCodes.indexOf(code as any)).some((at, index, all) => index > 0 && at <= all[index - 1])) return false
  if (liveRevision !== (live?.number ?? 0)) return false
  if (view.canRestore !== (live !== null && !blockers.includes('POLICY_UNVERIFIED'))) return false
  if (JSON.stringify(view.differs) !== JSON.stringify(differsFrom(view.draft, live))) return false
  if (!live) return history.length === 0
  if (history.length < 1 || history.length > Math.min(historyLimit, live.number)) return false
  return history.every((item, index) => item.number === live.number - index &&
    (item.source === 'publish' ? item.restoredFrom === null : item.restoredFrom !== null && item.restoredFrom < item.number) &&
    (index === 0 || item.publishedAt <= history[index - 1].publishedAt)) &&
    history[0].publishedAt === live.publishedAt && history[0].source === live.source && history[0].restoredFrom === live.restoredFrom
}

export const fitsBound = (body:unknown) => Buffer.byteLength(JSON.stringify(body), 'utf8') <= byteLimit

// --- Stored rows ----------------------------------------------------------------------------------------------------

const snapshots = (db:any) => db('merchant_publication_snapshot')
const pointers = (db:any) => db('merchant_publication_pointer')
// The trusted scope: the live binding and its generation as PostgreSQL text (exact through a text parameter).
const scopeOf = (live:Live) => ({ applicant_id:live.row.applicant_id, store_id:live.row.store_id, owner_id:live.row.owner_id,
  assigned_at:live.row.generation })
const summaryColumns = ['number', 'action', 'restored_from', 'published_at']
const snapshotColumns = [...summaryColumns, 'name', 'tagline', 'introduction', 'preset']

const iso = (value:unknown) => {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) unavailable('stored time')
  return (value as Date).toISOString()
}
function summaryOf(row:Row):Summary {
  if (!integer(row.number, 1) || !['publish', 'restore'].includes(row.action)) unavailable('stored summary')
  return { number:row.number, publishedAt:iso(row.published_at), source:row.action, restoredFrom:row.restored_from ?? null }
}
function snapshotOf(row:Row):Snapshot {
  const content = { name:row.name, tagline:row.tagline, introduction:row.introduction, preset:row.preset }
  if (!safeContent(content)) unavailable('unsafe stored content')
  return { ...summaryOf(row), ...(content as Content) }
}

// The scoped policy substitute, read on every decision and never cached: the complete value
// attested:<store_id>:<assigned_at epoch microseconds> as a database-level setting (setrole 0) of the connected
// proof database. Absent, malformed, removed, wrong-store and stale-generation values are all unverified.
export async function policyVerified(db:any, applicantId:string):Promise<boolean> {
  const { rows } = await db.raw(`
    select exists (
      select 1 from pg_db_role_setting s
      where s.setdatabase = (select oid from pg_database where datname = current_database()) and s.setrole = 0
        and current_database() = ?
        and (? || '=attested:' || a.store_id || ':' || ((extract(epoch from a.assigned_at) * 1000000)::bigint)::text)
          = any(s.setconfig)
    ) as verified
    from merchant_activation a where a.applicant_id = ? and a.revoked_at is null`, [setupDatabaseName, policyFixture, applicantId])
  return rows[0]?.verified === true
}

async function catalogOf(container:MedusaContainer, storeId:string) {
  try { return await readCatalog(container, storeId) }
  catch (error) { if (error instanceof SetupUnavailable) unavailable('catalog'); throw error }
}

// --- Private overview and detail reads -------------------------------------------------------------------------------

type Stored = { generation:string; draft:Awaited<ReturnType<typeof readDraft>>; pointer:Row | undefined
  history:Row[]; live:Row | undefined; policy:boolean }

// Draft, pointer, history and policy from one read-only repeatable-read transaction. Read endpoints never create a
// pointer. A withdrawn generation never serves a version.
async function readStored(db:any, live:Live, applicantId:string):Promise<Stored> {
  return db.transaction(async (trx:any) => {
    const scope = scopeOf(live)
    const draft = await readDraft(trx, live)
    const pointer = await pointers(trx).where(scope).first('live_number', 'revision', 'withdrawn_at')
    const history = pointer?.live_number ? await snapshots(trx).where(scope).orderBy('number', 'desc').limit(historyLimit)
      .select(summaryColumns) : []
    const current = pointer?.live_number ? await snapshots(trx).where({ ...scope, number:pointer.live_number }).first(snapshotColumns) : undefined
    const policy = await policyVerified(trx, applicantId)
    return { generation:live.row.generation, draft, pointer, history, live:current, policy }
  }, { isolationLevel:'repeatable read', readOnly:true })
}

// Access, generation and revisions are rechecked after the reads; revocation wins and any other drift is 503.
async function recheck(db:any, live:Live, stored:Stored) {
  if (live.row.generation !== stored.generation) unavailable('generation changed during the read')
  const draft = await readDraft(db, live)
  const pointer = await pointers(db).where(scopeOf(live)).first('revision', 'withdrawn_at')
  if (draft.revision !== stored.draft.revision || (pointer?.revision ?? 0) !== (stored.pointer?.revision ?? 0) ||
      Boolean(pointer?.withdrawn_at) !== Boolean(stored.pointer?.withdrawn_at)) unavailable('publication changed during the read')
}

const withdrawnStatus:Status = { version:1, status:'unavailable' }

export async function readOverview(container:MedusaContainer, applicantId:string):Promise<Status | Overview> {
  const db = database(container)
  const result = await guardedRead(container, applicantId, async live => {
    const stored = await readStored(db, live, applicantId)
    return { stored, catalog:stored.pointer?.withdrawn_at ? null : await catalogOf(container, live.row.store_id) }
  }, (live, { stored }) => recheck(db, live, stored))
  if (!('live' in result)) return result
  const { live:access, value:{ stored, catalog } } = result
  if (stored.pointer?.withdrawn_at || !catalog) return withdrawnStatus
  // The SetupView v1 consistency rules guard the shared catalog facts; v1 itself is unchanged.
  assemble(access.row.name, access.row.revision, catalog)
  const draft = { nameRevision:access.row.revision as number, revision:stored.draft.revision, name:access.row.name as string,
    tagline:stored.draft.tagline, introduction:stored.draft.introduction, preset:stored.draft.preset }
  const live = stored.live ? snapshotOf(stored.live) : null
  if ((stored.pointer?.live_number ?? null) !== (live?.number ?? null)) unavailable('pointer and snapshot disagree')
  const blockers = readinessBlockers(catalog, stored.policy)
  const view:Overview = { version:1, status:'assigned', draft, liveRevision:stored.pointer?.revision ?? 0, live,
    differs:differsFrom(draft, live), canPublish:blockers.length === 0, canRestore:live !== null && stored.policy, blockers,
    history:stored.history.map(summaryOf) }
  if (!overviewConsistent(view)) unavailable('inconsistent overview')
  if (!fitsBound(view)) unavailable('overview exceeds the byte bound')
  return view
}

// A private, authorized full snapshot for review. Readable while policy has lapsed (that does not authorize restore).
export async function readVersion(container:MedusaContainer, applicantId:string, number:number)
  :Promise<{ ok:true; body:{ version:1; snapshot:Snapshot } } | { ok:false; failure:Failure }> {
  const db = database(container)
  const result = await guardedRead(container, applicantId, async live => {
    const stored = await readStored(db, live, applicantId)
    const row = stored.pointer?.withdrawn_at ? undefined
      : await snapshots(db).where({ ...scopeOf(live), number }).first(snapshotColumns)
    return { stored, row }
  }, (live, { stored }) => recheck(db, live, stored))
  if (!('live' in result) || result.value.stored.pointer?.withdrawn_at) return { ok:false, failure:fail(403, 'UNAVAILABLE') }
  if (!result.value.row) return { ok:false, failure:fail(404, 'VERSION_NOT_FOUND') }
  const body = { version:1 as const, snapshot:snapshotOf(result.value.row) }
  if (!fitsBound(body)) unavailable('detail exceeds the byte bound')
  return { ok:true, body }
}

// --- Write protocol ---------------------------------------------------------------------------------------------------

const sameIntent = (row:Row, request:Request) => row.action === request.action && row.live_revision === request.liveRevision &&
  (request.action === 'publish'
    ? row.name_revision === request.nameRevision && row.draft_revision === request.draftRevision
    : row.restored_from === request.number)

export type Written = { version:1; action:'publish' | 'restore'; number:number }

// Publish or restore in one short transaction: lock the activation for update (serializing with name and draft saves,
// revocation and a first publication), then the scoped pointer, then the draft. A committed request is found before
// any stale check and returns its original result without moving the pointer. Readiness and policy are recomputed
// under the lock; a publish rechecks its qualifying facts just before commit. A native change after that last check
// can still race the commit (the residual window recorded in the proof).
export async function writePublication(container:MedusaContainer, applicantId:string, request:Request)
  :Promise<{ ok:true; result:Written } | { ok:false; failure:Failure }> {
  const before = await liveAssignment(container, applicantId)
  if (before.status !== 'assigned' || !before.row.name) return { ok:false, failure:fail(403, 'UNAVAILABLE') }
  const db = database(container)
  try {
    return await db.transaction(async (trx:any) => {
      await trx.raw("set local lock_timeout = '5s'")
      await trx.raw("set local statement_timeout = '20s'")
      const row = await trx('merchant_activation').where({ applicant_id:applicantId }).forUpdate()
        .first('*', trx.raw('assigned_at::text as generation'))
      if (!row || row.revoked_at || !row.name || row.store_id !== before.row.store_id || row.owner_id !== before.row.owner_id ||
          row.generation !== before.row.generation) return { ok:false as const, failure:fail(403, 'UNAVAILABLE') }
      const live:Live = { ...before, row }
      const scope = scopeOf(live)
      const pointer = await pointers(trx).where(scope).forUpdate().first('id', 'live_number', 'revision', 'withdrawn_at')
      if (pointer?.withdrawn_at) return { ok:false as const, failure:fail(403, 'UNAVAILABLE') }

      // A committed request is its own receipt: identical intent replays, a changed intent under the same ID conflicts.
      const prior = await snapshots(trx).where({ ...scope, request_id:request.requestId })
        .first('number', 'action', 'restored_from', 'name_revision', 'draft_revision', 'live_revision')
      if (prior) {
        return sameIntent(prior, request) ? { ok:true as const, result:{ version:1 as const, action:prior.action, number:prior.number } }
          : { ok:false as const, failure:fail(409, 'REQUEST_REUSED') }
      }

      const liveRevision = pointer?.revision ?? 0
      if (request.liveRevision !== liveRevision) return { ok:false as const, failure:fail(409, 'REVISION_CONFLICT') }
      await trx('merchant_presentation_draft').where({ applicant_id:scope.applicant_id, store_id:scope.store_id,
        owner_id:scope.owner_id }).whereNull('deleted_at').forShare().first('id')
      const draft = await readDraft(trx, live)
      let content:Content
      let catalog:Catalog | null = null
      if (request.action === 'publish') {
        if (request.nameRevision !== row.revision || request.draftRevision !== draft.revision) {
          return { ok:false as const, failure:fail(409, 'REVISION_CONFLICT') }
        }
        content = { name:row.name, tagline:draft.tagline, introduction:draft.introduction, preset:draft.preset }
      } else {
        const target = await snapshots(trx).where({ ...scope, number:request.number }).first(snapshotColumns)
        if (!target) return { ok:false as const, failure:fail(404, 'VERSION_NOT_FOUND') }
        content = { name:target.name, tagline:target.tagline, introduction:target.introduction, preset:target.preset }
      }

      const policy = await policyVerified(trx, applicantId)
      if (request.action === 'publish') {
        catalog = await catalogOf(container, row.store_id)
        assemble(row.name, row.revision, catalog)
        const blockers = readinessBlockers(catalog, policy)
        if (blockers.length) return { ok:false as const, failure:fail(422, 'NOT_READY', blockers) }
      } else if (!policy) {
        // A restore exposes only the policy blocker; it may proceed with lapsed stock or delivery.
        return { ok:false as const, failure:fail(422, 'NOT_READY', ['POLICY_UNVERIFIED']) }
      }
      if (!safeContent(content)) unavailable('unsafe content')
      const current = pointer?.live_number ? await snapshots(trx).where({ ...scope, number:pointer.live_number }).first(snapshotColumns) : null
      if (current && sameContent(current as Content, content)) return { ok:false as const, failure:fail(409, 'ALREADY_LIVE') }
      const number = liveRevision + 1
      if (number > maxNumber) unavailable('version overflow')

      await snapshots(trx).insert({ id:'mpsnap_' + randomUUID().replaceAll('-', ''), ...scope, number, request_id:request.requestId,
        action:request.action, restored_from:request.action === 'restore' ? request.number : null, ...content,
        name_revision:request.action === 'publish' ? request.nameRevision : null,
        draft_revision:request.action === 'publish' ? request.draftRevision : null, live_revision:liveRevision })
      if (pointer) {
        const moved = await pointers(trx).where({ id:pointer.id, revision:liveRevision }).whereNull('withdrawn_at')
          .update({ live_number:number, revision:number, updated_at:trx.fn.now() })
        if (moved !== 1) unavailable('pointer changed under lock')
      } else {
        await pointers(trx).insert({ id:'mppointer_' + randomUUID().replaceAll('-', ''), ...scope, live_number:number, revision:number })
      }

      // Final checks inside the authorization interval, before commit.
      const policyNow = await policyVerified(trx, applicantId)
      if (request.action === 'publish') {
        const fresh = await catalogOf(container, row.store_id)
        const blockers = readinessBlockers(fresh, policyNow)
        if (blockers.length) throw new Refused(fail(422, 'NOT_READY', blockers))
        if (qualifyingFacts(fresh) !== qualifyingFacts(catalog!)) unavailable('qualifying facts changed before commit')
      } else if (!policyNow) throw new Refused(fail(422, 'NOT_READY', ['POLICY_UNVERIFIED']))
      const after = await liveAssignment(container, applicantId)
      if (after.status !== 'assigned' || after.row.generation !== row.generation || after.row.store_id !== row.store_id ||
          after.row.owner_id !== row.owner_id) throw new Refused(fail(403, 'UNAVAILABLE'))
      return { ok:true as const, result:{ version:1 as const, action:request.action, number } }
    })
  } catch (error) {
    if (error instanceof Refused) return { ok:false, failure:error.failure }
    throw error
  }
}

// --- Public identity ----------------------------------------------------------------------------------------------

export type PublicPresentation = { version:1 } & Content

// The live snapshot for the scoped live assignment, or null: nothing live, revoked, withdrawn or a channel other than
// the store's default. Unsafe stored content is a failure, never served.
export async function readPublic(container:MedusaContainer, channels:string[] | undefined):Promise<PublicPresentation | null> {
  const db = database(container)
  if (!channels?.length) return null
  const slot = await db('merchant_activation').first('applicant_id')
  if (!slot) return null
  const live = await liveAssignment(container, slot.applicant_id)
  if (live.status !== 'assigned' || !live.row.name) return null
  const store = await db('store').where({ id:live.row.store_id }).whereNull('deleted_at').first('default_sales_channel_id')
  if (!store?.default_sales_channel_id || !channels.includes(store.default_sales_channel_id)) return null
  const scope = scopeOf(live as Live)
  const row = await db.transaction(async (trx:any) => {
    const pointer = await pointers(trx).where(scope).first('live_number', 'withdrawn_at')
    if (!pointer?.live_number || pointer.withdrawn_at) return null
    return snapshots(trx).where({ ...scope, number:pointer.live_number }).first(snapshotColumns)
  }, { isolationLevel:'repeatable read', readOnly:true })
  if (!row) return null
  const after = await liveAssignment(container, slot.applicant_id)
  if (after.status !== 'assigned' || after.row.generation !== live.row.generation) return null
  const { name, tagline, introduction, preset } = snapshotOf(row)
  return { version:1, name, tagline, introduction, preset }
}
