// Offline lifecycle checks. The fake docker and git keep state (containers, staged source, hook, compiled output, committed images,
// the issuer, removals), so the assertions check what would exist, in what order, and which env reached which container. Nothing runs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { admitted, checkPins, mibOf, phaseOrder, preflightGaps, resultBlock, runLive } from './c1-edit-browser-live.mjs'
import { builtTag, dbName, faultHook, issuerClientId, stageName } from './c1-edit-stage.mjs'
import { execFileSync } from 'node:child_process'
import { approved } from './c1-edit-supervised.mjs'

const token = 'admission-test-token'
const base = '1111111aaaaaaaa'
const candidate = '2222222bbbbbbbb'
const run = 'a1b2c3d4e5f60708'
const r8 = run.slice(0, 8)
const namespace = 'c1e-q'
const images = { deps: 'c1e-q:deps', browser: 'c1e-q:browser' }
const requiredSkus = ['MQ-DIRECT-TRAY', 'MQ-DIRECT-TRAY-WALNUT']
const expectedPins = { base, candidate }
const SECRET = 'cc'.repeat(32)
const JWT = 'dd'.repeat(32)
const COOKIE = 'ee'.repeat(32)
const PASSWORD = 'pw-synthetic-16'
const AUTH = 'ff'.repeat(32)
const AUTH_CLIENT = 'gc-synthetic-client-secret'
const body = 'async page => {\n  /* @wire */\n  return { steps: [{ title: "t", pass: true }], problems: [] }\n}'
const stageBase = stageName(namespace, run, base)
const stageCand = stageName(namespace, run, candidate)
const tagCand = builtTag(run, candidate)
const tagBase = builtTag(run, base)
const backendName = `${namespace}-backend-${r8}`
const storefrontName = `${namespace}-storefront-${r8}`
const runnerName = `${namespace}-runner-${r8}`
const issuerName = `${namespace}-issuer-${r8}`
const admissionEnv = 'MERQLOOM_C1_EDIT_ADMITTED'

