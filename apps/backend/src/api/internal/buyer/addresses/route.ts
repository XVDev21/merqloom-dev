import { createHmac, timingSafeEqual } from 'node:crypto'
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { z } from '@medusajs/framework/zod'
import { deps, type AddressRow } from './deps'
import { planAdd, planDelete, planSetDefault, invariantsHold, validateDraft, withEffectiveDefault, type BookAddress, type Draft } from './rules'

// MILESTONE B1: the shopper's address book on the bound-customer signed route. Concurrency: there is no lock across two devices writing
// at once; the last write wins, and each write reads the book first. (Opus note b.) Same assertion shape, 60 s window and single use
// as /internal/buyer/profile. Every refusal is the one 404; a temporary failure is 503. Behind MERQLOOM_ADDRESS_BOOK_PROOF=yes.
const base = {
  iss: z.string().max(250), sub: z.string().min(1).max(160).regex(/^[\u0021-\u007e]+$/),
  aud: z.literal('merqloom:buyer'),
  store: z.string().regex(/^store_[A-Za-z0-9]{1,100}$/),
  channel: z.string().regex(/^sc_[A-Za-z0-9]{1,100}$/),
  nonce: z.string().regex(/^[a-f0-9]{64}$/), exp: z.number().int().safe(),
}
const id = z.string().min(1).max(80)
const assertion = z.discriminatedUnion('purpose', [
  z.object({ ...base, purpose: z.literal('addresses') }).strict(),
  z.object({ ...base, purpose: z.literal('address-add'), makeDefault: z.boolean(), address: z.unknown() }).strict(),
  z.object({ ...base, purpose: z.literal('address-edit'), id, address: z.unknown() }).strict(),
  z.object({ ...base, purpose: z.literal('address-delete'), id }).strict(),
  z.object({ ...base, purpose: z.literal('address-default'), id }).strict(),
])

function verified(header: string | undefined) {
  const secret = process.env.MERQLOOM_C1_BINDING_SECRET
  if (!secret || !/^[a-f0-9]{64}$/.test(secret) || !header || header.length > 4096) return null
  const parts = /^Merqloom-Buyer v1\.([A-Za-z0-9_-]+)\.([a-f0-9]{64})$/.exec(header)
  if (!parts) return null
  const [, encoded, mac] = parts
  const expected = createHmac('sha256', Buffer.from(secret, 'hex')).update('v1.' + encoded).digest()
  if (!timingSafeEqual(expected, Buffer.from(mac, 'hex'))) return null
  try {
    const decoded = Buffer.from(encoded, 'base64url')
    if (decoded.toString('base64url') !== encoded) return null
    const result = assertion.safeParse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decoded)))
    if (!result.success) return null
    const value = result.data
    const now = Math.floor(Date.now() / 1000)
    if (value.iss !== process.env.MERQLOOM_C1_BINDING_ISSUER ||
      value.store !== process.env.MERQLOOM_C1_BINDING_STORE || value.channel !== process.env.MERQLOOM_C1_BINDING_CHANNEL ||
      value.exp <= now || value.exp > now + 60) return null
    return value
  } catch { return null }
}

// The default address is the one marked merqloom_profile: the profile route's own address. The book reads and writes that marker
// only, so the profile and the book never diverge. Exactly one address carries it whenever the book is not empty.
const MARK = 'merqloom_profile'
function book(rows: AddressRow[]): BookAddress[] {
  return rows.map(row => ({
    id: row.id, line1: row.address_1 ?? '', line2: row.address_2 ?? '', city: row.city ?? '', province: row.province ?? '',
    postal: row.postal_code ?? '', phone: row.phone ?? '', isDefault: row.metadata?.[MARK] === true,
    createdAt: row.created_at ? String(row.created_at) : undefined,
  }))
}
const view = (item: BookAddress) => ({ id: item.id, line1: item.line1, line2: item.line2, city: item.city, province: item.province,
  postal: item.postal, phone: item.phone, default: item.isDefault })
const fields = (draft: Draft) => ({ address_1: draft.line1, address_2: draft.line2, city: draft.city, province: draft.province,
  postal_code: draft.postal, phone: draft.phone || null, country_code: 'ph' })

type Op = { kind: 'list' } | { kind: 'add'; makeDefault: boolean; draft: Draft } | { kind: 'edit'; id: string; draft: Draft }
  | { kind: 'delete'; id: string } | { kind: 'default'; id: string }

