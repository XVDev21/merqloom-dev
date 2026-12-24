import { ContainerRegistrationKeys } from '@medusajs/framework/utils'

// C5b-0 combined proof profile (docs/handoffs/C5B-0-PAYMENT-DISPATCH.md, D1). Free of project imports on purpose: the supplier proof, the C4-0
// payment proof, the config file and the subscribers all import it, and importing it changes nothing while the combined flag is off.
export const COMBINED_FLAG = 'MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF'
export const COMBINED_DATABASE = 'mq_c5b'
export const C4_MARKER = 'merqloom.c4_payment=enabled'
export const C5B_MARKER = 'merqloom.c5b_dispatch=enabled'
// C6 journey proof (D4): late, sending and the submit fault knob exist only with this flag, this marker and the combined profile.
// It is not part of missingFlags, so the C5b-0 combined rule is unchanged.
export const C6_FLAG = 'MERQLOOM_C6_JOURNEY_PROOF'
export const C6_MARKER = 'merqloom.c6_journeys=enabled'

type Env = Record<string, string | undefined>
export type Profile = 'default' | 'combined' | 'refused'

export const combinedRequested = (env: Env = process.env) => env[COMBINED_FLAG] === 'yes'

// A database guard accepts its own name, plus mq_c5b only under the combined flag. Membership, never a comparison with itself.
export const allowedDatabases = (base: string, env: Env = process.env) =>
  combinedRequested(env) ? [base, COMBINED_DATABASE] : [base]

function databaseOf(value: string | undefined) {
  const target = URL.parse(value ?? '')
  return target && ['postgres:', 'postgresql:'].includes(target.protocol) ? target.pathname.slice(1) : undefined
}

export const c6Requested = (env: Env = process.env) => env[C6_FLAG] === 'yes'
export const decideC6 = (input: {env: Env; profile: Profile; marker: boolean}) =>
  c6Requested(input.env) && input.profile === 'combined' && input.marker

// Every flag the combined profile needs besides the markers: both proofs' own flags, and the two database URLs agreeing.
export function missingFlags(env: Env = process.env) {
  const missing: string[] = []
  if (!combinedRequested(env)) missing.push(COMBINED_FLAG)
  if (env.MERQLOOM_C4_PAYMENT_PROOF !== 'yes') missing.push('MERQLOOM_C4_PAYMENT_PROOF')
  if (env.MERQLOOM_MQ203A_DISPOSABLE !== 'yes') missing.push('MERQLOOM_MQ203A_DISPOSABLE')
  if (env.MERQLOOM_SUPPLIER_ROUTING_PROOF !== 'true') missing.push('MERQLOOM_SUPPLIER_ROUTING_PROOF')
  if (env.MERQLOOM_SUPPLIER_DISPATCH_PROOF !== 'true') missing.push('MERQLOOM_SUPPLIER_DISPATCH_PROOF')
  if (!env.MQ203A_PROOF_DATABASE_URL || !env.DATABASE_URL || env.MQ203A_PROOF_DATABASE_URL !== env.DATABASE_URL) missing.push('MQ203A_PROOF_DATABASE_URL')
  return missing
}

// Synchronous: every flag present and the configured database is mq_c5b. Used where the answer must be known at load time (file configs).
export const combinedEnvironment = (env: Env = process.env) =>
  missingFlags(env).length === 0 && databaseOf(env.DATABASE_URL) === COMBINED_DATABASE

// default: the combined flag is off, or the connected database is another one: behaviour as on main.
// combined: the flag, every other flag, the database mq_c5b and both markers.
// refused: the flag is set on mq_c5b but something is missing. Checkout and dispatch refuse every order (fail closed).
export function decideProfile(input: {env: Env; database: string; c4Marker: boolean; c5bMarker: boolean}): Profile {
  if (!combinedRequested(input.env) || input.database !== COMBINED_DATABASE) return 'default'
  return missingFlags(input.env).length === 0 && input.c4Marker && input.c5bMarker ? 'combined' : 'refused'
}

export type ProfileQuery = (sql: string, params: unknown[]) => Promise<Record<string, unknown>[]>
const MARKER_SQL = `select exists (
  select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
  where d.datname = current_database() and s.setrole = 0 and ? = any(s.setconfig)) as ok`

// One resolver per process. Only `combined` is cached; a refusal is asked again, so adding a marker takes effect without a restart.
// A flag-off environment, or a URL that is not mq_c5b, never reaches the database. A failed query is never a yes.
export function createProfileResolver(query: ProfileQuery, env: Env = process.env) {
  let cached: Profile | undefined
  return async (): Promise<Profile> => {
    if (cached) return cached
    if (!combinedRequested(env) || databaseOf(env.DATABASE_URL) !== COMBINED_DATABASE) return 'default'
    try {
      const database = String((await query('select current_database() as database', []))[0]?.database ?? '')
      const marked = async (marker: string) => (await query(MARKER_SQL, [marker]))[0]?.ok === true
      if (database !== COMBINED_DATABASE) return 'refused' // the URL says mq_c5b but the connection says otherwise
      const profile = decideProfile({env, database, c4Marker: await marked(C4_MARKER), c5bMarker: await marked(C5B_MARKER)})
      if (profile === 'combined') cached = profile
      return profile
    } catch {
      return 'refused'
    }
  }
}

type Raw = {raw: (sql: string, bindings: unknown[]) => Promise<{rows: Record<string, unknown>[]}>}
type Container = {resolve: <T>(key: string) => T}
let shared: (() => Promise<Profile>) | undefined
// The process-wide resolver over the application connection (Medusa's PG_CONNECTION).
export function proofProfile(container: Container): Promise<Profile> {
  shared ??= createProfileResolver(async (sql, params) => (await container.resolve<Raw>(ContainerRegistrationKeys.PG_CONNECTION).raw(sql, params)).rows)
  return shared()
}

let c6Cached = false
// The C6 guard over the application connection. Only a yes is cached; a failed read is a no.
export async function proofC6(container: Container, env: Env = process.env): Promise<boolean> {
  if (c6Cached) return true
  if (!c6Requested(env)) return false
  try {
    const profile = await proofProfile(container)
    if (profile !== 'combined') return false
    const rows = (await container.resolve<Raw>(ContainerRegistrationKeys.PG_CONNECTION).raw(MARKER_SQL, [C6_MARKER])).rows
    c6Cached = decideC6({env, profile, marker: rows[0]?.ok === true})
    return c6Cached
  } catch {
    return false
  }
}
