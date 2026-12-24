import type { MedusaContainer } from '@medusajs/framework'
import type { Database } from '../../../modules/supplier/import-audit'
import { verifiedSupplierDispatchOrder } from '../../../modules/supplier/proof-checkout'
import { dispatchRequests, verifyAllocation, type DispatchRequest } from '../../../modules/supplier/proof-dispatch-allocation'
import {
  acknowledged, dispatchAttempts, isBlockedDispatch, maxDispatchAttempts, merchantRetries,
} from '../../../modules/supplier/proof-dispatch'
import { proofDatabaseNames, supplierMerchantRetryEnabled } from '../../../modules/supplier/routing-proof-target'
import { merchantReason } from '../../../modules/order-state/rules'
import type { SupplierGrant } from './access'

type ScopedRequest = DispatchRequest & { display_id: number | string; linked: boolean; due: boolean; queued: boolean; canceled: boolean; lease_active: boolean | null }

export async function merchantProofAvailable(db: Database) {
  if (!supplierMerchantRetryEnabled()) return false
  const { rows } = await db.raw('select current_database() as name')
  return proofDatabaseNames().includes(rows[0]?.name) && await db.schema.hasTable(merchantRetries)
}

export function scopedRequests(db: Database, grant: SupplierGrant) {
  const source = grant.sources.entries().next().value
  const scope = db<ScopedRequest>(`${dispatchRequests} as r`)
    .join('order as o', 'o.id', 'r.order_id')
    .join('sales_channel as s', 's.id', 'o.sales_channel_id')
    .whereIn('o.sales_channel_id', grant.channelIds).where('s.is_disabled', false)
    .whereNull('o.deleted_at').whereNull('s.deleted_at')
    .whereNotExists(db('order_cart as oc').leftJoin('cart as c', 'c.id', 'oc.cart_id')
      .where('oc.order_id', db.ref('o.id')).whereNull('oc.deleted_at')
      .whereRaw("(oc.cart_id <> r.payload->>'cartId' or (c.id is not null and (c.sales_channel_id is distinct from o.sales_channel_id or c.customer_id is distinct from o.customer_id)))")
      .select(db.raw('1')))
    .whereNotExists(db('order_cart as reverse_link').whereNull('reverse_link.deleted_at')
      .whereRaw("reverse_link.cart_id = r.payload->>'cartId' and reverse_link.order_id <> o.id").select(db.raw('1')))
    .whereNotExists(db('order_fulfillment as ofl').join('fulfillment as f', 'f.id', 'ofl.fulfillment_id')
      .where('ofl.order_id', db.ref('o.id')).whereNull('ofl.deleted_at').whereNull('f.deleted_at')
      .whereRaw("f.id = r.fulfillment_id and f.location_id is distinct from r.payload->>'locationId'").select(db.raw('1')))
    .whereNotExists(db('order_fulfillment as ofl').where('ofl.fulfillment_id', db.ref('r.fulfillment_id'))
      .whereNot('ofl.order_id', db.ref('o.id')).whereNull('ofl.deleted_at').select(db.raw('1')))
    .select('r.*', 'o.display_id', db.raw("o.status = 'canceled' as canceled"), db.raw('r.next_attempt_at <= clock_timestamp() as due'),
      db.raw('r.lease_until > clock_timestamp() as lease_active'),
      db.raw("exists (select 1 from order_cart oc join cart c on c.id=oc.cart_id where oc.order_id=o.id and c.id=r.payload->>'cartId' and oc.deleted_at is null and c.deleted_at is null) and (select count(*) from order_fulfillment ofl where ofl.order_id=o.id and ofl.deleted_at is null) = 1 and exists (select 1 from order_fulfillment ofl join fulfillment f on f.id=ofl.fulfillment_id where ofl.order_id=o.id and f.id=r.fulfillment_id and ofl.deleted_at is null and f.deleted_at is null) as linked"),
      db.raw('exists (select 1 from ?? a where a.request_key=r.request_key and a.attempt=r.attempts) as queued', [merchantRetries]))
  if (!source) return scope.whereRaw('false')
  return scope.where('r.supplier_id', source[0]).whereRaw("r.payload->>'supplierId' = r.supplier_id and r.payload->>'orderId' = o.id")
    .whereRaw("r.payload->>'locationId' = ?", [source[1]])
}

export async function canRetryRequest(container: MedusaContainer, db: Database, request: ScopedRequest) {
  if (!request.linked || request.canceled || request.status !== 'pending' || !request.due || request.queued ||
      request.lease_until || request.attempts < 1 || request.attempts >= maxDispatchAttempts ||
      request.error_code !== 'TRANSIENT_TRANSPORT' ||
      await db('supplier_proof_operation').where({supplier_id:request.supplier_id}).first('id')) return false
  const attempt = await db(dispatchAttempts).where({request_key:request.request_key, number:request.attempts}).first('outcome', 'digest', 'error_code')
  if (!attempt || attempt.outcome !== 'retryable' || attempt.digest !== request.digest || attempt.error_code !== request.error_code) return false
  try {
    if (await acknowledged(db, request)) return false
    await verifyAllocation(db, await verifiedSupplierDispatchOrder(container, request.order_id), request)
    return true
  } catch (error) {
    if (!isBlockedDispatch(error)) throw error
    return false
  }
}

export function merchantRequest(request: ScopedRequest, canRetry = false) {
  const status = request.canceled ? 'canceled' : !request.linked ? 'reconcile' : request.status !== 'pending' ? request.status
    : request.lease_until ? (request.lease_active ? 'processing' : 'reconcile') : request.queued ? 'retry_queued'
    : !request.attempts ? 'pending' : request.error_code === 'TRANSIENT_TRANSPORT' ? 'retryable' : 'reconcile'
  return {
    orderId: request.order_id, displayId: Number(request.display_id), status, attempts: request.attempts, canRetry,
    reason: request.status === 'failed' || request.attempts >= maxDispatchAttempts || request.status === 'pending' && request.attempts
      ? merchantReason(request.error_code, { attemptsExhausted: request.status === 'pending' && request.attempts >= maxDispatchAttempts }) : null,
    ...(status === 'retryable' && !request.due && { nextAttemptAt: new Date(request.next_attempt_at).toISOString() }),
  }
}
