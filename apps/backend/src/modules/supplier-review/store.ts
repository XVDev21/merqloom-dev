import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys, generateEntityId, MedusaError, Modules } from '@medusajs/framework/utils'
import type { SupplierGrant } from '../../api/admin/supplier/access'
import { createSupplierMappingWorkflow } from '../../workflows/create-supplier-mapping'
import { SUPPLIER_MODULE } from '../supplier'
import { database, type Database } from '../supplier/import-audit'
import {
  idKind, legacyView, mappingView, requestDigest, ReviewError, sameCost,
  type Cost, type MappingView, type RetireReason, type ReviewRow, type Status,
} from './rules'

// C5-S producer (docs/handoffs/C5-MAPPING.md, A1 to A7). Every write locks its review row inside one transaction, checks the exact
// revision, then the state, and relies on the partial unique indexes for concurrent drafts. Reads and writes are scoped to the
// suppliers in the caller's grant; anything outside it is "not found", never "forbidden".
export const LINK_TABLE = 'product_product_variant_supplier_supplier_mapping'
type Trx = Database
type Review = ReviewRow & {mapping_id: string | null; variant_id: string; revision: number; deleted_at: Date | null}

const inScope = (grant: SupplierGrant, supplierId: string) => grant.sources.has(supplierId)
const scoped = (grant: SupplierGrant) => [...grant.sources.keys()]
const notFound = () => new ReviewError('SUPPLIER_MAPPING_NOT_FOUND')
const uniqueViolation = (error: unknown) => (error as {code?: string}).code === '23505' ? String((error as {constraint?: string}).constraint ?? '') : null

const reviewQuery = (db: Database | Trx) => db('supplier_mapping_review as r')
  .join('supplier as s', 's.id', 'r.supplier_id')
  .leftJoin('product_variant as v', 'v.id', 'r.variant_id')
  .whereNull('r.deleted_at')
  .select('r.*', 's.code as supplier_code', 'v.product_id', 'v.sku as variant_sku', 'v.title as variant_title')

async function viewOf(db: Database | Trx, row: Review): Promise<MappingView> {
  const linked = row.status === 'approved' && row.mapping_id
    ? Boolean(await db(LINK_TABLE).where({supplier_mapping_id:row.mapping_id, product_variant_id:row.variant_id}).whereNull('deleted_at').first('id'))
    : false
  return mappingView(row, {linked})
}
const loadReview = (db: Database | Trx, id: string) => reviewQuery(db).where('r.id', id).first<Review | undefined>()

// A variant is available to C5 when it exists, its product is a published supplier product, and it is in the grant's sales channel.
export async function variantAvailable(db: Database | Trx, grant: SupplierGrant, variantId: string) {
  const row = await db('product_variant as v').join('product as p', 'p.id', 'v.product_id')
    .where('v.id', variantId).whereNull('v.deleted_at').whereNull('p.deleted_at').where('p.status', 'published')
    .whereRaw("p.metadata->>'source' = 'supplier'")
    .whereExists(db('product_sales_channel as c').whereRaw('c.product_id = p.id').whereIn('c.sales_channel_id', grant.channelIds).whereNull('c.deleted_at').select(db.raw('1')))
    .first('v.id')
  return Boolean(row)
}

async function legacyRow(db: Database | Trx, grant: SupplierGrant, id: string) {
  const row = await db('supplier_mapping as m').join('supplier as s', 's.id', 'm.supplier_id')
    .where('m.id', id).whereNull('m.deleted_at').whereNull('s.deleted_at').whereIn('m.supplier_id', scoped(grant))
    .select('m.id', 'm.supplier_id', 'm.external_sku', 'm.created_at', 's.code as supplier_code').first()
  if (!row) return undefined
  const links = await db(`${LINK_TABLE} as l`).join('product_variant as v', 'v.id', 'l.product_variant_id')
    .where('l.supplier_mapping_id', id).whereNull('l.deleted_at').select('v.id as variant_id', 'v.product_id', 'v.sku as variant_sku', 'v.title as variant_title')
  return {...row, ...(links.length === 1 ? links[0] : {variant_id:null})}
}

// --- Reads -------------------------------------------------------------------------------------------------------------------

export async function readMapping(container: MedusaContainer, grant: SupplierGrant, id: string): Promise<MappingView> {
  const db = database(container), kind = idKind(id)
  if (!kind) throw notFound()
  if (kind === 'review') {
    const row = await loadReview(db, id)
    if (!row || !inScope(grant, row.supplier_id)) throw notFound()
    return viewOf(db, row)
  }
  // An adopted base ID resolves to its review view, so links built from the old ID still work.
  const adopted = await reviewQuery(db).where('r.mapping_id', id).first<Review | undefined>()
  if (adopted) {
    if (!inScope(grant, adopted.supplier_id)) throw notFound()
    return viewOf(db, adopted)
  }
  const legacy = await legacyRow(db, grant, id)
  if (!legacy) throw notFound()
  return legacyView(legacy)
}

