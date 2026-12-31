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
  assert.ok(script.includes('node --test scripts/profile-route-db.test.mjs'), 'the profile DB test runs')
  assert.ok(script.indexOf('profile-route-db.test.mjs') < script.indexOf('address-book-route-db.test.mjs') && script.indexOf('address-book-route-db.test.mjs') < script.indexOf('saved-route-db.test.mjs'), 'the address and saved files run after the profile file, in order')
  assert.equal(script.split('node --test').length - 1, 3, 'exactly the three DB files run, nothing else')
  assert.ok(script.includes('hostname!=="postgres"') && script.includes('c1_buyer_binding_'), 'the worker re-checks its own DATABASE_URL')
  assert.ok(script.includes('test -s /tmp/c6-fixture.json') && script.includes('test -s /tmp/dxa-env.sh'), 'layer 1: the worker-made fixture and env file are non-empty')
  assert.equal(script.includes('markers.txt'), false, 'the guard does not require markers.txt')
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
const dxa = readFileSync(join(repoRoot, 'scripts/dx-a-runner.mjs'), 'utf8')
// Lines of the committed dx-a-runner.mjs (9113f0e) for default, auth01, supplier, orders, before dispatch and the lock. Each must still be present verbatim (trimmed).
const unchangedDispatch = [
  "const auth01 = args[0] === '--auth01' && (args.length === 1 || (args.length === 3 && args[1] === '--before'))",
  "const before = (args.length === 2 && args[0] === '--before') || (auth01 && args.length === 3)",
  "const orders = args.length === 1 && args[0] === '--orders'",
  "const supplier = args.length === 1 && args[0] === '--supplier'",
  "const built = before ? git('rev-parse', '--verify', args.at(-1) + '^{commit}') : head",
  "mkdirSync(lock)",
  "await step(supplier ? 'supplier-db' : redirect ? 'supplier-redirect-stack' : 'stack')",
  "await step('storefront', 'shop')",
  "} else if (auth01) {",
  "} else if (orders) {",
  "await phase('orders-empty')",
  "await phase('shopper')",
  "await phase('matrix')",
  "await step('assign')",
  "await step('build')",
  "throw new Error('Usage: node scripts/dx-a-runner.mjs [--before <ref> | --orders | --supplier | --auth01 [--before <ref>] | --profile | --prices | --supplier-redirect]')",
]
test('dx-a: every committed dispatch line for default, auth01, supplier, orders, before and the lock is still present', () => {
  const lines = new Set(dxa.split('\n').map(line => line.trim()))
  for (const line of unchangedDispatch) assert.ok(lines.has(line), 'unchanged: ' + line)
})
test('dx-a: profile is an opt-in mode that takes no other argument and refuses --before', () => {
  assert.ok(dxa.includes("const profile = args.length === 1 && args[0] === '--profile'"))
  assert.ok(dxa.includes("if (args.length && !before && !orders && !supplier && !auth01 && !profile && !prices && !redirect) {"))
  assert.ok(dxa.includes('if (profile) {'))
})
test('dx-a: the profile branch uses the one parent lock, its own worker only, and the profile spec', () => {
  assert.equal(dxa.split('mkdirSync(lock)').length - 1, 1, 'the only lock is the parent lock')
  assert.ok(dxa.includes('buildCommand({ worker })'), 'the DB step runs on this run\'s worker through the shared guard')
  assert.ok(dxa.includes("'HEAD:scripts/profile-browser.js'"), 'the browser spec is profile-browser.js from HEAD')
  assert.ok(dxa.includes("step('profile-off')"), 'the disabled phase dispatches on its first argument, profile-off')
  assert.equal(dxa.includes("step('storefront', 'profile-off')"), false, 'the wrong two-argument call is gone')
  assert.ok(dxa.includes('globalThis.DXL = ') && dxa.includes("side:'after'") && dxa.includes("out:'/work/out'"), 'the DXL context is passed to the spec')
})
test('dx-a worker script: the profile-off case exists beside the existing ones', () => {
  for (const needle of ['profile-off)', 'supplier-api)', 'storefront)', 'supplier-db)']) assert.ok(dxa.includes(needle), needle)
})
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

// ACCOUNT-1 Addendum B3 (offline): the disabled phase is dispatched on its first argument. The worker script's own case is run with
// the exact arguments that dx-a passes, with launch, halt, ready and fact replaced by printers, so no docker or stack runs.
function workerScript() {
  const start = dxa.indexOf('const workerScript = String.raw`') + 'const workerScript = String.raw`'.length
  const body = dxa.slice(start, dxa.indexOf('\n`', start))
  const stubs = 'launch() { printf "LAUNCH %s\\n" "$*"; }\nhalt() { printf "HALT %s\\n" "$1"; }\nready() { printf "READY %s\\n" "$*"; }\nfact() { printf k; }\n'
  return body.replace('cd /workspace', 'cd /').replace('case "$1" in', stubs + 'case "$1" in')
}
function dispatch(args) {
  // Synthetic stand-in: the shop case reads it under set -u; the value is never printed or stored.
  return spawnSync('bash', ['-c', workerScript(), 'dxa', ...args], { env: { PATH: process.env.PATH, C6_BINDING_SECRET: 'synthetic-not-a-secret' }, encoding: 'utf8' })
}
const proofVars = ['MERQLOOM_C1_CART_TRANSFER_PROOF', 'MERQLOOM_C1_BINDING_SECRET', 'MERQLOOM_C1_BINDING_ISSUER', 'MERQLOOM_C1_BINDING_STORE', 'MERQLOOM_C1_BINDING_CHANNEL', 'MERQLOOM_SUPPLIER_APPLICATION_PROOF', 'MERQLOOM_BOOTSTRAP_PROFILE']
test('behaviour: the profile-off dispatch launches the storefront with no proof variable set', () => {
  // The arguments are the ones dx-a passes to its profile-off step, read from the source, so the test follows the real call.
  const call = /await step\(([^)]*'profile-off'[^)]*)\)/.exec(dxa)
  assert.ok(call, 'dx-a has a profile-off step call')
  const args = [...call[1].matchAll(/'([^']*)'/g)].map(match => match[1])
  const result = dispatch(args)
  assert.equal(result.status, 0, result.stderr)
  const launch = result.stdout.split('\n').find(line => line.startsWith('LAUNCH storefront'))
  assert.ok(launch, 'the storefront is launched: ' + result.stdout)
  for (const name of proofVars) assert.equal(launch.includes(name), false, `no proof variable: ${name}`)
  assert.ok(launch.includes('APP_BASE_URL=http://127.0.0.1:8000') && launch.includes('AUTH0_DOMAIN=buyer.example.test'), 'the disabled storefront is the synthetic one')
})
test('behaviour: the shop dispatch sets the proof variables, so the check above can tell the two apart', () => {
  const result = dispatch(['storefront', 'shop'])
  assert.equal(result.status, 0, result.stderr)
  assert.ok(result.stdout.includes('MERQLOOM_C1_CART_TRANSFER_PROOF=yes'), 'shop launches with the proof on')
})
