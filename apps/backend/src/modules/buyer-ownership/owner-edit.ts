import { createHmac, timingSafeEqual } from 'node:crypto'
import type { MedusaContainer } from '@medusajs/framework'
import { MedusaError } from '@medusajs/framework/utils'
import { z } from '@medusajs/framework/zod'
import {
  acquireLockStep, refreshCartItemsWorkflow, releaseLockStep, updateLineItemInCartWorkflow,
} from '@medusajs/medusa/core-flows'
import { createStep, createWorkflow, StepResponse, transform, when, WorkflowResponse } from '@medusajs/framework/workflows-sdk'
import {
  cartTotals, database, editSchemaState, hash, live, ownerEditEnabled, savedCartIn, savedCartScope, transferDatabase,
  transferProofRequested, type Database, type SavedCartIdentity, type Totals,
} from './service'
import { pruneExpiredNonces } from './nonces'

export { cartEditLines, cartTotals, editSchemaState, ownerEditEnabled, ownerEditRequested } from './service'

// C1-EDIT-1 · proof-only owner quantity edits on the one eligible saved cart (savedCartIn found). The database lease is the grant:
// the fence trigger (Migration20261229000100) consumes it in the writing transaction and strips it. Expiry is never evidence:
// a lease is resolved only by a committed used_at (written) or cancelled_at (no-write).

export const reservedKey = 'merqloom_owner_edit'

const leaseSeconds = 20
const lockTimeout = "set local lock_timeout = '2s'"

export type EditOutcome = 'written' | 'no-write' | 'unknown'
export type { Totals } from './service'
export type EditCode = 'updated' | 'saved' | 'unchanged' | 'quantity' | 'stock' | 'stale' | 'unavailable' | 'cart' | 'busy' | 'unknown'
export type TotalsCode = 'refreshed' | 'pending' | 'busy' | 'unknown'
type NoWrite = 'stock' | 'stale' | 'unavailable' | 'cart' | 'busy'
type Lease = {
  id: string; binding_id: string; cart_id: string; session_digest: string; line_id: string | null; shown: number | null
  quantity: number | null; revision: string | null; generation: string | null; used_at: Date | null; cancelled_at: Date | null
  reason: string | null
}

// ---- assertions: the same HMAC scheme as /internal/buyer/cart, each purpose its own strict shape

const reference = z.string().regex(/^[a-f0-9]{64}$/)
const cartId = z.string().regex(/^cart_[A-Za-z0-9]{1,100}$/)
const base = {
  iss: z.string().max(250), sub: z.string().min(1).max(160).regex(/^[\u0021-\u007e]+$/), aud: z.literal('merqloom:buyer'),
  store: z.string().regex(/^store_[A-Za-z0-9]{1,100}$/), channel: z.string().regex(/^sc_[A-Za-z0-9]{1,100}$/),
  session: reference, nonce: reference, exp: z.number().int().safe(), cart: cartId,
}
const revision = z.string().regex(/^(0|[1-9][0-9]{0,17})$/)
const shapes = {
  'cart-edit': z.object({ ...base, purpose: z.literal('cart-edit'), lease: reference,
    line: z.string().regex(/^cali_[A-Za-z0-9]{1,100}$/), shown: z.number().int().min(1).max(100000),
    quantity: z.number().int().min(1).max(999), revision }).strict(),
  'cart-outcome': z.object({ ...base, purpose: z.literal('cart-outcome'), lease: reference }).strict(),
  'cart-totals': z.object({ ...base, purpose: z.literal('cart-totals'), revision }).strict(),
}
export type Purpose = keyof typeof shapes
export type Assertion<P extends Purpose> = z.infer<(typeof shapes)[P]>

