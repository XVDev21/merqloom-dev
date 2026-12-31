// MILESTONE B1: the address book's pure rules. No Medusa, no database: the route applies the plans, and these decide them.
// Standard: docs/product/MILESTONE-B-STANDARDS.md section 1. Up to 10 addresses, exactly one default, and the default cannot
// be deleted while another address exists.
import { z } from '@medusajs/framework/zod'

export const MAX_ADDRESSES = 10

const text = (max: number) => z.string().max(max).regex(/^[^\u0000-\u001f\u007f]*$/)
const draftSchema = z.object({
  line1: text(120).min(1), line2: text(120), city: text(120).min(1), province: text(120).min(1),
  postal: z.string().regex(/^\d{4}$/), phone: z.string().regex(/^(\+639\d{9})?$/),
}).strict()

export type Draft = z.infer<typeof draftSchema>
export type BookAddress = Draft & { id: string; isDefault: boolean; createdAt?: string }

// The one place an address is checked: the same PH rules as the profile (postal 4 digits, +639 phone, Text120 fields).
export function validateDraft(input: unknown): Draft | null {
  const result = draftSchema.safeParse(input)
  return result.success ? result.data : null
}

export type AddPlan = { ok: true; makeDefault: boolean; unsetIds: string[] } | { ok: false }

// Adding: refused at the cap. The first address is always the default. A new default unsets the old one.
export function planAdd(current: BookAddress[], makeDefault: boolean): AddPlan {
  if (current.length >= MAX_ADDRESSES) return { ok: false }
  // With no default in the book, a new address becomes the default: the invariant needs exactly one.
  const becomes = makeDefault || !current.some(item => item.isDefault)
  return { ok: true, makeDefault: becomes, unsetIds: becomes ? current.filter(item => item.isDefault).map(item => item.id) : [] }
}

export type DeletePlan = { ok: true } | { ok: false }

// Deleting: an unknown id is refused. The default is never deleted: it is the profile's address (merqloom_profile), so the
// profile keeps its address. Make another address the default first.
export function planDelete(current: BookAddress[], id: string): DeletePlan {
  const target = current.find(item => item.id === id)
  if (!target || target.isDefault) return { ok: false }
  return { ok: true }
}

export type DefaultPlan = { ok: true; setId: string; unsetIds: string[] } | { ok: false }

// Set default: exactly one default afterwards. The chosen address becomes default; the others lose the flag.
export function planSetDefault(current: BookAddress[], id: string): DefaultPlan {
  if (!current.some(item => item.id === id)) return { ok: false }
  return { ok: true, setId: id, unsetIds: current.filter(item => item.id !== id && item.isDefault).map(item => item.id) }
}

// The reported default when no address is marked (for example after the profile cleared its address): the oldest address, by
// created time and then id. The next write marks it first, so a stored book gets exactly one marker.
export function withEffectiveDefault(current: BookAddress[]): BookAddress[] {
  if (current.length === 0 || current.some(item => item.isDefault)) return current
  const key = (item: BookAddress) => [Date.parse(item.createdAt ?? '') || 0, item.id] as const
  const sorted = [...current].sort((a, b) => {
    const [ta, ia] = key(a)
    const [tb, ib] = key(b)
    return ta - tb || (ia < ib ? -1 : ia > ib ? 1 : 0)
  })
  const oldest = sorted[0].id
  return current.map(item => ({ ...item, isDefault: item.id === oldest }))
}

// The invariant a stored book must keep: at most one marked address. The cap of 10 is enforced on adds only (planAdd), so a
// list of a book that already holds more than 10 still answers; only adds are refused.
export function invariantsHold(current: BookAddress[]): boolean {
  return current.filter(item => item.isDefault).length <= 1
}
