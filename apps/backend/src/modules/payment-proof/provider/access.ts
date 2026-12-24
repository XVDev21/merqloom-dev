// How the provider reads the database (docs/handoffs/C4-0-PAYMENT-STATES.md, A6). Medusa builds a payment provider inside the payment
// module's own container, so what it can resolve there is what it may use. This file tries the module's own `manager` first and the
// application connection second, and reports which one answered. It never reads the connection string and opens no connection of its own.
export type Rows = Record<string, unknown>[]
export type Query = (sql: string, params?: unknown[]) => Promise<Rows>
type Cradle = Record<string, unknown>

const failure = (error: unknown) => String((error as {code?: string; name?: string}).code ?? (error as {name?: string}).name ?? 'ERROR')

export async function executorFrom(cradle: Cradle): Promise<{via: 'manager' | 'pg_connection'; query: Query} | {via: null; failures: Record<string, string>}> {
  const failures: Record<string, string> = {}
  const manager = (() => { try { return cradle.manager as {getConnection(): {execute(sql: string, params?: unknown[]): Promise<Rows>}} | undefined } catch (error) { failures.manager = failure(error); return undefined } })()
  if (manager) {
    try {
      const query: Query = (sql, params = []) => manager.getConnection().execute(sql, params)
      await query('select 1 as ok')
      return {via:'manager', query}
    } catch (error) { failures.manager = failure(error) }
  }
  const pg = (() => { try { return cradle.__pg_connection__ as {raw(sql: string, params?: unknown[]): Promise<{rows: Rows}>} | undefined } catch (error) { failures.pg = failure(error); return undefined } })()
  if (pg) {
    try {
      const query: Query = async (sql, params = []) => (await pg.raw(sql, params)).rows
      await query('select 1 as ok')
      return {via:'pg_connection', query}
    } catch (error) { failures.pg = failure(error) }
  }
  if (!manager && !('pg' in failures)) failures.manager ??= 'ABSENT'
  return {via:null, failures}
}

// What A6 must prove: the ledger, the session, its collection, the linked order and the database time are all readable from here.
// The result names only what was readable and which reads failed: no row content and no key material.
export async function probeAccess(cradle: Cradle, sessionId?: string) {
  let keys: string[] = []
  try { keys = Object.keys(cradle).sort() } catch (error) { keys = [`ENUMERATION_${failure(error)}`] }
  const found = await executorFrom(cradle)
  if (found.via === null) return {keys, via:null, failures:found.failures, reads:{}}
  const { via, query } = found
  const attempt = async (name: string, sql: string, params: unknown[] = []) => {
    try { return [name, {ok:true, rows:(await query(sql, params)).length}] as const } catch (error) { return [name, {ok:false, error:failure(error)}] as const }
  }
  const reads = Object.fromEntries(await Promise.all([
    attempt('ledger', 'select id from payment_proof_event limit 1'),
    attempt('refusals', 'select id from payment_proof_refusal limit 1'),
    attempt('sessions', 'select id from payment_session limit 1'),
    attempt('collections', 'select id from payment_collection limit 1'),
    attempt('payments', 'select id from payment limit 1'),
    attempt('cartCollections', 'select cart_id from cart_payment_collection limit 1'),
    attempt('orders', 'select id from "order" limit 1'),
    attempt('orderCarts', 'select id from order_cart limit 1'),
    attempt('databaseTime', 'select now() as now'),
    ...(sessionId ? [attempt('thisSession', 'select s.id from payment_session s join payment_collection c on c.id = s.payment_collection_id where s.id = ?', [sessionId])] : []),
  ]))
  return {keys, via, failures:{}, reads}
}