export async function listMappings(container: MedusaContainer, grant: SupplierGrant, query: {status: Status | null; supplier: string | null; offset: number}) {
  const db = database(container), suppliers = query.supplier ? scoped(grant).filter(id => id === query.supplier) : scoped(grant)
  if (!suppliers.length) return {mappings:[] as MappingView[], nextOffset:null}
  const parts: ReturnType<Database>[] = []
  if (query.status !== 'legacy') {
    const reviews = db('supplier_mapping_review as r').select('r.id', db.raw("'review' as source"), 'r.created_at').whereNull('r.deleted_at').whereIn('r.supplier_id', suppliers)
    parts.push(query.status ? reviews.where('r.status', query.status) : reviews)
  }
  if (query.status === null || query.status === 'legacy') {
    parts.push(db('supplier_mapping as m').select('m.id', db.raw("'legacy' as source"), 'm.created_at').whereNull('m.deleted_at').whereIn('m.supplier_id', suppliers)
      .whereNotExists(db('supplier_mapping_review as r').whereRaw('r.mapping_id = m.id').whereNull('r.deleted_at').select(db.raw('1'))))
  }
  const union = parts.length === 1 ? parts[0] : parts[0].unionAll(parts.slice(1))
  const rows = await db.select('*').from(union.as('u')).orderBy([{column:'created_at', order:'desc'}, {column:'id', order:'desc'}]).offset(query.offset).limit(51) as {id: string; source: string}[]
  const page = rows.slice(0, 50)
  const mappings: MappingView[] = []
  for (const item of page) {
    if (item.source === 'review') {
      const row = await loadReview(db, item.id)
      if (row) mappings.push(await viewOf(db, row))
    } else {
      const row = await legacyRow(db, grant, item.id)
      if (row) mappings.push(legacyView(row))
    }
  }
  return {mappings, nextOffset:rows.length > 50 ? query.offset + 50 : null}
}

// --- Writes ------------------------------------------------------------------------------------------------------------------

const lockKey = (trx: Trx, owner: string, key: string) => trx.raw('select pg_advisory_xact_lock(hashtext(?))', [`c5:${owner}:${key}`])
const audit = (trx: Trx, reviewId: string, actor: string, action: string, from: number | null, to: number) =>
  trx('supplier_mapping_audit').insert({id:generateEntityId(undefined, 'smaud'), review_id:reviewId, actor_id:actor, action, from_revision:from, to_revision:to})
const costColumns = (trx: Trx, cost: Cost | undefined) => cost ? {cost_amount:cost.amount, cost_currency:cost.currency, cost_updated_at:trx.fn.now()} : {}

// A replay of the same key and body returns the original result; the same key with another body is a conflict. This runs before
// any state or collision check, so a lost reply can always be recovered.
async function replay(trx: Trx, grant: SupplierGrant, owner: string, key: string, action: 'draft' | 'adopt', digest: string) {
  const prior = await trx('supplier_mapping_request').where({owner_id:owner, idempotency_key:key}).whereNull('deleted_at').first()
  if (!prior) return null
  const row = await loadReview(trx, prior.review_id)
  const visible = row && inScope(grant, row.supplier_id) ? await viewOf(trx, row) : undefined
  if (prior.action !== action || prior.digest !== digest) throw new ReviewError('IDEMPOTENCY_CONFLICT', visible)
  if (!visible) throw notFound()
  return visible
}

function collision(error: unknown): never {
  const constraint = uniqueViolation(error)
  if (constraint?.includes('variant_active')) throw new ReviewError('VARIANT_ALREADY_MAPPED')
  if (constraint?.includes('sku_active') || constraint?.includes('mapping_once')) throw new ReviewError('SUPPLIER_SKU_RESERVED')
  throw error
}

