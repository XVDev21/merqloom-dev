import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { getOrdersListWorkflow } from '@medusajs/medusa/core-flows'
import { buyerOrderFields, buyerOrderScope, orderUnavailable, projectBuyerOrders } from './access'

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const scope = buyerOrderScope(req)
  if (!scope) {
    orderUnavailable(res)
    return
  }

  const { result } = await getOrdersListWorkflow(req.scope).run({
    input: {
      fields:buyerOrderFields,
      variables: {
        ...req.queryConfig.pagination,
        filters:{ ...req.filterableFields, ...scope },
      },
    },
  })
  if (Array.isArray(result)) {
    orderUnavailable(res, 503)
    return
  }
  const { rows, metadata } = result
  res.json({ orders:await projectBuyerOrders(req.scope, rows), count:metadata.count, offset:metadata.skip, limit:metadata.take })
}
