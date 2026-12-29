// Offline lifecycle checks. The fake docker keeps state (containers, staged source, hook, compiled output, committed images, removals),
// so the assertions check what would exist, in what order, and which env reached which container. Nothing runs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { admitted, mibOf, phaseOrder, preflightGaps, resultBlock, runLive } from './c1-edit-browser-live.mjs'
import { builtTag, dbName, faultHook, stageName } from './c1-edit-stage.mjs'

const token = 'admission-test-token'
const base = '1111111aaaaaaaa'
const candidate = '2222222bbbbbbbb'
const run = 'a1b2c3d4e5f60708'
const r8 = run.slice(0, 8)
const namespace = 'c1e-q'
const images = { deps: 'c1e-q:deps', browser: 'c1e-q:browser' }
const requiredSkus = ['MQ-DIRECT-TRAY', 'MQ-DIRECT-TRAY-WALNUT']
const binding = { issuer: 'https://buyer.example.test/', store: 'store_synthetic_1', channel: 'sc_synthetic_1' }
const SECRET = 'cc'.repeat(32)
const PASSWORD = 'pw-synthetic-16'
const body = 'async page => {\n  /* @wire */\n  return { steps: [{ title: "t", pass: true }], problems: [] }\n}'
const stageOf = sha => stageName(namespace, run, sha)
const stageBase = stageOf(base)
const stageCand = stageOf(candidate)
const tagCand = builtTag(run, candidate)
const tagBase = builtTag(run, base)
const backendName = `${namespace}-backend-${r8}`
const storefrontName = `${namespace}-storefront-${r8}`
const runnerName = `${namespace}-runner-${r8}`

