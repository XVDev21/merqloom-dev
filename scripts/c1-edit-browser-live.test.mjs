// Offline lifecycle checks with fake subprocesses. Nothing runs: deps.exec answers every argv from a script, so ordering,
// partial failures, OOM, cleanup and the admission refusal are exercised without docker, a lock file or a browser.
import assert from 'node:assert/strict'
import test from 'node:test'
import { admitted, mibOf, phaseOrder, resultBlock, runLive } from './c1-edit-browser-live.mjs'

const token = 'admission-test-token'
const body = 'async page => {\n  /* @wire */\n  return { steps: [{ title: "t", pass: true }], problems: [] }\n}'
const images = { deps: 'c1e-q:deps', browser: 'c1e-q:browser' }
const run = 'a1b2c3d4e5f60708'

function fake({ fail = {}, badPhase, oomName, cleanupFails = false, guardThrows = false, stockRows = [{ sku: 'MQ-DIRECT-TRAY', available: 12 }, { sku: 'MQ-DIRECT-TRAY-WALNUT', available: 6 }], env = { MERQLOOM_C1_EDIT_ADMITTED: token } } = {}) {
  const calls = []
  const locks = { taken: [], released: 0 }
  const exec = async (argv, options = {}) => {
    calls.push({ argv, input: options.input })
    const text = argv.join(' ')
    for (const [pattern, status] of Object.entries(fail)) if (text.includes(pattern)) return { status, stdout: '', stderr: 'secret-looking output', signal: null }
    if (argv[1] === 'stats') return { status: 0, stdout: 'x 512.0MiB / 3GiB\n', stderr: '', signal: null }
    if (argv[1] === 'inspect' && argv.at(-1) === oomName) return { status: 0, stdout: 'true\n', stderr: '', signal: null }
    if (argv[1] === 'inspect') return { status: 0, stdout: 'false\n', stderr: '', signal: null }
    if (argv[1] === 'ps') return { status: 0, stdout: '', stderr: '', signal: null }
    if (text.includes('run-code')) {
      if (badPhase && text.includes(`phase-${badPhase}.js`)) return { status: 0, stdout: 'no block here\n', stderr: '', signal: null }
      return { status: 0, stdout: '### Result\n' + JSON.stringify({ steps: [{ title: 'ok', pass: true }], problems: [] }, null, 2) + '\n### Ran\n', stderr: '', signal: null }
    }
    if (cleanupFails && argv[1] === 'rm') return { status: 1, stdout: '', stderr: '', signal: null }
    return { status: 0, stdout: '', stderr: '', signal: null }
  }
  const deps = {
    env, exec,
    sleep: async () => {},
    lock: namespace => { locks.taken.push(namespace); return () => { locks.released += 1 } },
    guard: async () => { if (guardThrows) throw new Error('guard boom') },
    bodyFor: async () => body,
    save: async () => {},
    secrets: () => ({ password: 'pw-not-printed' }),
    stockRows: async () => stockRows,
  }
  return { deps, calls, locks }
}

const input = (deps, extra = {}) => ({ namespace: 'c1e-q', run, base: '1234567', candidate: 'abcdef1', admissionToken: token, images, deps, requiredSkus: ['MQ-DIRECT-TRAY', 'MQ-DIRECT-TRAY-WALNUT'], ...extra })
const indexOf = (calls, text) => calls.findIndex(call => call.argv.join(' ').includes(text))

test('the admission token must match the environment; without it, nothing runs', async () => {
  const f = fake({ env: {} })
  await assert.rejects(runLive(input(f.deps)), /no supervised admission/)
  assert.equal(f.calls.length, 0)
  assert.equal(admitted({ MERQLOOM_C1_EDIT_ADMITTED: 'x' }, 'y'), false)
})

test('an empty stock list is refused rather than passing the check trivially', async () => {
  const f = fake()
  await assert.rejects(runLive(input(f.deps, { requiredSkus: [] })), /requiredSkus is required/)
  assert.equal(f.calls.length, 0)
})

test('a bad namespace, run id or SHA is refused before anything runs', async () => {
  const f = fake()
  await assert.rejects(runLive(input(f.deps, { namespace: 'bad' })), /namespace/)
  await assert.rejects(runLive(input(f.deps, { run: 'nothex' })), /16 hex/)
  await assert.rejects(runLive(input(f.deps, { base: 'zz' })), /commit SHA/)
  assert.equal(f.calls.length, 0)
})

