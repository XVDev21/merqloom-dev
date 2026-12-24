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

// Runtime gate for the owner routes: the flag, the database name and the database-level marker (setrole 0). A positive answer is cached
// for the life of the process; a failed query answers false and is retried.
import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys } from '@medusajs/framework/utils'

type Raw = {raw: (sql: string, bindings: unknown[]) => Promise<{rows: {ok?: boolean}[]}>}
let verified = false

export async function c4Enabled(container: MedusaContainer) {
  if (!c4ProofRequested() || !c4ProofDatabase()) return false
  if (verified) return true
  try {
    const { rows } = await container.resolve<Raw>(ContainerRegistrationKeys.PG_CONNECTION).raw(`select current_database() = ? and exists (
      select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
      where d.datname = current_database() and s.setrole = 0 and ? = any(s.setconfig)) as ok`, [PROOF_DATABASE, PROOF_MARKER])
    verified = rows[0]?.ok === true
  } catch { verified = false }
  return verified
}