// A fake docker and git with state. Options choose failures; everything else succeeds.
function world({ failBuild, failMigrate, rmAlways = new Set(), archive = Buffer.from('TAR'), missingPins = new Set(), issuerDown = false, issuerDownFromCheck = 0, failCert = false, order = [], migrateOut = {} } = {}) {
  let issuerChecks = 0
  const live = new Map()
  const staged = new Set()
  const hooked = new Set()
  const outputs = new Set()
  const images = new Map()
  const committed = []
  const calls = []
  const ok = { status: 0, stdout: '', stderr: '', signal: null }
  const bad = status => ({ ...ok, status })
  const exec = async (argv, options = {}) => {
    calls.push({ argv, input: options.input })
    if (argv[0] === 'git') {
      if (argv[1] === 'cat-file' && argv[2] === '-t') return { ...ok, stdout: 'commit\n' }
      if (argv[1] === 'cat-file' && argv[2] === '-e') return missingPins.has(argv[3]) ? bad(1) : ok
      return bad(127)
    }
    if (argv[0] === 'openssl') return failCert ? bad(1) : ok
    if (argv[0] !== 'docker') return bad(127)
    const [, cmd, ...rest] = argv
    const text = argv.join(' ')
    if (cmd === 'rm') order.push(`rm:${rest.at(-1)}`)
    else if (cmd === 'run' && rest.includes('--name')) order.push(`run:${rest[rest.indexOf('--name') + 1]}`)
    else order.push(cmd)
    if (cmd === 'run' && rest.includes('--detach')) {
      const name = rest[rest.indexOf('--name') + 1]
      const image = argv.find(arg => /^(merqloom-c1e-built:|c1e-q:deps|postgres:|redis:)/.test(arg)) ?? ''
      live.set(name, { image })
      return ok
    }
    if (cmd === 'run' && rest.includes('--rm')) {
      const tag = argv.find(arg => arg.startsWith('merqloom-c1e-built:') || arg === images.deps || arg.startsWith('c1e-q:'))
      const script = argv.at(-1)
      if (script.includes('test -e')) return images.get(tag)?.hook ? ok : bad(1)
      if (script.includes('.medusa')) return images.get(tag)?.outputs ? ok : bad(1)
      return ok
    }
    if (cmd === 'cp') { staged.add(rest.at(-1).split(':')[0]); return ok }
    if (cmd === 'commit') {
      const [stage, tag] = rest
      const entry = { tag, hook: hooked.has(stage), outputs: outputs.has(stage) }
      images.set(tag, entry)
      committed.push(entry)
      return ok
    }
    if (cmd === 'exec') {
      const isStdin = rest.includes('-i')
      const name = rest.find(arg => arg.startsWith(`${namespace}-`))
      const shell = argv.at(-1)
      if (isStdin && shell.includes(`cat > "/workspace/${faultHook}"`)) { hooked.add(name); return ok }
      if (isStdin && shell.includes('cat > /work/')) return ok
      if (text.includes('test -f /workspace/apps/backend/package.json')) return staged.has(name) ? ok : bad(1)
      if (text.includes('test -e "/workspace/')) return hooked.has(name) ? ok : bad(1)
      if (text.includes('medusa build')) { if (failBuild === 'backend') return bad(1); outputs.add(name); return ok }
      if (text.includes('next build')) { if (failBuild === 'storefront') return bad(1); outputs.add(`${name}:next`); return ok }
      if (text.includes('test -d /workspace/apps/backend/.medusa/server')) {
        const container = live.get(name)
        if (container?.image?.startsWith('merqloom-c1e-built:')) return images.get(container.image)?.outputs ? ok : bad(1)
        return outputs.has(name) ? ok : bad(1)
      }
      if (text.includes('test -d /workspace/apps/storefront/.next')) return outputs.has(`${name}:next`) ? ok : bad(1)
      if (text.includes('db:migrate')) return { ...(failMigrate ? bad(1) : ok), stdout: migrateOut.stdout ?? '', stderr: migrateOut.stderr ?? '' }
      if (text.includes('node -e') && text.includes('buyer.example.test') && (issuerDown || (issuerDownFromCheck && ++issuerChecks >= issuerDownFromCheck))) return bad(1)
      if (text.includes('run-code')) return { ...ok, stdout: '### Result\n' + JSON.stringify({ steps: [{ title: 'ok', pass: true }], problems: [] }) + '\n### Ran\n' }
      return ok
    }
    if (cmd === 'rm') {
      const name = rest.at(-1)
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
    return ok
  }
  return { exec, calls, live, images, committed, staged, hooked, outputs, order, archive }
}

function deps(w, { fixtures, storeIds = ['store_synthetic_1'], channelIds = ['sc_synthetic_1'], stock, cleanScratch, scratch = '/tmp/c1e-issuer-test', browserImage, guard, ...rest } = {}) {
  const removed = []
  return {
    removed,
    env: { [admissionEnv]: token },
    exec: w.exec,
    repoRoot: '/repo',
    sleep: async () => {},
    lock: () => () => {},
    guard: guard ?? (async () => ({ samples: 2 })),
    archive: async () => w.archive,
    bodyFor: async () => body,
    save: async () => {},
    copyOut: async () => {},
    scratchDir: () => scratch,
    cleanScratch: cleanScratch ?? (dir => removed.push(dir)),
    secrets: () => ({ password: PASSWORD, bindingSecret: SECRET, bootJwt: JWT, bootCookie: COOKIE, authSecret: AUTH, authClientId: issuerClientId, authClientSecret: AUTH_CLIENT }),
    storeRows: async () => storeIds,
    channelRows: async () => channelIds,
    publishableRows: async () => ['pk_synthetic_1'],
    stockRows: stock ?? (async () => [{ sku: 'MQ-DIRECT-TRAY', available: 12 }, { sku: 'MQ-DIRECT-TRAY-WALNUT', available: 6 }]),
    ...(fixtures ? { fixtures } : {}),
    ...(browserImage ? { browserImage } : {}),
    ...rest,
  }
}
// The approved admission. The runtime stage is exactly 3200 MiB with the trimmed caps, so every lifecycle test runs at it.
const APPROVED_CAP = 3200
const input = (d, extra = {}) => ({ namespace, run, base, candidate, admissionToken: token, images, requiredSkus, expectedPins, deps: d, admissionMiB: APPROVED_CAP, ...extra })

// A fake fixture driver: its calls join the docker order list, so ordering is checked across both.
function driver(order, { failStart = false, failStop = false } = {}) {
  const events = []
  return {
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
}

const envPairs = argv => argv.flatMap((arg, i) => (arg === '-e' ? [argv[i + 1]] : []))
const lastCall = (w, predicate) => w.calls.filter(predicate).at(-1)

test('admission: nothing runs without the token in the environment', async () => {
  const w = world()
  await assert.rejects(runLive(input(deps(w, { env: {} }))), /no supervised admission/)
  assert.equal(w.calls.length, 0)
})

test('bad namespace, run id, SHA, stock list, pins or missing images are refused before anything runs', async () => {
  const w = world()
  await assert.rejects(runLive(input(deps(w), { namespace: 'bad' })), /namespace/)
  await assert.rejects(runLive(input(deps(w), { run: 'nothex' })), /16 hex/)
  await assert.rejects(runLive(input(deps(w), { base: 'zz', expectedPins: { base: 'zz', candidate } })), /commit SHA/)
  await assert.rejects(runLive(input(deps(w), { requiredSkus: [] })), /requiredSkus is required/)
  await assert.rejects(runLive(input(deps(w), { expectedPins: { base, candidate: '3333333ccccccc' } })), /not the expected pins/)
  assert.equal(w.calls.some(call => call.argv[0] === 'docker'), false, 'no docker call before the checks pass')
})

test('pins: a candidate without the browser body is refused before any container exists', async () => {
  const w = world({ missingPins: new Set([`${candidate}:scripts/c1-edit-browser.js`]) })
  await assert.rejects(runLive(input(deps(w))), /pin check failed: candidate carries the browser body/)
  assert.equal(w.calls.some(call => call.argv[0] === 'docker'), false)
})

test('checkPins passes when every commit is a commit and the candidate carries what it must', async () => {
  const w = world()
  assert.equal(await checkPins({ base, candidate, expectedPins, exec: w.exec, repoRoot: '/repo' }), true)
})

test('the candidate source is staged and its hook written before the candidate build; base never gets the hook', async () => {
  const w = world()
  const d = driver(w.order)
  const report = await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  const writeIndex = w.calls.findIndex(call => call.argv.includes('-i') && call.argv.join(' ').includes(faultHook))
  const buildIndex = w.calls.findIndex(call => call.argv.join(' ').includes('medusa build') && call.argv.includes(stageCand))
  assert.ok(writeIndex >= 0 && buildIndex > writeIndex, 'hook written, then compiled')
  assert.equal(w.calls.filter(call => call.argv.includes('-i') && call.argv.includes(stageBase) && call.argv.join(' ').includes(faultHook)).length, 0, 'base never receives the hook')
  assert.equal(report.candidates[0].ok, true)
  assert.equal(report.candidates[1].ok, true)
  assert.equal(report.ok, true)
})

test('a candidate without its fixture driver is refused before any build', async () => {
  const w = world()
  const report = await runLive(input(deps(w)))
  assert.match(report.candidates[1].error, /needs the fixture driver/)
  assert.equal(w.calls.some(call => call.argv.join(' ').includes('medusa build') && call.argv.includes(stageCand)), false)
})

test('the migration gets the proof inputs only; the runtime adds the seeded binding, the secret, the issuer and the CA', async () => {
  const w = world()
  const d = driver(w.order)
  await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  const migrate = lastCall(w, call => call.argv.join(' ').includes('db:migrate'))
  const migrateEnv = envPairs(migrate.argv)
  assert.ok(migrateEnv.includes('MERQLOOM_C1_OWNER_EDIT_PROOF=yes'))
  assert.equal(migrateEnv.some(pair => pair.startsWith('MERQLOOM_C1_BINDING_STORE=')), false, 'the store is not known before the seed')
  assert.equal(migrateEnv.some(pair => pair.startsWith('MERQLOOM_C1_BINDING_SECRET=')), false, 'the secret is runtime only')
  const backend = lastCall(w, call => call.argv.includes('--name') && call.argv.includes(backendName) && call.argv.join(' ').includes(tagCand))
  const backendEnv = envPairs(backend.argv)
  assert.ok(backendEnv.includes('MERQLOOM_C1_BINDING_STORE=store_synthetic_1'))
  assert.ok(backendEnv.includes('MERQLOOM_C1_BINDING_CHANNEL=sc_synthetic_1'))
  assert.ok(backendEnv.includes(`MERQLOOM_C1_BINDING_SECRET=${SECRET}`))
  assert.ok(backendEnv.includes('MERQLOOM_C1_BINDING_ISSUER=https://buyer.example.test/'))
  assert.ok(backendEnv.includes('NODE_EXTRA_CA_CERTS=/ca/issuer.pem'))
  for (const pair of migrateEnv.filter(pair => pair.startsWith('MERQLOOM_C1_'))) assert.ok(backendEnv.includes(pair), `migration flag agrees with runtime: ${pair.split('=')[0]}`)
})

test('the migration and the runtime run from the committed candidate image; the binding secret is never in the migration', async () => {
  const w = world()
  const d = driver(w.order)
  await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  const runner = lastCall(w, call => call.argv.includes('--name') && call.argv.includes(runnerName))
  assert.ok(runner.argv.includes(tagCand))
  const storefront = lastCall(w, call => call.argv.includes('--name') && call.argv.includes(storefrontName))
  assert.ok(storefront.argv.includes(tagCand))
  assert.ok(envPairs(storefront.argv).includes(`MERQLOOM_C1_BINDING_SECRET=${SECRET}`))
})

test('base has the binding and transfer proofs and the seeded binding (so savedCart can adopt), the owner edit off, no edit fixtures', async () => {
  const w = world()
  const d = driver(w.order)
  await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  const baseEnv = w.calls.flatMap(call => call.argv.includes('--detach') && call.argv.join(' ').includes(tagBase) ? envPairs(call.argv) : [])
  // Base runs first, so its migration is the first db:migrate exec (exec calls do not carry the image tag).
  const execEnv = envPairs(w.calls.find(call => call.argv.join(' ').includes('db:migrate')).argv)
  for (const pair of [...baseEnv, ...execEnv]) assert.notEqual(pair, 'MERQLOOM_C1_OWNER_EDIT_PROOF=yes', 'base never turns the owner edit on')
  assert.ok(execEnv.includes('MERQLOOM_C1_BINDING_PROOF=yes') && execEnv.includes('MERQLOOM_C1_CART_TRANSFER_PROOF=yes'))
  assert.ok(baseEnv.includes('MERQLOOM_C1_BINDING_STORE=store_synthetic_1'), 'base adopts against the seeded store')
  assert.ok(baseEnv.some(pair => pair.startsWith('MERQLOOM_C1_BINDING_SECRET=')))
  assert.ok(baseEnv.includes('NODE_EXTRA_CA_CERTS=/ca/issuer.pem'))
  assert.ok(baseEnv.includes(`JWT_SECRET=${JWT}`))
  assert.equal(baseEnv.some(pair => pair.startsWith('MERQLOOM_C1_EDIT_FIXTURES')), false, 'no edit fixtures on base')
  assert.equal(w.calls.some(call => call.argv.join(' ').includes(`--name ${storefrontName}`) && call.argv.includes(tagBase) && envPairs(call.argv).includes('MERQLOOM_C1_EDIT_FIXTURES=yes')), false)
})

test('the seed-derived binding: two live stores refuse the candidate before any runtime container starts', async () => {
  const w = world()
  const d = driver(w.order)
  const report = await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d }, storeRows: (() => { let n = 0; return async () => (++n === 1 ? ['store_synthetic_1'] : ['store_a', 'store_b']) })() })))
  assert.match(report.candidates[1].error, /binding: expected one live store, found 2/)
  assert.equal(w.calls.some(call => call.argv.includes('--name') && call.argv.includes(backendName) && call.argv.join(' ').includes(tagCand)), false)
  assert.equal(report.ok, false)
})

