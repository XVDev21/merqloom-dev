// How the provider reads the database (docs/handoffs/C4-0-PAYMENT-STATES.md, A6, proven on the stack: `manager` answers every read the
// provider needs). Medusa builds a payment provider inside the payment module's own container, so what it can resolve there is what it
// may use. This file tries the module's own `manager` first and the application connection second. It never reads the connection string
// and opens no connection of its own.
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