function operation(identity: z.infer<typeof assertion>): Op | null {
  switch (identity.purpose) {
    case 'addresses': return { kind: 'list' }
    case 'address-add': { const draft = validateDraft(identity.address); return draft ? { kind: 'add', makeDefault: identity.makeDefault, draft } : null }
    case 'address-edit': { const draft = validateDraft(identity.address); return draft ? { kind: 'edit', id: identity.id, draft } : null }
    case 'address-delete': return { kind: 'delete', id: identity.id }
    case 'address-default': return { kind: 'default', id: identity.id }
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  const deny = (status: 404 | 503 = 404) => res.status(status).json({ code: 'BUYER_BINDING_UNAVAILABLE' })
  if (process.env.MERQLOOM_ADDRESS_BOOK_PROOF !== 'yes' || process.env.MERQLOOM_C1_BINDING_PROOF !== 'yes' ||
    process.env.MERQLOOM_C1_BINDING_DATABASE_URL !== process.env.DATABASE_URL ||
    !z.object({}).strict().safeParse(req.body).success) return deny()
  const identity = verified(req.get('authorization'))
  if (!identity) return deny()
  const op = operation(identity)
  if (!op) return deny()
  const scope = req.scope
  try {
    const customer = await deps.boundCustomer(scope, identity)
    if (!customer) return deny()
    let rows = await deps.listRows(scope, customer)
    // List reports a default even when none is marked (the oldest address). Nothing is written by a list.
    if (op.kind === 'list') return res.json({ addresses: withEffectiveDefault(book(rows)).map(view) })
    // Writes start from a marked book: if none is marked, the reported default is marked first, then the operation applies.
    if (rows.length > 0 && !rows.some(row => row.metadata?.[MARK] === true)) {
      const reported = withEffectiveDefault(book(rows)).find(item => item.isDefault)
      if (reported) {
        const row = rows.find(item => item.id === reported.id)
        await deps.updateAddress(scope, reported.id, { metadata: { ...(row?.metadata ?? {}), [MARK]: true } })
        rows = await deps.listRows(scope, customer)
      }
    }
    const current = book(rows)
    // One native update per address; each carries the row's own metadata, so nothing else on the row is lost.
    const mark = async (id: string, on: boolean) => {
      const row = rows.find(item => item.id === id)
      await deps.updateAddress(scope, id, { metadata: { ...(row?.metadata ?? {}), [MARK]: on } })
    }
    // Moves the marker: the old default off, the new one on. If the second step fails, the first is put back.
    const moveMarker = async (unsetIds: string[], setId: string | null) => {
      for (const unset of unsetIds) await mark(unset, false)
      if (setId === null) return
      try { await mark(setId, true) } catch (error) {
        for (const unset of unsetIds) await mark(unset, true).catch(() => undefined)
        throw error
      }
    }
    const write = async (): Promise<boolean> => {
      if (op.kind === 'add') {
        const plan = planAdd(current, op.makeDefault)
        if (!plan.ok) return false
        if (plan.makeDefault) await moveMarker(plan.unsetIds, null)
        try {
          await deps.createAddress(scope, { customer_id: customer, ...fields(op.draft), metadata: plan.makeDefault ? { [MARK]: true } : {} })
        } catch (error) {
          if (plan.makeDefault) for (const unset of plan.unsetIds) await mark(unset, true).catch(() => undefined)
          throw error
        }
        return true
      }
      if (op.kind === 'edit') {
        if (!current.some(item => item.id === op.id)) return false
        const row = rows.find(item => item.id === op.id)
        await deps.updateAddress(scope, op.id, { ...fields(op.draft), metadata: { ...(row?.metadata ?? {}) } })
        return true
      }
      if (op.kind === 'delete') {
        const plan = planDelete(current, op.id)
        if (!plan.ok) return false
        await deps.deleteAddresses(scope, [op.id])
        return true
      }
      const plan = planSetDefault(current, op.id)
      if (!plan.ok) return false
      await moveMarker(plan.unsetIds, plan.setId)
      return true
    }
    if (!await write()) return deny()
    const after = book(await deps.listRows(scope, customer))
    if (!invariantsHold(after)) return deny(503)
    return res.json({ addresses: withEffectiveDefault(after).map(view) })
  } catch (error) {
    return deny((error as { type?: unknown } | null)?.type === 'not_found' ? 404 : 503)
  }
}
