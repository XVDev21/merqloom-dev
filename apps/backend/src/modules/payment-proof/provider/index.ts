import { ModuleProvider, Modules } from '@medusajs/framework/utils'
import { MqSimProvider } from './service'

export default ModuleProvider(Modules.PAYMENT, { services: [MqSimProvider] })
