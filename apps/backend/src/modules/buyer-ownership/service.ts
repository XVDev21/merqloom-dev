import { bindingTarget, databaseFactsSql } from './target'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys, MathBN, MedusaError, MedusaService, QueryContext, type createPgConnection } from '@medusajs/framework/utils'
import {
  acquireLockStep, createCustomersWorkflow, refreshCartItemsWorkflow, releaseLockStep, transferCartCustomerWorkflow,
} from '@medusajs/medusa/core-flows'
import { createStep, createWorkflow, StepResponse, transform, when, WorkflowResponse } from '@medusajs/framework/workflows-sdk'
import { singleManagedItem } from '../supplier/native-inventory'
import { GuestTransferIntent } from './models/guest-transfer-intent'
import { BuyerBinding } from './models/buyer-binding'
import { pruneExpiredNonces } from './nonces'

export type Database = ReturnType<typeof createPgConnection>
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
  const { rows: [target] } = await db.raw(databaseFactsSql)
  if (!bindingTarget(process.env, { name: target?.name, marker: target?.marker ?? null })) return null

  const store = await db('store').whereNull('deleted_at').select('id', 'default_sales_channel_id').limit(2)
  if (store.length !== 1 || store[0].id !== identity.store || store[0].default_sales_channel_id !== identity.channel) return null
  const channel = await db('sales_channel').where({ id: identity.channel, is_disabled: false }).whereNull('deleted_at').first('id')
  if (!channel) return null
  await pruneExpiredNonces(db)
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

// C1-EDIT-1 · the owner edit switch, on top of the transfer proof (owner-edit.ts holds the edit itself).
export const ownerEditRequested = () => process.env.MERQLOOM_C1_OWNER_EDIT_PROOF === 'yes'
export const ownerEditEnabled = () => transferProofEnabled() && ownerEditRequested()
export type Totals = 'verified' | 'pending' | 'unknown'

function unavailable(): never {
  throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Cart transfer unavailable')
}

export function database(container: MedusaContainer) {
  return container.resolve<Database>(ContainerRegistrationKeys.PG_CONNECTION)
}

export const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export const live = (db: Database, table: string) => db(table).whereNull('deleted_at')

export async function transferDatabase(container: MedusaContainer) {
  if (!transferProofEnabled()) unavailable()
  const db = database(container)
  const { rows: [target] } = await db.raw(databaseFactsSql)
  if (!bindingTarget(process.env, { name: target?.name, marker: target?.marker ?? null })) unavailable()
  return db
}

export type SavedCartIdentity = {
  store: string; channel: string; iss: string; sub: string; nonce: string; exp: number; guestCart?: string; pointer?: string
}
// absent: never installed: no object and no history row. complete: the history row, both tables with their expected columns, the
// fence enabled on cart_line_item and the deferred commit check enabled on the lease table. Anything else, or a failed read, is
// incomplete: never pristine. Edits and the job need complete; the native read backstop applies to anything but absent.
const leaseColumns = ['id', 'binding_id', 'cart_id', 'session_digest', 'line_id', 'shown', 'quantity', 'revision', 'generation',
  'expires_at', 'used_at', 'cancelled_at', 'reason']
