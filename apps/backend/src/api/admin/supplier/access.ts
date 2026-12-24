import { readFile } from 'node:fs/promises'
import type { AuthenticatedMedusaRequest, MedusaNextFunction, MedusaResponse } from '@medusajs/framework/http'
import { authenticate } from '@medusajs/framework/http'
import { z } from '@medusajs/framework/zod'
import { database, type Database } from '../../../modules/supplier/import-audit'
import { ImportRejected, supplierLocation } from '../../../modules/supplier/import-plan'

export const identifier = z.string().regex(/^[A-Za-z0-9_]{1,128}$/)
const capability = z.enum(['read', 'import', 'retry', 'map'])
type Capability = z.infer<typeof capability>
const origin = z.string().max(256).refine(value => {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  return value === url.origin && (url.protocol === 'https:' ||
    (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))
})
const binding = z.object({
  ownerId: identifier,
  storeId: identifier,
  adminOrigin: origin,
  channelIds: z.array(identifier).min(1).max(16),
  sources: z.array(z.object({ supplierId: identifier, locationId: identifier }).strict()).max(1),
  permissions: z.array(capability).max(4),
}).strict()

export type SupplierGrant = Omit<z.infer<typeof binding>, 'sources'> & { sources: Map<string, string> }

export const supplierAuthentication = [
  (_req: unknown, res: MedusaResponse, next: MedusaNextFunction) => {
    res.setHeader('Cache-Control', 'private, no-store')
    next()
  },
  authenticate('user', ['session', 'bearer']),
]

async function ownerBinding() {
  const path = process.env.MERQLOOM_SUPPLIER_OWNER_FILE
  if (!path) return
  try {
    const parsed = binding.safeParse(JSON.parse(await readFile(path, 'utf8')))
    if (parsed.success) return parsed.data
  } catch {
    // Missing, revoked, or malformed grants fail closed.
  }
}

export async function supplierGrant(req: AuthenticatedMedusaRequest, res: MedusaResponse, permission: Capability, db = database(req.scope)) {
  const actor = req.auth_context
  if (actor?.actor_type !== 'user' || !actor.actor_id || /^Basic\s/i.test(req.headers.authorization ?? '')) {
    res.status(401).json({ error:{code:'SUPPLIER_UNAUTHORIZED'} })
    return
  }
  const owner = await ownerBinding()
  if (!owner || owner.ownerId !== actor.actor_id || !owner.permissions.includes('read') ||
      !owner.permissions.includes(permission) || (req.method !== 'GET' && req.headers.cookie && req.headers.origin !== owner.adminOrigin)) {
    res.status(403).json({ error:{code:'SUPPLIER_FORBIDDEN'} })
    return
  }
  const [user, stores] = await Promise.all([
    db('user').where({id:owner.ownerId}).whereNull('deleted_at').first('id'),
    db('store').whereNull('deleted_at').limit(2).select('id'),
  ])
  if (!user || stores.length !== 1 || stores[0].id !== owner.storeId) {
    res.status(403).json({ error:{code:'SUPPLIER_FORBIDDEN'} })
    return
  }
  const sources = new Map<string, string>()
  for (const source of owner.sources) {
    try {
      if (await supplierLocation(req.scope, source.supplierId) === source.locationId) sources.set(source.supplierId, source.locationId)
    } catch (error) {
      if (!(error instanceof ImportRejected)) throw error
    }
  }
  return { ...owner, sources } satisfies SupplierGrant
}
