import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { database } from '../../../../../modules/supplier/import-audit'
import { identifier, supplierGrant } from '../../access'
import { canRetryRequest, merchantProofAvailable, merchantRequest, scopedRequests } from '../../requests'

export const AUTHENTICATE = false

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const db = database(req.scope)
  const grant = await supplierGrant(req, res, 'read', db)
  if (!grant) return
  const request = identifier.safeParse(req.params.id).success && await merchantProofAvailable(db) &&
    await scopedRequests(db, grant).where('r.order_id', req.params.id).first()
  if (!request) { res.status(404).json({error:{code:'REQUEST_NOT_FOUND'}}); return }
  const canRetry = grant.permissions.includes('retry') && await canRetryRequest(req.scope, db, request)
  res.json({request:merchantRequest(request, canRetry)})
}
