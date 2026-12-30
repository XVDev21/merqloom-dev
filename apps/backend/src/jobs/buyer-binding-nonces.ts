import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys, defineFileConfig } from '@medusajs/framework/utils'
import { pruneExpiredNonces } from '../modules/buyer-ownership/nonces'
import { bindingTargetFromEnv } from '../modules/buyer-ownership/target'

// Off unless a binding target is configured, so a store without buyer binding runs nothing new.
defineFileConfig({ isDisabled: () => !bindingTargetFromEnv(process.env) })

export default async function pruneBuyerBindingNonces(container: MedusaContainer) {
  const db = container.resolve(ContainerRegistrationKeys.PG_CONNECTION)
  await pruneExpiredNonces(db)
}
export const config = { name: 'prune-buyer-binding-nonces', schedule: '*/15 * * * *' }
