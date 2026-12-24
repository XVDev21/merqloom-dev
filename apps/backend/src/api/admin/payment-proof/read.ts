import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { ContainerRegistrationKeys } from '@medusajs/framework/utils'
import { eventsOf, nativeFacts, sessionOnly, sessionsOfOrder, type Query } from '../../../modules/payment-proof/ledger'
import { derivePaymentState } from '../../../modules/payment-proof/rules'
import { paymentOwner } from './owner'

type Raw = {raw: (sql: string, bindings?: unknown[]) => Promise<{rows: Record<string, unknown>[]}>}

// GET /admin/payment-proof/{orders,sessions}/:id (A7). The state is computed on every read from native records and the ledger.
export async function readProof(req: AuthenticatedMedusaRequest, res: MedusaResponse, kind: 'order' | 'session') {
  if (!await paymentOwner(req, res)) return
  const id = req.params.id
  if (!/^[A-Za-z0-9_]{1,128}$/.test(id)) { res.status(404).json({error:{code:'NOT_FOUND'}}); return }
  try {
    const pg = req.scope.resolve<Raw>(ContainerRegistrationKeys.PG_CONNECTION)
    const query: Query = async (sql, params = []) => (await pg.raw(sql, params)).rows
    const scope = kind === 'order' ? await sessionsOfOrder(query, id) : await sessionOnly(query, id)
    if (!scope.found) { res.status(404).json({error:{code:'NOT_FOUND'}}); return }
    const [facts, events] = await Promise.all([nativeFacts(query, scope.sessionIds, scope.collectionIds), eventsOf(query, scope.sessionIds)])
    const { state, partiallyRefunded } = derivePaymentState(facts)
    res.status(200).json({state, partiallyRefunded, events})
  } catch {
    res.status(500).json({error:{code:'PAYMENT_PROOF_UNAVAILABLE'}})
  }
}