test('live stock short of the requested SKUs stops the candidate before the backend or browser start', async () => {
  const w = world()
  const d = driver(w.order)
  const report = await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d }, stock: (() => { let n = 0; return async () => (++n === 1 ? [{ sku: 'MQ-DIRECT-TRAY', available: 12 }, { sku: 'MQ-DIRECT-TRAY-WALNUT', available: 6 }] : [{ sku: 'MQ-DIRECT-TRAY', available: 2 }, { sku: 'MQ-DIRECT-TRAY-WALNUT', available: 6 }]) })() })))
  assert.match(report.candidates[1].error, /stock: .*needs at least 5/)
  assert.equal(w.calls.some(call => call.argv.includes('--name') && call.argv.join(' ').includes(`${namespace}-browser-`) && call.argv.join(' ').includes(tagCand)), false)
  assert.equal(report.ok, false)
})

test('the synthetic issuer runs as buyer.example.test from the candidate image, with its key and certificate mounted read-only', async () => {
  const w = world()
  const d = driver(w.order)
  await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d }, scratch: '/tmp/c1e-issuer-x' })))
  const issuer = lastCall(w, call => call.argv.includes('--name') && call.argv.includes(issuerName))
  assert.ok(issuer.argv.includes('buyer.example.test') && issuer.argv.includes('--network-alias'))
  assert.ok(issuer.argv.includes('/tmp/c1e-issuer-x/issuer:/issuer:ro'), 'the key directory goes to the issuer only')
  assert.ok(issuer.argv.includes('/tmp/c1e-issuer-x/ca:/ca:ro'))
  assert.ok(issuer.argv.join(' ').includes('scripts/c1-buyer-ownership.test.mjs issuer /issuer/issuer.key /ca/issuer.pem'))
  assert.equal(issuer.argv.includes('-p') || issuer.argv.includes('--publish'), false)
})

