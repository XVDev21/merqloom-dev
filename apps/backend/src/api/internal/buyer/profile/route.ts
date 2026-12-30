import { createHmac, timingSafeEqual } from 'node:crypto'
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { ContainerRegistrationKeys, MedusaError } from '@medusajs/framework/utils'
import { z } from '@medusajs/framework/zod'
import { createCustomerAddressesWorkflow, deleteCustomerAddressesWorkflow, updateCustomerAddressesWorkflow, updateCustomersWorkflow } from '@medusajs/medusa/core-flows'
import { boundCustomer } from '../orders/binding'

// The same signed-assertion shape as internal/buyer/orders/route.ts. The values travel inside the signature; nothing else is read from the request.
const base = {
  iss: z.string().max(250), sub: z.string().min(1).max(160).regex(/^[\u0021-\u007e]+$/),
  aud: z.literal('merqloom:buyer'),
  store: z.string().regex(/^store_[A-Za-z0-9]{1,100}$/),
  channel: z.string().regex(/^sc_[A-Za-z0-9]{1,100}$/),
  nonce: z.string().regex(/^[a-f0-9]{64}$/), exp: z.number().int().safe(),
}
const text = (max: number) => z.string().max(max).regex(/^[^\u0000-\u001f\u007f]*$/)
const address = z.object({ line1: text(120), line2: text(120), city: text(120), province: text(120), postal: z.string().regex(/^\d{4}$/) }).strict()
const profile = z.object({
  firstName: text(80), lastName: text(80), phone: z.string().regex(/^(\+639\d{9})?$/),
  work: z.enum(['company', 'self-employed', 'none']), company: text(120), address: address.nullable(),
}).strict()
const assertion = z.discriminatedUnion('purpose', [
  z.object({ ...base, purpose: z.literal('profile') }).strict(),
  z.object({ ...base, purpose: z.literal('profile-update'), profile }).strict(),
])
type Profile = z.infer<typeof profile>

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

type Row = {
  id: string; first_name?: string | null; last_name?: string | null; phone?: string | null; company_name?: string | null
  metadata?: Record<string, unknown> | null
  addresses?: { id: string; address_1?: string | null; address_2?: string | null; city?: string | null; province?: string | null
    postal_code?: string | null; metadata?: Record<string, unknown> | null; deleted_at?: unknown }[]
}

// The shopper's own record, shaped for the page. Email is never read here, so it can never be shown as an input.
function shape(row: Row): Profile {
  const work = row.metadata?.merqloom_work === 'company' || row.metadata?.merqloom_work === 'self-employed' ? row.metadata.merqloom_work : 'none'
  const found = row.addresses?.find(item => item.metadata?.merqloom_profile === true && !item.deleted_at)
  return {
    firstName: row.first_name ?? '', lastName: row.last_name ?? '', phone: row.phone ?? '', work,
    company: work === 'company' ? row.company_name ?? '' : '',
    address: found ? { line1: found.address_1 ?? '', line2: found.address_2 ?? '', city: found.city ?? '', province: found.province ?? '', postal: found.postal_code ?? '' } : null,
  }
}

async function readRow(req: MedusaRequest, customer: string): Promise<Row> {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({ entity: 'customer', fields: ['id', 'first_name', 'last_name', 'phone', 'company_name', 'metadata', 'addresses.*'], filters: { id: customer } })
  return data[0] as unknown as Row
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  // One answer for every refusal, so a profile that does not exist looks the same as one that is not this shopper's.
  const deny = (status: 404 | 503 = 404) => res.status(status).json({ code: 'BUYER_BINDING_UNAVAILABLE' })
  if (process.env.MERQLOOM_C1_BINDING_PROOF !== 'yes' ||
    process.env.MERQLOOM_C1_BINDING_DATABASE_URL !== process.env.DATABASE_URL ||
    !z.object({}).strict().safeParse(req.body).success) return deny()
  const identity = verified(req.get('authorization'))
  if (!identity) return deny()
  try {
    const customer = await boundCustomer(req.scope, identity)
    if (!customer) return deny()
    const row = await readRow(req, customer)
    if (!row) return deny()

    if (identity.purpose === 'profile') return res.json({ profile: shape(row) })

    const next = identity.profile
    const work = next.work
    await updateCustomersWorkflow(req.scope).run({ input: { selector: { id: [customer] }, update: {
      first_name: next.firstName, last_name: next.lastName, phone: next.phone || null,
      company_name: work === 'company' ? next.company : null,
      metadata: { ...(row.metadata ?? {}), merqloom_work: work },
    } } })
    const existing = row.addresses?.find(item => item.metadata?.merqloom_profile === true && !item.deleted_at)
    const fields = next.address && {
      address_1: next.address.line1, address_2: next.address.line2, city: next.address.city, province: next.address.province,
      postal_code: next.address.postal, country_code: 'ph', metadata: { merqloom_profile: true },
    }
    if (!fields && existing) await deleteCustomerAddressesWorkflow(req.scope).run({ input: { ids: [existing.id] } })
    else if (fields && existing) await updateCustomerAddressesWorkflow(req.scope).run({ input: { selector: { id: [existing.id] }, update: fields } })
    else if (fields) await createCustomerAddressesWorkflow(req.scope).run({ input: { addresses: [{ customer_id: customer, ...fields }] } })

    return res.json({ profile: shape(await readRow(req, customer)) })
  } catch (error) {
    // A failed workflow rethrows a plain object, so the type is read without an instanceof check.
    return deny((error as { type?: unknown } | null)?.type === MedusaError.Types.NOT_FOUND ? 404 : 503)
  }
}
