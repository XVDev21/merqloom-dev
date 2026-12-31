// PREVIEW-BINDING: the one place that decides which database may hold buyer bindings. Two targets, nothing else:
// - disposable: the two proof databases, exact names, marker 'enabled' (unchanged from C1).
// - local-preview: the owner's one local database `merqloom` on the Compose service `postgres`, marker 'local-preview', never production.
// Every other combination is refused. The migrations and the runtime checks read the same answer.
import { URL } from 'node:url'

export type BindingTargetName = 'disposable' | 'local-preview'
export type DatabaseFacts = { name: string; marker: string | null }

const disposableNames = ['c1_buyer_binding_fresh', 'c1_buyer_binding_upgrade']
const previewName = 'merqloom'
const previewHost = 'postgres'
const previewMarker = 'local-preview'

function databaseUrl(value: string | undefined) {
  const target = URL.parse(value ?? '')
  return target && ['postgres:', 'postgresql:'].includes(target.protocol) ? target : null
}

// The env-only part: the URL pair and the target switch. The database itself is checked separately, with bindingTarget.
export function bindingTargetFromEnv(env: NodeJS.ProcessEnv): BindingTargetName | null {
  const url = databaseUrl(env.DATABASE_URL)
  if (!url || env.MERQLOOM_C1_BINDING_DATABASE_URL !== env.DATABASE_URL) return null
  const name = url.pathname.slice(1)
  if (disposableNames.includes(name)) return 'disposable'
  if (env.MERQLOOM_C1_BINDING_TARGET === 'local-preview' && name === previewName && url.hostname === previewHost && env.NODE_ENV !== 'production') return 'local-preview'
  return null
}

// The whole decision: the env pair plus the database's own name and marker.
export function bindingTarget(env: NodeJS.ProcessEnv, database: DatabaseFacts | null): BindingTargetName | null {
  const target = bindingTargetFromEnv(env)
  if (!target || !database) return null
  const name = databaseUrl(env.DATABASE_URL)?.pathname.slice(1)
  if (database.name !== name) return null
  if (target === 'disposable') return database.marker === 'enabled' ? 'disposable' : null
  return database.marker === previewMarker ? 'local-preview' : null
}

// The database facts a caller reads from its own connection, in one query shape.
export const databaseFactsSql = "select current_database() as name, current_setting('merqloom.c1_buyer_binding', true) as marker"

// The exact database name and marker the environment allows, for SQL guards that are written before a connection exists (migrations).
export function expectedDatabase(env: NodeJS.ProcessEnv): DatabaseFacts | null {
  const target = bindingTargetFromEnv(env)
  const url = databaseUrl(env.DATABASE_URL)
  if (!target || !url) return null
  return { name: url.pathname.slice(1), marker: target === 'disposable' ? 'enabled' : previewMarker }
}
