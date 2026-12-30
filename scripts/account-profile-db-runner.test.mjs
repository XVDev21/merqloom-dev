// ACCOUNT-1 (Q): offline tests for the guarded profile DB runner. Nothing here starts a stack, a database or a container.
//   node --test scripts/account-profile-db-runner.test.mjs
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { acquireLock, checkTarget, planFor, releaseLock, repoRoot, runWithLock } from './account-profile-db-runner.mjs'

const good = {
  DATABASE_URL: 'postgres://merqloom_app:synthetic@127.0.0.1:55432/c1_buyer_binding_profile_fresh',
  MERQLOOM_C1_BINDING_DATABASE_URL: 'postgres://merqloom_app:synthetic@127.0.0.1:55432/c1_buyer_binding_profile_fresh',
  MERQLOOM_C1_BINDING_SECRET: 'a'.repeat(64),
}
// Scratch lives inside the checkout copy and is removed by each test; nothing is written under /tmp or the home directory.
const scratch = () => mkdtempSync(join(repoRoot, '.account-profile-lock-test-'))

test('a disposable c1_buyer_binding database on loopback is accepted', () => {
  assert.deepEqual(checkTarget(good), { ok: true, reasons: [] })
})

test('the preview database and any non-disposable name are refused', () => {
  for (const name of ['merqloom', 'postgres', 'c1_buyer_binding']) {
    const env = { ...good, DATABASE_URL: `postgres://u:p@127.0.0.1:55432/${name}`, MERQLOOM_C1_BINDING_DATABASE_URL: `postgres://u:p@127.0.0.1:55432/${name}` }
    const result = checkTarget(env)
    assert.equal(result.ok, false, name)
    assert.ok(result.reasons.some(reason => reason.includes('database name')), name)
  }
})

test('a host other than loopback or the disposable container is refused', () => {
  const env = { ...good, DATABASE_URL: 'postgres://u:p@postgres/c1_buyer_binding_profile_fresh', MERQLOOM_C1_BINDING_DATABASE_URL: 'postgres://u:p@postgres/c1_buyer_binding_profile_fresh' }
  assert.equal(checkTarget(env).ok, false)
})

test('production, a mismatched binding URL and a missing secret are each refused', () => {
  assert.ok(checkTarget({ ...good, NODE_ENV: 'production' }).reasons.some(reason => reason.includes('production')))
  assert.ok(checkTarget({ ...good, MERQLOOM_C1_BINDING_DATABASE_URL: good.DATABASE_URL + '2' }).reasons.some(reason => reason.includes('binding URL')))
  assert.ok(checkTarget({ ...good, MERQLOOM_C1_BINDING_SECRET: undefined }).reasons.some(reason => reason.includes('secret')))
})

test('the plan runs only the profile route DB test file and passes no secret in argv', () => {
  const plan = planFor(good, join(repoRoot, 'c5-heavy.lock'))
  assert.deepEqual(plan.argv, ['--test', 'scripts/profile-route-db.test.mjs'])
  assert.equal(plan.argv.some(arg => arg.includes('synthetic') || arg.includes('a'.repeat(8))), false)
  assert.equal(plan.lock.endsWith('c5-heavy.lock'), true)
  assert.equal(plan.guard.ok, true)
})

test('running needs the exact per-run approval token; without it nothing is locked or spawned', async () => {
  const dir = scratch()
  try {
    const lock = join(dir, 'c5-heavy.lock')
    const approved = { ...good, MERQLOOM_PROFILE_DB_APPROVAL: 'run-ok' }
    await assert.rejects(runWithLock({ env: good, approval: 'run-ok', lock, spawn: () => { throw new Error('spawned') } }), /approval/)
    await assert.rejects(runWithLock({ env: approved, approval: '', lock, spawn: () => { throw new Error('spawned') } }), /approval/)
    await assert.rejects(runWithLock({ env: approved, approval: 'run-other', lock, spawn: () => { throw new Error('spawned') } }), /approval/)
    assert.equal(existsSync(lock), false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('the lock is exclusive: a second acquire fails while the first is held, and release frees it', () => {
  const dir = scratch()
  try {
    const lock = join(dir, 'c5-heavy.lock')
    acquireLock(lock, 'run-a')
    assert.throws(() => acquireLock(lock, 'run-b'), /held/)
    releaseLock(lock)
    assert.equal(existsSync(lock), false)
    acquireLock(lock, 'run-b')
    releaseLock(lock)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('the lock is released after a failing child, and the failure is reported', async () => {
  const dir = scratch()
  try {
    const lock = join(dir, 'c5-heavy.lock')
    const approved = { ...good, MERQLOOM_PROFILE_DB_APPROVAL: 'run-ok' }
    await assert.rejects(runWithLock({ env: approved, approval: 'run-ok', lock, spawn: () => ({ status: 1, stdout: '', stderr: 'x' }) }), /failed/)
    assert.equal(existsSync(lock), false, 'no lock is left behind')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('an existing foreign lock file is never removed by this runner', () => {
  const dir = scratch()
  try {
    const lock = join(dir, 'c5-heavy.lock')
    writeFileSync(lock, 'someone-else\n')
    assert.throws(() => acquireLock(lock, 'run-a'), /held/)
    assert.equal(existsSync(lock), true)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
