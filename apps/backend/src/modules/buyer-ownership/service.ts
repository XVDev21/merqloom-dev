import { createHash, randomUUID } from 'node:crypto'
import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys, MedusaService, type createPgConnection } from '@medusajs/framework/utils'
import { createCustomersWorkflow } from '@medusajs/medusa/core-flows'
import { BuyerBinding } from './models/buyer-binding'

type Database = ReturnType<typeof createPgConnection>
type Binding = {
  id: string
  store_id: string
  issuer: string
  subject: string
  contact_digest: string
  customer_id: string | null
  revoked_at: Date | null
  deleted_at: Date | null
  updated_at: Date
}
type Identity = { store: string; channel: string; iss: string; sub: string; email: string; nonce: string; exp: number }

export default class BuyerOwnershipService extends MedusaService({ BuyerBinding }) {}

function digest(id: string, email: string) {
  return createHash('sha256').update(id + '\n' + email).digest('hex')
}

export async function resolveBuyerBinding(container: MedusaContainer, identity: Identity) {
  const db = container.resolve<Database>(ContainerRegistrationKeys.PG_CONNECTION)
  const { rows: [target] } = await db.raw("select current_database() as name, current_setting('merqloom.c1_buyer_binding', true) as disposable")
  const expected = URL.parse(process.env.DATABASE_URL ?? '')?.pathname.slice(1)
  if (!['c1_buyer_binding_fresh', 'c1_buyer_binding_upgrade'].includes(target.name) ||
    target.name !== expected || target.disposable !== 'enabled') return null

  const store = await db('store').whereNull('deleted_at').select('id', 'default_sales_channel_id').limit(2)
  if (store.length !== 1 || store[0].id !== identity.store || store[0].default_sales_channel_id !== identity.channel) return null
  const channel = await db('sales_channel').where({ id: identity.channel, is_disabled: false }).whereNull('deleted_at').first('id')
  if (!channel) return null
  const nonce = await db('buyer_binding_nonce').insert({
    nonce: identity.nonce, expires_at: new Date(identity.exp * 1000),
  }).onConflict('nonce').ignore().returning('nonce')
  if (!nonce.length) return null

  const email = identity.email.toLowerCase()
  const scope = { store_id: identity.store, issuer: identity.iss, subject: identity.sub }
  const bindings = () => db<Binding>('buyer_binding')
  const activeCustomer = () => db('customer').whereNull('deleted_at')
  return db.transaction(async lock => {
    const subjectLock = JSON.stringify(['buyer-binding-subject', scope.store_id, scope.issuer, scope.subject])
    const contactLock = JSON.stringify(['buyer-binding-contact', scope.store_id, email])
    for (const key of [subjectLock, contactLock]) {
      const { rows: [gate] } = await lock.raw('select pg_try_advisory_xact_lock(hashtextextended(?, 0)) as acquired', [key])
      if (!gate.acquired) return null
    }
    if (identity.exp <= Math.floor(Date.now() / 1000)) return null
    let row = await bindings().where(scope).first()
    if (row?.revoked_at || row?.deleted_at) return null
    if (row?.customer_id) {
      const customer = await activeCustomer().where({ id: row.customer_id, created_by: 'merqloom:c1-buyer:' + row.id }).first('id')
      if (!customer) return null
      const current = await bindings().where({ id: row.id, customer_id: customer.id }).whereNull('revoked_at').whereNull('deleted_at').first('id')
      return current ? customer.id as string : null
    }
    if (!row) {
      if (await activeCustomer().whereRaw('lower(email) = ?', [email]).first('id')) return null
      const id = 'bby_' + randomUUID()
      // Commit the intent on a separate connection before native mutations.
      const [intent] = await bindings().insert({ ...scope, id, contact_digest: digest(id, email) }).returning('*')
      row = intent
      await createCustomersWorkflow(container).run({
        input: { customersData: [{ email, has_account: true, created_by: 'merqloom:c1-buyer:' + id }] },
      })
    }
    if (!row || row.contact_digest !== digest(row.id, email)) return null
    const candidate = await activeCustomer().where({ created_by: 'merqloom:c1-buyer:' + row.id }).limit(2).select('id', 'email')
    if (candidate.length !== 1 || candidate[0].email !== email) return null
    const updated = await bindings().where({ id: row.id }).whereNull('revoked_at').whereNull('deleted_at').whereNull('customer_id')
      .update({ customer_id: candidate[0].id, updated_at: db.fn.now() }).returning('id')
    return updated.length === 1 ? candidate[0].id as string : null
  })
}
