import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { startSupplierImport } from '../../../../workflows/import-supplier-csv'
import { supplierGrant } from '../access'

export const AUTHENTICATE = false

export async function POST(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  const grant = await supplierGrant(req, res, 'import')
  if (!grant) return
  const {httpStatus, ...body} = await startSupplierImport(req.scope, req.body, grant.sources)
  res.status(httpStatus).json(body)
}
