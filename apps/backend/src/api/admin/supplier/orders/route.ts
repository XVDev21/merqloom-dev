import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { z } from '@medusajs/framework/zod'
import { readOrderViews, wordingFor } from '../../../../modules/order-state/read'
import { database } from '../../../../modules/supplier/import-audit'
import { supplierGrant } from '../access'

export const AUTHENTICATE = false

const page = z.object({
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict()

// C6 D2.3: the channel's orders with their merchant state, including orders still waiting for capture that have no request row.
// Grant scoped like the request reads; no buyer name, address, payment id or supplier reference leaves this route.
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const db = database(req.scope)
  const grant = await supplierGrant(req, res, 'read', db)
  if (!grant) return
  res.setHeader('Cache-Control', 'private, no-store')
  const query = page.safeParse({ offset: req.query.offset, limit: req.query.limit })
  if (!query.success || Object.keys(req.query).some(name => !['offset', 'limit'].includes(name))) {
    res.status(400).json({ error: { code: 'INVALID_PAGE' } })
    return
  }
  const scope = () => db('order as o').join('sales_channel as s', 's.id', 'o.sales_channel_id')
    .whereIn('o.sales_channel_id', grant.channelIds).where('s.is_disabled', false).where('o.is_draft_order', false)
    .whereNull('o.deleted_at').whereNull('s.deleted_at')
  const [{ count }] = await scope().count('o.id as count')
  const ids = await scope().orderBy([{ column: 'o.created_at', order: 'desc' }, { column: 'o.id', order: 'desc' }]).offset(query.data.offset).limit(query.data.limit).pluck('o.id')
  const views = await readOrderViews(req.scope, ids)
  const orders = ids.flatMap(id => {
    const view = views.get(id)
    if (!view) return []
    const words = wordingFor(view, 'merchant')
    return [{
      order_id: view.orderId, display_id: view.displayId, state: view.key, label: words.label, next: words.next,
      reason: view.key === 'supplier_problem' || view.key === 'retrying' ? view.reason : null,
      expected_by: view.key === 'late' ? view.expectedBy : null, attempts: view.attempts,
    }]
  })
  res.json({ orders, count: Number(count), offset: query.data.offset, limit: query.data.limit })
}
