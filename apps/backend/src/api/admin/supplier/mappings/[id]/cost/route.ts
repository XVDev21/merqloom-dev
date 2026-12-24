import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { handle, idParam, shape } from '../../../../../../modules/supplier-review/http'
import { parseCost } from '../../../../../../modules/supplier-review/rules'
import { changeCost } from '../../../../../../modules/supplier-review/store'

export const AUTHENTICATE = false

export async function POST(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  await handle(req, res, 'map', async (grant, actor) => {
    const body = shape(parseCost(req.body))
    return {mapping:await changeCost(req.scope, grant, actor, idParam(req), body)}
  })
}
