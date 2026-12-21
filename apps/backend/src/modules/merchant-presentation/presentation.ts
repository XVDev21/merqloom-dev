import { randomUUID } from 'node:crypto'
import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys, type createPgConnection } from '@medusajs/framework/utils'
import { liveAssignment } from '../merchant-applicant/activation'
import { readEligible, setupDatabaseName, setupDatabaseVerified, setupProofEnabled, SetupUnavailable,
  type EligibleVariant } from '../merchant-applicant/setup-view'

// C2-P v1 private presentation (docs/handoffs/C2-PRESENTATION.md and C2-PRESENTATION.json).
// Served only in the verified disposable proof, to the applicant with a live assignment and a saved shop name.

type Database = ReturnType<typeof createPgConnection>
type Row = Record<string, any>

export const presentationMarker = 'merqloom.c2_presentation=enabled'
export const presets = ['sage'] as const
export const limits = { tagline:120, introduction:600 } as const
export const maxRevision = 2147483646
export const displayProducts = 24
export const displayVariants = 4
const saveKeys = ['introduction', 'preset', 'revision', 'tagline']

export type Fields = { tagline:string; introduction:string; preset:typeof presets[number] }
export type Status = { version:1; status:'waiting' | 'unavailable' | 'name-required' }
export type Draft = { version:1; status:'assigned'; name:string; nameRevision:number; revision:number } & Fields
export type PreviewProduct = { title:string; total:number; shown:number;
  variants:{ title:string; currency:'usd'; amount:number; available:true }[] }
export type PreviewCatalog = { eligibleProducts:number; eligibleVariants:number; shown:number
  firstStep:'region' | 'product' | 'price' | 'stock' | null; reason:string | null; products:PreviewProduct[] }
export type Preview = Draft & { catalog:PreviewCatalog }
export type InvalidField = 'tagline' | 'introduction' | 'preset' | 'revision' | 'form'

// Any failure to read reliably, including drift between the checks, becomes 503 with no data.
export class PresentationUnavailable extends Error {}
const unavailable = (why:string):never => { throw new PresentationUnavailable(why) }

export function presentationProofEnabled(env:NodeJS.ProcessEnv = process.env) {
  return env.MERQLOOM_C2_PRESENTATION_PROOF === 'yes' && setupProofEnabled(env)
}

const database = (container:MedusaContainer) => container.resolve<Database>(ContainerRegistrationKeys.PG_CONNECTION)

// Both database-level markers (setrole 0) on the connected proof database; a session override never counts.
let verification:Promise<boolean> | undefined
export function presentationDatabaseVerified(container:MedusaContainer) {
  verification ??= database(container).raw(`
    select current_database() = ? as named, exists (
      select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
      where d.datname = current_database() and s.setrole = 0 and ? = any(s.setconfig)
    ) as marked`, [setupDatabaseName, presentationMarker])
    .then(({ rows }:{ rows:Row[] }) => rows[0]?.named === true && rows[0]?.marked === true)
    .catch(() => { verification = undefined; return false })
  return verification
}

export async function presentationEnabled(container:MedusaContainer) {
  return presentationProofEnabled() && await setupDatabaseVerified(container) && await presentationDatabaseVerified(container)
}

// Contract validation order: well-formed UTF-16, CRLF to LF (introduction only), NFC, forbidden characters before
// trimming, then a code point count. Only LF is allowed, and only in the introduction.
export function presentationText(field:'tagline' | 'introduction', raw:unknown):string | null {
  // In unicode mode a surrogate range matches only an unpaired surrogate, so this is String#isWellFormed.
  if (typeof raw !== 'string' || /[\uD800-\uDFFF]/u.test(raw)) return null
  const intro = field === 'introduction'
  const value = (intro ? raw.replaceAll('\r\n', '\n') : raw).normalize('NFC')
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(intro ? value.replaceAll('\n', '') : value)) return null
  const text = value.trim()
  return [...text].length <= limits[field] ? text : null
}

export function parseSave(body:unknown):{ ok:true; revision:number; fields:Fields } | { ok:false; field:InvalidField } {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).sort().join() !== saveKeys.join()) {
    return { ok:false, field:'form' }
  }
  const input = body as Record<string, unknown>
  const revision = input.revision
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 || revision > maxRevision) {
    return { ok:false, field:'revision' }
  }
  const tagline = presentationText('tagline', input.tagline)
  if (tagline === null) return { ok:false, field:'tagline' }
  const introduction = presentationText('introduction', input.introduction)
  if (introduction === null) return { ok:false, field:'introduction' }
  if (!presets.includes(input.preset as Fields['preset'])) return { ok:false, field:'preset' }
  return { ok:true, revision, fields:{ tagline, introduction, preset:input.preset as Fields['preset'] } }
}

