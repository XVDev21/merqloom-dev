import type { ExecArgs } from '@medusajs/framework/types'
import { ContainerRegistrationKeys } from '@medusajs/framework/utils'
import { revokeBinding } from '../modules/buyer-ownership/revoke'

// Owner command, one binding per run. Usage (from the backend container, with the local preview target set):
//   npx medusa exec ./src/scripts/revoke-buyer-binding.ts <binding_id>
// Prints the outcome only. It never prints the database URL or the binding's customer.
export default async function revokeBuyerBinding({ container, args }: ExecArgs) {
  const id = args?.[0] ?? ''
  const db = container.resolve(ContainerRegistrationKeys.PG_CONNECTION)
  const result = await revokeBinding(db as any, id, process.env)
  console.log(`revoke-buyer-binding: ${result.state}`)
  if (result.state === 'refused' || result.state === 'invalid') process.exitCode = 1
}