const totalsColumns = ['cart_id', 'generation', 'pending_generation', 'pending_since', 'cleared_at']
export async function editSchemaState(db: Database): Promise<'absent' | 'complete' | 'incomplete'> {
  try {
    const { rows: [row] } = await db.raw(`select
      to_regclass('public.buyer_owner_edit_lease') is not null as lease,
      to_regclass('public.buyer_cart_totals') is not null as totals,
      to_regclass('public.mikro_orm_migrations') is not null as history_table,
      (select array_agg(column_name::text) from information_schema.columns where table_schema = 'public'
        and table_name = 'buyer_owner_edit_lease') as lease_columns,
      (select array_agg(column_name::text) from information_schema.columns where table_schema = 'public'
        and table_name = 'buyer_cart_totals') as totals_columns,
      exists (select 1 from pg_trigger where tgname = 'merqloom_owner_edit_fence') as fence_named,
      exists (select 1 from pg_trigger where tgname = 'merqloom_owner_edit_fence' and not tgisinternal and tgenabled = 'O'
        and tgrelid = to_regclass('public.cart_line_item') and tgfoid = to_regprocedure('public.merqloom_owner_edit_fence()')) as fence,
      exists (select 1 from pg_trigger where tgname = 'merqloom_owner_edit_commit') as commit_named,
      exists (select 1 from pg_trigger where tgname = 'merqloom_owner_edit_commit' and tgenabled = 'O' and tgdeferrable and
        tginitdeferred and tgconstraint <> 0 and tgrelid = to_regclass('public.buyer_owner_edit_lease')
        and tgfoid = to_regprocedure('public.merqloom_owner_edit_commit()')) as commit`)
    // Referenced only once it exists: a missing table would fail the whole statement (and an enclosing snapshot).
    const history = row.history_table === true && (await db.raw(
      "select exists (select 1 from mikro_orm_migrations where name = 'Migration20261229000100') as found")).rows[0]?.found === true
    const any = [row.lease, row.totals, history, row.fence_named, row.commit_named].some(part => part === true)
    if (!any) return 'absent'
    const has = (columns: unknown, expected: string[]) => Array.isArray(columns) && expected.every(name => columns.includes(name))
    return row.lease && row.totals && history && row.fence && row.commit && has(row.lease_columns, leaseColumns) &&
      has(row.totals_columns, totalsColumns) ? 'complete' : 'incomplete'
  } catch { return 'incomplete' }
}

// Totals for every reader: unknown while any lease of the cart is unresolved (expiry ignored), else pending while a generation
// awaits a verified refresh, else verified.
export async function cartTotals(db: Database, cart: string): Promise<{ totals: Totals; revision: string }> {
  const open = await db('buyer_owner_edit_lease').where({ cart_id: cart }).whereNull('used_at').whereNull('cancelled_at').first('id')
  const row = await db('buyer_cart_totals').where({ cart_id: cart }).first('generation', 'pending_generation')
  const revision = String(row?.generation ?? '0')
  return { totals: open ? 'unknown' : row?.pending_generation != null ? 'pending' : 'verified', revision }
}

// The lines of the saved cart for the account view, without amounts (the native read is refused while totals are unconfirmed).
export async function cartEditLines(db: Database, cart: string) {
  const rows = await live(db, 'cart_line_item').where({ cart_id: cart }).orderBy('created_at').orderBy('id').limit(100)
    .select('id', 'quantity', 'title', 'variant_title', 'variant_sku')
  return rows.map(row => ({ id: row.id as string, quantity: Number(row.quantity), title: String(row.title ?? ''),
    variantTitle: String(row.variant_title ?? ''), sku: typeof row.variant_sku === 'string' ? row.variant_sku : null }))
}

// The edit fields of a found lookup answer (flag on, complete schema), in the lookup's own snapshot. null: leave the answer as before.
async function ownerEditDetails(snapshot: Database, cart: string) {
  if (!ownerEditEnabled() || await editSchemaState(snapshot) !== 'complete') return null
  return { ...await cartTotals(snapshot, cart), lines: await cartEditLines(snapshot, cart) }
}

export type SavedCartReason = 'ambiguous' | 'pending' | 'unresolved' | 'ineligible' | 'error'
export type SavedCartAnswer =
  | { state: 'found'; cart: string; region: string; currency: 'php' | 'usd'; channel: string; guest?: 'empty' }
  | { state: 'none'; guest?: 'empty' }
  | { state: 'unavailable'; reason: SavedCartReason }
  | { state: 'revoked' }
  // F4-R1: a kept pointer's owner, positively established. Never a saved cart.
  | { state: 'pointer'; owner: 'foreign' | 'guest' }

