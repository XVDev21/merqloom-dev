import { createHmac, timingSafeEqual } from 'node:crypto'
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { MedusaError } from '@medusajs/framework/utils'
import { z } from '@medusajs/framework/zod'
import { deps } from './deps'

// B1 saved items (docs/product/MILESTONE-B-STANDARDS.md section 4). The signed-in buyer's saved product handles, kept in native
// customer metadata under one key. The same signed-assertion shape and refusal as internal/buyer/profile/route.ts.
export const savedLimit = 200
export const mergeBatch = 50
const key = 'merqloom_saved'
// The handle shape the catalog and cart accept (catalog-favorites.tsx), so a stored value never points at anything unsellable.
const handle = z.string().regex(/^[a-z0-9-]{1,128}$/)
const base = {
  iss: z.string().max(250), sub: z.string().min(1).max(160).regex(/^[\u0021-\u007e]+$/),
  aud: z.literal('merqloom:buyer'),
  store: z.string().regex(/^store_[A-Za-z0-9]{1,100}$/),
  channel: z.string().regex(/^sc_[A-Za-z0-9]{1,100}$/),
  nonce: z.string().regex(/^[a-f0-9]{64}$/), exp: z.number().int().safe(),
}
const assertion = z.discriminatedUnion('purpose', [
  z.object({ ...base, purpose: z.literal('saved') }).strict(),
  // The storefront sends a device list in batches of 25, so one signed header stays well under the size limit.
  z.object({ ...base, purpose: z.literal('saved-merge'), handles: z.array(handle).min(1).max(mergeBatch) }).strict(),
  z.object({ ...base, purpose: z.literal('saved-remove'), handle }).strict(),
])

function verified(header: string | undefined) {
  const secret = process.env.MERQLOOM_C1_BINDING_SECRET
  if (!secret || !/^[a-f0-9]{64}$/.test(secret) || !header || header.length > 12288) return null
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

// The stored list, cleaned: only valid handles, each once, at most the limit. Anything else in the key is ignored.
export function readSaved(metadata: Record<string, unknown> | null): string[] {
  const raw = metadata?.[key]
  const kept: string[] = []
  if (!Array.isArray(raw)) return kept
  for (const item of raw) {
    if (handle.safeParse(item).success && !kept.includes(item as string)) kept.push(item as string)
    if (kept.length === savedLimit) break
  }
  return kept
}
// The account's order first, then new handles once. At the limit, the account's items stay and the extras are not added.
export const mergeSaved = (account: string[], added: string[]) => {
  const next = [...account]
  for (const item of added) if (!next.includes(item) && next.length < savedLimit) next.push(item)
  return next
}
export const removeSaved = (account: string[], item: string) => account.filter(value => value !== item)
const same = (a: string[], b: string[]) => a.length === b.length && a.every((value, index) => value === b[index])

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  const deny = (status: 404 | 503 = 404) => res.status(status).json({ code: 'BUYER_BINDING_UNAVAILABLE' })
  if (process.env.MERQLOOM_SAVED_ITEMS_PROOF !== 'yes' || process.env.MERQLOOM_C1_BINDING_PROOF !== 'yes' ||
    process.env.MERQLOOM_C1_BINDING_DATABASE_URL !== process.env.DATABASE_URL ||
    !z.object({}).strict().safeParse(req.body).success) return deny()
  const identity = verified(req.get('authorization'))
  if (!identity) return deny()
  try {
    const customer = await deps.boundCustomer(req.scope, identity)
    if (!customer) return deny()
    const metadata = await deps.readMetadata(req.scope, customer)
    if (!metadata) return deny()
    const current = readSaved(metadata)
    if (identity.purpose === 'saved') return res.json({ saved: current })
    const next = identity.purpose === 'saved-merge' ? mergeSaved(current, identity.handles) : removeSaved(current, identity.handle)
    if (same(next, current)) return res.json({ saved: current })
    // Every other metadata key is written back unchanged, whether Medusa merges metadata or replaces it. There is no lock: two
    // writes at the same moment (two devices, or a profile save) can lose one change; the last write wins.
    await deps.writeMetadata(req.scope, customer, { ...metadata, [key]: next })
    const after = await deps.readMetadata(req.scope, customer)
    return after ? res.json({ saved: readSaved(after) }) : deny(503)
  } catch (error) {
    return deny((error as { type?: unknown } | null)?.type === MedusaError.Types.NOT_FOUND ? 404 : 503)
  }
}