export type Live = Extract<Awaited<ReturnType<typeof liveAssignment>>, { status:'assigned' }>
const empty:Fields & { revision:number } = { revision:0, tagline:'', introduction:'', preset:'sage' }
const bindingOf = (live:Live) => ({ applicant_id:live.row.applicant_id, store_id:live.row.store_id, owner_id:live.row.owner_id })
const drafts = (db:any) => db('merchant_presentation_draft')

// Exported for C2-PUB (docs/handoffs/C2-PUBLICATION.md), with guardedRead and sameBinding below.
export async function readDraft(db:any, live:Live) {
  const row = await drafts(db).where(bindingOf(live)).whereNull('deleted_at').first('revision', 'tagline', 'introduction', 'preset')
  if (!row) return { ...empty }
  if (!Number.isSafeInteger(row.revision) || row.revision < 1 || !presets.includes(row.preset)) unavailable('stored draft')
  return { revision:row.revision as number, tagline:row.tagline as string, introduction:row.introduction as string, preset:row.preset as Fields['preset'] }
}

const draftView = (live:Live, draft:Fields & { revision:number }):Draft => ({
  version:1, status:'assigned', name:live.row.name!, nameRevision:live.row.revision, revision:draft.revision,
  tagline:draft.tagline, introduction:draft.introduction, preset:draft.preset,
})

export const sameBinding = (before:Live, after:Live) => after.row.applicant_id === before.row.applicant_id &&
  after.row.store_id === before.row.store_id && after.row.owner_id === before.row.owner_id &&
  after.row.name === before.row.name && after.row.revision === before.row.revision

// Resolve live access before and after the scoped read. Revocation wins; any other change is a fresh-read 503.
export async function guardedRead<T>(container:MedusaContainer, applicantId:string, read:(live:Live) => Promise<T>,
  finish:(live:Live, value:T) => Promise<void>):Promise<Status | { live:Live; value:T }> {
  const before = await liveAssignment(container, applicantId)
  if (before.status !== 'assigned') return { version:1, status:before.status }
  if (!before.row.name) return { version:1, status:'name-required' }
  const value = await read(before)
  const after = await liveAssignment(container, applicantId)
  if (after.status !== 'assigned') return { version:1, status:after.status }
  if (!sameBinding(before, after)) unavailable('assignment or name changed during the read')
  await finish(after, value)
  return { live:after, value }
}

export async function readPresentation(container:MedusaContainer, applicantId:string):Promise<Status | Draft> {
  const db = database(container)
  const result = await guardedRead(container, applicantId, live => readDraft(db, live), async (live, draft) => {
    if ((await readDraft(db, live)).revision !== draft.revision) unavailable('draft changed during the read')
  })
  return 'live' in result ? draftView(result.live, result.value) : result
}

export async function readPreview(container:MedusaContainer, applicantId:string):Promise<Status | Preview> {
  const db = database(container)
  const result = await guardedRead(container, applicantId, async live => {
    const draft = await readDraft(db, live)
    try { return { draft, catalog:await readEligible(container, live.row.store_id) } }
    catch (error) { if (error instanceof SetupUnavailable) unavailable('catalog'); throw error }
  }, async (live, { draft }) => {
    if ((await readDraft(db, live)).revision !== draft.revision) unavailable('draft changed during the read')
  })
  if (!('live' in result)) return result
  const preview = { ...draftView(result.live, result.value.draft), catalog:previewCatalog(result.value.catalog) }
  if (!previewConsistent(preview.catalog)) unavailable('inconsistent preview')
  return preview
}

type Eligible = Awaited<ReturnType<typeof readEligible>>
const compare = (a:string, b:string) => a < b ? -1 : a > b ? 1 : 0
const plain = (value:unknown) => typeof value === 'string' && value.trim() !== '' && !/[\p{Cc}\p{Cf}]/u.test(value)

// The first unfinished catalog prerequisite, in region, product, price and stock order, from the same read.
function prerequisite(catalog:Eligible):Pick<PreviewCatalog, 'firstStep' | 'reason'> {
  if (!catalog.regionOk) return { firstStep:'region', reason:'REGION_NOT_PH_USD' }
  if (catalog.price === 'PRODUCT_REQUIRED') return { firstStep:'product', reason:'PRODUCT_REQUIRED' }
  if (catalog.price) return { firstStep:'price', reason:catalog.price }
  if (catalog.stock) return { firstStep:'stock', reason:catalog.stock }
  return { firstStep:null, reason:null }
}