export async function createDraft(container: MedusaContainer, grant: SupplierGrant, actor: string,
  body: {supplierId: string; externalSku: string; variantId: string; idempotencyKey: string; cost?: Cost}): Promise<MappingView> {
  const db = database(container)
  if (!inScope(grant, body.supplierId)) throw notFound()
  const { idempotencyKey, ...content } = body
  const digest = requestDigest('draft', content)
  return db.transaction(async trx => {
    await lockKey(trx, actor, idempotencyKey)
    const prior = await replay(trx, grant, actor, idempotencyKey, 'draft', digest)
    if (prior) return prior
    if (!await variantAvailable(trx, grant, body.variantId)) throw new ReviewError('VARIANT_UNAVAILABLE')
    const holder = await reviewQuery(trx).where('r.variant_id', body.variantId).whereIn('r.status', ['draft', 'approved']).first<Review | undefined>()
    if (holder) throw new ReviewError('VARIANT_ALREADY_MAPPED', inScope(grant, holder.supplier_id) ? await viewOf(trx, holder) : undefined)
    const linked = await trx(LINK_TABLE).where({product_variant_id:body.variantId}).whereNull('deleted_at').first('supplier_mapping_id')
    if (linked) {
      const legacy = await legacyRow(trx, grant, linked.supplier_mapping_id)
      throw new ReviewError('VARIANT_ALREADY_MAPPED', legacy && !await reviewQuery(trx).where('r.mapping_id', legacy.id).first() ? legacyView(legacy) : undefined)
    }
    const skuHolder = await reviewQuery(trx).where({'r.supplier_id':body.supplierId, 'r.external_sku':body.externalSku}).whereIn('r.status', ['draft', 'approved']).first<Review | undefined>()
    if (skuHolder) throw new ReviewError('SUPPLIER_SKU_RESERVED', await viewOf(trx, skuHolder))
    if (await trx('supplier_mapping').where({supplier_id:body.supplierId, external_sku:body.externalSku}).first('id')) throw new ReviewError('SUPPLIER_SKU_RESERVED')
    const id = generateEntityId(undefined, 'smrev')
    try {
      await trx('supplier_mapping_review').insert({id, supplier_id:body.supplierId, external_sku:body.externalSku, variant_id:body.variantId,
        status:'draft', origin:'review', drafted_by:actor, revision:1, ...costColumns(trx, body.cost)})
    } catch (error) { collision(error) }
    await trx('supplier_mapping_request').insert({id:generateEntityId(undefined, 'smreq'), owner_id:actor, idempotency_key:idempotencyKey, action:'draft', digest, review_id:id})
    await audit(trx, id, actor, 'draft', null, 1)
    return viewOf(trx, (await loadReview(trx, id))!)
  })
}

export async function adoptLegacy(container: MedusaContainer, grant: SupplierGrant, actor: string, baseId: string, body: {idempotencyKey: string}): Promise<MappingView> {
  const db = database(container)
  if (idKind(baseId) !== 'base') throw notFound()
  const base = await db('supplier_mapping').where({id:baseId}).whereNull('deleted_at').first('id', 'supplier_id', 'external_sku')
  if (!base || !inScope(grant, base.supplier_id)) throw notFound()
  const digest = requestDigest('adopt', {baseId})
  return db.transaction(async trx => {
    await lockKey(trx, actor, body.idempotencyKey)
    const prior = await replay(trx, grant, actor, body.idempotencyKey, 'adopt', digest)
    if (prior) return prior
    const existing = await reviewQuery(trx).where('r.mapping_id', baseId).first<Review | undefined>()
    if (existing) throw new ReviewError('INVALID_STATE', await viewOf(trx, existing))
    const links = await trx(LINK_TABLE).where({supplier_mapping_id:baseId}).whereNull('deleted_at').select('product_variant_id')
    if (links.length !== 1) throw new ReviewError('INVALID_STATE')
    const id = generateEntityId(undefined, 'smrev')
    try {
      await trx('supplier_mapping_review').insert({id, supplier_id:base.supplier_id, external_sku:base.external_sku, variant_id:links[0].product_variant_id,
        mapping_id:baseId, status:'draft', origin:'legacy-import', drafted_by:actor, revision:1})
    } catch (error) { collision(error) }
    await trx('supplier_mapping_request').insert({id:generateEntityId(undefined, 'smreq'), owner_id:actor, idempotency_key:body.idempotencyKey, action:'adopt', digest, review_id:id})
    await audit(trx, id, actor, 'adopt', null, 1)
    return viewOf(trx, (await loadReview(trx, id))!)
  })
}

// Locks the review row for a change: scope, then the exact revision, then the state.
async function lockedReview(trx: Trx, grant: SupplierGrant, requested: string, revision: number, action: 'approve' | 'cost' | 'retire') {
  let id = requested
  if (idKind(requested) === 'base') {
    // An adopted base ID means its review. A legacy row has no review to change until it is adopted.
    const adopted = await trx('supplier_mapping_review').where({mapping_id:requested}).whereNull('deleted_at').first('id')
    if (adopted) id = adopted.id
    else {
      const legacy = await legacyRow(trx, grant, requested)
      if (!legacy) throw notFound()
      throw new ReviewError('INVALID_STATE', legacyView(legacy))
    }
  }
  const row = idKind(id) === 'review'
    ? await trx('supplier_mapping_review').where({id}).whereNull('deleted_at').forUpdate().first<Review | undefined>()
    : undefined
  if (!row || !inScope(grant, row.supplier_id)) throw notFound()
  const current = async () => viewOf(trx, (await loadReview(trx, id))!)
  if (row.revision !== revision) throw new ReviewError('REVISION_CONFLICT', await current())
  const allowedFrom: Record<typeof action, string[]> = {approve:['draft'], cost:['draft', 'approved'], retire:['draft', 'approved']}
  if (!allowedFrom[action].includes(row.status)) throw new ReviewError('INVALID_STATE', await current())
  return {row, current}
}

