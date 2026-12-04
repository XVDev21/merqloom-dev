import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { MedusaError } from '@medusajs/framework/utils'
import { validateSupplierProofCart } from '../../../../modules/supplier/routing-proof'
import { supplierRoutingProofEnabled } from '../../../../modules/supplier/routing-proof-target'

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  const channels = req.publishable_key_context?.sales_channel_ids
  const {variant_id, quantity} = req.query
  if (!supplierRoutingProofEnabled() || channels?.length !== 1 || typeof variant_id !== 'string' ||
    !/^variant_[A-Za-z0-9]{1,100}$/.test(variant_id) || typeof quantity !== 'string' || !/^[1-9]\d{0,2}$/.test(quantity)) {
    res.status(404).json({available:false})
    return
  }
  try {
    const result = await validateSupplierProofCart(req.scope, channels[0], [{variant_id,quantity:Number(quantity)}])
    res.json({available:Boolean(result)})
  } catch (error) {
    if (!(error instanceof MedusaError) || error.type !== MedusaError.Types.INVALID_DATA) throw error
    res.json({available:false})
  }
}
