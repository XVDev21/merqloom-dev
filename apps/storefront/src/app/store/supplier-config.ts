import 'server-only'
import { isSimulationCheckout } from './checkout-mode'

export function supplierProofKey() {
  const key = process.env.MERQLOOM_SUPPLIER_BUYER_KEY
  if (!isSimulationCheckout() || process.env.MERQLOOM_SUPPLIER_BUYER_PROOF !== 'true' || process.env.MERQLOOM_MQ203A_DISPOSABLE !== 'yes' ||
    !/^http:\/\/127\.0\.0\.1:19001\/?$/.test(process.env.MEDUSA_BACKEND_URL ?? '') ||
    !key || !/^pk_[A-Za-z0-9]+$/.test(key) || key === process.env.MEDUSA_PUBLISHABLE_KEY) return undefined
  return key
}
