import { exact, normalizeText } from '../presentation/view'

const fields = ['name', 'tagline', 'introduction', 'preset'] as const
const summaryFields = ['number', 'publishedAt', 'source', 'restoredFrom'] as const
const reasons = [
  'REGION_NOT_PH_USD', 'PRODUCT_REQUIRED', 'DRAFT_ONLY', 'PRICE_MISSING_USD',
  'SOURCE_NOT_DIRECT', 'STOCK_UNMANAGED', 'STOCK_BACKORDER', 'STOCK_NO_LOCATION', 'STOCK_NONE',
  'SHIPPING_NONE_PH', 'SHIPPING_PRICE_NOT_USD', 'SHIPPING_UNVERIFIED', 'POLICY_UNVERIFIED',
] as const
type Reason = typeof reasons[number]
type Content = { name: string; tagline: string; introduction: string; preset: 'sage' }
type Summary = { number: number; publishedAt: string } & (
  { source: 'publish'; restoredFrom: null } | { source: 'restore'; restoredFrom: number }
)
export type Snapshot = Content & Summary
export type ShopPresentation = Content & { version: 1 }
export type Publication = {
  version: 1
  status: 'assigned'
  draft: Content & { nameRevision: number; revision: number }
  liveRevision: number
  live: Snapshot | null
  differs: (typeof fields[number])[]
  canPublish: boolean
  canRestore: boolean
  blockers: Reason[]
  history: Summary[]
}
type Closed = { version: 1; status: 'unavailable' | 'waiting' | 'name-required' }

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid publication response')
}

function revision(value: unknown, min = 1): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= 2147483647
}

function content(row: Record<string, unknown>) {
  const { name, tagline, introduction, preset } = row
  check(typeof name === 'string' && name.length >= 2 && name.length <= 80 && name.isWellFormed()
    && name === name.trim().normalize('NFC') && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name))
  check(typeof tagline === 'string' && normalizeText(tagline, false) === tagline)
  check(typeof introduction === 'string' && normalizeText(introduction, true) === introduction)
  check(preset === 'sage')
}

// The public projection must never accept a private draft or a snapshot with metadata.
export function decodePublic(value: unknown): ShopPresentation {
  check(exact(value, 'version name tagline introduction preset') && value.version === 1)
  content(value)
  return value as ShopPresentation
}

function summary(row: Record<string, unknown>) {
  const { number, publishedAt, source, restoredFrom } = row
  check(revision(number) && typeof publishedAt === 'string' && publishedAt.length === 24
    && Number.isFinite(Date.parse(publishedAt)) && new Date(publishedAt).toISOString() === publishedAt)
  if (source === 'publish') check(restoredFrom === null)
  else check(source === 'restore' && revision(restoredFrom) && restoredFrom < number)
}

function snapshot(value: unknown): Snapshot {
  check(exact(value, 'number publishedAt source restoredFrom name tagline introduction preset'))
  summary(value)
  content(value)
  return value as Snapshot
}

export function decodeDetail(value: unknown, requested: number): Snapshot {
  check(exact(value, 'version snapshot') && value.version === 1)
  const detail = snapshot(value.snapshot)
  check(detail.number === requested)
  return detail
}

function checkBlockers(value: unknown): asserts value is Reason[] {
  check(Array.isArray(value) && value.length <= 3)
  // Region and missing product can coexist. Price, stock and shipping checks
  // depend on those two and on each other. Policy is independent.
  let previous = -1
  for (const code of value) {
    const index = reasons.indexOf(code)
    check(index > previous)
    if (index >= 2 && code !== 'POLICY_UNVERIFIED') check(previous === -1)
    previous = index
  }
}

