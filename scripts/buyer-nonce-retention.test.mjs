// PREVIEW-BINDING (Q): expired buyer nonces are removed in bounded batches, on use and from a scheduled job.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

registerHooks({ resolve(specifier, context, next) { try { return next(specifier, context) } catch (error) { if (!specifier.startsWith('.')) throw error; return next(specifier + '.ts', context) } } })
const { pruneExpiredNonces, nonceBatch } = await import('../apps/backend/src/modules/buyer-ownership/nonces.ts')

function recorder() {
  const calls = []
  const db = { raw: async (sql, bindings) => { calls.push({ sql, bindings }); return { rowCount: 0 } } }
  return { db, calls }
}

test('pruning deletes only nonces past their expiry, in one bounded batch', async () => {
  const { db, calls } = recorder()
  const now = new Date('2026-12-30T12:00:00Z')
  await pruneExpiredNonces(db, now)
  assert.equal(calls.length, 1)
  assert.match(calls[0].sql, /delete from buyer_binding_nonce/)
  assert.match(calls[0].sql, /expires_at < \?/)
  assert.match(calls[0].sql, /limit \?/)
  assert.deepEqual(calls[0].bindings, [now, nonceBatch])
})

test('the batch is small and fixed, so one pass cannot grow with the table', () => {
  assert.ok(nonceBatch > 0 && nonceBatch <= 1000)
})

// Every nonce insert is preceded by a bounded prune, so expired rows leave on use.
import { readFileSync } from 'node:fs'
const insertSites = ['apps/backend/src/modules/buyer-ownership/service.ts', 'apps/backend/src/modules/buyer-ownership/owner-edit.ts', 'apps/backend/src/api/internal/buyer/orders/binding.ts']
for (const path of insertSites) {
  test(`${path}: each nonce insert prunes expired rows first`, () => {
    const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8')
    const inserts = source.split("db('buyer_binding_nonce').insert(").length - 1
    const prunes = source.split('await pruneExpiredNonces(db)').length - 1
    assert.ok(inserts >= 1 && prunes >= inserts, `${inserts} inserts, ${prunes} prunes`)
  })
}

// The scheduled job prunes on a fixed schedule, and is off unless a binding target is configured.
test('a scheduled job prunes expired nonces, off unless a binding target is configured', () => {
  const job = readFileSync(new URL('../apps/backend/src/jobs/buyer-binding-nonces.ts', import.meta.url), 'utf8')
  assert.ok(job.includes('pruneExpiredNonces(db)'), 'the job prunes')
  assert.ok(job.includes('isDisabled: () => !bindingTargetFromEnv(process.env)'), 'off unless a target is configured')
  assert.match(job, /schedule: '\*\/15 \* \* \* \*'/)
})