export function verifyAssertion<P extends Purpose>(header: string | undefined, purpose: P): Assertion<P> | null {
  const secret = process.env.MERQLOOM_C1_BINDING_SECRET
  if (!secret || !/^[a-f0-9]{64}$/.test(secret) || !header || header.length > 2048) return null
  const parts = /^Merqloom-Buyer v1\.([A-Za-z0-9_-]+)\.([a-f0-9]{64})$/.exec(header)
  if (!parts) return null
  const [, encoded, mac] = parts
  const expected = createHmac('sha256', Buffer.from(secret, 'hex')).update('v1.' + encoded).digest()
  if (!timingSafeEqual(expected, Buffer.from(mac, 'hex'))) return null
  try {
    const decoded = Buffer.from(encoded, 'base64url')
    if (decoded.toString('base64url') !== encoded) return null
    const result = shapes[purpose].safeParse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decoded)))
    if (!result.success) return null
    const value = result.data as Assertion<P>
    const now = Math.floor(Date.now() / 1000)
    if (value.iss !== process.env.MERQLOOM_C1_BINDING_ISSUER || value.store !== process.env.MERQLOOM_C1_BINDING_STORE ||
      value.channel !== process.env.MERQLOOM_C1_BINDING_CHANNEL || value.exp <= now || value.exp > now + 60) return null
    return value
  } catch { return null }
}

// ---- schema, gate and reads

// The edit database, or null: proof off, not the marked disposable database, no edit schema, wrong scope or a replayed
// assertion. Nothing is written before the nonce, and the nonce stays consumed whatever follows (autocommit).
async function editDatabase(container: MedusaContainer, identity: SavedCartIdentity) {
  if (!ownerEditEnabled()) return null
  const db = await transferDatabase(container).catch(() => null)
  if (!db || identity.exp <= Math.floor(Date.now() / 1000) || await editSchemaState(db) !== 'complete' ||
    !await savedCartScope(db, identity)) return null
  await pruneExpiredNonces(db)
  const nonce = await db('buyer_binding_nonce').insert({ nonce: identity.nonce, expires_at: new Date(identity.exp * 1000) })
    .onConflict('nonce').ignore().returning('nonce')
  return nonce.length ? db : null
}

// Switch-off guard for native reads: a cart with pending totals or an unresolved lease shows no native amounts, whatever the
// edit flags say. Pristine installs without the edit schema are unaffected.
export async function nativeTotalsUnconfirmed(container: MedusaContainer, cart: string) {
  if (!transferProofRequested()) return false
  const db = database(container)
  const state = await editSchemaState(db)
  if (state === 'absent') return false
  if (state === 'incomplete') return true
  return (await cartTotals(db, cart)).totals !== 'verified'
}

// ---- the resolver (F7): a locking UPDATE, never a plain read. A held writer is a lock timeout: unknown.

export async function resolveLease(db: Database, id: string, reason: string): Promise<EditOutcome | 'missing'> {
  try {
    return await db.transaction(async trx => {
      await trx.raw(lockTimeout)
      const cancelled = await trx('buyer_owner_edit_lease').where({ id }).whereNull('used_at').whereNull('cancelled_at')
        .update({ cancelled_at: trx.fn.now(), reason }, ['id'])
      if (cancelled.length) return 'no-write'
      const row = await trx('buyer_owner_edit_lease').where({ id }).first('used_at', 'cancelled_at')
      if (!row) return 'missing'
      return row.used_at ? 'written' : row.cancelled_at ? 'no-write' : 'unknown'
    })
  } catch { return 'unknown' }
}

const fixedCode = (value: unknown): NoWrite => ['stock', 'stale', 'unavailable', 'cart', 'busy'].includes(String(value))
  ? value as NoWrite : 'unavailable'

// Which fixed code a refused run maps to. Messages are matched only, never forwarded, stored or logged.
function refusalCode(errors: unknown): NoWrite {
  const text = (Array.isArray(errors) ? errors : [errors]).map(entry => {
    const error = (entry as { error?: unknown })?.error ?? entry
    return String((error as { message?: unknown })?.message ?? '')
  }).join('\n')
  if (/Timed-out acquiring lock|Failed to acquire lock/.test(text)) return 'busy'
  if (/required inventory/.test(text)) return 'stock'
  if (/Owner edit stale|owner edit refused: stale/.test(text)) return 'stale'
  if (/was not found/.test(text)) return 'cart'
  return 'unavailable'
}

