import { randomUUID } from 'node:crypto'
import { PROOF_MARKER } from './gate'
import { strongestAcceptedEvent, type SimEvent } from './rules'

// C4-0 ledger and native reads (A3, A5). Every function takes a `query` so the provider (module manager) and the owner route
// (application connection) share one set of statements. Nothing here logs, and nothing returns a row's content beyond what A7 lists.
export type Rows = Record<string, unknown>[]
export type Query = (sql: string, params?: unknown[]) => Promise<Rows>
export const PROVIDER_ID = 'pp_mq-sim_mq-sim'
export type LedgerRow = {id: string; session_id: string; type: string; digest: string; decision: 'accepted' | 'refused'; code: string | null
  deliveries: number; first_received_at: Date; last_received_at: Date; seconds_since_last: number}

let markerVerified = false
// The marker is a database-level setting (setrole 0) on the connected proof database. Only a positive answer is cached.
export async function markerPresent(query: Query) {
  if (markerVerified) return true
  const rows = await query(`select current_database() = 'mq_c4' and exists (
      select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
      where d.datname = current_database() and s.setrole = 0 and ? = any(s.setconfig)) as ok`, [PROOF_MARKER])
  markerVerified = rows[0]?.ok === true
  return markerVerified
}

export async function databaseSeconds(query: Query) {
  const rows = await query('select floor(extract(epoch from now()))::bigint as seconds')
  return Number(rows[0]?.seconds)
}

// A refusal before the signature is proven records its code and the time, and nothing from the request (A3).
export async function recordRefusal(query: Query, code: 'BAD_SIGNATURE' | 'STALE_SIGNATURE' | 'IDEMPOTENCY_CONFLICT') {
  await query('insert into payment_proof_refusal (id, code, received_at, created_at, updated_at) values (?, ?, now(), now(), now())', [`pprf_${randomUUID()}`, code])
}

export type SessionFacts = {id: string; amount: string; currency: string; cancelled: boolean}
// An mq-sim payment session, its own amount in Medusa's native units, and whether it is cancelled (order, collection or payment).
export async function sessionFacts(query: Query, sessionId: string): Promise<SessionFacts | null> {
  const rows = await query(`select s.id, s.amount::text as amount, s.currency_code as currency, s.payment_collection_id as collection_id,
      (c.status = 'canceled') as collection_canceled
    from payment_session s join payment_collection c on c.id = s.payment_collection_id
    where s.id = ? and s.provider_id = ? and s.deleted_at is null`, [sessionId, PROVIDER_ID])
  const session = rows[0]
  if (!session) return null
  const cancelled = await cancelledFlags(query, String(session.collection_id), [sessionId])
  return {id:String(session.id), amount:String(session.amount), currency:String(session.currency), cancelled:Boolean(session.collection_canceled) || cancelled.order || cancelled.payment}
}

async function cancelledFlags(query: Query, collectionId: string, sessionIds: string[]) {
  const [order, payment] = await Promise.all([
    query(`select 1 as hit from cart_payment_collection x join order_cart oc on oc.cart_id = x.cart_id join "order" o on o.id = oc.order_id
      where x.payment_collection_id = ? and o.status = 'canceled' limit 1`, [collectionId]),
    query('select 1 as hit from payment where payment_session_id = any(?) and canceled_at is not null limit 1', [sessionIds]),
  ])
  return {order:order.length > 0, payment:payment.length > 0}
}

// Whether the native session already shows an accepted event's effect (A3): a payment exists, or something was captured.
export async function effectShown(query: Query, sessionId: string, type: string) {
  const payment = await query('select id from payment where payment_session_id = ? and deleted_at is null limit 1', [sessionId])
  if (type === 'payment.authorized') return payment.length > 0
  if (payment.length === 0) return false
  const captured = await query('select 1 as hit from capture where payment_id = ? and deleted_at is null limit 1', [payment[0].id])
  return captured.length > 0
}

export async function loadEvent(query: Query, id: string): Promise<LedgerRow | undefined> {
  const rows = await query(`select id, session_id, type, digest, decision, code, deliveries, first_received_at, last_received_at,
      extract(epoch from (now() - last_received_at))::float8 as seconds_since_last
    from payment_proof_event where id = ? and deleted_at is null`, [id])
  return rows[0] as LedgerRow | undefined
}

// An id is claimed once, and only here, after the parse, signature and timestamp checks have passed (A3).
export async function claimEvent(query: Query, event: SimEvent, digest: string, decision: 'accepted' | 'refused', code: string | null) {
  const rows = await query(`insert into payment_proof_event (id, session_id, type, digest, decision, code, amount, currency, deliveries, first_received_at, last_received_at, created_at, updated_at)
    values (?, ?, ?, ?, ?, ?, ?, ?, 1, now(), now(), now(), now()) on conflict (id) do nothing returning id`,
    [event.id, event.sessionId, event.type, digest, decision, code, event.amount, event.currency])
  return rows.length === 1
}

