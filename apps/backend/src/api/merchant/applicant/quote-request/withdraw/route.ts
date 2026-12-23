import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { parseWithdraw, withdrawRequest } from '../../../../../modules/merchant-quote/quote'
import { verifiedApplicant } from '../../identity'

// C3 v1 withdraw: closes the applicant's own open or contacted request with an exact revision. Final for that request.
export async function POST(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  const applicant = req.auth_context?.actor_id ? await verifiedApplicant(req) : null
  if (!applicant) { res.status(401).json({ code:'EXPIRED' }); return }
  const input = parseWithdraw(req.body)
  if (!input) { res.status(400).json({ code:'INVALID', fields:['form'] }); return }
  const outcome = await withdrawRequest(req.scope, applicant.id, input)
  if (!outcome.ok) { res.status(outcome.failure.status).json(outcome.failure.body); return }
  res.json(outcome.result)
}