test('the synthetic certificate is made on the host; if it fails, nothing else runs and the scratch is removed', async () => {
  const w = world({ failCert: true })
  const removed = []
  const report = await runLive(input(deps(w, { cleanScratch: dir => removed.push(dir), scratch: '/tmp/c1e-issuer-y' })))
  assert.match(report.error, /synthetic certificate exited 1/)
  assert.equal(w.calls.some(call => call.argv[0] === 'docker' && call.argv.includes('--detach')), false, 'no container is created')
  assert.deepEqual(removed, ['/tmp/c1e-issuer-y'])
})

test('the issuer unreachable from the backend fails the candidate; the driver is never started', async () => {
  const w = world({ issuerDownFromCheck: 2 })
  const d = driver(w.order)
  const report = await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  assert.match(report.candidates[1].error, /synthetic issuer is not reachable from the backend/)
  assert.equal(w.order.includes('driver:start'), false)
  assert.equal(report.ok, false)
})

test('the browser image comes from the caller helper; the report records its id and the Chromium version', async () => {
  const w = world()
  const d = driver(w.order)
  const report = await runLive(input(deps(w, {
    fixtures: exec => { d.exec = exec; return d },
    browserImage: async ({ depsImage, labels }) => { assert.equal(depsImage, 'c1e-q:deps'); assert.ok(labels.length > 0); return { id: 'sha256:' + 'a'.repeat(64), chromium: '126.0.6478.61', playwrightCli: '0.1.24' } },
  })))
  assert.deepEqual(report.browserImage, { id: 'sha256:' + 'a'.repeat(64), chromium: '126.0.6478.61', playwrightCli: '0.1.24' })
  const browser = lastCall(w, call => call.argv.includes('--name') && call.argv.includes(`${namespace}-browser-${r8}`))
  assert.ok(browser.argv.includes('sha256:' + 'a'.repeat(64)))
})

