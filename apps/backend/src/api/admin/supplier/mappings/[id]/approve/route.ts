import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { handle, idParam, shape } from '../../../../../../modules/supplier-review/http'
import { parseApprove } from '../../../../../../modules/supplier-review/rules'
import { approve } from '../../../../../../modules/supplier-review/store'

export const AUTHENTICATE = false

export async function POST(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  await handle(req, res, 'map', async (grant, actor) => {
    const body = shape(parseApprove(req.body))
    return {mapping:await approve(req.scope, grant, actor, idParam(req), body)}
  })
}