type EditAnswer = { outcome: EditOutcome; code: EditCode; totals: Totals }
const answer = async (db: Database, cart: string, outcome: EditOutcome, code: EditCode): Promise<EditAnswer> => {
  const totals = await cartTotals(db, cart).then(read => read.totals, () => 'unknown' as const)
  if (outcome === 'written') return { outcome, code: totals === 'verified' && code === 'updated' ? 'updated' : 'saved', totals }
  return { outcome, code, totals }
}

function identityOf(value: Assertion<Purpose>): SavedCartIdentity {
  return { store: value.store, channel: value.channel, iss: value.iss, sub: value.sub, nonce: value.nonce, exp: value.exp }
}

// A known id answers its own resolved state and is never executed again. Scope or payload that differ disclose nothing (null).
async function replay(db: Database, lease: Lease, claims: Assertion<'cart-edit'>, binding: string): Promise<EditAnswer | null> {
  if (lease.binding_id !== binding || lease.cart_id !== claims.cart || lease.session_digest !== hash(claims.session) ||
    lease.line_id !== claims.line || lease.shown !== claims.shown || lease.quantity !== claims.quantity ||
    lease.revision !== claims.revision) return null
  const outcome = await resolveLease(db, lease.id, 'replay')
  if (outcome === 'missing') return null
  if (outcome === 'unknown') return { outcome, code: 'unknown', totals: 'unknown' }
  if (outcome === 'written') return answer(db, claims.cart, 'written', 'saved')
  const row = await db('buyer_owner_edit_lease').where({ id: lease.id }).first('reason')
  return answer(db, claims.cart, 'no-write', fixedCode(row?.reason))
}

type Admission = { kind: 'issued' } | { kind: 'answer'; value: EditAnswer } | { kind: 'hidden' }

// Under the binding row FOR SHARE: eligibility, the shown quantity and revision, and no other unresolved lease. Every
// refusal is a committed cancelled lease with its fixed reason, so a later outcome check or replay answers the same.
async function admitEdit(db: Database, claims: Assertion<'cart-edit'>): Promise<Admission> {
  return db.transaction(async trx => {
    await trx.raw(lockTimeout)
    const binding = await live(trx, 'buyer_binding').where({ store_id: claims.store, issuer: claims.iss, subject: claims.sub })
      .forShare().first('id', 'revoked_at')
    if (!binding || binding.revoked_at) return { kind: 'hidden' as const }
    const existing = await trx('buyer_owner_edit_lease').where({ id: claims.lease }).first() as Lease | undefined
    if (existing) {
      const value = await replay(db, existing, claims, binding.id)
      return value ? { kind: 'answer' as const, value } : { kind: 'hidden' as const }
    }
    const row = {
      id: claims.lease, binding_id: binding.id, cart_id: claims.cart, session_digest: hash(claims.session), line_id: claims.line,
      shown: claims.shown, quantity: claims.quantity, revision: claims.revision,
      expires_at: trx.raw(`now() + interval '${leaseSeconds} seconds'`),
    }
    const found = await savedCartIn(trx, identityOf(claims))
    const line = await live(trx, 'cart_line_item').where({ id: claims.line, cart_id: claims.cart }).first('quantity')
    const current = await cartTotals(trx, claims.cart)
    const refusal: NoWrite | null = found.state !== 'found' || found.cart !== claims.cart ? 'unavailable'
      : !line ? 'cart'
      : Number(line.quantity) !== claims.shown || current.revision !== claims.revision ? 'stale'
      : current.totals === 'unknown' ? 'busy' : null
    const inserted = await trx('buyer_owner_edit_lease')
      .insert(refusal ? { ...row, cancelled_at: trx.fn.now(), reason: refusal } : row)
      .onConflict('id').ignore().returning('id')
    // A concurrent insert of the same id won: resolve that one under its lock, never this payload.
    if (!inserted.length) return { kind: 'answer' as const, value: { outcome: 'unknown' as const, code: 'unknown' as const,
      totals: 'unknown' as const } }
    if (refusal) return { kind: 'answer' as const, value: { outcome: 'no-write' as const, code: refusal, totals: current.totals } }
    return { kind: 'issued' as const }
  })
}

