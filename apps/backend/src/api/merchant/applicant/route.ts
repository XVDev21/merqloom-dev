import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { Modules } from '@medusajs/framework/utils'
import type { ApplicantService } from '../../../modules/merchant-applicant'

async function applicantIdentity(req: AuthenticatedMedusaRequest) {
  const { actor_type, auth_identity_id } = req.auth_context
  if (actor_type !== 'merchant_applicant' || !auth_identity_id) return null
  const auth = req.scope.resolve(Modules.AUTH)
  const identity = await auth.retrieveAuthIdentity(auth_identity_id, { relations:['provider_identities'] })
  const credential = identity.provider_identities?.find(item => item.provider === 'merchant-emailpass')
  if (!credential || identity.provider_identities?.length !== 1) return null
  return { auth, identity, email:credential.entity_id, service:req.scope.resolve<ApplicantService>('merchantApplicant') }
}

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  const current = await applicantIdentity(req)
  if (!current || !req.auth_context.actor_id || current.identity.app_metadata?.merchant_applicant_id !== req.auth_context.actor_id) {
    res.sendStatus(401); return
  }
  const [applicant] = await current.service.listApplicants({ id:req.auth_context.actor_id, auth_identity_id:current.identity.id })
  if (!applicant) { res.sendStatus(401); return }
  res.json({ applicant:{ id:applicant.id, email:current.email } })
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
