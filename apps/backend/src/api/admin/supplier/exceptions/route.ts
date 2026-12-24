import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { handle } from '../../../../modules/supplier-review/http'
import { readExceptions } from '../../../../modules/supplier-review/exception-read'

export const AUTHENTICATE = false

export async function GET(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  await handle(req, res, 'read', grant => readExceptions(req.scope, grant), 'EXCEPTIONS_UNAVAILABLE')
}
