import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { MathBN } from '@medusajs/framework/utils'
import { completeSupplierProofCart } from '../../../../../../modules/supplier/proof-checkout'
import { supplierRoutingProofEnabled } from '../../../../../../modules/supplier/routing-proof-target'
import { completionReceipt } from '../../../../carts/completion-receipt'
import { checkoutUnavailable } from '../../../../carts/completion-access'

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (!supplierRoutingProofEnabled()) {
    res.status(404).json({ message: 'Route unavailable.' })
    return
  }
  const channels = req.publishable_key_context?.sales_channel_ids ?? []
  const order = await completeSupplierProofCart(req.scope, {
    cartId: req.params.id,
    customerId: req.auth_context.actor_id,
    channels,
  })
  const receipt = await completionReceipt(req.scope, order.id, channels)
  if (!receipt || receipt.currency_code !== order.currency_code || !MathBN.eq(receipt.total, order.total)) {
    checkoutUnavailable(res, 503)
    return
  }
  res.json({ type:'order', order:{id:order.id, ...receipt} })
}
