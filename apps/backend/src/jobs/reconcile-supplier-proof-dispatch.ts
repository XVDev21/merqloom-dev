import type { MedusaContainer } from '@medusajs/framework'
import { defineFileConfig } from '@medusajs/framework/utils'
import { reconcileSupplierProofDispatch } from '../modules/supplier/proof-dispatch'
import { supplierDispatchProofEnabled } from '../modules/supplier/routing-proof-target'

defineFileConfig({ isDisabled: () => !supplierDispatchProofEnabled() })

export default async function reconcileSupplierDispatchJob(container: MedusaContainer) {
  await reconcileSupplierProofDispatch(container)
}
export const config = { name: 'reconcile-supplier-proof-dispatch', schedule: '*/1 * * * *' }