test('no browser image at all is refused before any container', async () => {
  const w = world()
  const report = await runLive(input(deps(w), { images: { deps: images.deps } }))
  assert.match(report.error, /browser image is required/)
  assert.equal(w.calls.some(call => call.argv[0] === 'docker' && call.argv.includes('--detach')), false, 'no container is created')
})

test('the scratch directory is removed on success and on an exception mid-run', async () => {
  const removed = []
  const w = world()
  await runLive(input(deps(w, { cleanScratch: dir => removed.push(dir), scratch: '/tmp/c1e-issuer-ok' })))
  assert.deepEqual(removed, ['/tmp/c1e-issuer-ok'])
  const removedFail = []
  const w2 = world()
  const report = await runLive(input(deps(w2, { cleanScratch: dir => removedFail.push(dir), scratch: '/tmp/c1e-issuer-err', guard: async () => { throw new Error('guard refused') } })))
  assert.equal(report.error, 'guard refused')
  assert.deepEqual(removedFail, [], 'the guard runs before the scratch exists, so nothing to remove')
})

test('a scratch that cannot be removed is reported and the run is not clean', async () => {
  const w = world()
  const d = driver(w.order)
  const report = await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d }, cleanScratch: () => { throw new Error('permission denied') } })))
  assert.ok(report.cleanup.errors.some(error => error.includes('scratch: permission denied')))
  assert.equal(report.ok, false)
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

test('a removal that keeps failing stays in the ledger: the run is not clean, and the report names it', async () => {
  const w = world({ rmAlways: new Set([stageCand]) })
  const d = driver(w.order)
  const report = await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  assert.equal(report.cleanup.clean, false)
  assert.ok(report.cleanup.errors.some(error => error.includes(`container ${stageCand} kept in the ledger`)))
  assert.equal(report.ok, false)
})

