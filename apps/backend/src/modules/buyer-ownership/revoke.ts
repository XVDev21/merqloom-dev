// PREVIEW-BINDING: the owner's revoke for one buyer binding. It is the only path that marks a binding revoked: sign-out and the
// browser revoke end a session and never touch a binding, so retention (kept while the account exists) is unchanged.
import { bindingTarget, databaseFactsSql } from './target'

export type RevokeResult = { state: 'revoked' | 'already-revoked' | 'not-found' | 'refused' | 'invalid' }
type RawDatabase = { raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: any[] }> }

const idPattern = /^[A-Za-z0-9_-]{1,64}$/

export async function revokeBinding(db: RawDatabase, id: string, env: NodeJS.ProcessEnv, now: Date = new Date()): Promise<RevokeResult> {
  if (!idPattern.test(id)) return { state: 'invalid' }
  const { rows: [facts] } = await db.raw(databaseFactsSql)
  if (!bindingTarget(env, { name: facts?.name, marker: facts?.marker ?? null })) return { state: 'refused' }
  const { rows } = await db.raw(
    'update buyer_binding set revoked_at = ? where id = ? and revoked_at is null returning id',
    [now, id],
  )
  if (rows.length) return { state: 'revoked' }
  const { rows: exists } = await db.raw('select id from buyer_binding where id = ?', [id])
  return { state: exists.length ? 'already-revoked' : 'not-found' }
}
