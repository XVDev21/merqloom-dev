import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { parseNumber, readVersion } from '../../../../../modules/merchant-publication/publication'
import { verifiedApplicant } from '../../identity'

// C2-PUB v1 private version detail. Waiting, unavailable and unnamed applicants receive no detail (403).
export async function GET(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  const applicant = req.auth_context?.actor_id ? await verifiedApplicant(req) : null
  if (!applicant) { res.status(401).json({ version:1, code:'EXPIRED' }); return }
  const number = parseNumber(req.params.number)
  if (number === null) { res.status(400).json({ version:1, code:'INVALID_INPUT' }); return }
  const outcome = await readVersion(req.scope, applicant.id, number)
  if (!outcome.ok) { res.status(outcome.failure.status).json(outcome.failure.body); return }
  res.json(outcome.body)
}
