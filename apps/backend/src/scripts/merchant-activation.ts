import type { ExecArgs } from '@medusajs/framework/types'
import { MedusaError } from '@medusajs/framework/utils'

import { operateActivation } from '../modules/merchant-applicant/activation'

export default async function merchantActivation({ container }:ExecArgs) {
  const {
    MERQLOOM_ACTIVATION_ACTION:action,
    MERQLOOM_ACTIVATION_APPLICANT_ID:applicant_id,
    MERQLOOM_ACTIVATION_STORE_ID:store_id,
    MERQLOOM_ACTIVATION_OWNER_ID:owner_id,
  } = process.env
  if ((action !== 'assign' && action !== 'revoke') || !applicant_id || !store_id || !owner_id ||
      !/^applicant_[a-z\d]{10,40}$/i.test(applicant_id) ||
      !/^store_[a-z\d]{10,40}$/i.test(store_id) || !/^user_[a-z\d]{10,40}$/i.test(owner_id)) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA,'Supply the exact applicant, Store and native user IDs and an assign or revoke action.')
  }
  const accepted = await operateActivation(container,action,{applicant_id,store_id,owner_id})
  if (!accepted) throw new MedusaError(MedusaError.Types.NOT_ALLOWED,'Merchant activation binding is unavailable or conflicts with this deployment.')
  process.stdout.write(action === 'assign' ? 'Merchant assignment confirmed.\n' : 'Merchant revocation confirmed.\n')
}
