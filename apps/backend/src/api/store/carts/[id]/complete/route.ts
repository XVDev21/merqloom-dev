import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { ContainerRegistrationKeys, MedusaError, Modules } from '@medusajs/framework/utils'
import { completeCartWorkflowId } from '@medusajs/medusa/core-flows'
import { checkoutUnavailable, hasCompletionProof } from '../../completion-access'
import { completionReceipt } from '../../completion-receipt'

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  const channels = req.publishable_key_context?.sales_channel_ids
  if (!channels?.length || !hasCompletionProof(req)) {
    checkoutUnavailable(res)
    return
  }

  const id = req.params.id
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const {data:[cart]} = await query.graph({entity:'cart', fields:['sales_channel_id'], filters:{id}})
  if (!cart?.sales_channel_id || !channels.includes(cart.sales_channel_id)) {
    checkoutUnavailable(res)
    return
  }

  const engine = req.scope.resolve(Modules.WORKFLOW_ENGINE)
  const input = {id, merqloom_sales_channel_id:cart.sales_channel_id}
  const {errors, result, transaction} = await engine.run(completeCartWorkflowId, {input, throwOnError:false})
  if (!transaction.hasFinished()) {
    checkoutUnavailable(res, 409)
    return
  }
  if (errors?.length) {
    const error = errors[0].error
    if (error?.type !== MedusaError.Types.PAYMENT_AUTHORIZATION_ERROR && error?.type !== MedusaError.Types.PAYMENT_REQUIRES_MORE_ERROR) throw error
    res.json({type:'cart'})
    return
  }

  const order = await completionReceipt(req.scope, result?.id, [cart.sales_channel_id])
  if (!order) {
    checkoutUnavailable(res, 503)
    return
  }
  res.json({type:'order', order})
}
