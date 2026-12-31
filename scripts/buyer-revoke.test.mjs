// PREVIEW-BINDING (Q): the owner's revoke for one binding. Offline, inside the dependency image.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

registerHooks({ resolve(specifier, context, next) { try { return next(specifier, context) } catch (error) { if (!specifier.startsWith('.')) throw error; return next(specifier + '.ts', context) } } })
const { revokeBinding } = await import('../apps/backend/src/modules/buyer-ownership/revoke.ts')

const preview = { MERQLOOM_C1_BINDING_TARGET: 'local-preview', NODE_ENV: 'development', MERQLOOM_BUYER_INTERNAL_HOST: 'backend:9000',
  DATABASE_URL: 'postgres://merqloom:x@postgres:5432/merqloom', MERQLOOM_C1_BINDING_DATABASE_URL: 'postgres://merqloom:x@postgres:5432/merqloom' }
const now = new Date('2026-12-30T12:00:00Z')

// A fake connection: facts for the database, then the one update and one existence check.
function fakeDb({ name = 'merqloom', marker = 'local-preview', rows = [], exists = [] } = {}) {
  const calls = []
  return { calls, raw: async (sql, bindings = []) => {
    calls.push({ sql, bindings })
    if (sql.includes('current_database()')) return { rows: [{ name, marker }] }
    if (sql.startsWith('update buyer_binding')) return { rows }
    return { rows: exists }
  } }
}

test('revokes one live binding on the local preview and records the time', async () => {
  const db = fakeDb({ rows: [{ id: 'bind_1' }] })
  assert.deepEqual(await revokeBinding(db, 'bind_1', preview, now), { state: 'revoked' })
  const update = db.calls.find(c => c.sql.startsWith('update buyer_binding'))
  assert.match(update.sql, /where id = \? and revoked_at is null/)
  assert.deepEqual(update.bindings, [now, 'bind_1'])
})

test('a second revoke of the same binding reports already revoked and changes nothing', async () => {
  const db = fakeDb({ rows: [], exists: [{ id: 'bind_1' }] })
  assert.deepEqual(await revokeBinding(db, 'bind_1', preview, now), { state: 'already-revoked' })
})

test('an unknown binding id reports not found', async () => {
  const db = fakeDb({ rows: [], exists: [] })
  assert.deepEqual(await revokeBinding(db, 'nope', preview, now), { state: 'not-found' })
})

test('refuses on a database outside the binding target, with no change', async () => {
  const db = fakeDb({ name: 'other', rows: [{ id: 'bind_1' }] })
  assert.deepEqual(await revokeBinding(db, 'bind_1', preview, now), { state: 'refused' })
  assert.ok(!db.calls.some(c => c.sql.startsWith('update buyer_binding')))
})

test('refuses when the preview marker is missing', async () => {
  const db = fakeDb({ marker: null, rows: [{ id: 'bind_1' }] })
  assert.deepEqual(await revokeBinding(db, 'bind_1', preview, now), { state: 'refused' })
})

test('refuses in production even with the preview pair', async () => {
  const db = fakeDb({ rows: [{ id: 'bind_1' }] })
  assert.deepEqual(await revokeBinding(db, 'bind_1', { ...preview, NODE_ENV: 'production' }, now), { state: 'refused' })
})

test('refuses a malformed binding id without touching the database', async () => {
  const db = fakeDb({ rows: [{ id: 'x' }] })
  assert.deepEqual(await revokeBinding(db, "x'; drop table buyer_binding;--", preview, now), { state: 'invalid' })
  assert.ok(!db.calls.some(c => c.sql.startsWith('update buyer_binding')))
})