test('a clean run: builds, then migrate-seed, then runtime, base then candidate; cleanup and lock release', async () => {
  const f = fake()
  const report = await runLive(input(f.deps))
  assert.equal(report.ok, true)
  assert.equal(report.candidates.length, 2)
  assert.deepEqual(Object.keys(report.candidates[0].phases), ['before'], 'before runs on base only')
  assert.deepEqual(Object.keys(report.candidates[1].phases), phaseOrder.filter(phase => phase !== 'before'))
  assert.ok(indexOf(f.calls, 'medusa build') < indexOf(f.calls, 'db:migrate'))
  assert.ok(indexOf(f.calls, 'db:migrate') < indexOf(f.calls, 'cli.js start'))
  assert.equal(report.cleanup.clean, true)
  assert.deepEqual(f.locks.taken, ['c1e-q'])
  assert.equal(f.locks.released, 1)
})

test('a failed build stops the candidate before any network or runtime container starts', async () => {
  const f = fake({ fail: { 'medusa build': 1 } })
  const report = await runLive(input(f.deps))
  assert.equal(report.ok, false)
  assert.match(report.candidates[0].error, /backend-build exited 1/)
  assert.equal(indexOf(f.calls, 'network create'), -1)
  assert.equal(indexOf(f.calls, 'cli.js start'), -1)
  assert.equal(f.locks.released, 1)
})

test('a failed migrate-seed removes its runner and starts no runtime service', async () => {
  const f = fake({ fail: { 'db:migrate': 1 } })
  const report = await runLive(input(f.deps))
  assert.match(report.candidates[0].error, /migrate-seed exited 1/)
  assert.ok(f.calls.some(call => call.argv.join(' ').includes('rm -f -v c1e-q-runner-')))
  assert.equal(indexOf(f.calls, 'cli.js start'), -1)
  assert.equal(report.ok, false)
})

test('a phase that returns no result is recorded as failed, and the later phases still run', async () => {
  const f = fake({ badPhase: 'pending' })
  const report = await runLive(input(f.deps))
  const phases = report.candidates[1].phases
  assert.equal(phases.pending.ok, false)
  assert.match(phases.pending.error, /no result block/)
  assert.ok(phases['unknown-resolved'], 'a later phase still ran')
  assert.equal(phases['unknown-resolved'].ok, true)
  assert.equal(report.ok, false)
})

test('an OOM-killed service fails the run and is named in the report', async () => {
  const f = fake({ oomName: 'c1e-q-browser-a1b2c3d4' })
  const report = await runLive(input(f.deps))
  assert.deepEqual(report.candidates[0].oom, ['c1e-q-browser-a1b2c3d4'])
  assert.equal(report.ok, false)
})

test('a failed cleanup is reported and fails the run, not hidden', async () => {
  const f = fake({ cleanupFails: true })
  const report = await runLive(input(f.deps))
  assert.equal(report.cleanup.clean, false)
  assert.equal(report.ok, false)
})

test('an exception mid-run is reported, teardown still runs, and the lock is released', async () => {
  const f = fake({ guardThrows: true })
  const report = await runLive(input(f.deps))
  assert.equal(report.error, 'guard boom')
  assert.ok(report.cleanup, 'teardown ran')
  assert.equal(report.ok, false)
  assert.equal(f.locks.released, 1)
})

test('short stock stops the candidate before any phase runs', async () => {
  const f = fake({ stockRows: [{ sku: 'MQ-DIRECT-TRAY', available: 2 }, { sku: 'MQ-DIRECT-TRAY-WALNUT', available: 6 }] })
  const report = await runLive(input(f.deps))
  assert.match(report.candidates[0].error, /stock: .*needs at least 5/)
  assert.equal(indexOf(f.calls, 'run-code'), -1)
  assert.equal(report.ok, false)
})

test('the result block must parse, error blocks are refused, and memory figures are read only in known units', () => {
  assert.throws(() => resultBlock('plain text only\n'), /no result block/)
  assert.throws(() => resultBlock('### Error\nboom\n'), /error block/)
  assert.throws(() => resultBlock('### Result\nnot json\n'), /JSON/)
  assert.deepEqual(resultBlock('noise\n### Result\n{\n  "steps": [],\n  "problems": []\n}\n### Done\n'), { steps: [], problems: [] })
  assert.equal(mibOf('512.0MiB'), 512)
  assert.equal(mibOf('1GiB'), 1024)
  assert.throws(() => mibOf('lots'), /unreadable/)
})

