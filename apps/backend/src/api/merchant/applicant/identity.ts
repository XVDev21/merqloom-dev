import type { AuthenticatedMedusaRequest } from '@medusajs/framework/http'
import { Modules } from '@medusajs/framework/utils'
import type { ApplicantService } from '../../../modules/merchant-applicant'
import { merchantGoogleSettings } from '../../../providers/merchant-google'

type Credential = { provider:string; entity_id:string; provider_metadata?:Record<string, unknown> | null; user_metadata?:Record<string, unknown> | null }

// Exactly one merchant credential. Email is display and contact only and never selects or links an applicant.
// A Google credential counts only while merchant Google is fully configured and it carries the pinned issuer.
function contact(credential: Credential) {
  if (credential.provider === 'merchant-emailpass') return credential.entity_id
  if (credential.provider !== 'merchant-google') return null
  const settings = merchantGoogleSettings()
  if (!settings || credential.provider_metadata?.issuer !== settings.issuer ||
      !credential.entity_id.startsWith(settings.issuer + 'google-oauth2|')) return null
  const email = credential.user_metadata?.email
  return typeof email === 'string' && email ? email : null
}

export async function applicantIdentity(req: AuthenticatedMedusaRequest) {
  const { actor_type, auth_identity_id } = req.auth_context
  if (actor_type !== 'merchant_applicant' || !auth_identity_id) return null
  const auth = req.scope.resolve(Modules.AUTH)
  const identity = await auth.retrieveAuthIdentity(auth_identity_id, { relations:['provider_identities'] })
  const credentials = (identity.provider_identities ?? []) as Credential[]
  const email = credentials.length === 1 ? contact(credentials[0]) : null
  if (!email) return null
  return { auth, identity, email, service:req.scope.resolve<ApplicantService>('merchantApplicant') }
}

export async function verifiedApplicant(req: AuthenticatedMedusaRequest) {
  const current = await applicantIdentity(req)
  const id = req.auth_context.actor_id
  if (!current || !id || current.identity.app_metadata?.merchant_applicant_id !== id) return null
  const [applicant] = await current.service.listApplicants({ id, auth_identity_id:current.identity.id })
  return applicant ? { id:applicant.id, email:current.email } : null
}
