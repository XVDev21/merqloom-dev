import type { MedusaContainer } from '@medusajs/framework'
import { defineFileConfig } from '@medusajs/framework/utils'
import { ownerEditEnabled, reconcileOwnerEdits } from '../modules/buyer-ownership/owner-edit'

// C1-EDIT-1: resolves abandoned owner edits independently of the browser that started them. Proof only; one-minute schedule with
// no completion bound. Each tick cancels expired, unresolved grants that no writer holds; a held one waits for a later tick.
defineFileConfig({ isDisabled: () => !ownerEditEnabled() })

export default async function c1OwnerEditReconcileJob(container: MedusaContainer) {
  await reconcileOwnerEdits(container)
}
export const config = { name: 'c1-owner-edit-reconcile', schedule: '*/1 * * * *' }
