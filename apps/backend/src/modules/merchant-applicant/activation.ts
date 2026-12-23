import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys, type createPgConnection } from '@medusajs/framework/utils'

type Database = ReturnType<typeof createPgConnection>
type Binding = { applicant_id:string; store_id:string; owner_id:string }
type Activation = Binding & { name:string | null; revision:number; revoked_at:Date | null }
// The assignment generation: assigned_at as PostgreSQL text at database precision, never through a JavaScript Date.
export type LiveActivation = Activation & { generation:string }

const database = (container:MedusaContainer) => container.resolve<Database>(ContainerRegistrationKeys.PG_CONNECTION)
const activations = (db:Database) => db<Activation>('merchant_activation')

async function liveStore(db:Database, binding:Binding) {
  const stores = await db('store').whereNull('deleted_at').limit(2).select<{id:string;name:string}[]>('id','name')
  if (stores.length !== 1 || stores[0].id !== binding.store_id) return null
  const owner = await db('user as u')
    .joinRaw("join auth_identity as a on a.app_metadata->>'user_id' = u.id")
    .join('provider_identity as p','p.auth_identity_id','a.id')
    .where({'u.id':binding.owner_id, 'p.provider':'emailpass'})
    .whereNull('u.deleted_at').whereNull('a.deleted_at').whereNull('p.deleted_at')
    .first('u.id')
  return owner ? stores[0] : null
}

function assigned(activation:Activation, store:{name:string}) {
  return {status:'assigned' as const,storeName:store.name,name:activation.name,revision:activation.revision}
}

// The live assignment checks shared by the activation draft and the setup view.
export async function liveAssignment(container:MedusaContainer, applicantId:string) {
  const db = database(container)
  const row:LiveActivation | undefined = await activations(db).where({applicant_id:applicantId})
    .first('*', db.raw('assigned_at::text as generation'))
  if (!row) return {status:'waiting' as const}
  const store = row.revoked_at ? null : await liveStore(db,row)
  return store ? {status:'assigned' as const,row,store} : {status:'unavailable' as const}
}

export async function readActivation(container:MedusaContainer, applicantId:string) {
  const current = await liveAssignment(container,applicantId)
  return current.status === 'assigned' ? assigned(current.row,current.store) : current
}

export async function saveActivation(container:MedusaContainer, applicantId:string, name:string, revision:number) {
  return database(container).transaction(async db => {
    const row = await activations(db).where({applicant_id:applicantId}).forUpdate().first()
    if (!row || row.revoked_at) return {status:'unavailable' as const}
    const store = await liveStore(db,row)
    if (!store) return {status:'unavailable' as const}
    if (row.name === name) return assigned(row,store)
    if (row.revision !== revision) return {status:'conflict' as const,current:assigned(row,store)}
    const [updated] = await activations(db).where({applicant_id:applicantId})
      .update({name,revision:revision+1}).returning('*')
    return assigned(updated,store)
  })
}

// C2-PUB revoke fence (docs/handoffs/C2-PUBLICATION.md, write protocol 6). Where the proof-only publication table
// exists, every revoke (repeat revokes and proof-off operation included) withdraws this generation's pointer under
// the activation lock, inserting a withdrawn pointer when the generation never published. The first withdrawal time
// is kept and history, number and revision are untouched. Any error here fails the whole revoke.
async function fencePublication(trx:Database, binding:Binding) {
  const { rows:[table] } = await trx.raw("select to_regclass('merchant_publication_pointer') is not null as present")
  if (!table?.present) return
  await trx.raw(`insert into merchant_publication_pointer
      (id, applicant_id, store_id, owner_id, assigned_at, live_number, revision, withdrawn_at)
    select 'mppointer_' || replace(gen_random_uuid()::text, '-', ''), a.applicant_id, a.store_id, a.owner_id, a.assigned_at,
      null, 0, now()
    from merchant_activation a where a.applicant_id = ? and a.store_id = ? and a.owner_id = ?
    on conflict (applicant_id, store_id, owner_id, assigned_at)
    do update set withdrawn_at = coalesce(merchant_publication_pointer.withdrawn_at, excluded.withdrawn_at)`,
  [binding.applicant_id, binding.store_id, binding.owner_id])
}

export async function operateActivation(container:MedusaContainer, action:'assign' | 'revoke', binding:Binding) {
  const db = database(container)
  if (action === 'revoke') {
    return db.transaction(async trx => {
      const row = await activations(trx).where(binding).forUpdate().first()
      if (!row) return false
      if (!row.revoked_at) await activations(trx).where(binding).update({revoked_at:trx.fn.now()})
      await fencePublication(trx, binding)
      return true
    })
  }
  const applicant = await db('merchant_applicant').where({id:binding.applicant_id}).whereNull('deleted_at').first('id')
  if (!applicant || !await liveStore(db,binding)) return false
  await activations(db).insert(binding).onConflict().ignore()
  return !!await activations(db).where(binding).whereNull('revoked_at').first('applicant_id')
}
