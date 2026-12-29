import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { z } from '@medusajs/framework/zod'
import { ownerEditOutcome, verifyAssertion } from '../../../../../modules/buyer-ownership/owner-edit'

// C1-EDIT-1: the owner edit's outcome call for a verified buyer, with its own strict purpose (cart-outcome). Any assertion, scope,
// schema or replay failure is one uniform 404 that discloses nothing. Answers carry fixed codes only; no error text, id or SQL
// is ever forwarded or logged.
const record = (outcome: string) => console.info(`[merqloom] buyer cart outcome: ${outcome}`)

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  const deny = () => {
    record('refused')
    return res.status(404).json({ code: 'BUYER_CART_UNAVAILABLE' })
  }
  if (!z.object({}).strict().safeParse(req.body).success) return deny()
  const claims = verifyAssertion(req.get('authorization'), 'cart-outcome')
  if (!claims) return deny()
  const answer = await ownerEditOutcome(req.scope, claims).catch(() => undefined)
  if (answer === null) return deny()
  const value = answer ?? { outcome: 'unknown' as const }
  record(Object.values(value).join(' '))
  return res.json(value)
}
