import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'

export const completionProofHeader = 'x-merqloom-checkout-proof'

export function completionProof(secret, cartId, publishableKey, expires = Math.floor(Date.now() / 1000) + 60) {
  assert.ok(/^[a-f0-9]{64}$/.test(secret ?? ''), 'a disposable checkout signing secret is required')
  const mac = createHmac('sha256', Buffer.from(secret, 'hex'))
    .update(`merqloom:store:complete:v1\n${cartId}\n${publishableKey}\n${expires}`).digest('hex')
  return `${expires}.${mac}`
}
