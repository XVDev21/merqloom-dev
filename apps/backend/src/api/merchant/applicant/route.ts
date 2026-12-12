import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { applicantIdentity, verifiedApplicant } from './identity'

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  const applicant = await verifiedApplicant(req)
  if (!applicant) { res.sendStatus(401); return }
  res.json({ applicant })
}

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  const current = await applicantIdentity(req)
  if (!current) { res.sendStatus(401); return }
  const { auth, identity, service } = current
  const filter = { auth_identity_id:identity.id }
  let [applicant] = await service.listApplicants(filter)
  if (!applicant) {
    if (identity.app_metadata?.merchant_applicant_id) { res.sendStatus(409); return }
    try { applicant = await service.createApplicants(filter) }
    catch (error) {
      // A concurrent setup may have committed the unique identity first.
      const [existing] = await service.listApplicants(filter)
      applicant = existing
      if (!applicant) throw error
    }
  }
  const linked = identity.app_metadata?.merchant_applicant_id
  if (linked && linked !== applicant.id) { res.sendStatus(409); return }
  if (!linked) await auth.updateAuthIdentities({ id:identity.id, app_metadata:{ ...identity.app_metadata, merchant_applicant_id:applicant.id } })
  res.json({ applicant:{ id:applicant.id, email:current.email } })
}
