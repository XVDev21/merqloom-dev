import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys, MathBN, MedusaError, MedusaService, type createPgConnection } from '@medusajs/framework/utils'
import { acquireLockStep, createCustomersWorkflow, releaseLockStep, transferCartCustomerWorkflow } from '@medusajs/medusa/core-flows'
import { createStep, createWorkflow, StepResponse, transform, when, WorkflowResponse } from '@medusajs/framework/workflows-sdk'
import { singleManagedItem } from '../supplier/native-inventory'
import { GuestTransferIntent } from './models/guest-transfer-intent'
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

export default class BuyerOwnershipService extends MedusaService({ BuyerBinding, GuestTransferIntent }) {}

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

type Transfer = {
  store: string
  channel: string
  iss: string
  sub: string
  session: string
  nonce: string
  exp: number
  cart: string
  region: string
  currency: 'php' | 'usd'
  intent: string
}

export const transferProofRequested = () => process.env.MERQLOOM_C1_CART_TRANSFER_PROOF === 'yes'

export function transferProofEnabled() {
  return transferProofRequested() && process.env.MERQLOOM_C1_BINDING_PROOF === 'yes' &&
    process.env.MERQLOOM_C1_BINDING_DATABASE_URL === process.env.DATABASE_URL &&
    process.env.MERQLOOM_SUPPLIER_ROUTING_PROOF !== 'true'
}

function unavailable(): never {
  throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Cart transfer unavailable')
}

function database(container: MedusaContainer) {
  return container.resolve<Database>(ContainerRegistrationKeys.PG_CONNECTION)
}

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const live = (db: Database, table: string) => db(table).whereNull('deleted_at')

async function transferDatabase(container: MedusaContainer) {
  if (!transferProofEnabled()) unavailable()
  const db = database(container)
  const { rows: [target] } = await db.raw("select current_database() as name, current_setting('merqloom.c1_buyer_binding', true) as disposable")
  if (!['c1_buyer_binding_fresh', 'c1_buyer_binding_upgrade'].includes(target.name) ||
    target.name !== URL.parse(process.env.DATABASE_URL ?? '')?.pathname.slice(1) || target.disposable !== 'enabled') unavailable()
  return db
}

export async function guardTransferCartMutation(container: MedusaContainer, id: string) {
  if (!transferProofRequested()) return
  const db = await transferDatabase(container)
  if (await db('guest_transfer_intent').where({ cart_id: id }).first('id')) unavailable()
}

export async function admitNativeTransfer(container: MedusaContainer, id: string, customer: string, capability: unknown) {
  if (!transferProofRequested()) return
  if (typeof capability !== 'string' || !/^[a-f0-9]{64}$/.test(capability)) unavailable()
  const db = await transferDatabase(container)
  const intent = await db('guest_transfer_intent').where({ cart_id: id, customer_id: customer, execution_digest: hash(capability) })
    .whereNull('admitted_at').whereNull('completed_at').whereNull('deleted_at').where('expires_at', '>', db.fn.now()).first()
  if (!intent) unavailable()
  const current = await live(db, 'cart').where({ id, region_id: intent.region_id, sales_channel_id: intent.channel_id,
    currency_code: intent.currency }).whereNull('completed_at').first('customer_id')
  if (!current || current.customer_id === customer || (current.customer_id &&
    !await live(db, 'customer').where({ id: current.customer_id, has_account: false }).first('id'))) unavailable()
  const lines = await cartLines(db, id)
  if (hash(JSON.stringify(lines)) !== intent.line_digest) unavailable()
  await checkStock(db, intent.channel_id, lines)
  const admitted = await db('guest_transfer_intent').where({ id: intent.id }).whereNull('admitted_at')
    .where('expires_at', '>', db.fn.now())
    .whereExists(live(db, 'buyer_binding').where({ id: intent.binding_id, customer_id: customer }).whereNull('revoked_at').select('id'))
    .update({ admitted_at: db.fn.now() })
  if (admitted !== 1) unavailable()
}

async function cartLines(db: Database, id: string) {
  return live(db, 'cart_line_item').where({ cart_id: id }).orderBy('id').select('id', 'variant_id', 'quantity')
}

async function checkStock(db: Database, channel: string, lines: Awaited<ReturnType<typeof cartLines>>) {
  const quantities = new Map<string, number>()
  for (const line of lines) {
    const quantity = Number(line.quantity)
    if (!Number.isSafeInteger(quantity) || quantity <= 0) unavailable()
    quantities.set(line.variant_id, (quantities.get(line.variant_id) ?? 0) + quantity)
  }
  if (!quantities.size) unavailable()
  for (const [variant, quantity] of quantities) {
    const product = await db('product_variant as v').join('product as p', 'p.id', 'v.product_id')
      .join('product_sales_channel as ps', 'ps.product_id', 'p.id')
      .where({ 'v.id': variant, 'v.manage_inventory': true, 'v.allow_backorder': false, 'p.status': 'published', 'ps.sales_channel_id': channel })
      .whereNull('v.deleted_at').whereNull('p.deleted_at').whereNull('ps.deleted_at').first('p.metadata')
    if (product?.metadata?.source !== 'direct') unavailable()
    const item = await singleManagedItem(db, variant)
    if (!item) unavailable()
    const levels = await db('inventory_level as l')
      .join('sales_channel_stock_location as s', 's.stock_location_id', 'l.location_id')
      .join('stock_location as loc', 'loc.id', 'l.location_id')
      .where({ 's.sales_channel_id': channel, 'l.inventory_item_id': item })
      .whereNull('s.deleted_at').whereNull('l.deleted_at').whereNull('loc.deleted_at')
      .select('l.stocked_quantity', 'l.reserved_quantity')
    const available = levels.reduce((sum, level) =>
      MathBN.add(sum, MathBN.max(0, MathBN.sub(level.stocked_quantity, level.reserved_quantity))), MathBN.convert(0))
    if (MathBN.lt(available, quantity)) unavailable()
  }
}

