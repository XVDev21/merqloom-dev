import type { MedusaContainer } from '@medusajs/framework'
import type { SupplierGrant } from '../../api/admin/supplier/access'
import { exceptionsFor, orderExceptions, type Exception, type ExceptionSnapshot } from '../supplier/exceptions'
import { database, type Database, type ImportRun } from '../supplier/import-audit'
import { singleManagedItem } from '../supplier/native-inventory'
import { LINK_TABLE, variantAvailable } from './store'
import { usdMinorFromMajor } from './rules'

// Builds C5-Q snapshots from real stack state and lets the pure function decide (docs/handoffs/C5-MAPPING.md, A4 and A6).
// Exceptions are never stored: every read recomputes them against one database time. Any failure to read or decide is thrown,
// so the route answers an error and a failed read can never look like a clear queue.
const iso = (value: Date | string | null | undefined) => value === null || value === undefined ? null : new Date(value).toISOString()

async function usdPrice(db: Database, variantId: string): Promise<number | 'invalid' | null> {
  const sets = await db('product_variant_price_set').where({variant_id:variantId}).whereNull('deleted_at').select('price_set_id')
  if (sets.length === 0) return null
  if (sets.length > 1) return 'invalid'
  // The base price only: no price list and no rules. More than one is ambiguous, not a price.
  const prices = await db('price').where({price_set_id:sets[0].price_set_id, currency_code:'usd', rules_count:0}).whereNull('price_list_id').whereNull('deleted_at').select('amount')
  if (prices.length === 0) return null
  return prices.length > 1 ? 'invalid' : usdMinorFromMajor(prices[0].amount)
}

// The same inputs eligibility.ts feeds decideFreshness, kept in step with it, plus the run that decided `latestRefresh`.
async function freshnessFor(db: Database, supplierId: string, mappingId: string, variantId: string) {
  const links = await db('supplier_mapping as m').join('supplier as s', 's.id', 'm.supplier_id')
    .join(`${LINK_TABLE} as l`, 'l.supplier_mapping_id', 'm.id').join('product_variant as v', 'v.id', 'l.product_variant_id').join('product as p', 'p.id', 'v.product_id')
    .where({'m.id':mappingId, 'm.supplier_id':supplierId}).whereNull('m.deleted_at').whereNull('s.deleted_at').whereNull('l.deleted_at').whereNull('v.deleted_at').whereNull('p.deleted_at')
    .select('v.id', 'v.manage_inventory', 'p.metadata')
  let mappingLinked = links.length === 1 && links[0].id === variantId && links[0].manage_inventory === true &&
    links[0].metadata?.source === 'supplier' && links[0].metadata?.synthetic === true
  if (mappingLinked) {
    const competitors = await db(LINK_TABLE).where({product_variant_id:variantId}).whereNull('deleted_at').select('supplier_mapping_id')
    mappingLinked = competitors.length === 1 && competitors[0].supplier_mapping_id === mappingId && Boolean(await singleManagedItem(db, variantId))
  }
  const active = await db<ImportRun>('supplier_import_run').where({supplier_id:supplierId}).whereNull('deleted_at').whereIn('status', ['running', 'reconciliation']).first()
  const latest = await db<ImportRun>('supplier_import_run').where({supplier_id:supplierId}).whereNull('deleted_at')
    .whereRaw('targets @> ?::jsonb', [JSON.stringify([mappingId])]).orderBy('created_at', 'desc').orderBy('id', 'desc').first()
  const observation = await db('supplier_observation as o').join('supplier_import_run as r', 'r.id', 'o.run_id')
    .where({'o.mapping_id':mappingId, 'r.supplier_id':supplierId, 'r.status':'succeeded'}).whereNull('o.deleted_at').whereNull('r.deleted_at')
    .orderBy('r.completed_at', 'desc').orderBy('r.id', 'desc').select('o.quantity', 'o.observed_at').first()
  const decider = active?.status === 'reconciliation' ? active
    : active?.status === 'running' && (!active.targets.length || active.targets.includes(mappingId)) ? active : latest
  const configured = process.env.SUPPLIER_FRESHNESS_MS
  return {
    freshness:{mappingLinked, ...(decider && {latestRefresh:decider.status}),
      ...(observation && {observation:{quantity:Number(observation.quantity), observedAt:new Date(observation.observed_at).toISOString()}}),
      ...(configured !== undefined && {thresholdMs:Number(configured)})},
    run:decider ? {status:decider.status, createdAt:new Date(decider.created_at).toISOString(), completedAt:iso(decider.completed_at)} : null,
  }
}