test('the driver starts after the backend is healthy and before the storefront; stop runs before the backend is removed', async () => {
  const w = world()
  const d = driver(w.order)
  const report = await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  const startIndex = w.order.indexOf('driver:start')
  const storefrontIndex = w.order.lastIndexOf(`run:${storefrontName}`)
  const backendIndex = w.order.lastIndexOf(`run:${backendName}`)
  assert.ok(backendIndex >= 0 && startIndex > backendIndex && storefrontIndex > startIndex)
  for (const phase of phaseOrder.filter(p => p !== 'before')) assert.ok(d.events.includes(`before:${phase}`), `hooked ${phase}`)
  assert.equal(d.events.includes('before:before'), false)
  assert.ok(w.order.indexOf('driver:stop') > 0 && w.order.indexOf('driver:stop') < w.order.lastIndexOf(`rm:${backendName}`))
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

test('peaks are sampled during the builds and the phases; the guard result is recorded', async () => {
  const w = world()
  const d = driver(w.order)
  const report = await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  assert.ok(w.calls.some(call => call.argv.includes('stats') && call.argv.join(' ').includes(stageCand)), 'the build worker is sampled')
  assert.deepEqual(report.guard, { ran: true, detail: { samples: 2 } })
  assert.ok(report.preflight.length >= 4)
  assert.equal(report.preflight, preflightGaps)
})

test('the report never carries the secret values', async () => {
  const w = world()
  const d = driver(w.order)
  const report = await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  const text = JSON.stringify(report)
  for (const secret of [SECRET, JWT, COOKIE, PASSWORD, AUTH, AUTH_CLIENT]) assert.equal(text.includes(secret), false, 'a secret value is not in the report')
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

test('the candidate and base tags are per commit, and the database is the fresh one', () => {
  assert.notEqual(tagBase, tagCand)
  assert.equal(dbName, 'c1_buyer_binding_fresh')
  assert.equal(admitted({ [admissionEnv]: 'x' }, 'y'), false)
})

test('the storefront gets the sign-in settings in both runs: the domain is the issuer host, the auth secret is the run value', async () => {
  const w = world()
  const d = driver(w.order)
  await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  const storefrontStarts = w.calls.filter(call => call.argv.includes('--name') && call.argv.includes(storefrontName))
  assert.equal(storefrontStarts.length, 2, 'base and candidate each start a storefront')
  for (const start of storefrontStarts) {
    const pairs = envPairs(start.argv)
    assert.ok(pairs.includes('AUTH0_DOMAIN=buyer.example.test'))
    assert.ok(pairs.includes(`AUTH0_SECRET=${AUTH}`))
    assert.ok(pairs.includes('APP_BASE_URL=http://127.0.0.1:8000/'))
    assert.ok(pairs.includes(`AUTH0_CLIENT_ID=${issuerClientId}`), 'the storefront client id is the issuer audience')
    assert.ok(pairs.includes('NODE_EXTRA_CA_CERTS=/ca/issuer.pem'), 'the storefront process trusts the issuer CA too')
    assert.ok(start.argv.join(' ').includes('/tmp/c1e-issuer-test/ca:/ca:ro'), 'the CA directory reaches the storefront')
    assert.equal(start.argv.join(' ').includes('/tmp/c1e-issuer-test/issuer'), false, 'the issuer key directory never reaches the storefront')
  }
})

test('a cap one MiB under the runtime peak refuses the live run before any container', async () => {
  const w = world()
  await assert.rejects(runLive(input(deps(w), { admissionMiB: 3199 })), /over the 3199 MiB admission/)
  assert.equal(w.calls.some(call => call.argv[0] === 'docker' && call.argv.includes('--detach')), false, 'no container is created')
})

test('the report records the cap it ran under: the approved 3200', async () => {
  const w = world()
  const d = driver(w.order)
  const report = await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  assert.equal(report.admissionMiB, APPROVED_CAP)
})

test('the guard runs at start, then before each build and before runtime: five checks in a clean two-candidate run', async () => {
  const w = world()
  const d = driver(w.order)
  let calls = 0
  const report = await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d }, guard: async () => { calls += 1; return { samples: 2 } } })))
  assert.equal(calls, 5)
  assert.deepEqual(report.candidates[0].guards.map(g => g.when), ['before the build', 'before runtime'])
  assert.equal(report.ok, true)
})

