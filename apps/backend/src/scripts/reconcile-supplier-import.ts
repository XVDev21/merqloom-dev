import type { MedusaContainer } from '@medusajs/framework'
import { MedusaError } from '@medusajs/framework/utils'
import { database, getImportRun, publicImportRun } from '../modules/supplier/import-audit'
import { compensateImport } from '../modules/supplier/import-execution'
import { withProofOwnership } from '../modules/supplier/proof-ownership'
import { supplierRoutingProofEnabled } from '../modules/supplier/routing-proof-target'

export async function reconcileSupplierImportRun(container:MedusaContainer, runId:string, recover?:'import'|'reconcile') {
  if (!supplierRoutingProofEnabled()) return compensateImport(container, runId)
  const db = database(container)
  const run = await getImportRun(db, runId)
  if (!run) throw new MedusaError(MedusaError.Types.NOT_FOUND, 'Import unavailable.')
  const kind = recover ?? 'reconcile'
  await withProofOwnership(container, {
    supplier_id:run.supplier_id, kind, target:kind === 'import' ? run.idempotency_key : run.id,
  }, async settle => {
    // Re-read inside ownership: the previous worker may have finished before
    // losing its connection. A terminal journal already resolves the import.
    const current = await getImportRun(db, runId)
    if (!current || (!recover && !['running','reconciliation'].includes(current.status))) {
      if (!recover) settle()
      throw new MedusaError(MedusaError.Types.UNEXPECTED_STATE, 'Import unavailable.')
    }
    if (['running','reconciliation'].includes(current.status)) await compensateImport(container, runId)
    // The existing import journal remains the eligibility gate for unresolved
    // state even after a compensation worker returns normally.
    settle()
  }, Boolean(recover))
}

// Stop all import workers before using this operator-only command.
export default async function reconcileSupplierImport({container}:{container:MedusaContainer}) {
  const runId = process.env.MQ202_RUN_ID ?? ''
  if (!/^sirun_[A-Za-z0-9]+$/.test(runId)) throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Invalid import run ID.')
  await reconcileSupplierImportRun(container, runId)
  const run = await getImportRun(database(container), runId)
  if (!run) throw new MedusaError(MedusaError.Types.NOT_FOUND, 'Import unavailable.')
  console.log(JSON.stringify(publicImportRun(run)))
}