// A fake docker with state. Options choose failures; everything else succeeds.
function world({ failBuild, failMigrate, rmAlways = new Set(), archive = Buffer.from('TAR'), order = [] } = {}) {
  const live = new Map() // name -> { image }
  const staged = new Set()
  const hooked = new Set()
  const outputs = new Set() // stage names with compiled output
  const images = new Map() // tag -> { hook, outputs }
  const committed = [] // every commit, in order; teardown removes images, so checks read this
  const calls = []
  const rmSeen = new Map()
  const ok = { status: 0, stdout: '', stderr: '', signal: null }
  const bad = status => ({ ...ok, status })
  const exec = async (argv, options = {}) => {
    calls.push({ argv, input: options.input })
    if (argv[0] !== 'docker') return bad(127)
    const [, cmd, ...rest] = argv
    const text = argv.join(' ')
    if (cmd === 'rm') order.push(`rm:${rest.at(-1)}`)
    else if (cmd === 'run' && rest.includes('--name')) order.push(`run:${rest[rest.indexOf('--name') + 1]}`)
    else order.push(cmd)
    if (cmd === 'run' && rest.includes('--detach')) {
      const name = rest[rest.indexOf('--name') + 1]
      const image = argv.find((arg, i) => i > 0 && /^(merqloom-c1e-built:|c1e-q:deps|postgres:|redis:)/.test(arg)) ?? ''
      live.set(name, { image })
      return ok
    }
    if (cmd === 'run' && rest.includes('--rm')) {
      const tag = argv.find(arg => arg.startsWith('merqloom-c1e-built:') || arg === images.deps || arg === images.browser || arg.startsWith('c1e-q:'))
      const script = argv.at(-1)
      if (script.includes('test -e')) return images.get(tag)?.hook ? ok : bad(1)
      if (script.includes('.medusa')) return images.get(tag)?.outputs ? ok : bad(1)
      return ok
    }
    if (cmd === 'cp') {
      const target = rest.at(-1)
      staged.add(target.split(':')[0])
      return ok
    }
    if (cmd === 'commit') {
      const [stage, tag] = rest
      images.set(tag, { hook: hooked.has(stage), outputs: outputs.has(stage) })
      committed.push({ tag, hook: hooked.has(stage), outputs: outputs.has(stage) })
      return ok
    }
    if (cmd === 'exec') {
      const flagged = rest.filter(arg => arg !== '-i' && arg !== '-w')
      const isStdin = rest.includes('-i')
      const nameIndex = rest.findIndex(arg => arg !== '-i' && arg !== '-w' && !arg.startsWith('/workspace') && arg !== '-e' && !arg.includes('='))
      const name = rest.find(arg => arg.startsWith(`${namespace}-`)) ?? flagged[0]
      const shell = argv.at(-1)
      if (isStdin && shell.includes(`cat > "/workspace/${faultHook}"`)) { hooked.add(name); return ok }
      if (isStdin && shell.includes('cat > /work/')) return ok
      if (text.includes('test -f /workspace/apps/backend/package.json')) return staged.has(name) ? ok : bad(1)
      if (text.includes('test -e "/workspace/')) return hooked.has(name) ? ok : bad(1)
      if (text.includes('medusa build')) { if (failBuild === 'backend') return bad(1); outputs.add(name); return ok }
      if (text.includes('next build')) { if (failBuild === 'storefront') return bad(1); outputs.add(name + ':next'); return ok }
      if (text.includes('test -d /workspace/apps/backend/.medusa/server')) {
        const container = live.get(name)
        if (container?.image?.startsWith('merqloom-c1e-built:')) return images.get(container.image)?.outputs ? ok : bad(1)
        return outputs.has(name) ? ok : bad(1)
      }
      if (text.includes('test -d /workspace/apps/storefront/.next')) return outputs.has(`${name}:next`) ? ok : bad(1)
      if (text.includes('db:migrate')) return failMigrate ? bad(1) : ok
      if (text.includes('run-code')) return { ...ok, stdout: '### Result\n' + JSON.stringify({ steps: [{ title: 'ok', pass: true }], problems: [] }) + '\n### Ran\n' }
      if (text.includes('pg_isready')) return ok
      if (text.includes('node -e')) return ok
      return ok
    }
    if (cmd === 'rm') {
      const name = rest.at(-1)
      const seen = rmSeen.get(name) ?? 0
      rmSeen.set(name, seen + 1)
      if (rmAlways.has(name)) return bad(1)
      live.delete(name)
      return ok
    }
    if (cmd === 'inspect') return { ...ok, stdout: 'false\n' }
    if (cmd === 'container' && rest[0] === 'inspect') return live.has(rest[1]) ? ok : bad(1)
    if (cmd === 'network' && rest[0] === 'inspect') return ok
    if (cmd === 'network' && rest[0] === 'create') { live.set(rest.at(-1), { image: 'network' }); return ok }
    if (cmd === 'network' && rest[0] === 'rm') { live.delete(rest[1]); return ok }
    if (cmd === 'image' && rest[0] === 'inspect') return images.has(rest[1]) ? ok : bad(1)
    if (cmd === 'rmi') { if (rmAlways.has(rest[0])) return bad(1); images.delete(rest[0]); return ok }
    if (cmd === 'ps') return { ...ok, stdout: '' }
    if (cmd === 'stats') return ok
    return ok
  }
  return { exec, calls, live, images, committed, staged, hooked, outputs, order, archive }
}

function deps(w, { fixtures, secrets, ...rest } = {}) {
  return {
    env: { [admissionEnv]: token },
    exec: w.exec,
    sleep: async () => {},
    lock: () => () => {},
    guard: async () => {},
    archive: async () => w.archive,
    bodyFor: async () => body,
    save: async () => {},
    copyOut: async () => {},
    secrets: secrets ?? (() => ({ password: PASSWORD, bindingSecret: SECRET })),
    stockRows: async () => [{ sku: 'MQ-DIRECT-TRAY', available: 12 }, { sku: 'MQ-DIRECT-TRAY-WALNUT', available: 6 }],
    ...(fixtures ? { fixtures } : {}),
    ...rest,
  }
}
const admissionEnv = 'MERQLOOM_C1_EDIT_ADMITTED'
const input = (d, extra = {}) => ({ namespace, run, base, candidate, admissionToken: token, images, requiredSkus, binding, deps: d, ...extra })

