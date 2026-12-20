import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { readSetupView } from '../../../../modules/merchant-applicant/setup-view'
import { verifiedApplicant } from '../identity'

// SetupView v1. The middleware has already answered 404 outside the verified disposable proof.
// HEAD is served by this handler with the same authorization and no body.
export async function GET(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  const applicant = req.auth_context?.actor_id ? await verifiedApplicant(req) : null
  if (!applicant) { res.status(401).json({ code:'APPLICANT_UNAUTHORIZED' }); return }
  res.json(await readSetupView(req.scope, applicant.id))
}
