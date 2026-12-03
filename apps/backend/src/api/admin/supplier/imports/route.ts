import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { supplierImportInput, startSupplierImport } from '../../../../workflows/import-supplier-csv'
import { supplierGrant } from '../access'

export async function POST(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  const grant = await supplierGrant(req, res, 'import')
  if (!grant) return
  const input = supplierImportInput.safeParse(req.body)
  if (!input.success) { res.status(400).json({error:{code:'INVALID_ENVELOPE'}}); return }
  const locationId = grant.sources.get(input.data.supplierId)
  if (!locationId) { res.status(404).json({error:{code:'SUPPLIER_NOT_FOUND'}}); return }
  const {httpStatus, ...body} = await startSupplierImport(req.scope, input.data, locationId)
  res.status(httpStatus).json(body)
}