export function previewCatalog(catalog:Eligible):PreviewCatalog {
  const byProduct = new Map<string, EligibleVariant[]>()
  for (const variant of catalog.candidates) byProduct.set(variant.product.id, [...byProduct.get(variant.product.id) ?? [], variant])
  const groups = [...byProduct.values()].sort((a, b) =>
    compare(a[0].product.handle, b[0].product.handle) || compare(a[0].product.id, b[0].product.id))
  const products = groups.slice(0, displayProducts).map(variants => {
    if (!plain(variants[0].product.title)) unavailable('product title')
    const sorted = [...variants].sort((a, b) => compare(a.title ?? '', b.title ?? '') || compare(a.id, b.id))
    const shown = sorted.slice(0, displayVariants).map(variant => {
      if (!plain(variant.title) || !Number.isFinite(variant.amount) || variant.amount < 0) unavailable('variant')
      return { title:variant.title!.trim(), currency:'usd' as const, amount:variant.amount, available:true as const }
    })
    return { title:variants[0].product.title!.trim(), total:variants.length, shown:shown.length, variants:shown }
  })
  return { eligibleProducts:groups.length, eligibleVariants:catalog.candidates.length, shown:products.length,
    ...prerequisite(catalog), products }
}

const reasons:Record<string, string[]> = {
  region:['REGION_NOT_PH_USD'], product:['PRODUCT_REQUIRED'], price:['DRAFT_ONLY', 'PRICE_MISSING_USD'],
  stock:['SOURCE_NOT_DIRECT', 'STOCK_UNMANAGED', 'STOCK_BACKORDER', 'STOCK_NO_LOCATION', 'STOCK_NONE'],
}
const count = (value:unknown) => Number.isSafeInteger(value) && (value as number) >= 0

// Contradictions are never published: counts, bounds, the prerequisite pair and enough variants for unshown products.
export function previewConsistent(catalog:PreviewCatalog) {
  const { eligibleProducts, eligibleVariants, shown, firstStep, reason, products } = catalog
  if (![eligibleProducts, eligibleVariants, shown].every(count)) return false
  if (shown !== products.length || shown !== Math.min(eligibleProducts, displayProducts)) return false
  if ((eligibleProducts === 0) !== (eligibleVariants === 0) || (eligibleProducts === 0) !== (firstStep !== null)) return false
  if (firstStep === null ? reason !== null : !reasons[firstStep]?.includes(reason ?? '')) return false
  let listed = 0
  for (const product of products) {
    if (!count(product.total) || product.total < 1 || product.shown !== product.variants.length ||
        product.shown !== Math.min(product.total, displayVariants)) return false
    listed += product.total
  }
  return eligibleProducts > shown ? eligibleVariants - listed >= eligibleProducts - shown : eligibleVariants === listed
}

type Saved = { status:'saved'; draft:Draft } | { status:'conflict'; current:Draft } | { status:'unavailable' }
const sameFields = (a:Fields, b:Fields) => a.tagline === b.tagline && a.introduction === b.introduction && a.preset === b.preset

// Lock the live activation for share (revoke waits), then the draft for update. Identical content is a no-op that
// returns the current revision, also after a lost response. A different or future expected revision conflicts.
export async function savePresentation(container:MedusaContainer, applicantId:string, revision:number, fields:Fields):Promise<Saved> {
  const live = await liveAssignment(container, applicantId)
  if (live.status !== 'assigned' || !live.row.name) return { status:'unavailable' }
  return database(container).transaction(async (db:any) => {
    const row = await db('merchant_activation').where({ applicant_id:applicantId }).forShare().first()
    if (!row || row.revoked_at || row.store_id !== live.row.store_id || row.owner_id !== live.row.owner_id || !row.name) {
      return { status:'unavailable' as const }
    }
    const locked:Live = { ...live, row }
    const binding = bindingOf(locked)
    const lockDraft = () => drafts(db).where(binding).whereNull('deleted_at').forUpdate().first('id', 'revision', 'tagline', 'introduction', 'preset')
    let current = await lockDraft()
    if (!current && revision === 0 && !sameFields(fields, empty)) {
      // A simultaneous first save commits one row; the other insert does nothing and rereads under lock.
      const id = 'mpdraft_' + randomUUID().replaceAll('-', '')
      const [created] = await drafts(db).insert({ id, ...binding, revision:1, ...fields }).onConflict(['applicant_id', 'store_id', 'owner_id']).ignore()
        .returning(['revision', 'tagline', 'introduction', 'preset'])
      if (created) return { status:'saved' as const, draft:draftView(locked, created) }
      current = await lockDraft()
    }
    const draft = current ? { revision:current.revision, tagline:current.tagline, introduction:current.introduction, preset:current.preset } : { ...empty }
    if (revision > draft.revision) return { status:'conflict' as const, current:draftView(locked, draft) }
    if (sameFields(fields, draft)) return { status:'saved' as const, draft:draftView(locked, draft) }
    if (revision !== draft.revision) return { status:'conflict' as const, current:draftView(locked, draft) }
    const [updated] = await drafts(db).where({ id:current.id, revision }).update({ ...fields, revision:revision + 1, updated_at:db.fn.now() })
      .returning(['revision', 'tagline', 'introduction', 'preset'])
    if (!updated) unavailable('draft changed under lock')
    return { status:'saved' as const, draft:draftView(locked, updated) }
  })
}