export async function readExceptions(container: MedusaContainer, grant: SupplierGrant) {
  const db = database(container), suppliers = [...grant.sources.keys()]
  const { rows:[clock] } = await db.raw('select now() as now')
  const now: Date = new Date(clock.now), asOf = now.toISOString()
  if (!suppliers.length) return {asOf, exceptions:[]}
  const found: Exception[] = []
  const reviews = await db('supplier_mapping_review as r').join('supplier as s', 's.id', 'r.supplier_id')
    .leftJoin('product_variant as v', 'v.id', 'r.variant_id').whereNull('r.deleted_at').whereIn('r.supplier_id', suppliers).whereIn('r.status', ['draft', 'approved'])
    .select('r.*', 's.code as supplier_code', 'v.sku as variant_sku')
  for (const row of reviews) {
    const approved = row.status === 'approved'
    const snapshot: ExceptionSnapshot = {
      review:{id:row.id, status:row.status, origin:row.origin, supplierCode:row.supplier_code, externalSku:row.external_sku, createdAt:new Date(row.created_at).toISOString(),
        approvedAt:iso(row.approved_at), retiredAt:iso(row.retired_at), costUpdatedAt:iso(row.cost_updated_at),
        costAmount:row.cost_amount === null ? null : Number(row.cost_amount), costCurrency:row.cost_currency},
      // A draft's variant is only named in its reference; availability and price matter once it is approved.
      variant:approved
        ? {available:await variantAvailable(db, grant, row.variant_id), usdPrice:await usdPrice(db, row.variant_id), sku:row.variant_sku ?? null}
        : {available:true, usdPrice:null, sku:row.variant_sku ?? null},
      ...(approved && await freshnessFor(db, row.supplier_id, row.mapping_id, row.variant_id)),
    }
    found.push(...exceptionsFor(snapshot, now))
  }
  const legacy = await db('supplier_mapping as m').join('supplier as s', 's.id', 'm.supplier_id').whereNull('m.deleted_at').whereIn('m.supplier_id', suppliers)
    .whereNotExists(db('supplier_mapping_review as r').whereRaw('r.mapping_id = m.id').whereNull('r.deleted_at').select(db.raw('1')))
    .select('m.id', 'm.external_sku', 'm.created_at', 's.code as supplier_code')
  for (const row of legacy) {
    const links = await db(`${LINK_TABLE} as l`).join('product_variant as v', 'v.id', 'l.product_variant_id').where('l.supplier_mapping_id', row.id).whereNull('l.deleted_at').select('v.sku')
    found.push(...exceptionsFor({
      review:{id:row.id, status:'legacy', origin:'legacy-import', supplierCode:row.supplier_code, externalSku:row.external_sku, createdAt:new Date(row.created_at).toISOString(),
        approvedAt:null, retiredAt:null, costUpdatedAt:null, costAmount:null, costCurrency:null},
      variant:{available:true, usdPrice:null, sku:links.length === 1 ? links[0].sku ?? null : null},
    }, now))
  }
  return {asOf, exceptions:orderExceptions(found).map(item => ({...item, ageSeconds:Math.max(0, Math.floor((now.valueOf() - Date.parse(item.ageFrom)) / 1000))}))}
}
