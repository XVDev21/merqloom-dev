import type { MedusaContainer } from '@medusajs/framework'
import { MedusaError } from '@medusajs/framework/utils'
import { cancelInterruptedProofCheckout } from '../modules/supplier/proof-checkout'
import { requireProofDatabase } from '../modules/supplier/routing-proof-target'
import { reconcileSupplierImportRun } from './reconcile-supplier-import'

export default async function recoverSupplierProof({ container }: { container: MedusaContainer }) {
  requireProofDatabase(process.env)
  if (process.env.MQ203A_PROOF_WORKERS_QUIESCED !== 'yes') {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Stop and verify the proof workers before recovery.')
  }
  const kind = process.env.MQ203A_RECOVERY_KIND
  const target = process.env.MQ203A_RECOVERY_TARGET ?? ''
  if (kind === 'checkout' && /^cart_[A-Za-z0-9]+$/.test(target)) {
    await cancelInterruptedProofCheckout(container, target)
    return
  }
  if ((kind === 'import' || kind === 'reconcile') && /^sirun_[A-Za-z0-9]+$/.test(target)) {
    await reconcileSupplierImportRun(container, target, kind)
    return
  }
  throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Select the interrupted proof operation.')
}