const claimGuestTransfer = createStep('claim-guest-transfer', async (proof: Transfer, { container }) => {
  const db = await transferDatabase(container)
  const nonce = await db('buyer_binding_nonce').insert({ nonce: proof.nonce, expires_at: new Date(proof.exp * 1000) })
    .onConflict('nonce').ignore().returning('nonce')
  if (!nonce.length) unavailable()
  const claim = await db.transaction(async trx => {
    const target = await live(trx, 'buyer_binding').where({ store_id: proof.store, issuer: proof.iss, subject: proof.sub })
      .whereNull('revoked_at').whereNotNull('customer_id').forUpdate().first('id', 'customer_id')
    if (!target || proof.exp <= Math.floor(Date.now() / 1000)) unavailable()
    const customer = await live(trx, 'customer').where({ id: target.customer_id, has_account: true,
      created_by: 'merqloom:c1-buyer:' + target.id }).first('id')
    if (!customer) unavailable()
    const store = await live(trx, 'store').select('id', 'default_sales_channel_id').limit(2)
    if (store.length !== 1 || store[0].id !== proof.store || store[0].default_sales_channel_id !== proof.channel ||
      !await live(trx, 'sales_channel').where({ id: proof.channel, is_disabled: false }).first('id') ||
      !await live(trx, 'region_country').where({ region_id: proof.region, iso_2: 'ph' }).first('iso_2') ||
      !await live(trx, 'region').where({ id: proof.region, currency_code: proof.currency }).first('id')) unavailable()

    const cart = await live(trx, 'cart').where({ id: proof.cart, sales_channel_id: proof.channel, region_id: proof.region,
      currency_code: proof.currency }).whereNull('completed_at').first('customer_id')
    if (!cart || await live(trx, 'order_cart').where({ cart_id: proof.cart }).first('id') ||
      await live(trx, 'cart_payment_collection').where({ cart_id: proof.cart }).first('id')) unavailable()
    const existing = await trx('guest_transfer_intent').where({ cart_id: proof.cart }).first()
    if (existing) {
      if (existing.deleted_at || existing.id !== proof.intent || existing.binding_id !== target.id ||
        existing.customer_id !== customer.id || existing.session_ref !== proof.session || existing.region_id !== proof.region ||
        existing.channel_id !== proof.channel || existing.currency !== proof.currency || !existing.admitted_at ||
        cart.customer_id !== customer.id) unavailable()
      return { customerId: customer.id as string, capability: null }
    }
    if ((cart.customer_id && !await live(trx, 'customer').where({ id: cart.customer_id, has_account: false }).first('id')) ||
      await live(trx, 'cart').where({ customer_id: customer.id, sales_channel_id: proof.channel })
        .whereNull('completed_at').first('id')) unavailable()
    const lines = await cartLines(trx, proof.cart)
    await checkStock(trx, proof.channel, lines)
    const capability = randomBytes(32).toString('hex')
    const inserted = await trx('guest_transfer_intent').insert({
      id: proof.intent, binding_id: target.id, store_id: proof.store, cart_id: proof.cart, channel_id: proof.channel,
      region_id: proof.region, currency: proof.currency, customer_id: customer.id, session_ref: proof.session,
      line_digest: hash(JSON.stringify(lines)), execution_digest: hash(capability), expires_at: new Date(proof.exp * 1000),
    }).onConflict().ignore().returning('id')
    if (!inserted.length) unavailable()
    return { customerId: customer.id as string, capability }
  })
  return new StepResponse(claim)
})

const confirmGuestTransfer = createStep('confirm-guest-transfer', async (proof: Transfer, { container }) => {
  const db = await transferDatabase(container)
  const intent = await live(db, 'guest_transfer_intent').where({ id: proof.intent, cart_id: proof.cart }).first()
  if (!intent?.admitted_at || proof.exp <= Math.floor(Date.now() / 1000) ||
    !await live(db, 'cart').where({ id: proof.cart, customer_id: intent.customer_id, currency_code: proof.currency,
      region_id: proof.region, sales_channel_id: proof.channel }).whereNull('completed_at').first('id') ||
    intent.line_digest !== hash(JSON.stringify(await cartLines(db, proof.cart)))) unavailable()
  const completed = await db('guest_transfer_intent').where({ id: proof.intent }).andWhereRaw('now() < ?', [new Date(proof.exp * 1000)])
    .whereExists(live(db, 'buyer_binding').where({ id: intent.binding_id, customer_id: intent.customer_id }).whereNull('revoked_at').select('id'))
    .update({ completed_at: db.raw('coalesce(completed_at, now())'), updated_at: db.fn.now() })
  if (completed !== 1) unavailable()
  return new StepResponse({ state: 'adopted' as const, requiresReview: true })
})

export const adoptGuestCartWorkflow = createWorkflow('adopt-guest-cart', (proof: Transfer) => {
  acquireLockStep({ key: proof.cart, timeout: 2, ttl: 120 })
  const claim = claimGuestTransfer(proof)
  when('c1-transfer-new-claim', { claim }, ({ claim }) => Boolean(claim.capability)).then(() => {
    const input = transform({ proof, claim }, ({ proof, claim }) => ({
      id: proof.cart, customer_id: claim.customerId,
      additional_data: { c1_buyer_transfer: claim.capability },
    }))
    transferCartCustomerWorkflow.runAsStep({ input })
  })
  const result = confirmGuestTransfer(proof)
  releaseLockStep({ key: proof.cart })
  return new WorkflowResponse(result)
})
