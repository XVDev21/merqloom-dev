import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { handle, idParam, shape } from '../../../../../../modules/supplier-review/http'
import { parseAdopt } from '../../../../../../modules/supplier-review/rules'
import { adoptLegacy } from '../../../../../../modules/supplier-review/store'

export const AUTHENTICATE = false

export async function POST(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  await handle(req, res, 'map', async (grant, actor) => {
    const body = shape(parseAdopt(req.body))
    return {mapping:await adoptLegacy(req.scope, grant, actor, idParam(req), body)}
  })
}