// POST /internal/buyer/cart/edit. null: refuse uniformly (404), nothing disclosed.
export async function ownerEdit(container: MedusaContainer, claims: Assertion<'cart-edit'>): Promise<EditAnswer | null> {
  const db = await editDatabase(container, identityOf(claims))
  if (!db) return null
  let admission: Admission
  try { admission = await admitEdit(db, claims) } catch {
    // The lease may or may not have committed. Only the resolver can tell.
    const outcome = await resolveLease(db, claims.lease, 'unavailable')
    if (outcome === 'missing') return { outcome: 'unknown', code: 'unknown', totals: 'unknown' }
    return outcome === 'no-write' ? answer(db, claims.cart, outcome, 'unavailable')
      : outcome === 'written' ? answer(db, claims.cart, outcome, 'saved') : { outcome, code: 'unknown', totals: 'unknown' }
  }
  if (admission.kind === 'hidden') return null
  if (admission.kind === 'answer') return admission.value
  const { errors } = await updateLineItemInCartWorkflow(container).run({
    input: {
      cart_id: claims.cart, item_id: claims.line,
      update: { quantity: claims.quantity, metadata: { [reservedKey]: claims.lease } },
      additional_data: { [reservedKey]: claims.lease },
    },
    throwOnError: false,
  }).catch(error => ({ errors: [error] }))
  const outcome = await resolveLease(db, claims.lease, errors?.length ? refusalCode(errors) : 'unconfirmed')
  if (outcome === 'unknown' || outcome === 'missing') return { outcome: 'unknown', code: 'unknown', totals: 'unknown' }
  if (outcome === 'no-write') {
    const row = await db('buyer_owner_edit_lease').where({ id: claims.lease }).first('reason')
    return answer(db, claims.cart, outcome, fixedCode(row?.reason))
  }
  // Written. The edit path's own native refresh ran under the cart lock after the write; only a run that finished clears the
  // pending generation it created, and a newer edit's generation makes this match nothing.
  if (!errors?.length) await clearPending(db, claims.cart, claims.lease).catch(() => {})
  return answer(db, claims.cart, 'written', errors?.length ? 'saved' : 'updated')
}

async function clearPending(db: Database, cart: string, lease: string) {
  const row = await db('buyer_owner_edit_lease').where({ id: lease }).whereNotNull('used_at').first('generation')
  if (row?.generation == null) return 0
  return db('buyer_cart_totals').where({ cart_id: cart, pending_generation: row.generation })
    .update({ pending_generation: null, cleared_at: db.fn.now() })
}

// POST /internal/buyer/cart/outcome. A missing id is first committed as a cancelled tombstone in this scope, so a delayed edit
// carrying it fails on the same key. Scope that differs discloses nothing.
export async function ownerEditOutcome(container: MedusaContainer, claims: Assertion<'cart-outcome'>):
  Promise<{ outcome: EditOutcome } | null> {
  const db = await editDatabase(container, identityOf(claims))
  if (!db) return null
  try {
    const binding = await live(db, 'buyer_binding').where({ store_id: claims.store, issuer: claims.iss, subject: claims.sub })
      .first('id')
    if (!binding) return null
    const scoped = await db.transaction(async trx => {
      await trx.raw(lockTimeout)
      await trx('buyer_owner_edit_lease').insert({
        id: claims.lease, binding_id: binding.id, cart_id: claims.cart, session_digest: hash(claims.session),
        expires_at: trx.fn.now(), cancelled_at: trx.fn.now(), reason: 'unavailable',
      }).onConflict('id').ignore()
      const row = await trx('buyer_owner_edit_lease').where({ id: claims.lease }).first('binding_id', 'cart_id', 'session_digest')
      return row?.binding_id === binding.id && row.cart_id === claims.cart && row.session_digest === hash(claims.session)
    })
    if (!scoped) return null
    const outcome = await resolveLease(db, claims.lease, 'unavailable')
    return { outcome: outcome === 'missing' ? 'unknown' : outcome }
  } catch {
    return { outcome: 'unknown' }
  }
}

