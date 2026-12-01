import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { completeSupplierProofCart } from '../../../../../../modules/supplier/proof-checkout'
import { supplierRoutingProofEnabled } from '../../../../../../modules/supplier/routing-proof-target'

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  if (!supplierRoutingProofEnabled()) {
    res.status(404).json({ message: 'Route unavailable.' })
    return
  }
  const order = await completeSupplierProofCart(req.scope, {
    cartId: req.params.id,
    customerId: req.auth_context.actor_id,
    channels: req.publishable_key_context?.sales_channel_ids ?? [],
  })
  res.json({ type: 'order', order })
}