test('a guard breach before runtime stops the base run before its backend starts, and the candidate never runs', async () => {
  const w = world()
  let calls = 0
  const report = await runLive(input(deps(w, { guard: async () => { calls += 1; if (calls === 3) throw new Error('host 1.20 GiB'); return { samples: 2 } } })))
  assert.match(report.candidates[0].error, /guard breach before runtime: host 1.20 GiB/)
  assert.equal(report.candidates.length, 1, 'the candidate does not start after a failed base')
  assert.equal(w.calls.some(call => call.argv.includes('--name') && call.argv.includes(backendName) && call.argv.includes(tagBase)), false)
  assert.equal(report.ok, false)
})

test('a failed base run stops the whole run before the candidate starts', async () => {
  const w = world({ failMigrate: true })
  const report = await runLive(input(deps(w)))
  assert.equal(report.candidates.length, 1)
  assert.equal(report.ok, false)
})

test('the publishable key is read after the seed and must be exactly one: two keys stop the base run', async () => {
  const w = world()
  const report = await runLive(input(deps(w, { publishableRows: async () => ['pk_a', 'pk_b'] })))
  assert.match(report.candidates[0].error, /publishable key: expected one publishable key, found 2/)
  assert.equal(report.candidates.length, 1)
  assert.equal(report.ok, false)
})

test('the storefront gets its publishable key and Redis URL on both runs; the backend gets the dx CORS origins', async () => {
  const w = world()
  const d = driver(w.order)
  await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  const storefronts = w.calls.filter(call => call.argv.includes('--name') && call.argv.includes(storefrontName))
  assert.equal(storefronts.length, 2)
  for (const start of storefronts) {
    const pairs = envPairs(start.argv)
    assert.ok(pairs.includes('MEDUSA_PUBLISHABLE_KEY=pk_synthetic_1'), 'the storefront sends the publishable key')
    assert.ok(pairs.includes('MERQLOOM_REDIS_URL=redis://redis:6379'))
  }
  const backends = w.calls.filter(call => call.argv.includes('--name') && call.argv.includes(backendName))
  assert.equal(backends.length, 2)
  for (const start of backends) {
    const pairs = envPairs(start.argv)
    assert.ok(pairs.includes('STORE_CORS=http://127.0.0.1:8000'))
    assert.ok(pairs.includes('ADMIN_CORS=http://127.0.0.1:19001'))
    assert.ok(pairs.includes('AUTH_CORS=http://127.0.0.1:19001'))
  }
})

test('the runner guard runs under a finite deadline: a docker-style call with no timeout does not ask for an infinite one', async () => {
  const { run } = await import('./c1-transfer-matrix-runner.mjs')
  const { guardWithDeadline } = await import('./c1-edit-browser-live.mjs')
  // Without the deadline the shared helper derives Infinity and Node rejects it (the failed run of 73a526820298bd3e).
  assert.throws(() => run(process.execPath, ['-e', '0'], { quiet: true }), /out of range|Infinity/)
  // Wrapped, the guard sets the deadline first, so the same call runs and exits 0.
  const status = await guardWithDeadline(async () => run(process.execPath, ['-e', '0'], { quiet: true }).status)('tag', {})
  assert.equal(status, 0)
})

test('the migrate tail keeps the last 60 lines and redacts every generated value: nothing secret survives into the report', async () => {
  const stdout = Array.from({ length: 120 }, (_, i) => `migrate line ${i}`).join('\n') + `\nDATABASE_URL=postgres://c1:${PASSWORD}@postgres:5432/${dbName}`
  const stderr = [`JWT_SECRET=${JWT}`, `COOKIE_SECRET=${COOKIE}`, `MERQLOOM_C1_BINDING_SECRET=${SECRET}`, `AUTH0_SECRET=${AUTH}`, `AUTH0_CLIENT_SECRET=${AUTH_CLIENT}`, 'migrate failed'].join('\n')
  const w = world({ failMigrate: true, migrateOut: { stdout, stderr } })
  const report = await runLive(input(deps(w)))
  const migrate = report.candidates[0].stages.find(stage => stage.name === 'migrate-seed')
  assert.ok(migrate.tail, 'the migrate stage keeps a tail')
  assert.ok(migrate.tail.split('\n').length <= 60, 'at most the last 60 lines')
  assert.match(migrate.tail, /migrate failed/, 'the last line is there')
  for (const secret of [PASSWORD, SECRET, JWT, COOKIE, AUTH, AUTH_CLIENT, `postgres://c1:${PASSWORD}`]) {
    assert.equal(migrate.tail.includes(secret), false, 'no generated value survives in the tail')
  }
  assert.equal(JSON.stringify(report).includes(PASSWORD) || JSON.stringify(report).includes(JWT), false, 'nor anywhere in the report')
})

