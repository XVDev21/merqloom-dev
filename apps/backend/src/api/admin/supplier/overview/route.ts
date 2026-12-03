import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { z } from '@medusajs/framework/zod'
import { getSupplierEligibility } from '../../../../modules/supplier/eligibility'
import { database, importsForSuppliers, publicImportRun } from '../../../../modules/supplier/import-audit'
import { supplierGrant } from '../access'
import { merchantProofAvailable, merchantRequest, scopedRequests } from '../requests'

export const AUTHENTICATE = false

const offset = z.coerce.number().int().min(0).max(1200).default(0)
const pageSize = 12

export async function GET(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  const db = database(req.scope)
  const grant = await supplierGrant(req, res, 'read', db)
  if (!grant) return
  const importsOffset = offset.safeParse(req.query.importsOffset)
  const requestsOffset = offset.safeParse(req.query.requestsOffset)
  if (!importsOffset.success || !requestsOffset.success) { res.status(400).json({error:{code:'INVALID_PAGE'}}); return }
  const supplierIds = [...grant.sources.keys()]
  const [runs, suppliers, proofAvailable] = await Promise.all([
    importsForSuppliers(db, supplierIds).orderBy([{column:'created_at', order:'desc'}, {column:'id', order:'desc'}])
      .offset(importsOffset.data).limit(pageSize + 1),
    db('supplier').whereIn('id', supplierIds).whereNull('deleted_at').select('id', 'name'),
    merchantProofAvailable(db),
  ])
  const [sources, requests] = await Promise.all([
    Promise.all(suppliers.map(async supplier => {
      const mapping = await db('supplier_mapping').where({supplier_id:supplier.id}).whereNull('deleted_at')
        .where({external_sku:'POUCH-NATURAL'}).first('id')
      const freshness = mapping ? await getSupplierEligibility(req.scope, {supplierId:supplier.id, mappingId:mapping.id})
        : {eligible:false, reason:'MAPPING_UNAVAILABLE'}
      return {id:supplier.id, name:supplier.name, freshness}
    })),
    proofAvailable ? scopedRequests(db, grant).orderBy('r.created_at','desc').orderBy('r.order_id','desc')
      .offset(requestsOffset.data).limit(pageSize + 1) : [],
  ])
  res.json({
    sources, canImport:grant.permissions.includes('import') && sources.length > 0, proofAvailable,
    imports:runs.slice(0, pageSize).map(publicImportRun),
    requests:requests.slice(0, pageSize).map(request => merchantRequest(request)),
    nextImportsOffset:runs.length > pageSize && importsOffset.data < 1200 ? importsOffset.data + pageSize : null,
    nextRequestsOffset:requests.length > pageSize && requestsOffset.data < 1200 ? requestsOffset.data + pageSize : null,
  })
}
