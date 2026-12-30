// ACCOUNT-1 (Q): offline tests for the guarded profile DB command. Checked against scripts/dx-a-runner.mjs (worker name, database
// and host alias, lock directory) and scripts/c6-fixtures.mjs (fixture path). Nothing here starts a stack, a database or a container.
//   node --test scripts/account-profile-db-runner.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { acquireLock, buildCommand, checkTarget, ownerNote, releaseLock, repoRoot, runWithLock } from './account-profile-db-runner.mjs'

const good = { database: 'c1_buyer_binding_fresh', host: 'postgres', worker: 'dxa-0123456789ab-worker' }
// Scratch lives inside the checkout copy and each test removes it; nothing is written under /tmp or the home directory.
const scratch = () => mkdtempSync(join(repoRoot, '.account-profile-lock-test-'))

test('the stack database c1_buyer_binding_fresh on the disposable postgres alias is accepted, and so is loopback', () => {
  assert.deepEqual(checkTarget(good), { ok: true, reasons: [] })
  assert.deepEqual(checkTarget({ ...good, host: '127.0.0.1' }), { ok: true, reasons: [] })
})

test('the preview database and any non-disposable name are refused', () => {
  for (const database of ['merqloom', 'postgres', 'c1_buyer_binding', 'c1_buyer_binding-x']) {
    const result = checkTarget({ ...good, database })
    assert.equal(result.ok, false, database)
    assert.ok(result.reasons.some(reason => reason.includes('database name')), database)
  }
})

test('a host other than the dx-a alias or loopback is refused, including a guessed container name', () => {
  for (const host of ['merqloom-postgres', 'db.example.com', 'postgres-profile-0123456789ab']) {
    assert.equal(checkTarget({ ...good, host }).ok, false, host)
  }
})

test('the worker must be a dx-a worker name (12 hex), never the preview or the postgres container', () => {
  assert.equal(checkTarget({ ...good, worker: 'merqloom-preview-worker' }).ok, false)
  assert.equal(checkTarget({ ...good, worker: 'dxa-0123456789ab-pg' }).ok, false)
  assert.equal(checkTarget({ ...good, worker: 'dxa-0123456789ab-worker' }).ok, true)
})

test('the command runs a fixed in-worker check, then only the profile DB test; it carries no secret and no URL', () => {
  const { argv } = buildCommand(good)
  assert.deepEqual(argv.slice(0, 4), ['exec', good.worker, 'bash', '-c'])
  const script = argv.at(-1)
  assert.ok(script.startsWith('. /tmp/dxa-env.sh'), 'the worker environment comes from dx-a, inside the worker')
  assert.ok(script.includes('node --test scripts/profile-route-db.test.mjs'), 'only the profile DB test runs')
  assert.ok(script.includes('hostname!=="postgres"') && script.includes('c1_buyer_binding_'), 'the worker re-checks its own DATABASE_URL')
  assert.ok(script.includes('test -s /tmp/c6-fixture.json') && script.includes('test -s /run/c6/markers.txt'), 'layer 1: the worker-made fixture and markers exist')
  assert.ok(script.includes('http://127.0.0.1:19001/health'), 'the backend the test writes to is the stack backend')
  assert.ok(script.includes('merqloom.c1_buyer_binding') && script.includes('"enabled"'), 'layer 2: the positive binding marker is read over the URL')
  assert.ok(script.includes('current_setting($1, true)') && !script.includes("current_setting('"), 'the marker query takes a bound parameter, not a quoted literal')
  const syntax = spawnSync('bash', ['-n', '-c', script])
  assert.equal(syntax.status, 0, 'the generated shell script is valid bash')
  assert.ok(!argv.join(' ').includes('C6_BINDING_SECRET') && !argv.join(' ').includes('postgres://'), 'no secret or database URL in argv')
})