// ---- totals recovery: explicit, authorized and idempotent. No quantity edit, no lease, no replay.

type TotalsInput = { cart: string; identity: SavedCartIdentity }

// Inside the cart lock: authorization again, then the generation to clear. null: nothing to refresh.
const authorizeOwnerTotals = createStep('authorize-owner-totals', async (input: TotalsInput, { container }) => {
  const db = await transferDatabase(container)
  const found = await db.transaction(async trx => {
    await trx.raw(lockTimeout)
    await live(trx, 'buyer_binding').where({ store_id: input.identity.store, issuer: input.identity.iss,
      subject: input.identity.sub }).forShare().first('id')
    return savedCartIn(trx, input.identity)
  })
  if (found.state !== 'found' || found.cart !== input.cart) throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Owner edit unavailable.')
  const read = await cartTotals(db, input.cart)
  if (read.totals === 'unknown') throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Owner edit busy.')
  const row = await db('buyer_cart_totals').where({ cart_id: input.cart }).first('pending_generation')
  return new StepResponse(row?.pending_generation == null ? null : String(row.pending_generation))
})

// Compare-and-clear: a stale completion matches nothing once a newer edit bumped the generation.
const clearOwnerTotals = createStep('clear-owner-totals', async (input: { cart: string; generation: string | null }, { container }) => {
  if (input.generation === null) return new StepResponse(0)
  const db = await transferDatabase(container)
  return new StepResponse(await db('buyer_cart_totals').where({ cart_id: input.cart, pending_generation: input.generation })
    .update({ pending_generation: null, cleared_at: db.fn.now() }))
})

export const refreshOwnerTotalsWorkflow = createWorkflow('refresh-owner-totals', (input: TotalsInput) => {
  acquireLockStep({ key: input.cart, timeout: 2, ttl: 10 })
  const generation = authorizeOwnerTotals(input)
  when('c1-owner-totals-pending', { generation }, ({ generation }) => generation !== null).then(() => {
    refreshCartItemsWorkflow.runAsStep({ input: transform({ input }, ({ input }) => ({ cart_id: input.cart, force_refresh: true })) })
  })
  const cleared = clearOwnerTotals(transform({ input, generation }, ({ input, generation }) => ({ cart: input.cart, generation })))
  releaseLockStep({ key: input.cart })
  return new WorkflowResponse(cleared)
})

// POST /internal/buyer/cart/totals.
export async function refreshOwnerTotals(container: MedusaContainer, claims: Assertion<'cart-totals'>):
  Promise<{ totals: TotalsCode } | null> {
  const identity = identityOf(claims)
  const db = await editDatabase(container, identity)
  if (!db) return null
  try {
    const before = await cartTotals(db, claims.cart)
    if (before.revision !== claims.revision) return { totals: before.totals === 'verified' ? 'refreshed' : 'pending' }
    if (before.totals === 'verified') return { totals: 'refreshed' }
    if (before.totals === 'unknown') return { totals: 'busy' }
    const { errors } = await refreshOwnerTotalsWorkflow(container).run({ input: { cart: claims.cart, identity }, throwOnError: false })
      .catch(error => ({ errors: [error] }))
    if (errors?.length && refusalCode(errors) === 'busy') return { totals: 'busy' }
    // Whatever the run answered, the totals come from a fresh read (another clear may have won, or a newer edit landed).
    const after = await cartTotals(db, claims.cart)
    return { totals: after.totals === 'verified' ? 'refreshed' : after.totals === 'unknown' ? 'unknown' : 'pending' }
  } catch {
    return { totals: 'unknown' }
  }
}

// ---- the hook: the one sanctioned native update

