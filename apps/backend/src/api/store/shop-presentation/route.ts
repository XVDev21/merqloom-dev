import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { fitsBound, readPublic } from '../../../modules/merchant-publication/publication'

// C2-PUB v1 public shop introduction. The native Store publishable key middleware has already validated the key; the
// gate middleware has answered an empty 404 outside the verified disposable proof. No merchant credential is read.
export async function GET(req:MedusaRequest, res:MedusaResponse) {
  const channels = (req as MedusaRequest & { publishable_key_context?:{ sales_channel_ids?:string[] } })
    .publishable_key_context?.sales_channel_ids
  const presentation = await readPublic(req.scope, channels)
  if (!presentation) { res.status(404).end(); return }
  if (!fitsBound(presentation)) { res.status(503).end(); return }
  res.json(presentation)
}
