import { readFile } from 'node:fs/promises'
import type { MedusaNextFunction, MedusaRequest, MedusaResponse, AuthenticatedMedusaRequest } from '@medusajs/framework/http'
import { authenticate } from '@medusajs/framework/http'
import { z } from '@medusajs/framework/zod'
import { c4Enabled } from '../../../modules/payment-proof/gate'

// C4-0 owner access (A7, A10). The owner is the actor in MERQLOOM_C4_OWNER_FILE, which has the shape and validation of the supplier
// owner binding and is read on each request, so the fixture may create or change it after the backend starts. Anyone else gets a
// fixed 403. Outside the verified proof every route is an empty private 404 before authentication.
const identifier = z.string().regex(/^[A-Za-z0-9_]{1,128}$/)
const origin = z.string().max(256).refine(value => {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  return value === url.origin && (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))
})
const binding = z.object({
  ownerId: identifier, storeId: identifier, adminOrigin: origin,
  channelIds: z.array(identifier).min(1).max(16),
  sources: z.array(z.object({ supplierId: identifier, locationId: identifier }).strict()).max(0),
  permissions: z.array(z.enum(['read'])).min(1).max(1),
}).strict()

export async function paymentProofGate(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (await c4Enabled(req.scope).catch(() => false)) { next(); return }
  res.status(404).end()
}

export const paymentProofAuthentication = [paymentProofGate, authenticate('user', ['session', 'bearer'])]

async function ownerBinding() {
  const path = process.env.MERQLOOM_C4_OWNER_FILE
  if (!path) return
  try {
    const parsed = binding.safeParse(JSON.parse(await readFile(path, 'utf8')))
    if (parsed.success) return parsed.data
  } catch {
    // Missing, revoked or malformed grants fail closed.
  }
}

// True when the caller is the configured owner; otherwise the fixed answer has been sent.
export async function paymentOwner(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const actor = req.auth_context
  if (actor?.actor_type !== 'user' || !actor.actor_id || /^Basic\s/i.test(req.headers.authorization ?? '')) {
    res.status(401).json({ error:{code:'PAYMENT_PROOF_UNAUTHORIZED'} })
    return false
  }
  const owner = await ownerBinding()
  if (!owner || owner.ownerId !== actor.actor_id) {
    res.status(403).json({ error:{code:'PAYMENT_PROOF_FORBIDDEN'} })
    return false
  }
  return true
}
