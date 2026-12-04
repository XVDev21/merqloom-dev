import { createHmac, timingSafeEqual } from 'node:crypto'
import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'

export const completionPath = /^\/store\/carts\/[^/]+\/complete\/?$/i

export function checkoutUnavailable(res: MedusaResponse, status = 404) {
  res.setHeader('Cache-Control', 'private, no-store')
  res.status(status).json({error:{code:'CHECKOUT_UNAVAILABLE'}})
}

export function hasCompletionProof(req: AuthenticatedMedusaRequest) {
  const cartId = req.params.id
  const key = req.publishable_key_context?.key
  const secret = process.env.MERQLOOM_CHECKOUT_SECRET
  const proof = /^([1-9]\d{0,11})\.([a-f0-9]{64})$/.exec(req.get('x-merqloom-checkout-proof') ?? '')
  if (!key || !/^cart_[A-Za-z0-9]{1,100}$/.test(cartId) || !secret || !/^[a-f0-9]{64}$/.test(secret) || !proof) return false

  const [, expiry, mac] = proof
  const now = Math.floor(Date.now() / 1000)
  if (Number(expiry) <= now || Number(expiry) > now + 65) return false
  const expected = createHmac('sha256', Buffer.from(secret, 'hex'))
    .update(`merqloom:store:complete:v1\n${cartId}\n${key}\n${expiry}`).digest()
  return timingSafeEqual(expected, Buffer.from(mac, 'hex'))
}
