import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { fitsBound, parseRequest, readOverview, writePublication } from '../../../../modules/merchant-publication/publication'
import { verifiedApplicant } from '../identity'

// C2-PUB v1 overview and write. The middleware has already answered an empty 404 outside the verified disposable
// proof and set the private headers. HEAD is served by GET with the same authorization and no body.
const expired = { version:1, code:'EXPIRED' }
const unavailable = { version:1, code:'SERVICE_UNAVAILABLE' }

export async function GET(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  const applicant = req.auth_context?.actor_id ? await verifiedApplicant(req) : null
  if (!applicant) { res.status(401).json(expired); return }
  res.json(await readOverview(req.scope, applicant.id))
}

export async function POST(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  const applicant = req.auth_context?.actor_id ? await verifiedApplicant(req) : null
  if (!applicant) { res.status(401).json(expired); return }
  const request = parseRequest(req.body)
  if (!request) { res.status(400).json({ version:1, code:'INVALID_INPUT' }); return }
  const outcome = await writePublication(req.scope, applicant.id, request)
  if (!outcome.ok) { res.status(outcome.failure.status).json(outcome.failure.body); return }
  if (!fitsBound(outcome.result)) { res.status(503).json(unavailable); return }
  res.json(outcome.result)
}