// F4-R1. Who owns a cart, from the cart row's own customer_id (never from a projected relation). guest: no customer, or a live
// customer without an account (an ordinary checkout guest). foreign: a live registered customer who is not this buyer's.
// unknown: anything else, this buyer's own customer included.
export async function cartOwner(db: Database, customerId: unknown, buyer: string): Promise<'guest' | 'foreign' | 'unknown'> {
  if (customerId === null) return 'guest'
  if (typeof customerId !== 'string' || !customerId || customerId === buyer) return 'unknown'
  const rows = await live(db, 'customer').where({ id: customerId }).limit(2).select('id', 'has_account')
  if (rows.length !== 1) return 'unknown'
  if (rows[0].has_account === false) return 'guest'
  return rows[0].has_account === true ? 'foreign' : 'unknown'
}

// F4. The one open cart a verified buyer already adopted, for showing on another device. Read only: nothing is written but the
// assertion's nonce. A cart is returned only with completed, resolved adoption evidence for this binding, store and channel, and
// only when it is the customer's single open cart there, with the adopted region and currency. Anything uncertain is unavailable.
// null: the proof is off, the database is not a disposable proof database, the scope differs, or the assertion was replayed.
export async function findSavedCart(container: MedusaContainer, identity: SavedCartIdentity): Promise<SavedCartAnswer | null> {
  if (!transferProofEnabled()) return null
  const db = await transferDatabase(container).catch(() => null)
  if (!db || identity.exp <= Math.floor(Date.now() / 1000)) return null
  // Checked before the nonce, so a misdirected request writes nothing. Checked again inside the snapshot below.
  if (!await savedCartScope(db, identity)) return null
  // Autocommit: the nonce stays consumed whatever the lookup answers, and a concurrent replay finds it taken.
  await pruneExpiredNonces(db)
  const nonce = await db('buyer_binding_nonce').insert({ nonce: identity.nonce, expires_at: new Date(identity.exp * 1000) })
    .onConflict('nonce').ignore().returning('nonce')
  if (!nonce.length) return null
  // One consistent snapshot for the scope, binding, adoption evidence and open carts. Drift after it (a cart changed or
  // completed in between) is caught by the storefront, which compares the native cart with this answer on every view.
  return db.transaction(async snapshot => {
    await snapshot.raw('set transaction isolation level repeatable read, read only')
    const answer = await savedCartIn(snapshot, identity)
    // C1-EDIT-1: with the owner edit on, a found cart also carries its totals state, revision and quantity-only lines.
    const details = answer.state === 'found' ? await ownerEditDetails(snapshot, answer.cart) : null
    return details ? { ...answer, ...details } : answer
  })
}

export async function savedCartScope(db: Database, identity: SavedCartIdentity) {
  const store = await live(db, 'store').select('id', 'default_sales_channel_id').limit(2)
  if (store.length !== 1 || store[0].id !== identity.store || store[0].default_sales_channel_id !== identity.channel) return false
  return Boolean(await live(db, 'sales_channel').where({ id: identity.channel, is_disabled: false }).first('id'))
}

