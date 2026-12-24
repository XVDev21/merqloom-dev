import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys } from '@medusajs/framework/utils'

// C4-0 gate (docs/handoffs/C4-0-PAYMENT-STATES.md, E2). Config time can only see the environment and the database name; the
// database marker is checked by the guarded migration and by the provider before it answers anything.
export const PROOF_DATABASE = 'mq_c4'
export const PROOF_MARKER = 'merqloom.c4_payment=enabled'

export function c4ProofRequested(env: NodeJS.ProcessEnv = process.env) {
  return env.MERQLOOM_C4_PAYMENT_PROOF === 'yes'
}

export function c4ProofDatabase(env: NodeJS.ProcessEnv = process.env) {
  const target = URL.parse(env.DATABASE_URL ?? '')
  return !!target && ['postgres:', 'postgresql:'].includes(target.protocol) && target.pathname === `/${PROOF_DATABASE}`
}

// One shared marker check for the provider and the owner routes (A12). The marker is a database-level setting (setrole 0) on the
// connected proof database, never a session setting. A positive answer is cached for the life of the process; a negative answer or a
// failed query answers false and is asked again, so adding the marker takes effect without a restart.
type Rows = Record<string, unknown>[]
export type MarkerQuery = (sql: string, params: unknown[]) => Promise<Rows>
export const MARKER_SQL = `select current_database() = ? and exists (
  select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
  where d.datname = current_database() and s.setrole = 0 and ? = any(s.setconfig)) as ok`

export function createMarkerCheck(query: MarkerQuery) {
  let verified = false
  return async () => {
    if (verified) return true
    try {
      const rows = await query(MARKER_SQL, [PROOF_DATABASE, PROOF_MARKER])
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
