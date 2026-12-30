// PREVIEW-BINDING: expired buyer nonces are removed in one bounded batch. Used on each binding read and by the scheduled job,
// so the table cannot grow without limit and a single pass never touches more than nonceBatch rows.
export const nonceBatch = 500

type RawDatabase = { raw: (sql: string, bindings: unknown[]) => Promise<unknown> }

export function pruneExpiredNonces(db: RawDatabase, now: Date = new Date()) {
  return db.raw(
    'delete from buyer_binding_nonce where nonce in (select nonce from buyer_binding_nonce where expires_at < ? limit ?)',
    [now, nonceBatch],
  )
}