// Fixture driver wiring (S's interface). A fake driver records its own calls; base never receives it.
function driver({ startOk = true, stopOk = true, throwOn } = {}) {
  const events = []
  return {
    events,
    backendEnv: () => ({ MERQLOOM_C1_EDIT_FIXTURES: 'yes' }),
    storefrontEnv: () => ({ MEDUSA_BACKEND_URL: 'http://backend:19100' }),
    fixture: () => ({ cart: 'cart_1', line: 'line_1' }),
    start: async ({ backend }) => {
      events.push(`start:${backend}`)
      if (!startOk) throw new Error('pg is not resolvable in this container')
      return { database: 'c1_buyer_binding_fresh', adapter: 'http://0.0.0.0:19100' }
    },
    beforePhase: async phase => { events.push(`before:${phase}`); if (throwOn === phase) throw new Error(`hook ${phase} failed`) },
    afterPhase: async phase => { events.push(`after:${phase}`) },
    stop: async () => { events.push('stop'); return stopOk ? { ok: true, errors: [] } : { ok: false, errors: ['agent did not exit'] } },
  }
}

test('the driver env reaches the candidate backend only, and the storefront takes the adapter URL', async () => {
  const f = fake()
  const d = driver()
  f.deps.fixtures = () => d
  const report = await runLive(input(f.deps))
  const backendStarts = f.calls.filter(call => call.argv.join(' ').includes('--name c1e-q-backend-'))
  assert.equal(backendStarts.length, 2)
  assert.equal(backendStarts[0].argv.includes('MERQLOOM_C1_EDIT_FIXTURES=yes'), false, 'base backend has no fixture env')
  assert.equal(backendStarts[1].argv.includes('MERQLOOM_C1_EDIT_FIXTURES=yes'), true, 'candidate backend has the fixture env')
  const storefront = f.calls.filter(call => call.argv.join(' ').includes('--name c1e-q-storefront-')).at(-1)
  assert.equal(storefront.argv.includes('MEDUSA_BACKEND_URL=http://backend:19100'), true)
  assert.equal(report.ok, true)
})

test('order: backend healthy, driver start, then storefront; hooks follow the phases and stop runs before removal', async () => {
  const f = fake()
  const d = driver()
  f.deps.fixtures = () => d
  const report = await runLive(input(f.deps))
  const backend = f.calls.map((call, index) => ({ call, index })).filter(({ call }) => call.argv.join(' ').includes('--name c1e-q-backend-')).at(-1).index
  const storefront = f.calls.map((call, index) => ({ call, index })).filter(({ call }) => call.argv.join(' ').includes('--name c1e-q-storefront-')).at(-1).index
  assert.ok(backend >= 0 && storefront > backend)
  const events = d.events
  assert.equal(events[0], 'start:c1e-q-backend-' + run.slice(0, 8))
  assert.equal(events.at(-1), 'stop')
  assert.ok(!events.some(event => event.includes('before:before')), 'the base-only phase is never hooked on the candidate')
  for (const phase of phaseOrder.filter(phase => phase !== 'before')) assert.ok(events.includes(`before:${phase}`), `hooked ${phase}`)
  assert.equal(report.candidates[1].fixtureStop.ok, true)
  assert.equal(report.ok, true)
})

test('a hook that throws is recorded on its phase and the run is not ok', async () => {
  const f = fake()
  const d = driver({ throwOn: 'pending' })
  f.deps.fixtures = () => d
  const report = await runLive(input(f.deps))
  assert.equal(report.candidates[1].phases.pending.ok, false)
  assert.match(report.candidates[1].phases.pending.error, /hook pending failed/)
  assert.equal(report.ok, false)
})

test('a driver that fails to start is still stopped, and the run is not ok', async () => {
  const f = fake()
  const d = driver({ startOk: false })
  f.deps.fixtures = () => d
  const report = await runLive(input(f.deps))
  assert.match(report.candidates[1].error, /fixture driver did not start: pg is not resolvable/)
  assert.equal(d.events.at(-1), 'stop')
  assert.equal(report.ok, false)
})

test('a failed driver stop fails the run and is reported, not hidden', async () => {
  const f = fake()
  const d = driver({ stopOk: false })
  f.deps.fixtures = () => d
  const report = await runLive(input(f.deps))
  assert.deepEqual(report.candidates[1].fixtureStop.errors, ['agent did not exit'])
  assert.equal(report.ok, false)
})

test('the driver exec goes to docker with the word docker added once, and its input reaches stdin', async () => {
  const f = fake()
  f.deps.fixtures = exec => {
    exec(['exec', '-i', 'c1e-q-backend-a1b2c3d4', 'sh', '-c', 'cat > /tmp/x'], { input: 'payload', allowFailure: true, timeout: 30000 })
    return driver()
  }
  await runLive(input(f.deps))
  const copy = f.calls.find(call => call.argv.join(' ') === 'docker exec -i c1e-q-backend-a1b2c3d4 sh -c cat > /tmp/x')
  assert.ok(copy, 'the copy call reached docker exactly once with the docker word')
  assert.equal(copy.input, 'payload')
})