export async function savedCartIn(db: Database, identity: SavedCartIdentity): Promise<SavedCartAnswer> {
  const unavailableBecause = (reason: SavedCartReason) => ({ state: 'unavailable' as const, reason })
  if (!await savedCartScope(db, identity)) return unavailableBecause('ineligible')
  const binding = await live(db, 'buyer_binding').where({ store_id: identity.store, issuer: identity.iss, subject: identity.sub })
    .limit(2).select('id', 'customer_id', 'revoked_at') as Pick<Binding, 'id' | 'customer_id' | 'revoked_at'>[]
  if (binding.length > 1) return unavailableBecause('ambiguous')
  if (!binding.length || binding[0].revoked_at) return { state: 'revoked' }
  const { id, customer_id: customer } = binding[0]
  if (!customer || !await live(db, 'customer').where({ id: customer, created_by: 'merqloom:c1-buyer:' + id }).first('id')) {
    return unavailableBecause('ineligible')
  }
  // F4-R1: a retry over a kept pointer only classifies it; it never resolves a saved cart.
  if (identity.pointer) return identity.guestCart ? unavailableBecause('ineligible') : pointerOwner(db, identity.pointer, identity.channel, customer)
  // v1.1: the browser's own cart, named by the storefront's locked session, is replaced only if it is confirmed empty here.
  if (identity.guestCart && !await emptyGuestCart(db, identity.guestCart, identity.channel)) return unavailableBecause('ineligible')
  const guest = identity.guestCart ? { guest: 'empty' as const } : {}
  // Every transfer record, deleted ones included: a deleted record is not proof that no adoption happened.
  const intents = await db('guest_transfer_intent').where({ store_id: identity.store, binding_id: id }).limit(2)
    .select('cart_id', 'channel_id', 'region_id', 'currency', 'customer_id', 'completed_at', 'unresolved_at', 'deleted_at')
  const open = await live(db, 'cart').where({ customer_id: customer, sales_channel_id: identity.channel }).whereNull('completed_at')
    .limit(2).select('id', 'region_id', 'currency_code', 'sales_channel_id', 'customer_id')
  // none only with no transfer evidence at all and nothing open.
  if (!intents.length) return open.length ? unavailableBecause('ineligible') : { state: 'none', ...guest }
  if (intents.length > 1) return unavailableBecause('ambiguous')
  const [intent] = intents
  if (intent.deleted_at) return unavailableBecause('ineligible')
  if (intent.unresolved_at) return unavailableBecause('unresolved')
  if (!intent.completed_at) return unavailableBecause('pending')
  if (intent.customer_id !== customer || intent.channel_id !== identity.channel) return unavailableBecause('ineligible')
  // The adopted cart is completed, gone or elsewhere: completed_at alone does not prove an order, so this is not "none".
  if (!open.length) return unavailableBecause('ineligible')
  if (open.length > 1) return unavailableBecause('ambiguous')
  const [cart] = open
  if (cart.id !== intent.cart_id) return unavailableBecause('ambiguous')
  if (cart.region_id !== intent.region_id || cart.currency_code !== intent.currency ||
    !['php', 'usd'].includes(cart.currency_code)) return unavailableBecause('ineligible')
  return { state: 'found', cart: cart.id, region: cart.region_id, currency: cart.currency_code, channel: cart.sales_channel_id, ...guest }
}

// F4-R1. Lifecycle and scope come before the owner: exactly one live row, this channel, open, and no transfer evidence at all
// (deleted records included). Any failure is ineligible, even with a foreign owner present.
async function pointerOwner(db: Database, pointer: string, channel: string, buyer: string): Promise<SavedCartAnswer> {
  const ineligible = { state: 'unavailable' as const, reason: 'ineligible' as const }
  const carts = await live(db, 'cart').where({ id: pointer }).limit(2).select('id', 'sales_channel_id', 'completed_at', 'customer_id')
  if (carts.length !== 1 || carts[0].sales_channel_id !== channel || carts[0].completed_at !== null) return ineligible
  if (await db('guest_transfer_intent').where({ cart_id: pointer }).first('cart_id')) return ineligible
  const owner = await cartOwner(db, carts[0].customer_id, buyer)
  return owner === 'unknown' ? ineligible : { state: 'pointer', owner }
}

// A live, open, ordinary guest cart in this channel with no lines and no transfer evidence at all (deleted records included).
async function emptyGuestCart(db: Database, cart: string, channel: string) {
  if (!await live(db, 'cart').where({ id: cart, sales_channel_id: channel }).whereNull('customer_id').whereNull('completed_at')
    .first('id')) return false
  if (await live(db, 'cart_line_item').where({ cart_id: cart }).first('id')) return false
  return !await db('guest_transfer_intent').where({ cart_id: cart }).first('cart_id')
}