// A fake fixture driver: its calls join the same order list as docker, so ordering is checked across both.
function driver(order, { failStart = false, failStop = false } = {}) {
  const events = []
  const d = {
    events,
    sourceFiles: () => [{ path: faultHook, content: '// fault hook' }],
    backendEnv: () => ({ MERQLOOM_C1_EDIT_FIXTURES: 'yes' }),
    storefrontEnv: () => ({ MEDUSA_BACKEND_URL: 'http://backend:19100' }),
    fixture: () => ({ cart: 'cart_1', line: 'line_1' }),
    start: async ({ backend }) => {
      order.push('driver:start')
      events.push(`start:${backend}`)
      if (failStart) throw new Error('pg is not resolvable in this container')
      return { database: dbName, adapter: 'http://0.0.0.0:19100' }
    },
    beforePhase: async phase => { order.push(`driver:before:${phase}`); events.push(`before:${phase}`) },
    afterPhase: async phase => { events.push(`after:${phase}`) },
    stop: async () => { order.push('driver:stop'); events.push('stop'); return failStop ? { ok: false, errors: ['agent did not exit'] } : { ok: true, errors: [] } },
  }
  return d
}

const envPairs = argv => argv.flatMap((arg, i) => (arg === '-e' ? [argv[i + 1]] : []))
const pick = (pairs, prefixes) => pairs.filter(p => prefixes.some(prefix => p.startsWith(prefix))).sort()

test('admission: nothing runs without the token in the environment', async () => {
  const w = world()
  await assert.rejects(runLive(input(deps(w, { env: {} }))), /no supervised admission/)
  assert.equal(w.calls.length, 0)
})

test('bad namespace, run id, SHA, stock list or images are refused before anything runs', async () => {
  const w = world()
  await assert.rejects(runLive(input(deps(w), { namespace: 'bad' })), /namespace/)
  await assert.rejects(runLive(input(deps(w), { run: 'nothex' })), /16 hex/)
  await assert.rejects(runLive(input(deps(w), { base: 'zz' })), /commit SHA/)
  await assert.rejects(runLive(input(deps(w), { requiredSkus: [] })), /requiredSkus is required/)
  await assert.rejects(runLive(input(deps(w), { images: { deps: 'x' } })), /pinned images/)
  assert.equal(w.calls.length, 0)
})

test('the candidate source is staged and its hook written before the candidate build; base never gets the hook', async () => {
  const w = world()
  const d = driver(w.order)
  const report = await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  const writeIndex = w.calls.findIndex(call => call.argv.includes('-i') && call.argv.join(' ').includes(faultHook))
  const buildIndex = w.calls.findIndex(call => call.argv.join(' ').includes('medusa build') && call.argv.includes(stageCand))
  assert.ok(writeIndex >= 0 && buildIndex > writeIndex, 'hook written, then compiled')
  assert.equal(w.calls.filter(call => call.argv.includes('-i') && call.argv.includes(stageBase) && call.argv.join(' ').includes(faultHook)).length, 0, 'base never receives the hook')
  assert.ok(w.staged.has(stageBase) && w.staged.has(stageCand), 'both stages received the archive')
  assert.equal(report.candidates[0].ok, true, 'base presence check passed (no hook)')
  assert.equal(report.candidates[1].ok, true)
})

test('a candidate without its fixture driver is refused before any build', async () => {
  const w = world()
  const report = await runLive(input(deps(w)))
  assert.match(report.candidates[1].error, /needs the fixture driver/)
  assert.equal(w.calls.some(call => call.argv.join(' ').includes('medusa build') && call.argv.includes(stageCand)), false)
})

