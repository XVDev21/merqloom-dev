import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys } from '@medusajs/framework/utils'
import { allowedDatabases, COMBINED_DATABASE, combinedRequested } from '../proof-profile'

// C4-0 gate (docs/handoffs/C4-0-PAYMENT-STATES.md, E2). Config time can only see the environment and the database name; the
// database marker is checked by the guarded migration and by the provider before it answers anything.
export const PROOF_DATABASE = 'mq_c4'
export const PROOF_MARKER = 'merqloom.c4_payment=enabled'

export function c4ProofRequested(env: NodeJS.ProcessEnv = process.env) {
  return env.MERQLOOM_C4_PAYMENT_PROOF === 'yes'
}

export function c4ProofDatabase(env: NodeJS.ProcessEnv = process.env) {
  const target = URL.parse(env.DATABASE_URL ?? '')
  return !!target && ['postgres:', 'postgresql:'].includes(target.protocol) && allowedDatabases(PROOF_DATABASE, env).some(name => target.pathname === `/${name}`)
}

// One shared marker check for the provider and the owner routes (A12). The marker is a database-level setting (setrole 0) on the
// connected proof database, never a session setting. A positive answer is cached for the life of the process; a negative answer or a
// failed query answers false and is asked again, so adding the marker takes effect without a restart.
type Rows = Record<string, unknown>[]
export type MarkerQuery = (sql: string, params: unknown[]) => Promise<Rows>
export const MARKER_SQL = `select current_database() = ? and exists (
  select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
  where d.datname = current_database() and s.setrole = 0 and ? = any(s.setconfig)) as ok`

// The marker query for the process environment. Without the combined flag it is the original statement, byte for byte. With it the
// database name is checked against the allowlist (mq_c4 or mq_c5b), never against itself (C5b-0 D1).
export function c4MarkerQuery(env: NodeJS.ProcessEnv = process.env): {sql: string; params: unknown[]} {
  if (!combinedRequested(env)) return {sql: MARKER_SQL, params: [PROOF_DATABASE, PROOF_MARKER]}
  return {sql: MARKER_SQL.replace('current_database() = ?', 'current_database() in (?, ?)'), params: [PROOF_DATABASE, COMBINED_DATABASE, PROOF_MARKER]}
}

// The guard at the top of the C4 ledger migration (a merged file; the C5b-0 PR edits only this line of it). Unchanged without the flag.
export function migrationGuardSql(env: NodeJS.ProcessEnv = process.env) {
  const names = allowedDatabases(PROOF_DATABASE, env)
  const database = names.length === 1 ? `current_database() <> '${names[0]}'` : `current_database() not in (${names.map(name => `'${name}'`).join(', ')})`
  return `do $$ begin
      if ${database} or not exists (
        select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
        where d.datname = current_database() and s.setrole = 0 and '${PROOF_MARKER}' = any(s.setconfig)
      ) then
        raise exception 'Payment proof migration requires the verified disposable proof database';
      end if;
    end $$`
}

export function createMarkerCheck(query: MarkerQuery) {
  let verified = false
  return async () => {
    if (verified) return true
    try {
      const marker = c4MarkerQuery()
      const rows = await query(marker.sql, marker.params)
      verified = rows[0]?.ok === true
    } catch { verified = false }
    return verified
  }
}

// The process-wide check, bound to whichever connection first asks. Both the provider (module manager) and the routes (application
// connection) read the same database, so one cached positive answer serves both.
let shared: (() => Promise<boolean>) | undefined
export function markerPresent(query: MarkerQuery) {
  shared ??= createMarkerCheck(query)
  return shared()
}

type Raw = {raw: (sql: string, bindings: unknown[]) => Promise<{rows: Rows}>}
export async function c4Enabled(container: MedusaContainer) {
  if (!c4ProofRequested() || !c4ProofDatabase()) return false
  const pg = container.resolve<Raw>(ContainerRegistrationKeys.PG_CONNECTION)
  return markerPresent(async (sql, params) => (await pg.raw(sql, params)).rows)
}