// The protected set P: any cart with a transfer record (deleted ones included), and any cart of a live C1 buyer customer, with or
// without a record. Native mutations of either are refused; only the owner edit path (owner-edit.ts) may change a quantity.
export async function guardTransferCartMutation(container: MedusaContainer, id: string) {
  if (!transferProofRequested()) return
  const db = await transferDatabase(container)
  if (await protectedCart(db, id)) unavailable()
}

// Whether a cart is protected, for the narrowed route guards. Off when the transfer proof is off, so ordinary carts are unaffected.
export async function transferCartProtected(container: MedusaContainer, id: string) {
  if (!transferProofRequested()) return false
  return protectedCart(await transferDatabase(container), id)
}

// The cart a payment collection belongs to, through the cart payment link. Null when no live link exists: the caller refuses.
export async function cartOfPaymentCollection(container: MedusaContainer, collection: string): Promise<string | null> {
  const db = await transferDatabase(container)
  const link = await db('cart_payment_collection').where({ payment_collection_id: collection }).whereNull('deleted_at').first('cart_id')
  return link?.cart_id ?? null
}

export async function protectedCart(db: Database, id: string) {
  if (await db('guest_transfer_intent').where({ cart_id: id }).first('id')) return true
  return Boolean(await db('cart as c').join('customer as u', 'u.id', 'c.customer_id').where('c.id', id)
    .whereNull('u.deleted_at').where('u.created_by', 'like', 'merqloom:c1-buyer:%').first('c.id'))
}

export async function admitNativeTransfer(container: MedusaContainer, id: string, customer: string, capability: unknown) {
  if (!transferProofRequested()) return
  if (typeof capability !== 'string' || !/^[a-f0-9]{64}$/.test(capability)) unavailable()
  const db = await transferDatabase(container)
  const intent = await db('guest_transfer_intent').where({ cart_id: id, customer_id: customer, execution_digest: hash(capability) })
    .whereNull('admitted_at').whereNull('completed_at').whereNull('unresolved_at').whereNull('deleted_at')
    .where('expires_at', '>', db.fn.now()).first()
  if (!intent) unavailable()
  if (await bindingRevoked(db, intent.binding_id)) {
    await markUnresolved(db, intent.id, 'revoked')
    unavailable()
  }
  const current = await live(db, 'cart').where({ id, region_id: intent.region_id, sales_channel_id: intent.channel_id,
    currency_code: intent.currency }).whereNull('completed_at').first('customer_id')
  if (!current || current.customer_id === customer || (current.customer_id &&
    !await live(db, 'customer').where({ id: current.customer_id, has_account: false }).first('id'))) unavailable()
  const lines = await cartLines(db, id)
  if (hash(JSON.stringify(lines)) !== intent.line_digest) unavailable()
  await checkStock(db, intent.channel_id, lines)
  // The digest is checked again here: a claim may have rotated it since this run read the intent.
  const admitted = await db('guest_transfer_intent').where({ id: intent.id, execution_digest: hash(capability) })
    .whereNull('admitted_at').whereNull('unresolved_at')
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

// Unresolved is terminal in this slice. A completed intent is never reopened.
async function markUnresolved(db: Database, id: string, reason: string) {
  await live(db, 'guest_transfer_intent').where({ id }).whereNull('completed_at').whereNull('unresolved_at')
    .update({ unresolved_at: db.fn.now(), unresolved_reason: reason, updated_at: db.fn.now() })
}

async function bindingRevoked(db: Database, id: string) {
  return !await live(db, 'buyer_binding').where({ id }).whereNull('revoked_at').first('id')
}

// Digest of the native terms, or null unless currency, unit prices and totals agree with a fresh price calculation.
async function nativeTerms(container: MedusaContainer, proof: Transfer) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data: [cart] } = await query.graph({ entity: 'cart', filters: { id: proof.cart }, fields: [
    'currency_code', 'item_total', 'items.id', 'items.variant_id', 'items.quantity', 'items.unit_price',
    'items.is_tax_inclusive', 'items.subtotal', 'items.total',
  ] })
  type Line = { id: string; variant_id: string; quantity: number; unit_price: number; is_tax_inclusive: boolean; subtotal: number; total: number }
  const items = ((cart?.items ?? []) as unknown as Line[]).sort((a, b) => a.id.localeCompare(b.id))
  if (!items.length || cart.currency_code !== proof.currency) return null
  const { data } = await query.graph({
    entity: 'variants', filters: { id: items.map(item => item.variant_id) },
    fields: ['id', 'calculated_price.calculated_amount'],
    context: { calculated_price: QueryContext({ currency_code: proof.currency, region_id: proof.region }) },
  })
  const variants = data as unknown as { id: string; calculated_price?: { calculated_amount?: number | null } | null }[]
  let total = MathBN.convert(0)
  for (const item of items) {
    const price = variants.find(variant => variant.id === item.variant_id)?.calculated_price?.calculated_amount
    if (price === undefined || price === null || !MathBN.eq(item.unit_price, price) ||
      !MathBN.eq(item.is_tax_inclusive ? item.total : item.subtotal, MathBN.mult(item.unit_price, item.quantity))) return null
    total = MathBN.add(total, item.total)
  }
  if (!MathBN.eq(cart.item_total, total)) return null
  return hash(JSON.stringify([proof.currency, total.toString(), ...items.map(item =>
    [item.id, item.variant_id, MathBN.convert(item.quantity).toString(), MathBN.convert(item.unit_price).toString()])]))
}