test('the diagnostic stop after base migrate-seed stops the base whatever the result, and the candidate never runs', async () => {
  const w = world()
  let guards = 0
  const report = await runLive(input(deps(w, { guard: async () => { guards += 1; return { samples: 2 } } }), { stopAfter: 'base-migrate-seed' }))
  assert.equal(report.stopAfter, 'base-migrate-seed')
  assert.equal(report.candidates.length, 1)
  assert.match(report.candidates[0].error, /stopped after base migrate-seed by request/)
  assert.equal(w.calls.some(call => call.argv.includes('--name') && call.argv.includes(backendName) && call.argv.includes(tagBase)), false, 'no base backend starts')
  assert.equal(guards, 2, 'the start guard and the one before the base build; none before runtime')
  assert.equal(report.cleanup.clean, true)
  assert.equal(report.ok, false, 'a diagnostic stop is not a pass')
})

test('the preflight lists each migrate env difference from the proven transfer-matrix environment, so the log can be matched', async () => {
  const w = world()
  const report = await runLive(input(deps(w), { stopAfter: 'base-migrate-seed' }))
  for (const item of ['NODE_ENV=production', 'MERQLOOM_CHECKOUT_SECRET', 'MERQLOOM_C1_BINDING_ISSUER', 'STORE_CORS', 'MEDUSA_DISABLE_TELEMETRY']) {
    assert.ok(report.preflight.some(line => line.includes(item)), `preflight names ${item}`)
  }
})

test('every database URL the live path passes carries sslmode=disable, and the binding URL is identical', async () => {
  const w = world()
  const d = driver(w.order)
  await runLive(input(deps(w, { fixtures: exec => { d.exec = exec; return d } })))
  const pairs = w.calls.flatMap(call => envPairs(call.argv))
  const urls = pairs.filter(pair => pair.startsWith('DATABASE_URL='))
  assert.ok(urls.length >= 4, 'the migrate runner and the backend carry it, in both runs')
  for (const pair of urls) assert.ok(pair.endsWith('?sslmode=disable'), `no sslmode=disable: ${pair.split('@')[1]}`)
  const bindingUrls = pairs.filter(pair => pair.startsWith('MERQLOOM_C1_BINDING_DATABASE_URL='))
  assert.ok(bindingUrls.length >= 1)
  for (const pair of bindingUrls) assert.equal(pair.slice('MERQLOOM_C1_BINDING_DATABASE_URL='.length), urls[0].slice('DATABASE_URL='.length), 'the binding URL matches DATABASE_URL exactly')
  const storefronts = w.calls.filter(call => call.argv.includes('--name') && call.argv.includes(storefrontName))
  // The storefront receives the whole runtime env, so it carries the same URL; if it does, it carries the same flag.
  for (const start of storefronts) for (const pair of envPairs(start.argv).filter(pair => pair.startsWith('DATABASE_URL='))) assert.ok(pair.endsWith('?sslmode=disable'), 'the storefront URL has the flag too')
})

test('the storefront client id is the audience the synthetic issuer signs with, read from the issuer file at the candidate SHA', async () => {
  const { realDeps } = await import('./c1-edit-browser-live.mjs')
  const issuerFile = execFileSync('git', ['show', `${approved.candidate}:scripts/c1-buyer-ownership.test.mjs`], { encoding: 'utf8' })
  const audience = /export const clientId = '([^']+)'/.exec(issuerFile)?.[1]
  assert.equal(audience, issuerClientId, 'the issuer audience at the candidate is the storefront client id')
  const generated = realDeps({ env: {}, outDir: '/unused', repoRoot: '/unused', browserImage: undefined }).secrets()
  assert.equal(generated.authClientId, audience, 'the run generates the same client id')
})

test('the fixture factory is asked for the candidate only: the base run gets no driver, the candidate gets one', async () => {
  const w = world()
  const d = driver(w.order)
  let asked = 0
  const report = await runLive(input(deps(w, { fixtures: exec => { asked += 1; d.exec = exec; return d } })))
  assert.equal(asked, 1, 'only the candidate asks for a driver')
  assert.equal(report.candidates[0].fixtures, false, 'the base run has no driver')
  assert.equal(report.candidates[1].fixtures, true, 'the candidate run has one')
})

