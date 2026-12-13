import type { AuthenticatedMedusaRequest } from '@medusajs/framework/http'
import { Modules } from '@medusajs/framework/utils'
import type { ApplicantService } from '../../../modules/merchant-applicant'

export async function applicantIdentity(req: AuthenticatedMedusaRequest) {
  const { actor_type, auth_identity_id } = req.auth_context
  if (actor_type !== 'merchant_applicant' || !auth_identity_id) return null
  const auth = req.scope.resolve(Modules.AUTH)
  const identity = await auth.retrieveAuthIdentity(auth_identity_id, { relations:['provider_identities'] })
  const credential = identity.provider_identities?.find(item => item.provider === 'merchant-emailpass')
  if (!credential || identity.provider_identities?.length !== 1) return null
  return { auth, identity, email:credential.entity_id, service:req.scope.resolve<ApplicantService>('merchantApplicant') }
}

export async function verifiedApplicant(req: AuthenticatedMedusaRequest) {
  const current = await applicantIdentity(req)
  const id = req.auth_context.actor_id
  if (!current || !id || current.identity.app_metadata?.merchant_applicant_id !== id) return null
  const [applicant] = await current.service.listApplicants({ id, auth_identity_id:current.identity.id })
  return applicant ? { id:applicant.id, email:current.email } : null
}