// transfer: run the native transfer. refresh: the owner is written but no refresh was recorded.
// finalize: the refresh is recorded. replay: already completed. deny: a reason was just persisted.
// conflict: the buyer already has another open cart, and nothing is written for the candidate.
// foreign (F4-R1): a registered account other than the buyer's owns the candidate, and nothing is written.
type Claim = {
  action: 'transfer' | 'refresh' | 'finalize' | 'replay' | 'deny' | 'conflict' | 'foreign'; customerId: string; capability?: string
}

const claimGuestTransfer = createStep('claim-guest-transfer', async (proof: Transfer, { container }) => {
  const db = await transferDatabase(container)
  await pruneExpiredNonces(db)
  const nonce = await db('buyer_binding_nonce').insert({ nonce: proof.nonce, expires_at: new Date(proof.exp * 1000) })
    .onConflict('nonce').ignore().returning('nonce')
  if (!nonce.length) unavailable()
  // Refusals that must persist a reason return instead of throwing, so the transaction commits.
  const claim = await db.transaction(async (trx): Promise<Claim> => {
    const target = await live(trx, 'buyer_binding').where({ store_id: proof.store, issuer: proof.iss, subject: proof.sub })
      .whereNotNull('customer_id').forUpdate().first('id', 'customer_id', 'revoked_at')
    if (!target || proof.exp <= Math.floor(Date.now() / 1000)) unavailable()
    const existing = await trx('guest_transfer_intent').where({ cart_id: proof.cart }).first()
    if (existing && (existing.deleted_at || existing.id !== proof.intent || existing.binding_id !== target.id ||
      existing.customer_id !== target.customer_id || existing.session_ref !== proof.session || existing.store_id !== proof.store ||
      existing.region_id !== proof.region || existing.channel_id !== proof.channel || existing.currency !== proof.currency)) unavailable()
    const customerId = target.customer_id as string
    const deny = async (reason: string): Promise<Claim> => {
      await markUnresolved(trx, proof.intent, reason)
      return { action: 'deny', customerId }
    }
    if (target.revoked_at) {
      if (!existing) unavailable()
      return deny('revoked')
    }
    if (existing?.unresolved_at) unavailable()

    const customer = await live(trx, 'customer').where({ id: customerId, has_account: true,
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
    const lines = await cartLines(trx, proof.cart)
    const changed = (digest: string) => hash(JSON.stringify(lines)) !== digest
    const owned = cart.customer_id === customerId

    if (existing?.completed_at) {
      if (!owned || changed(existing.line_digest)) unavailable()
      return { action: 'replay', customerId }
    }
    if (existing?.admitted_at) {
      // The native write is never repeated: a lost write cannot be told apart from one still in flight.
      if (!owned) return deny('owner-unconfirmed')
      return { action: existing.refreshed_at ? 'finalize' : 'refresh', customerId }
    }

    const foreignOwner = cart.customer_id &&
      !await live(trx, 'customer').where({ id: cart.customer_id, has_account: false }).first('id')
    if (existing && foreignOwner) return deny(owned ? 'owner-unadmitted' : 'owner-conflict')
    // This also covers a candidate the buyer already owns, so only a guest cart can reach the conflict. F4-R1: only a positively
    // registered other account is answered as such; an unknown owner stays unavailable.
    if (foreignOwner) {
      if (await cartOwner(trx, cart.customer_id, customerId) === 'foreign') return { action: 'foreign', customerId }
      unavailable()
    }
    if (await live(trx, 'cart').where({ customer_id: customerId, sales_channel_id: proof.channel })
      .whereNull('completed_at').first('id')) {
      // A claimed candidate whose lines changed stays neutral.
      if (existing && changed(existing.line_digest)) unavailable()
      return { action: 'conflict', customerId }
    }
    if (existing && changed(existing.line_digest)) return deny('cart-changed')
    await checkStock(trx, proof.channel, lines)
    const capability = randomBytes(32).toString('hex')
    const fresh = { execution_digest: hash(capability), expires_at: new Date(proof.exp * 1000) }
    // A claim that was never admitted rotates its capability, which the previous holder then fails to match.
    const written = existing
      ? await trx('guest_transfer_intent').where({ id: proof.intent }).whereNull('admitted_at').whereNull('unresolved_at')
        .update({ ...fresh, updated_at: db.fn.now() }, ['id'])
      : await trx('guest_transfer_intent').insert({
        id: proof.intent, binding_id: target.id, store_id: proof.store, cart_id: proof.cart, channel_id: proof.channel,
        region_id: proof.region, currency: proof.currency, customer_id: customerId, session_ref: proof.session,
        line_digest: hash(JSON.stringify(lines)), ...fresh,
      }).onConflict().ignore().returning('id')
    if (!written.length) unavailable()
    return { action: 'transfer', customerId, capability }
  })
  return new StepResponse(claim, { intent: proof.intent, action: claim.action })
}, async (ran, { container }) => {
  // A later step failed. Medusa has already reverted that run's native writes.
  if (ran?.action !== 'transfer' && ran?.action !== 'refresh') return
  const db = database(container)
  const intent = await live(db, 'guest_transfer_intent').where({ id: ran.intent }).first('id', 'binding_id', 'admitted_at')
  if (!intent) return
  if (await bindingRevoked(db, intent.binding_id)) await markUnresolved(db, intent.id, 'revoked')
  else if (intent.admitted_at) {
    await markUnresolved(db, intent.id, ran.action === 'refresh' ? 'refresh-failed' : 'native-transfer-failed')
  }
})

// Runs only after a native refresh returned in this execution. Ownership alone is never evidence of one.
// It records refusals without throwing: a throw here would revert the native writes.
const recordTransferRefresh = createStep('record-transfer-refresh', async (proof: Transfer, { container }) => {
  const db = await transferDatabase(container)
  const intent = await live(db, 'guest_transfer_intent').where({ id: proof.intent, cart_id: proof.cart })
    .whereNull('completed_at').whereNull('unresolved_at').first()
  if (!intent) return new StepResponse(false)
  const terms = await nativeTerms(container, proof)
  const reason = await bindingRevoked(db, intent.binding_id) ? 'revoked'
    : !await live(db, 'cart').where({ id: proof.cart, customer_id: intent.customer_id }).first('id') ? 'owner-unconfirmed'
    : intent.line_digest !== hash(JSON.stringify(await cartLines(db, proof.cart))) ? 'cart-changed'
    : !terms ? 'terms-mismatch' : null
  if (reason) await markUnresolved(db, intent.id, reason)
  else await db('guest_transfer_intent').where({ id: intent.id }).whereNull('unresolved_at')
    .update({ refreshed_at: db.fn.now(), terms_digest: terms, updated_at: db.fn.now() })
  return new StepResponse(!reason)
})

const adopted = { state: 'adopted' as const, requiresReview: true }
const refused = { state: 'unavailable' as const }
const conflicted = { state: 'conflict' as const }
const foreign = { state: 'foreign' as const }
type Outcome = typeof adopted | typeof refused | typeof conflicted | typeof foreign

const confirmGuestTransfer = createStep('confirm-guest-transfer', async (
  { proof, claim }: { proof: Transfer; claim: Claim }, { container },
): Promise<StepResponse<Outcome>> => {
  const db = await transferDatabase(container)
  const expired = () => proof.exp <= Math.floor(Date.now() / 1000)
  if (claim.action === 'conflict') return new StepResponse(expired() ? refused : conflicted)
  if (claim.action === 'foreign') return new StepResponse(expired() ? refused : foreign)
  const intent = await live(db, 'guest_transfer_intent').where({ id: proof.intent, cart_id: proof.cart }).first()
  if (claim.action === 'deny' || !intent || intent.unresolved_at || expired()) return new StepResponse(refused)
  if (claim.action === 'replay') {
    return new StepResponse(await bindingRevoked(db, intent.binding_id) ? refused : adopted)
  }
  if (!intent.refreshed_at) return new StepResponse(refused)
  const terms = await nativeTerms(container, proof)
  const result = await db.transaction(async trx => {
    // Holding the binding row orders a concurrent revocation before or after completion, never during it.
    const binding = await live(trx, 'buyer_binding').where({ id: intent.binding_id, customer_id: intent.customer_id })
      .forUpdate().first('revoked_at')
    const reason = !binding || binding.revoked_at ? 'revoked'
      : !await live(trx, 'cart').where({ id: proof.cart, customer_id: intent.customer_id, currency_code: proof.currency,
        region_id: proof.region, sales_channel_id: proof.channel }).whereNull('completed_at').first('id') ? 'owner-unconfirmed'
      : intent.line_digest !== hash(JSON.stringify(await cartLines(trx, proof.cart))) ? 'cart-changed'
      : terms !== intent.terms_digest ? 'terms-mismatch' : null
    if (reason) {
      await markUnresolved(trx, intent.id, reason)
      return refused
    }
    const completed = await trx('guest_transfer_intent').where({ id: intent.id }).whereNull('unresolved_at')
      .andWhereRaw('now() < ?', [new Date(proof.exp * 1000)])
      .update({ completed_at: db.fn.now(), updated_at: db.fn.now() })
    return completed === 1 ? adopted : refused
  })
  return new StepResponse(result)
})

export const adoptGuestCartWorkflow = createWorkflow('adopt-guest-cart', (proof: Transfer) => {
  acquireLockStep({ key: proof.cart, timeout: 2, ttl: 120 })
  const claim = claimGuestTransfer(proof)
  when('c1-transfer-new-claim', { claim }, ({ claim }) => claim.action === 'transfer').then(() => {
    const input = transform({ proof, claim }, ({ proof, claim }) => ({
      id: proof.cart, customer_id: claim.customerId,
      additional_data: { c1_buyer_transfer: claim.capability },
    }))
    transferCartCustomerWorkflow.runAsStep({ input })
  })
  when('c1-transfer-missing-refresh', { claim }, ({ claim }) => claim.action === 'refresh').then(() => {
    refreshCartItemsWorkflow.runAsStep({ input: transform({ proof }, ({ proof }) => ({ cart_id: proof.cart, force_refresh: true })) })
  })
  when('c1-transfer-evidence', { claim }, ({ claim }) => claim.action === 'transfer' || claim.action === 'refresh').then(() => {
    recordTransferRefresh(proof)
  })
  const result = confirmGuestTransfer({ proof, claim })
  releaseLockStep({ key: proof.cart })
  return new WorkflowResponse(result)
})