test('compiled output is verified in the worker, committed, and checked inside the committed image before the worker is removed', async () => {
  const w = world()
  const d = driver(w.order)
  await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  const commit = w.order.indexOf('commit')
  const removeStage = w.order.indexOf(`rm:${stageCand}`)
  assert.ok(commit >= 0 && removeStage > commit, 'the worker is removed only after the commit')
  const committedCand = w.committed.find(entry => entry.tag === tagCand)
  const committedBase = w.committed.find(entry => entry.tag === tagBase)
  assert.equal(committedCand.hook, true, 'the candidate image carries the hook')
  assert.equal(committedCand.outputs, true, 'the candidate image carries compiled output')
  assert.equal(committedBase.hook, false, 'the base image has no hook')
})

test('runtime backend, storefront and migration run from the committed image with the same proof env', async () => {
  const w = world()
  const d = driver(w.order)
  await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  // Container names repeat across base and candidate, so the candidate's call is the last match.
  const last = predicate => w.calls.filter(predicate).at(-1)
  const runner = last(call => call.argv.includes('--name') && call.argv.includes(runnerName))
  const backend = last(call => call.argv.includes('--name') && call.argv.includes(backendName) && call.argv.includes('--detach') && call.argv.join(' ').includes(tagCand))
  const storefront = last(call => call.argv.includes('--name') && call.argv.includes(storefrontName) && call.argv.join(' ').includes(tagCand))
  const migrate = last(call => call.argv.join(' ').includes('db:migrate') && call.argv.includes(runnerName))
  assert.ok(runner && backend && storefront && migrate)
  assert.ok(runner.argv.includes(tagCand), 'the migration runner is the committed image')
  const proofKeys = ['MERQLOOM_C1_BINDING_PROOF', 'MERQLOOM_C1_CART_TRANSFER_PROOF', 'MERQLOOM_C1_OWNER_EDIT_PROOF', 'MERQLOOM_C1_BINDING_DATABASE_URL=', 'MERQLOOM_C1_BINDING_SECRET=', 'MERQLOOM_C1_BINDING_STORE=', 'MERQLOOM_C1_BINDING_CHANNEL=', 'MERQLOOM_C1_BINDING_ISSUER=']
  const migrateEnv = pick(envPairs(migrate.argv), proofKeys)
  const backendEnv = pick(envPairs(backend.argv), proofKeys)
  const storefrontEnv = pick(envPairs(storefront.argv), proofKeys)
  assert.deepEqual(migrateEnv, backendEnv, 'migration and backend share the proof flags')
  assert.deepEqual(backendEnv, storefrontEnv, 'backend and storefront share the proof flags')
  assert.ok(migrateEnv.includes('MERQLOOM_C1_OWNER_EDIT_PROOF=yes'))
  assert.ok(envPairs(backend.argv).includes('MERQLOOM_C1_EDIT_FIXTURES=yes'), 'only the candidate backend gets the fixture flag')
})

test('base carries no C1 proof flag in migration or runtime', async () => {
  const w = world()
  await runLive(input(deps(w)))
  const baseEnv = w.calls.flatMap(call => call.argv.includes('--detach') && call.argv.join(' ').includes(tagBase) ? envPairs(call.argv) : [])
  const execEnv = w.calls.flatMap(call => call.argv.join(' ').includes('db:migrate') ? envPairs(call.argv) : [])
  for (const pair of [...baseEnv, ...execEnv]) assert.doesNotMatch(pair, /^MERQLOOM_C1_/, `base has no C1 flag: ${pair.split('=')[0]}`)
})

test('the git archive reaches docker cp on stdin as bytes', async () => {
  const w = world({ archive: Buffer.from([0, 1, 2, 255]) })
  await runLive(input(deps(w)))
  const copy = w.calls.find(call => call.argv.includes('cp') && call.argv.join(' ').includes(`${stageBase}:/workspace`))
  assert.deepEqual(copy.input, Buffer.from([0, 1, 2, 255]))
})

test('a failed backend build stops before any commit or runtime container', async () => {
  const w = world({ failBuild: 'backend' })
  const report = await runLive(input(deps(w)))
  assert.match(report.candidates[0].error, /backend-build exited 1/)
  assert.equal(w.order.includes('commit'), false)
  assert.equal(report.ok, false)
})