test('running needs the exact approval token in the environment; without it nothing is locked or executed', async () => {
  const dir = scratch()
  try {
    const lock = join(dir, 'c5-heavy.lock')
    const never = () => { throw new Error('executed') }
    const approved = { MERQLOOM_PROFILE_DB_APPROVAL: 'run-ok' }
    await assert.rejects(runWithLock({ target: good, env: {}, approval: 'run-ok', lock, exec: never }), /approval/)
    await assert.rejects(runWithLock({ target: good, env: approved, approval: '', lock, exec: never }), /approval/)
    await assert.rejects(runWithLock({ target: good, env: approved, approval: 'run-other', lock, exec: never }), /approval/)
    assert.equal(existsSync(lock), false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('the lock is the dx-a directory lock: exclusive, released, and another run\'s lock is never removed', () => {
  const dir = scratch()
  try {
    const lock = join(dir, 'c5-heavy.lock')
    acquireLock(lock, 'run-a')
    assert.throws(() => acquireLock(lock, 'run-b'), /held/)
    releaseLock(lock)
    assert.equal(existsSync(lock), false)
    mkdirSync(lock)
    assert.throws(() => acquireLock(lock, 'run-c'), /held/)
    assert.equal(existsSync(lock), true, 'a lock held by another run is left alone')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('the lock is released after a failing run, and the failure is reported', async () => {
  const dir = scratch()
  try {
    const lock = join(dir, 'c5-heavy.lock')
    const env = { MERQLOOM_PROFILE_DB_APPROVAL: 'run-ok' }
    await assert.rejects(runWithLock({ target: good, env, approval: 'run-ok', lock, exec: () => ({ status: 1 }) }), /failed/)
    assert.equal(existsSync(lock), false, 'no lock is left behind')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('the lock owner note names the process and time, never the approval token', async () => {
  const dir = scratch()
  try {
    const lock = join(dir, 'c5-heavy.lock')
    const token = 'run-owner-check'
    let owner = ''
    await runWithLock({ target: good, env: { MERQLOOM_PROFILE_DB_APPROVAL: token }, approval: token, lock,
      exec: () => { owner = readFileSync(join(lock, 'owner'), 'utf8'); return { status: 0 } } })
    assert.ok(owner.includes('account-profile-db pid'), 'the note names the process')
    assert.equal(owner.includes(token), false, 'the approval token is not written to the lock')
    assert.equal(ownerNote().includes(token), false)
    assert.equal(existsSync(lock), false, 'released after the run')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// ACCOUNT-1 Addendum B1 (offline): the DB test file covers every required case and uses only synthetic data. It never runs here.
test('the DB test covers native binding, distinct customers, exact reads, isolation, replay, refusal, clear and cleanup', () => {
  const source = readFileSync(join(repoRoot, 'scripts/profile-route-db.test.mjs'), 'utf8')
  for (const needle of [
    "purpose: 'resolve'", "'/internal/buyer/session'", "assert.notEqual(customerA, customerB", // binding and distinct customers
    "purpose: 'profile-update'", "purpose: 'profile'", "'private, no-store'", // exact reads and the update purpose
    "'BUYER_BINDING_UNAVAILABLE'", // the one deny answer for replay, refusal and unbound
    "postal: '10001'", // refused value
    "the replay wrote nothing", "A is unchanged by B", // replay and isolation
    "from customer where id = $1", // the email is read natively
    "customer_address", "after the clear both records are empty", // cleanup
  ]) assert.ok(source.includes(needle), `covers: ${needle}`)
  for (const real of ['+639171234567', 'Acme Trading', '1 Rizal St', 'Ana Cruz']) assert.equal(source.includes(real), false, `no real-looking value: ${real}`)
  assert.ok(source.includes('+639170001234'), 'the synthetic phone is in the +63917000 range')
  assert.equal(/revoked/i.test(source), false, 'no revocation case: the backend has no revocation in main')
})

// ACCOUNT-1 Addendum B2 (offline, test first): the opt-in dx-a --profile mode, its result contract and the unchanged dispatch.
import { checkPhaseResult, resultOf } from './account-profile-db-runner.mjs'
test('profile result: one well-formed JSON from the matching phase, side after, and no findings', () => {
  const good = JSON.stringify({ phase: 'enabled', side: 'after', findings: [], seen: {} })
  assert.deepEqual(checkPhaseResult(resultOf(`### Result\n${good}\n### Ran Playwright code\n`), 'enabled'), { phase: 'enabled', side: 'after', findings: [], seen: {} })
  assert.throws(() => resultOf('### Error\nboom'), /no result/)
  assert.throws(() => resultOf('### Result\n{not json\n'), /malformed/)
  assert.throws(() => checkPhaseResult(JSON.parse(good), 'disabled'), /phase/)
  assert.throws(() => checkPhaseResult({ phase: 'enabled', side: 'before', findings: [], seen: {} }, 'enabled'), /side/)
  assert.throws(() => checkPhaseResult({ phase: 'enabled', side: 'after', findings: ['x'], seen: {} }, 'enabled'), /findings/)
  assert.throws(() => checkPhaseResult({ phase: 'enabled', side: 'after', seen: {} }, 'enabled'), /findings/)
})
