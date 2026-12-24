import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys } from '@medusajs/framework/utils'

// C5a gate (docs/handoffs/C5-MAPPING.md, Gate): both the environment flag and the database marker are required, otherwise every
// C5 route answers an empty private 404 before authentication and the import keeps its MQ-202 behaviour.
const proofDatabase = 'mq_c5'
const marker = 'merqloom.c5_mapping=enabled'

export function c5ProofEnabled(env: NodeJS.ProcessEnv = process.env) {
  if (env.MERQLOOM_C5_MAPPING_PROOF !== 'yes') return false
  const target = URL.parse(env.DATABASE_URL ?? '')
  return !!target && ['postgres:', 'postgresql:'].includes(target.protocol) && target.pathname.slice(1) === proofDatabase
}

type Raw = {raw: (sql: string, bindings: unknown[]) => Promise<{rows: {named?: boolean; marked?: boolean}[]}>}

// The marker is a database-level setting (setrole 0) on the connected proof database; a session override never counts.
let verification: Promise<boolean> | undefined
// The answer, positive or negative, is cached for the life of the process: the marker is a deployment setting, so adding or
// removing it takes effect at the next restart. Only a failed query is not cached; it answers false and is retried.
export function c5DatabaseVerified(container: MedusaContainer) {
  verification ??= container.resolve<Raw>(ContainerRegistrationKeys.PG_CONNECTION).raw(`
    select current_database() = ? as named, exists (
      select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
      where d.datname = current_database() and s.setrole = 0 and ? = any(s.setconfig)
    ) as marked`, [proofDatabase, marker])
    .then(({ rows }) => rows[0]?.named === true && rows[0]?.marked === true)
    .catch(() => { verification = undefined; return false })
  return verification
}

export async function c5Enabled(container: MedusaContainer) {
  return c5ProofEnabled() && await c5DatabaseVerified(container)
}
