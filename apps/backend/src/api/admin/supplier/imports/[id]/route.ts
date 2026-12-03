import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { database, importsForSuppliers, publicImportRun } from '../../../../../modules/supplier/import-audit'
import { identifier, supplierGrant } from '../../access'

export const AUTHENTICATE = false

export async function GET(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  const grant = await supplierGrant(req, res, 'read')
  if (!grant) return
  const id = req.params.id
  const run = identifier.safeParse(id).success
    ? await importsForSuppliers(database(req.scope), [...grant.sources.keys()]).where({id}).first()
    : undefined
  if (!run) { res.status(404).json({error:{code:'IMPORT_NOT_FOUND'}}); return }
  res.status(200).json({run:publicImportRun(run)})
}
