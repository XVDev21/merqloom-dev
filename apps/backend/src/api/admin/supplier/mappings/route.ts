import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { canMap, handle, shape } from '../../../../modules/supplier-review/http'
import { parseDraft, parseListQuery } from '../../../../modules/supplier-review/rules'
import { createDraft, listMappings } from '../../../../modules/supplier-review/store'

export const AUTHENTICATE = false

export async function GET(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  await handle(req, res, 'read', async grant => {
    const query = shape(parseListQuery(req.query))
    return {...await listMappings(req.scope, grant, query), canMap:canMap(grant)}
  })
}

export async function POST(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  await handle(req, res, 'map', async (grant, actor) => {
    const body = shape(parseDraft(req.body))
    return {mapping:await createDraft(req.scope, grant, actor, body)}
  })
}