type LineInput = { item_id: string; update: Record<string, unknown>; additional_data?: Record<string, unknown> }
type HookCart = { id: string; items?: { id: string; quantity: unknown }[] }

export const carriesReservedKey = (metadata: unknown) =>
  metadata !== null && typeof metadata === 'object' && Object.prototype.hasOwnProperty.call(metadata, reservedKey)

const refuse = (message: string): never => { throw new MedusaError(MedusaError.Types.NOT_ALLOWED, message) }

// true: a matching grant was presented and checked inside the cart lock, so the caller skips the protection guard for this one
// cart. false: no grant at all (the guard then applies as before). Anything else refuses.
export async function admitOwnerEdit(container: MedusaContainer, cart: HookCart, input: LineInput) {
  if (!transferProofRequested()) return false
  const presented = input.additional_data?.[reservedKey]
  const metadata = input.update?.metadata
  if (presented === undefined && !carriesReservedKey(metadata)) return false
  if (!ownerEditEnabled()) refuse('Owner edit unavailable.')
  const grant = (metadata as Record<string, unknown> | undefined)?.[reservedKey]
  if (typeof presented !== 'string' || presented !== grant || !/^[a-f0-9]{64}$/.test(presented) ||
    Object.keys(input.update).sort().join() !== 'metadata,quantity' || Object.keys(metadata as object).length !== 1 ||
    Object.keys(input.additional_data ?? {}).length !== 1) refuse('Owner edit unavailable.')
  const db = await transferDatabase(container)
  const lease = await db('buyer_owner_edit_lease').where({ id: presented, cart_id: cart.id, line_id: input.item_id })
    .whereNull('used_at').whereNull('cancelled_at').where('expires_at', '>', db.fn.now()).first() as Lease | undefined
  if (!lease || Number(input.update.quantity) !== lease.quantity) refuse('Owner edit unavailable.')
  const binding = await live(db, 'buyer_binding').where({ id: lease!.binding_id }).whereNull('revoked_at')
    .first('store_id', 'issuer', 'subject')
  if (!binding) refuse('Owner edit unavailable.')
  const found = await savedCartIn(db, { store: binding.store_id, channel: process.env.MERQLOOM_C1_BINDING_CHANNEL ?? '',
    iss: binding.issuer, sub: binding.subject, nonce: '', exp: 0 })
  if (found.state !== 'found' || found.cart !== cart.id) refuse('Owner edit unavailable.')
  const line = cart.items?.find(item => item.id === input.item_id)
  const current = await cartTotals(db, cart.id)
  if (!line || Number(line.quantity) !== lease!.shown || current.revision !== lease!.revision) refuse('Owner edit stale.')
  return true
}

// ---- reconciliation (job c1-owner-edit-reconcile): expired, unresolved leases, oldest first, skipping any row a writer holds.

export async function reconcileOwnerEdits(container: MedusaContainer) {
  if (!ownerEditEnabled()) return
  const db = await transferDatabase(container).catch(() => null)
  if (!db || await editSchemaState(db) !== 'complete') return
  const resolved = await db.transaction(async trx => {
    await trx.raw(lockTimeout)
    const { rows } = await trx.raw(`with candidates as (
      select id from buyer_owner_edit_lease where used_at is null and cancelled_at is null and expires_at < now()
      order by expires_at, id limit 50 for update skip locked)
      update buyer_owner_edit_lease l set cancelled_at = now(), reason = 'expired' from candidates c where l.id = c.id
      returning l.id`)
    return rows.length as number
  }).catch(() => -1)
  const { rows: [left] } = await db.raw(`select count(*)::int as count,
    coalesce(extract(epoch from now() - min(expires_at)), 0)::int as oldest
    from buyer_owner_edit_lease where used_at is null and cancelled_at is null and expires_at < now()`)
  console.info(`[merqloom] owner edit reconcile: ${resolved < 0 ? 'unavailable' : 'resolved ' + resolved} left ${left?.count ?? 0} ` +
    `oldest ${left?.oldest ?? 0}s`)
}
