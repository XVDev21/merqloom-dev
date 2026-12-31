import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys, type createPgConnection } from '@medusajs/framework/utils'
import { bindingTarget, databaseFactsSql } from '../../../../modules/buyer-ownership/target'
import { pruneExpiredNonces } from '../../../../modules/buyer-ownership/nonces'

type Database = ReturnType<typeof createPgConnection>
type Identity = { store:string; channel:string; iss:string; sub:string; nonce:string; exp:number }

// The customer this verified subject is already bound to, or null on any doubt. Reading orders never creates a binding or a
// customer: that stays with sign-in (/internal/buyer/session). The one row written is the nonce, so an assertion works once.
export async function boundCustomer(container:MedusaContainer, identity:Identity) {
  const db = container.resolve<Database>(ContainerRegistrationKeys.PG_CONNECTION)
  const { rows:[target] } = await db.raw(databaseFactsSql)
  if (!bindingTarget(process.env, { name: target?.name, marker: target?.marker ?? null })) return null

  const store = await db('store').whereNull('deleted_at').select('id', 'default_sales_channel_id').limit(2)
  if (store.length !== 1 || store[0].id !== identity.store || store[0].default_sales_channel_id !== identity.channel) return null
  if (!await db('sales_channel').where({ id:identity.channel, is_disabled:false }).whereNull('deleted_at').first('id')) return null
  await pruneExpiredNonces(db)
  const nonce = await db('buyer_binding_nonce').insert({ nonce:identity.nonce, expires_at:new Date(identity.exp * 1000) })
    .onConflict('nonce').ignore().returning('nonce')
  if (!nonce.length) return null

  const binding = await db('buyer_binding').where({ store_id:identity.store, issuer:identity.iss, subject:identity.sub })
    .whereNull('revoked_at').whereNull('deleted_at').whereNotNull('customer_id').first('id', 'customer_id')
  if (!binding) return null
  const customer = await db('customer').where({ id:binding.customer_id, created_by:'merqloom:c1-buyer:' + binding.id })
    .whereNull('deleted_at').first('id')
  return customer ? customer.id as string : null
}
