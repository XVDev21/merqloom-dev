import { createHmac, timingSafeEqual } from 'node:crypto'
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { z } from '@medusajs/framework/zod'
import { findSavedCart, transferProofEnabled } from '../../../../modules/buyer-ownership/service'

// F4: the saved-cart lookup for a verified buyer on another device. Its verifier follows the session route's, with its own
// strict purpose, so an assertion signed for resolve, transfer or orders is refused here, and a cart assertion is refused there.
const reference = z.string().regex(/^[a-f0-9]{64}$/)
const assertion = z.object({
  iss: z.string().max(250), sub: z.string().min(1).max(160).regex(/^[\u0021-\u007e]+$/),
  aud: z.literal('merqloom:buyer'), purpose: z.literal('cart'),
  store: z.string().regex(/^store_[A-Za-z0-9]{1,100}$/),
  channel: z.string().regex(/^sc_[A-Za-z0-9]{1,100}$/),
  session: reference, nonce: reference, exp: z.number().int().safe(),
  // v1.1: the empty guest cart a sign-in would replace, from the storefront's locked session only.
  guestCart: z.string().regex(/^cart_[A-Za-z0-9]{1,100}$/).optional(),
  // F4-R1: the kept pointer a retry classifies (foreign or guest owner); never together with guestCart.
  pointer: z.string().regex(/^cart_[A-Za-z0-9]{1,100}$/).optional(),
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
    if (value.guestCart && value.pointer) return null
    const now = Math.floor(Date.now() / 1000)
    if (value.iss !== process.env.MERQLOOM_C1_BINDING_ISSUER ||
      value.store !== process.env.MERQLOOM_C1_BINDING_STORE || value.channel !== process.env.MERQLOOM_C1_BINDING_CHANNEL ||
      value.exp <= now || value.exp > now + 60) return null
    return value
  } catch { return null }
}

// One line per lookup, with a fixed state and reason only: never an id, subject, email, cart or token.
const record = (outcome: string, reason?: string) => console.info(`[merqloom] buyer cart lookup: ${outcome}${reason ? ' ' + reason : ''}`)

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  const deny = (reason: string) => {
    record('refused', reason)
    return res.status(404).json({ code: 'BUYER_CART_UNAVAILABLE' })
  }
  if (!transferProofEnabled()) return deny('disabled')
  if (!z.object({}).strict().safeParse(req.body).success) return deny('scope')
  const identity = verified(req.get('authorization'))
  if (!identity) return deny('purpose')
  try {
    // null: not this proof database's store and channel, or a replayed assertion.
    const answer = await findSavedCart(req.scope, identity)
    if (!answer) return deny('scope')
    if (answer.state === 'unavailable') {
      record('unavailable', answer.reason)
      return res.json({ state: 'unavailable' })
    }
    record(answer.state, answer.state === 'pointer' ? answer.owner : undefined)
    return res.json(answer)
  } catch {
    record('unavailable', 'error')
    return res.json({ state: 'unavailable' })
  }
}
