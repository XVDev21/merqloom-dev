import { generateEntityId } from '@medusajs/framework/utils'
import type { SupplierCsvRow } from '../supplier/csv-import'
import type { Database } from '../supplier/import-audit'
import { LINK_TABLE } from './store'

// Under the C5 gate a CSV import writes stock only for mappings approved in review (docs/handoffs/C5-MAPPING.md, E1 and A7). Every other
// row is reported with its row number and skipped; nothing is created or changed for it.
export type SkippedRow = {row: number; code: 'UNMAPPED' | 'NOT_APPROVED'}
export type ApprovedRow = {mappingId: string; variantId: string}

export async function classifyImportRows(db: Database, supplierId: string, rows: SupplierCsvRow[]) {
  const approved = new Map<string, ApprovedRow>()
  const skipped: SkippedRow[] = []
  const runnable: SupplierCsvRow[] = []
  for (const row of rows) {
    const active = await db('supplier_mapping_review').where({supplier_id:supplierId, external_sku:row.externalSku}).whereIn('status', ['draft', 'approved']).whereNull('deleted_at').first()
    if (active?.status === 'approved' && active.mapping_id &&
        await db(LINK_TABLE).where({supplier_mapping_id:active.mapping_id, product_variant_id:active.variant_id}).whereNull('deleted_at').first('id')) {
      approved.set(row.externalSku, {mappingId:active.mapping_id, variantId:active.variant_id})
      runnable.push(row)
      continue
    }
    // A draft, a retired row, an approved row whose link was removed, or a base row nobody reviewed: known, but not approved.
    const known = active || await db('supplier_mapping_review').where({supplier_id:supplierId, external_sku:row.externalSku}).whereNull('deleted_at').first('id') ||
      await db('supplier_mapping').where({supplier_id:supplierId, external_sku:row.externalSku}).first('id')
    skipped.push({row:row.row, code:known ? 'NOT_APPROVED' : 'UNMAPPED'})
  }
  return {approved, skipped, runnable}
}

export async function storeSkipped(db: Database, runId: string, skipped: SkippedRow[]) {
  if (!skipped.length) return
  await db('supplier_import_skipped').insert(skipped.map(item => ({id:generateEntityId(undefined, 'smskp'), run_id:runId, row:item.row, code:item.code})))
}

export async function loadSkipped(db: Database, runId: string): Promise<SkippedRow[]> {
  const rows = await db('supplier_import_skipped').where({run_id:runId}).whereNull('deleted_at').orderBy('row').select('row', 'code')
  return rows.map(item => ({row:item.row, code:item.code}))
}
