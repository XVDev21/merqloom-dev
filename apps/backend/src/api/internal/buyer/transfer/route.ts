import { createHmac, timingSafeEqual } from 'node:crypto'
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { z } from '@medusajs/framework/zod'
import { adoptGuestCartWorkflow, transferProofEnabled } from '../../../../modules/buyer-ownership/service'

const reference = z.string().regex(/^[a-f0-9]{64}$/)
const assertion = z.object({
  iss: z.string().max(250), sub: z.string().min(1).max(160).regex(/^[\u0021-\u007e]+$/),
  aud: z.literal('merqloom:buyer'), purpose: z.literal('transfer'),
  store: z.string().regex(/^store_[A-Za-z0-9]{1,100}$/),
  channel: z.string().regex(/^sc_[A-Za-z0-9]{1,100}$/),
  session: reference, nonce: reference, exp: z.number().int().safe(),
  cart: z.string().regex(/^cart_[A-Za-z0-9]{1,100}$/),
  region: z.string().regex(/^reg_[A-Za-z0-9]{1,100}$/),
  currency: z.enum(['php','usd']), intent: reference,
}).strict()

function verified(header: string | undefined) {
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

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  const deny = (status: 404 | 503 = 404) => res.status(status).json({ code: 'BUYER_TRANSFER_UNAVAILABLE' })
  if (!transferProofEnabled() ||
    !z.object({}).strict().safeParse(req.body).success) return deny()
  const identity = verified(req.get('authorization'))
  if (!identity) return deny()
  try {
    const { result } = await adoptGuestCartWorkflow(req.scope).run({ input: identity })
    if (result.state === 'conflict') return res.status(409).json({ code: 'BUYER_CART_CONFLICT' })
    // F4-R1: for the trusted storefront only (signed internal channel); it never reaches a browser.
    if (result.state === 'foreign') return res.status(409).json({ code: 'BUYER_CART_FOREIGN' })
    return result.state === 'adopted' ? res.json(result) : deny()
  } catch {
    return deny()
  }
}
