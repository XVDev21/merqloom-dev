import { ModuleProvider, Modules } from '@medusajs/framework/utils'
import emailpass from '@medusajs/medusa/auth-emailpass'

// The native service uses its class identifier when selecting the password identity.
class MerchantEmailPass extends emailpass.services[0] {
  static identifier = 'merchant-emailpass'
}

export default ModuleProvider(Modules.AUTH, { services: [MerchantEmailPass] })
