import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { canMap, handle, idParam } from '../../../../../modules/supplier-review/http'
import { readMapping } from '../../../../../modules/supplier-review/store'

export const AUTHENTICATE = false

export async function GET(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  await handle(req, res, 'read', async grant => ({mapping:await readMapping(req.scope, grant, idParam(req)), canMap:canMap(grant)}))
}