const bump = (trx: Trx, id: string, revision: number, values: Record<string, unknown>) =>
  trx('supplier_mapping_review').where({id, revision}).update({...values, revision:revision + 1, updated_at:trx.fn.now()})

export async function changeCost(container: MedusaContainer, grant: SupplierGrant, actor: string, id: string, body: {revision: number; cost: Cost}): Promise<MappingView> {
  const db = database(container)
  return db.transaction(async trx => {
    const { row, current } = await lockedReview(trx, grant, id, body.revision, 'cost')
    const stored = row.cost_amount === null || row.cost_currency === null ? null : {amount:Number(row.cost_amount), currency:row.cost_currency as Cost['currency']}
    if (sameCost(stored, body.cost)) return current()
    await bump(trx, id, row.revision, costColumns(trx, body.cost))
    await audit(trx, id, actor, 'cost', row.revision, row.revision + 1)
    return current()
  })
}

// The base row and link that approval needs. It creates both through the MQ-201 workflow, keeps an adopted row's, or claims a row
// a failed earlier approval of this same review left behind. Anything it cannot prove is its own is "SKU reserved".
async function baseFor(container: MedusaContainer, trx: Trx, row: Review): Promise<string> {
  if (row.mapping_id) {
    const links = await trx(LINK_TABLE).where({supplier_mapping_id:row.mapping_id}).whereNull('deleted_at').select('product_variant_id')
    if (links.length !== 1 || links[0].product_variant_id !== row.variant_id) throw new ReviewError('INVALID_STATE')
    return row.mapping_id
  }
  const base = await trx('supplier_mapping').where({supplier_id:row.supplier_id, external_sku:row.external_sku}).first('id', 'deleted_at')
  if (base) {
    if (base.deleted_at || await trx('supplier_mapping_review').where({mapping_id:base.id}).first('id')) throw new ReviewError('SUPPLIER_SKU_RESERVED')
    const links = await trx(LINK_TABLE).where({supplier_mapping_id:base.id}).whereNull('deleted_at').select('product_variant_id')
    if (links.length !== 1 || links[0].product_variant_id !== row.variant_id) throw new ReviewError('SUPPLIER_SKU_RESERVED')
    return base.id
  }
  try {
    const { result } = await createSupplierMappingWorkflow(container).run({input:{supplierId:row.supplier_id, externalSku:row.external_sku, variantId:row.variant_id}})
    return result.id
  } catch (error) {
    if (error instanceof MedusaError && error.type === MedusaError.Types.INVALID_DATA) throw new ReviewError('VARIANT_UNAVAILABLE')
    throw error
  }
}

export async function approve(container: MedusaContainer, grant: SupplierGrant, actor: string, id: string, body: {revision: number}): Promise<MappingView> {
  const db = database(container)
  return db.transaction(async trx => {
    const { row, current } = await lockedReview(trx, grant, id, body.revision, 'approve')
    if (row.cost_amount === null) throw new ReviewError('COST_REQUIRED', await current())
    if (!await variantAvailable(trx, grant, row.variant_id)) throw new ReviewError('VARIANT_UNAVAILABLE', await current())
    const mappingId = await baseFor(container, trx, row)
    await bump(trx, id, row.revision, {status:'approved', mapping_id:mappingId, approved_by:actor, approved_at:trx.fn.now()})
    await audit(trx, id, actor, 'approve', row.revision, row.revision + 1)
    return current()
  })
}

export async function retire(container: MedusaContainer, grant: SupplierGrant, actor: string, id: string, body: {revision: number; reason: RetireReason}): Promise<MappingView> {
  const db = database(container)
  return db.transaction(async trx => {
    const { row, current } = await lockedReview(trx, grant, id, body.revision, 'retire')
    if (row.mapping_id) {
      // The link goes first: if the review write then fails, the row stays approved without a link, which fails closed and
      // completes on retry. The base row stays so its SKU stays reserved.
      await container.resolve(ContainerRegistrationKeys.LINK).dismiss({
        [Modules.PRODUCT]:{product_variant_id:row.variant_id},
        [SUPPLIER_MODULE]:{supplier_mapping_id:row.mapping_id},
      })
    }
    await bump(trx, id, row.revision, {status:'retired', retired_by:actor, retired_at:trx.fn.now(), retire_reason:body.reason})
    await audit(trx, id, actor, 'retire', row.revision, row.revision + 1)
    return current()
  })
}