test('a failed storefront build stops before commit too', async () => {
  const w = world({ failBuild: 'storefront' })
  const report = await runLive(input(deps(w)))
  assert.match(report.candidates[0].error, /storefront-build exited 1/)
  assert.equal(w.order.includes('commit'), false)
})

test('a failed migration removes its runner and starts no runtime service', async () => {
  const w = world({ failMigrate: true })
  const report = await runLive(input(deps(w)))
  assert.match(report.candidates[0].error, /migrate-seed exited 1/)
  assert.equal(w.calls.some(call => call.argv.join(' ').includes(`--name ${backendName}`)), false)
  assert.equal(report.ok, false)
})

test('a removal that keeps failing stays in the ledger: the run is not clean, and the report says so', async () => {
  const w = world({ rmAlways: new Set([stageCand]) })
  const d = driver(w.order)
  const report = await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  assert.equal(report.cleanup.clean, false)
  assert.ok(report.cleanup.errors.some(error => error.includes(`container ${stageCand} kept in the ledger`)))
  assert.equal(report.ok, false)
})

test('candidate binding values missing: refused before any candidate container, base still runs', async () => {
  const w = world()
  const d = driver(w.order)
  const report = await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } }), { binding: { ...binding, store: '' } }))
  assert.match(report.candidates[1].error, /store and channel are required/)
  assert.equal(w.calls.some(call => call.argv.includes('--name') && call.argv.join(' ').includes(stageCand)), false)
  assert.equal(report.candidates[0].ok, true)
})

test('the fixture driver starts after the backend is healthy and before the storefront; hooks run per phase; stop runs before teardown', async () => {
  const w = world()
  const d = driver(w.order)
  const report = await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  const startIndex = w.order.indexOf('driver:start')
  const storefrontIndex = w.order.lastIndexOf(`run:${storefrontName}`)
  const backendIndex = w.order.lastIndexOf(`run:${backendName}`)
  assert.ok(backendIndex >= 0 && startIndex > backendIndex && storefrontIndex > startIndex)
  for (const phase of phaseOrder.filter(p => p !== 'before')) assert.ok(d.events.includes(`before:${phase}`), `hooked ${phase}`)
  assert.equal(d.events.includes('before:before'), false, 'the base-only phase is never hooked on the candidate')
  assert.ok(w.order.indexOf('driver:stop') > 0 && w.order.indexOf('driver:stop') < w.order.lastIndexOf(`rm:${backendName}`), 'stop before backend removal')
  assert.equal(report.candidates[1].fixtureStop.ok, true)
  assert.equal(report.ok, true)
})

test('a driver that fails to start is reported and still stopped; the run is not ok', async () => {
  const w = world()
  const d = driver(w.order, { failStart: true })
  const report = await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  assert.match(report.candidates[1].error, /fixture driver did not start: pg is not resolvable/)
  assert.ok(d.events.includes('stop'))
  assert.equal(report.ok, false)
})

test('a failed driver stop fails the candidate and is reported', async () => {
  const w = world()
  const d = driver(w.order, { failStop: true })
  const report = await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  assert.deepEqual(report.candidates[1].fixtureStop.errors, ['agent did not exit'])
  assert.equal(report.ok, false)
})

test('the report carries the preflight gaps and never the secret values', async () => {
  const w = world()
  const d = driver(w.order)
  const report = await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  assert.ok(report.preflight.length >= 5)
  assert.equal(report.preflight, preflightGaps)
  const text = JSON.stringify(report)
  assert.equal(text.includes(SECRET), false, 'the binding secret is not in the report')
  assert.equal(text.includes(PASSWORD), false, 'the database password is not in the report')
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

test('the candidate tags and stage names are per run and per commit, and the database is the fresh one', () => {
  assert.notEqual(tagBase, tagCand)
  assert.equal(dbName, 'c1_buyer_binding_fresh')
  assert.equal(admitted({ [admissionEnv]: 'x' }, 'y'), false)
})