export function decodeOverview(value: unknown): Publication | Closed {
  if (exact(value, 'version status')) {
    check(value.version === 1 && typeof value.status === 'string'
      && ['waiting', 'unavailable', 'name-required'].includes(value.status))
    return value as Closed
  }
  check(exact(value, 'version status draft liveRevision live differs canPublish canRestore blockers history'))
  check(value.version === 1 && value.status === 'assigned')
  const { draft, liveRevision, differs, blockers, history } = value
  check(exact(draft, 'nameRevision revision name tagline introduction preset'))
  check(revision(draft.nameRevision) && revision(draft.revision, 0))
  content(draft)
  check(draft.revision !== 0 || (draft.tagline === '' && draft.introduction === ''))
  const live = value.live === null ? null : snapshot(value.live)
  check(revision(liveRevision, 0) && liveRevision === (live?.number ?? 0))
  checkBlockers(blockers)
  check(value.canPublish === (blockers.length === 0))
  check(value.canRestore === (live !== null && !blockers.includes('POLICY_UNVERIFIED')))
  const changed = fields.filter(field => live && draft[field] !== live[field])
  check(Array.isArray(differs) && changed.length === differs.length && changed.every((key, i) => key === differs[i]))
  check(Array.isArray(history) && history.length === Math.min(10, liveRevision))
  for (const [index, item] of history.entries()) {
    check(exact(item, 'number publishedAt source restoredFrom') && item.number === liveRevision - index)
    summary(item)
    if (index === 0) check(live && summaryFields.every(key => item[key] === live[key]))
  }
  return value as Publication
}

// Count decoded HTTP body bytes before parsing. Do not trust Content-Length or
// expose a parser exception that might contain a fragment of private content.
export async function readPublicationJson(response: Response): Promise<unknown> {
  const limit = 16 * 1024
  const reader = response.body?.getReader()
  check(reader)
  const bytes = new Uint8Array(limit)
  let used = 0
  try {
    check(response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json')
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      check(value.byteLength <= limit - used)
      bytes.set(value, used)
      used += value.byteLength
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, used)))
  } catch {
    await reader.cancel().catch(() => {})
    throw new Error('Invalid publication response')
  } finally {
    reader.releaseLock()
  }
}

export type Intent = { requestId:string; liveRevision:number } & (
  {action:'publish'; nameRevision:number; draftRevision:number} | {action:'restore'; number:number}
)

export function parseIntent(form:FormData):Intent {
  const input:Record<string,string> = Object.create(null)
  for (const [field,value] of form) {
    if (field.startsWith('$ACTION_')) continue
    check(!(field in input) && typeof value === 'string' && value.length <= 36)
    input[field] = value
  }
  const {action,requestId} = input
  check(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId))
  const integer = (field:string,min=1) => {
    const value = Number(input[field])
    check(revision(value,min) && String(value) === input[field])
    return value
  }
  const liveRevision = integer('liveRevision',0)
  check(liveRevision < 2147483647)
  if (action === 'publish') {
    check(exact(input,'action requestId liveRevision nameRevision draftRevision'))
    return {action,requestId,liveRevision,nameRevision:integer('nameRevision'),draftRevision:integer('draftRevision',0)}
  }
  check(action === 'restore' && exact(input,'action requestId liveRevision number'))
  const number = integer('number')
  check(number <= liveRevision)
  return {action,requestId,liveRevision,number}
}

export function outcome(intent:Intent,status:number,value:unknown) {
  if (status === 200) {
    check(exact(value,'version action number') && value.version === 1 && value.action === intent.action
      && value.number === intent.liveRevision + 1)
    return intent.action === 'publish' ? 'published' as const : 'restored' as const
  }
  if (status === 422) {
    check(exact(value,'version code blockers') && value.version === 1 && value.code === 'NOT_READY')
    checkBlockers(value.blockers)
    check(value.blockers.length && (intent.action === 'publish' || value.blockers.join() === 'POLICY_UNVERIFIED'))
    return 'not-ready' as const
  }
  check(status === 409 && exact(value,'version code') && value.version === 1)
  if (value.code === 'REQUEST_REUSED') return 'reused' as const
  if (value.code === 'REVISION_CONFLICT') return 'conflict' as const
  check(value.code === 'ALREADY_LIVE')
  return 'already-live' as const
}

export function verifySnapshot(view:Publication,detail:Snapshot) {
  check(detail.number <= view.liveRevision)
  const row = view.history.find(item=>item.number === detail.number)
  if (row) check(summaryFields.every(field=>row[field] === detail[field]))
  if (view.live?.number === detail.number) check(fields.every(field=>view.live?.[field] === detail[field]))
}

export function liveStatus(view:Publication) {
  if (!view.live) return 'Not published yet.'
  return 'Version '+view.live.number+' is live. '+(view.differs.length
    ? 'Saved details differ from the live version.' : 'Saved details match the live version.')
}
