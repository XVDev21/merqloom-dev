import { createHash } from 'node:crypto'
import type { MedusaContainer } from '@medusajs/framework'
import { createStep, createWorkflow, StepResponse, WorkflowResponse } from '@medusajs/framework/workflows-sdk'
import { z } from '@medusajs/framework/zod'
import { parseSupplierCsv } from '../modules/supplier/csv-import'
import { claimImport, database, getImportRun, publicImportRun, updateImport, type PublicImportRun } from '../modules/supplier/import-audit'
import { applyImport, compensateImport, ImportLockLost } from '../modules/supplier/import-execution'
import { existingTargets, ImportRejected, preflightImport, supplierLocation } from '../modules/supplier/import-plan'
import { supplierRoutingProofEnabled } from '../modules/supplier/routing-proof-target'
import { withProofOwnership } from '../modules/supplier/proof-ownership'
import { c5Enabled } from '../modules/supplier-review/gate'
import { classifyImportRows, loadSkipped, storeSkipped, type SkippedRow } from '../modules/supplier-review/import-gate'
import { MedusaError } from '@medusajs/framework/utils'

const supplierImportInput = z.object({
  supplierId:z.string().trim().min(1).max(128),
  idempotencyKey:z.string().trim().min(1).max(128),
  csv:z.string().max(512 * 1024),
}).strict()

// `skipped` appears only under the C5 gate, so the gate-off response is exactly the MQ-202 one.
type ImportResponse = {httpStatus:number; run?:PublicImportRun; error?:{code:string}; skipped?:SkippedRow[]}
const responseFor = async (container:MedusaContainer, runId:string, httpStatus:number):Promise<ImportResponse> => {
  const run = await getImportRun(database(container), runId)
  return run ? {httpStatus, run:publicImportRun(run)} : {httpStatus:500, error:{code:'IMPORT_UNAVAILABLE'}}
}

const applySupplierImportStep = createStep('apply-supplier-import', async ({runId}:{runId:string}, {container}) => {
  try {
    await applyImport(container, runId)
    return new StepResponse({runId}, {runId})
  } catch (error) {
    const code = error instanceof ImportRejected ? error.importCode : 'IMPORT_FAILED'
    const row = error instanceof ImportRejected ? error.row : undefined
    const lockLost = error instanceof ImportLockLost
    await updateImport(database(container), runId, {error_code:lockLost ? 'RECONCILIATION_REQUIRED' : code,
      error_row:row ?? null, ...(lockLost && {status:'reconciliation'})})
    return StepResponse.permanentFailure('Supplier import failed.', {runId, lockLost})
  }
}, async (input:{runId:string; lockLost?:boolean} | undefined, {container}) => {
  if (input && !input.lockLost) await compensateImport(container, input.runId)
})

const applySupplierImportWorkflow = createWorkflow('apply-supplier-import', (input:{runId:string}) => {
  return new WorkflowResponse(applySupplierImportStep(input))
})

// The CSV remains outside workflow state and audit storage; only its digest is retained.
export async function startSupplierImport(container:MedusaContainer, input:unknown, allowedSources?:ReadonlyMap<string, string>):Promise<ImportResponse> {
  const parsed = supplierImportInput.safeParse(input)
  if (!parsed.success) return {httpStatus:400, error:{code:'INVALID_ENVELOPE'}}
  const {supplierId, idempotencyKey} = parsed.data
  const locationId = allowedSources?.get(supplierId)
  if (allowedSources && !locationId) return {httpStatus:404, error:{code:'SUPPLIER_NOT_FOUND'}}
  const db = database(container)
  const supplier = await db('supplier').where({id:supplierId, code:'fictional-north'}).whereNull('deleted_at').first('id')
  if (!supplier) return {httpStatus:400, error:{code:'SUPPLIER_UNAVAILABLE'}}
  if (!supplierRoutingProofEnabled()) return executeImport(container, parsed.data, locationId)
  try {
    return await withProofOwnership(container, { supplier_id:supplierId, kind:'import', target:idempotencyKey }, async settle => {
      const result = await executeImport(container, parsed.data, locationId)
      settle()
      return result
    })
  } catch (error) {
    if (error instanceof MedusaError && error.type === MedusaError.Types.CONFLICT) {
      return {httpStatus:409, error:{code:'SUPPLIER_OPERATION_BUSY'}}
    }
    throw error
  }
}

async function executeImport(container:MedusaContainer, {supplierId, idempotencyKey, csv}:z.infer<typeof supplierImportInput>, authorizedLocation?:string):Promise<ImportResponse> {
  const db = database(container)
  if (authorizedLocation && await supplierLocation(container, supplierId) !== authorizedLocation) {
    return {httpStatus:404, error:{code:'SUPPLIER_NOT_FOUND'}}
  }
  const digest = createHash('sha256').update(csv, 'utf8').digest('hex')
  const gated = await c5Enabled(container)
  const claim = await claimImport(db, supplierId, idempotencyKey, digest)
  if (claim.kind === 'busy') return {httpStatus:409, error:{code:'IMPORT_IN_PROGRESS'}}
  if (claim.kind === 'conflict') return {httpStatus:409, error:{code:'IDEMPOTENCY_CONFLICT'}}
  if (claim.kind === 'replay') return {httpStatus:200, run:publicImportRun(claim.run), ...(gated && {skipped:await loadSkipped(db, claim.run.id)})}
  const runId = claim.run.id
  const respond = async (httpStatus:number):Promise<ImportResponse> => {
    const response = await responseFor(container, runId, httpStatus)
    return gated ? {...response, skipped:await loadSkipped(db, runId)} : response
  }
  const file = parseSupplierCsv(csv, new Date())
  if (!file.ok) {
    await updateImport(db, runId, {status:'rejected', error_code:file.code, error_row:file.row ?? null, completed_at:db.fn.now()})
    return respond(422)
  }
  try {
    // Under the gate only rows approved in review are imported; the rest are stored with the run and reported.
    const classified = gated ? await classifyImportRows(db, supplierId, file.rows) : undefined
    if (classified) await storeSkipped(db, runId, classified.skipped)
    const rows = classified ? classified.runnable : file.rows
    const targets = await existingTargets(db, supplierId, rows)
    await updateImport(db, runId, {targets, row_count:file.rows.length})
    const locationId = await supplierLocation(container, supplierId)
    if (authorizedLocation && locationId !== authorizedLocation) throw new ImportRejected('LOCATION_UNAVAILABLE')
    const plan = await preflightImport(container, supplierId, locationId, rows, classified?.approved)
    await updateImport(db, runId, {plan})
  } catch (error) {
    const expected = error instanceof ImportRejected
    await updateImport(db, runId, {status:expected ? 'rejected' : 'failed',
      error_code:expected ? error.importCode : 'IMPORT_FAILED', error_row:expected ? error.row ?? null : null, completed_at:db.fn.now()})
    return respond(expected ? 422 : 500)
  }
  try {
    await applySupplierImportWorkflow(container).run({input:{runId}})
  } catch {
    // A lost worker or failed compensation retains the supplier's active claim.
    const run = await getImportRun(db, runId)
    if (run?.status === 'running') await updateImport(db, runId, {status:'reconciliation', error_code:'RECONCILIATION_REQUIRED'})
  }
  const run = await getImportRun(db, runId)
  return respond(run?.status === 'succeeded' ? 200 : run?.status === 'rejected' ? 422 : 500)
}
