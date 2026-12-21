import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { readPreview } from '../../../../modules/merchant-presentation/presentation'
import { verifiedApplicant } from '../identity'

// Presentation v1 private preview: the saved draft plus the live SetupView-eligible catalog. Read only.
// The middleware has already answered 404 outside the verified disposable proof and set the private headers.
export async function GET(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  const applicant = req.auth_context?.actor_id ? await verifiedApplicant(req) : null
  if (!applicant) { res.status(401).json({ code:'APPLICANT_UNAUTHORIZED' }); return }
  res.json(await readPreview(req.scope, applicant.id))
}