export async function touchEvent(query: Query, id: string) {
  await query('update payment_proof_event set deliveries = deliveries + 1, last_received_at = now(), updated_at = now() where id = ?', [id])
}

export async function strongestForSession(query: Query, sessionId: string) {
  const rows = await query("select type from payment_proof_event where session_id = ? and decision = 'accepted' and deleted_at is null", [sessionId])
  return strongestAcceptedEvent(rows.map(row => String(row.type)))
}

// --- Owner reads (A5, A7) ---------------------------------------------------------------------------------------------------

export async function sessionsOfOrder(query: Query, orderId: string): Promise<{found: boolean; sessionIds: string[]; collectionIds: string[]}> {
  const order = await query('select id from "order" where id = ?', [orderId])
  if (order.length === 0) return {found:false, sessionIds:[], collectionIds:[]}
  const rows = await query(`select s.id as session_id, s.payment_collection_id as collection_id
    from order_cart oc join cart_payment_collection x on x.cart_id = oc.cart_id join payment_session s on s.payment_collection_id = x.payment_collection_id
    where oc.order_id = ? and s.provider_id = ? and s.deleted_at is null`, [orderId, PROVIDER_ID])
  return {found:true, sessionIds:rows.map(row => String(row.session_id)), collectionIds:[...new Set(rows.map(row => String(row.collection_id)))]}
}

export async function sessionOnly(query: Query, sessionId: string) {
  const rows = await query('select id, payment_collection_id as collection_id from payment_session where id = ? and provider_id = ? and deleted_at is null', [sessionId, PROVIDER_ID])
  return rows[0] ? {found:true, sessionIds:[String(rows[0].id)], collectionIds:[String(rows[0].collection_id)]} : {found:false, sessionIds:[], collectionIds:[]}
}

export async function nativeFacts(query: Query, sessionIds: string[], collectionIds: string[]) {
  if (sessionIds.length === 0) return {orderCanceled:false, paymentCanceled:false, collectionCanceled:false, paymentExists:false, captured:'0', refunded:'0', acceptedStrong:false, acceptedFailed:false}
  const payments = await query('select id, canceled_at is not null as cancelled from payment where payment_session_id = any(?) and deleted_at is null', [sessionIds])
  const paymentIds = payments.map(row => String(row.id))
  const [captured, refunded, collections, orders, ledger] = await Promise.all([
    paymentIds.length ? query('select coalesce(sum(amount), 0)::text as total from capture where payment_id = any(?) and deleted_at is null', [paymentIds]) : [{total:'0'}],
    paymentIds.length ? query("select coalesce(sum(amount), 0)::text as total from refund where payment_id = any(?) and deleted_at is null and status = 'succeeded'", [paymentIds]) : [{total:'0'}],
    query("select 1 as hit from payment_collection where id = any(?) and status = 'canceled' limit 1", [collectionIds]),
    query(`select 1 as hit from cart_payment_collection x join order_cart oc on oc.cart_id = x.cart_id join "order" o on o.id = oc.order_id
      where x.payment_collection_id = any(?) and o.status = 'canceled' limit 1`, [collectionIds]),
    query("select type from payment_proof_event where session_id = any(?) and decision = 'accepted' and deleted_at is null", [sessionIds]),
  ])
  const types = ledger.map(row => String(row.type))
  return {
    orderCanceled:orders.length > 0, paymentCanceled:payments.some(row => row.cancelled === true), collectionCanceled:collections.length > 0,
    paymentExists:payments.length > 0, captured:String(captured[0].total), refunded:String(refunded[0].total),
    acceptedStrong:strongestAcceptedEvent(types) !== null, acceptedFailed:types.includes('payment.failed'),
  }
}

export async function eventsOf(query: Query, sessionIds: string[]) {
  if (sessionIds.length === 0) return []
  const rows = await query(`select id, type, decision, code, deliveries, first_received_at, last_received_at from payment_proof_event
    where session_id = any(?) and deleted_at is null order by first_received_at, id`, [sessionIds])
  return rows.map(row => ({id:String(row.id), type:String(row.type), decision:String(row.decision), code:row.code === null ? null : String(row.code),
    deliveries:Number(row.deliveries), firstReceivedAt:new Date(row.first_received_at as string).toISOString(), lastReceivedAt:new Date(row.last_received_at as string).toISOString()}))
}
