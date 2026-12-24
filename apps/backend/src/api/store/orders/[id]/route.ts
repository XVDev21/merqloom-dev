import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { MedusaError } from '@medusajs/framework/utils'
import { getOrderDetailWorkflow } from '@medusajs/medusa/core-flows'
import { buyerOrderFields, buyerOrderScope, orderUnavailable, projectBuyerOrders } from '../access'

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const { id } = req.params
  const filters = buyerOrderScope(req)
  if (!filters || !/^order_[A-Za-z0-9]{1,100}$/.test(id)) {
    orderUnavailable(res)
    return
  }

  try {
    const { result:order } = await getOrderDetailWorkflow(req.scope).run({
      input: { order_id:id, filters, fields:buyerOrderFields },
    })
    if (!order.sales_channel_id || !filters.sales_channel_id.includes(order.sales_channel_id)) {
      orderUnavailable(res)
      return
    }

    const [projected] = await projectBuyerOrders(req.scope, [order])
    if (!projected) {
      orderUnavailable(res)
      return
    }
    res.json({ order:projected })
  } catch (error) {
    if (!(error instanceof MedusaError) || error.type !== MedusaError.Types.NOT_FOUND) throw error
    orderUnavailable(res)
  }
}
