import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { parseSave, readPresentation, savePresentation } from '../../../../modules/merchant-presentation/presentation'
import { verifiedApplicant } from '../identity'

// Presentation v1. The middleware has already answered 404 outside the verified disposable proof and set the
// private headers. HEAD is served by GET with the same authorization and no body.
const unauthorized = { code:'APPLICANT_UNAUTHORIZED' }

export async function GET(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  const applicant = req.auth_context?.actor_id ? await verifiedApplicant(req) : null
  if (!applicant) { res.status(401).json(unauthorized); return }
  res.json(await readPresentation(req.scope, applicant.id))
}

export async function POST(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  const applicant = req.auth_context?.actor_id ? await verifiedApplicant(req) : null
  if (!applicant) { res.status(401).json(unauthorized); return }
  const input = parseSave(req.body)
  if (!input.ok) { res.status(400).json({ code:'INVALID_PRESENTATION', field:input.field }); return }
  const result = await savePresentation(req.scope, applicant.id, input.revision, input.fields)
  if (result.status === 'unavailable') { res.status(403).json({ code:'ASSIGNMENT_UNAVAILABLE' }); return }
  if (result.status === 'conflict') { res.status(409).json({ code:'STALE_PRESENTATION', current:result.current }); return }
  res.json(result.draft)
}
