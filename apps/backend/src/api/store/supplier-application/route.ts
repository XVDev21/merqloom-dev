import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { parseSubmission, submitApplication } from '../../../modules/supplier-application/application'

// DX-P public submission. The middleware has already answered an empty 404 outside the verified disposable proof and set
// the private headers. Nothing submitted is echoed back.
const refused = { reused:[409, 'REQUEST_REUSED'], full:[429, 'TOO_MANY'] } as const

export async function POST(req:MedusaRequest, res:MedusaResponse) {
  const parsed = parseSubmission(req.body)
  if (!parsed.ok) { res.status(400).json({ code:'INVALID', fields:parsed.fields }); return }
  const outcome = await submitApplication(req.scope, parsed.value)
  if (outcome !== 'received') {
    const [status, code] = refused[outcome]
    res.status(status).json({ code })
    return
  }
  res.json({ status:'received' })
}
