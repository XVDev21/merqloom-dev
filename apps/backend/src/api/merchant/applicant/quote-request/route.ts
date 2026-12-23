import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { parseSubmission, readView, submitRequest } from '../../../../modules/merchant-quote/quote'
import { verifiedApplicant } from '../identity'

// C3 v1 quote request. The middleware has already answered an empty 404 outside the verified disposable proof and set
// the private headers. HEAD is served by GET with the same authorization and no body. GET never writes.
const expired = { code:'EXPIRED' }

export async function GET(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  const applicant = req.auth_context?.actor_id ? await verifiedApplicant(req) : null
  if (!applicant) { res.status(401).json(expired); return }
  const outcome = await readView(req.scope, applicant.id, applicant.email)
  if (!outcome.ok) { res.status(outcome.failure.status).json(outcome.failure.body); return }
  res.json(outcome.result)
}

export async function POST(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  const applicant = req.auth_context?.actor_id ? await verifiedApplicant(req) : null
  if (!applicant) { res.status(401).json(expired); return }
  const parsed = parseSubmission(req.body)
  if (!parsed.ok) { res.status(400).json({ code:'INVALID', fields:parsed.fields }); return }
  const outcome = await submitRequest(req.scope, applicant.id, parsed.value)
  if (!outcome.ok) { res.status(outcome.failure.status).json(outcome.failure.body); return }
  res.json(outcome.result)
}
