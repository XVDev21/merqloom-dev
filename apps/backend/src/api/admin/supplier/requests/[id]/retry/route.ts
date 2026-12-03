import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { z } from '@medusajs/framework/zod'
import { database, type Database } from '../../../../../../modules/supplier/import-audit'
import { dispatchGate, isBlockedDispatch, maxDispatchAttempts, merchantRetries } from '../../../../../../modules/supplier/proof-dispatch'
import { dispatchRequests } from '../../../../../../modules/supplier/proof-dispatch-allocation'
import { operationConflict } from '../../../../../../modules/supplier/proof-ownership'
import { identifier, supplierGrant } from '../../../access'
import { canRetryRequest, merchantProofAvailable, scopedRequests } from '../../../requests'

export const AUTHENTICATE = false

const input = z.object({
  idempotencyKey:z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  attempt:z.number().int().min(1).max(maxDispatchAttempts - 1),
}).strict()

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const db = database(req.scope)
  const grant = await supplierGrant(req, res, 'retry', db)
  if (!grant) return
  const id = identifier.safeParse(req.params.id)
  const data = input.safeParse(req.body)
  if (!id.success || !data.success) { res.status(400).json({error:{code:'INVALID_RETRY'}}); return }
  const {idempotencyKey, attempt} = data.data
  const request = await merchantProofAvailable(db) && await scopedRequests(db, grant).where('r.order_id', id.data).first()
  if (!request) { res.status(404).json({error:{code:'REQUEST_NOT_FOUND'}}); return }
  const key = {actor_id:grant.ownerId, idempotency_key:idempotencyKey}

  async function hasReceipt(connection: Database, requestKey: string) {
    const replay = await connection(merchantRetries).where(key).first('request_key', 'attempt')
    if (!replay) return false
    if (replay.request_key !== requestKey || replay.attempt !== attempt) throw operationConflict()
    return true
  }
  try {
    // The committed audit row is immutable. A scoped replay only reads its
    // receipt and can succeed while the supplier gate is occupied.
    const queued = await hasReceipt(db, request.request_key) || await dispatchGate(req.scope, request, async gate => {
      const currentGrant = await supplierGrant(req, res, 'retry', gate)
      if (!currentGrant) return false
      const current = await scopedRequests(gate, currentGrant).where('r.order_id', id.data).forUpdate('r').first()
      if (!current) { res.status(404).json({error:{code:'REQUEST_NOT_FOUND'}}); return false }
      if (await hasReceipt(gate, current.request_key)) return true
      if (current.attempts !== attempt || !await canRetryRequest(req.scope, gate, current)) throw operationConflict()
      const added = await gate(merchantRetries).insert({...key, request_key:current.request_key, attempt,
        reason:'TRANSIENT_TRANSPORT', outcome:'queued'}).onConflict().ignore().returning('request_key')
      if (added.length !== 1) throw operationConflict()
      const changed = await gate(dispatchRequests).where({request_key:current.request_key, attempts:attempt})
        .update({next_attempt_at:gate.raw('clock_timestamp()')})
      if (changed !== 1) throw operationConflict()
      return true
    })
    if (queued) res.status(202).json({orderId:id.data, attempt, status:'retry_queued'})
  } catch (error) {
    if (!isBlockedDispatch(error)) throw error
    res.status(409).json({error:{code:'RETRY_UNAVAILABLE'}})
  }
}
