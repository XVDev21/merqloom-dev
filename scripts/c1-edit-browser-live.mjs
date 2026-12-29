// C1-EDIT-1 · the live browser run, as code. NOT READY FOR A RUN: see preflightGaps in the report for what is still open.
// Every subprocess goes through deps.exec(argv), so the lifecycle is exercised offline with fakes. Live invocation is refused
// unless deps.env carries the admission token the caller supplies. There is no command-line entry point.
// Per candidate, one stack at a time: stage the source into a no-network build worker, write the fault hook into the candidate
// only, build (backend, storefront), verify the compiled output, commit the worker to an image, remove the worker. Migration,
// runtime backend and runtime storefront all run from that committed image with one shared env (proofEnv). Base runs 'before'
// only; the candidate runs every other phase. A failed phase is recorded, never skipped. Removal failures stay in the ledger.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertStock, browserSource, checkResult, phases } from './c1-edit-browser-run.mjs'
import { acquireLock, guard as runnerGuard } from './c1-edit-runner.mjs'
import { assertStages, labels, RUNTIME_ADMISSION_MIB, stages } from './c1-edit-stack.mjs'
import { builtTag, dbName, faultHook, hookPresenceArgs, proofEnv, sourceWriteArgs, stageName } from './c1-edit-stage.mjs'

export const admissionEnv = 'MERQLOOM_C1_EDIT_ADMITTED'
export const phaseOrder = phases.filter(phase => phase !== 'visual')
const basePhases = ['before']
const candidatePhases = phaseOrder.filter(phase => phase !== 'before')
const buildMiB = 2500
const healthBudgetMs = 120000
const envArgs = env => Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`])
const memory = mib => ['--memory', `${mib}m`, '--memory-swap', `${mib}m`]

// What is still not executable before a live run. Reported with every run so nobody mistakes the module for ready.
export const preflightGaps = [
  'binding store and channel: must be read from the seeded disposable database after migrate-seed; not implemented, so the candidate refuses to start without input.binding',
  'binding issuer: the synthetic issuer (buyer.example.test) and its certificate (NODE_EXTRA_CA_CERTS) are not started by this module',
  'backend JWT, cookie and remaining boot env from the runner are not set here',
  'browser image: images.browser is an input; ensureBrowserImage is not called here',
  'stock: the required SKUs are read at run time; the live read has not run',
  'measured peaks and RSS: not measured; calibration outputs',
  'the base and candidate SHAs must exist in the local repository for git archive',
  'lease expiry must write cancelled_at in a committed transaction (unknown-resolved check): S to confirm',
]

// Refuses unless the caller's admission token matches the one the environment carries. Nothing else is accepted.
export function admitted(env, token) {
  return typeof token === 'string' && token.length > 0 && env?.[admissionEnv] === token
}

// Parses docker stats memory text ("123.4MiB / 2.5GiB") into MiB; unknown units are refused rather than guessed.
export function mibOf(text) {
  const match = /([\d.]+)\s*(B|KiB|MiB|GiB)/.exec(String(text))
  if (!match) throw new Error('unreadable memory figure')
  const value = Number(match[1])
  return { B: value / 1048576, KiB: value / 1024, MiB: value, GiB: value * 1024 }[match[2]]
}

// Every container, network and image this run creates. A removal is only dropped from the ledger once it is confirmed: the
// command succeeded, or inspect shows the object gone. A failed removal stays recorded, and the next teardown retries it.
class Ledger {
  constructor(deps, run) { this.deps = deps; this.run = run; this.containers = []; this.networks = []; this.images = [] }
  async docker(args, options) { return this.deps.exec(['docker', ...args], options) }
  async gone(kind, name) {
    const r = await this.docker([kind, 'inspect', name], { allowFailure: true })
    return r.status !== 0
  }
  // Recorded before the result is checked: a failed create may still have made the object.
  async start(name, args) {
    this.containers.push(name)
    return this.docker(['run', '--detach', '--name', name, ...args])
  }
  async network(name) {
    this.networks.push(name)
    return this.docker(['network', 'create', '--internal', '--label', `merqloom.c1-edit-run=${this.run}`, name])
  }
  async commit(container, tag) {
    this.images.push(tag)
    return this.docker(['commit', container, tag])
  }
  async removeContainer(name) {
    const r = await this.docker(['rm', '-f', '-v', name], { allowFailure: true })
    if (r.status === 0 || await this.gone('container', name)) {
      this.containers = this.containers.filter(entry => entry !== name)
      return true
    }
    return false
  }
  // Removes what it can, keeps what it cannot, and checks that nothing labelled with this run remains.
  async teardown() {
    const errors = []
    for (const name of [...this.containers].reverse()) {
      if (!await this.removeContainer(name)) errors.push(`container ${name} kept in the ledger: not confirmed removed`)
    }
    for (const name of [...this.networks].reverse()) {
      const r = await this.docker(['network', 'rm', name], { allowFailure: true })
      if (r.status === 0 || await this.gone('network', name)) this.networks = this.networks.filter(entry => entry !== name)
      else errors.push(`network ${name} kept in the ledger: not confirmed removed`)
    }
    for (const tag of [...this.images].reverse()) {
      const r = await this.docker(['rmi', tag], { allowFailure: true })
      if (r.status === 0 || await this.gone('image', tag)) this.images = this.images.filter(entry => entry !== tag)
      else errors.push(`image ${tag} kept in the ledger: not confirmed removed`)
    }
    const left = await this.docker(['ps', '-aq', '--filter', `label=merqloom.c1-edit-run=${this.run}`], { allowFailure: true })
    if (left.status !== 0 || left.stdout.trim()) errors.push('containers labelled for this run remain')
    return { clean: errors.length === 0, errors, kept: { containers: this.containers.length, networks: this.networks.length, images: this.images.length } }
  }
}

// A small sampler: per-container memory peaks and OOM flags, from docker stats and inspect. Never prints raw output.
async function sample(ledger, containers, peaks, oom) {
  if (!containers.length) return
  const stats = await ledger.docker(['stats', '--no-stream', '--format', '{{.Name}} {{.MemUsage}}', ...containers], { allowFailure: true })
  for (const line of stats.stdout.split('\n').filter(Boolean)) {
    const [name, ...usage] = line.split(' ')
    peaks[name] = Math.max(peaks[name] ?? 0, mibOf(usage.join(' ').split('/')[0]))
  }
  for (const name of containers) {
    const state = await ledger.docker(['inspect', '-f', '{{.State.OOMKilled}}', name], { allowFailure: true })
    if (state.stdout.trim() === 'true') oom.add(name)
  }
}

// Waits for a health URL from inside a container, bounded by healthBudgetMs. Sleep is injected for tests.
async function healthy(ledger, container, url, deps) {
  const script = `fetch(${JSON.stringify(url)}).then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))`
  for (let waited = 0; waited < healthBudgetMs; waited += 2000) {
    const r = await ledger.docker(['exec', container, 'node', '-e', script], { allowFailure: true })
    if (r.status === 0) return true
    await deps.sleep(2000)
  }
  return false
}

const exists = async (ledger, container, flag, path) => (await ledger.docker(['exec', container, 'test', flag, path], { allowFailure: true })).status === 0

function finish(c, error, ok = false) {
  if (error) c.error = error
  c.ok = !error && ok
  return c
}

// One candidate (or the base) on one stack, from source staging to teardown. Returns its report.
async function runCandidate(sha, ctx, deps, ledger, report) {
  const candidate = sha === ctx.candidate
  const c = { sha, candidate, stages: [], phases: {}, peaks: {}, oom: [], ok: false }
  report.candidates.push(c)
  const r8 = ctx.run.slice(0, 8)
  const names = { backend: `${ctx.namespace}-backend-${r8}`, storefront: `${ctx.namespace}-storefront-${r8}`, browser: `${ctx.namespace}-browser-${r8}`,
    postgres: `${ctx.namespace}-pg-${r8}`, redis: `${ctx.namespace}-redis-${r8}`, runner: `${ctx.namespace}-runner-${r8}` }
  const network = `${ctx.namespace}-net-${r8}`
  const stage = stageName(ctx.namespace, ctx.run, sha)
  const tag = builtTag(ctx.run, sha)
  c.browserContainer = names.browser
  c.image = tag
  const runLabels = labels(ctx.namespace, ctx.run).flatMap(entry => ['--label', entry])
  const exec = (args, options) => ledger.docker(args, options)
  const oom = new Set()
  const runtimeNames = []

  // The proof env is computed before any container exists: a refusal (for example, missing binding values) costs nothing.
  let runtimeEnv
  try {
    runtimeEnv = proofEnv({ candidate, databaseUrl: ctx.databaseUrl, redisUrl: 'redis://redis:6379', secret: ctx.secrets.bindingSecret,
      issuer: ctx.binding?.issuer, store: ctx.binding?.store, channel: ctx.binding?.channel })
  } catch (error) { return finish(c, error.message) }

  // The fixture driver is the candidate's only. Its hook file is the candidate's source; base has none.
  const fixtures = candidate && deps.fixtures ? deps.fixtures(exec) : undefined
  if (candidate && !fixtures) return finish(c, 'the candidate needs the fixture driver: its hook is part of the candidate build')
  if (fixtures) ctx.drivers.set(sha, fixtures)
  c.fixtures = Boolean(fixtures)
  const hookFiles = fixtures ? fixtures.sourceFiles() : []

  // Stage: the build worker has no network, is memory-capped, and receives the source as git archive output.
  await ledger.start(stage, ['--network', 'none', ...memory(buildMiB), ...runLabels, ctx.images.deps, 'sleep', 'infinity'])
  const archive = await deps.archive(sha)
  const copied = await exec(['cp', '-', `${stage}:/workspace`], { input: archive, allowFailure: true, timeout: 600000 })
  c.stages.push({ name: 'stage-source', exit: copied.status })
  if (copied.status !== 0) return finish(c, `staging the source exited ${copied.status}`)
  if (!await exists(ledger, stage, '-f', '/workspace/apps/backend/package.json')) return finish(c, 'the staged source has no backend package.json')

  // The hook: written into the candidate's stage before compilation. Base must not have it; the check below proves both.
  if (candidate) {
    if (hookFiles.length !== 1 || hookFiles[0].path !== faultHook) return finish(c, 'the driver must supply exactly one hook file at the fixed path')
    const written = await exec(sourceWriteArgs(stage, hookFiles[0]), { input: hookFiles[0].content, allowFailure: true, timeout: 30000 })
    if (written.status !== 0) return finish(c, `writing the fault hook exited ${written.status}`)
  }
  const presence = await exec(hookPresenceArgs(stage), { allowFailure: true })
  if (presence.status !== (candidate ? 0 : 1)) return finish(c, `the fault hook is ${candidate ? 'missing from' : 'present in'} the ${candidate ? 'candidate' : 'base'} stage`)

  // Compile in the worker, one build after the other, then verify the output the runtime needs.
  const backendBuild = await exec(['exec', '-w', '/workspace/apps/backend', stage, 'node_modules/.bin/medusa', 'build'], { allowFailure: true, timeout: 900000 })
  c.stages.push({ name: 'backend-build', exit: backendBuild.status })
  if (backendBuild.status !== 0) return finish(c, `backend-build exited ${backendBuild.status}`)
  const storefrontBuild = await exec(['exec', '-w', '/workspace/apps/storefront', stage, 'node_modules/.bin/next', 'build'], { allowFailure: true, timeout: 900000 })
  c.stages.push({ name: 'storefront-build', exit: storefrontBuild.status })
  if (storefrontBuild.status !== 0) return finish(c, `storefront-build exited ${storefrontBuild.status}`)
  if (!await exists(ledger, stage, '-d', '/workspace/apps/backend/.medusa/server')) return finish(c, 'the backend build left no .medusa/server')
  if (!await exists(ledger, stage, '-d', '/workspace/apps/storefront/.next')) return finish(c, 'the storefront build left no .next')

  // Commit the worker to the image all later stages run from, then check the committed image itself.
  const committed = await ledger.commit(stage, tag)
  if (committed.status !== 0) return finish(c, `committing the built image exited ${committed.status}`)
  const outputInImage = await exec(['run', '--rm', '--network', 'none', ...memory(256), ...runLabels, '--entrypoint', 'sh', tag, '-c',
    'test -d /workspace/apps/backend/.medusa/server && test -d /workspace/apps/storefront/.next && test -d /workspace/node_modules'], { allowFailure: true, timeout: 120000 })
  if (outputInImage.status !== 0) return finish(c, 'the committed image lacks the compiled output')
  const hookInImage = await exec(['run', '--rm', '--network', 'none', ...memory(256), ...runLabels, '--entrypoint', 'sh', tag, '-c',
    `test -e "/workspace/${faultHook}"`], { allowFailure: true, timeout: 120000 })
  if (hookInImage.status !== (candidate ? 0 : 1)) return finish(c, 'the committed image hook does not match the candidate')
  // The worker is removed once the image is confirmed. A failed removal stays in the ledger; teardown retries it.
  if (!await ledger.removeContainer(stage)) c.stageKept = true

  // Migrate-seed: PG, Redis, database, then the migration from the committed image with the shared proof env.
  const net = await ledger.network(network)
  if (net.status !== 0) return finish(c, 'network create failed')
  await ledger.start(names.postgres, ['--network', network, '--network-alias', 'postgres', ...memory(512), ...runLabels,
    '-e', 'POSTGRES_USER=c1', '-e', `POSTGRES_PASSWORD=${ctx.secrets.password}`, '-e', 'POSTGRES_DB=postgres', 'postgres:16-alpine'])
  await ledger.start(names.redis, ['--network', network, '--network-alias', 'redis', ...memory(128), ...runLabels, 'redis:7-alpine'])
  let ready = false
  for (let waited = 0; waited < 60000 && !ready; waited += 2000) {
    ready = (await exec(['exec', names.postgres, 'pg_isready', '-U', 'c1'], { allowFailure: true })).status === 0
    if (!ready) await deps.sleep(2000)
  }
  if (!ready) return finish(c, 'postgres did not become ready')
  for (const sql of [`create database ${dbName}`, `alter database ${dbName} set merqloom.c1_buyer_binding = 'enabled'`]) {
    const r = await exec(['exec', names.postgres, 'psql', '-U', 'c1', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', sql], { allowFailure: true })
    if (r.status !== 0) return finish(c, `database setup exited ${r.status}`)
  }
  await ledger.start(names.runner, ['--network', network, ...memory(buildMiB), ...runLabels, ...envArgs(runtimeEnv),
    '--entrypoint', 'sleep', tag, 'infinity'])
  const migrate = await exec(['exec', '-w', '/workspace/apps/backend', ...envArgs(runtimeEnv), names.runner, 'node_modules/.bin/medusa', 'db:migrate'],
    { allowFailure: true, timeout: 900000 })
  c.stages.push({ name: 'migrate-seed', exit: migrate.status })
  if (!await ledger.removeContainer(names.runner)) c.runnerKept = true
  if (migrate.status !== 0) return finish(c, `migrate-seed exited ${migrate.status}`)

  // Runtime: backend (from the image, same env), driver start after backend healthy, storefront, browser, healthy, open.
  await ledger.start(names.backend, ['--network', network, '--network-alias', 'backend', ...memory(1024), ...runLabels,
    ...envArgs({ ...runtimeEnv, ...(fixtures?.backendEnv?.() ?? {}) }),
    '-w', '/workspace/apps/backend/.medusa/server', tag, 'node', '../../node_modules/@medusajs/cli/cli.js', 'start', '--host', '0.0.0.0', '--port', '19000'])
  runtimeNames.push(names.backend)
  if (!await healthy(ledger, names.backend, 'http://127.0.0.1:19000/health', deps)) return finish(c, 'backend did not become healthy')
  if (!await exists(ledger, names.backend, '-d', '/workspace/apps/backend/.medusa/server')) return finish(c, 'the runtime backend lacks the compiled output')
  if (fixtures) {
    c.fixtureStarted = true
    // The driver's start resolves with its ready report ({ database, adapter }) and throws on failure: no ok flag.
    try { c.fixtureReady = await fixtures.start({ backend: names.backend }) } catch (error) { return finish(c, `fixture driver did not start: ${error.message}`) }
  }
  const storefrontEnv = fixtures ? fixtures.storefrontEnv() : { MEDUSA_BACKEND_URL: 'http://backend:19000' }
  await ledger.start(names.storefront, ['--network', network, '--network-alias', 'storefront', ...memory(512), ...runLabels,
    ...envArgs({ ...runtimeEnv, ...storefrontEnv, APP_BASE_URL: 'http://127.0.0.1:8000' }),
    '-w', '/workspace/apps/storefront', tag, 'node_modules/.bin/next', 'start', '-p', '8000'])
  runtimeNames.push(names.storefront)
  await ledger.start(names.browser, ['--network', `container:${names.storefront}`, ...memory(1024), ...runLabels, ctx.images.browser, 'sleep', 'infinity'])
  runtimeNames.push(names.browser)
  if (!await healthy(ledger, names.storefront, 'http://127.0.0.1:8000/store', deps)) return finish(c, 'storefront did not become healthy')
  // The body reads the storefront from the browser's own loopback, so the browser must open that URL before run-code.
  const opened = await exec(['exec', names.browser, 'playwright-cli', 'open', 'http://127.0.0.1:8000/store'], { allowFailure: true, timeout: 120000 })
  if (opened.status !== 0) return finish(c, `playwright-cli open exited ${opened.status}`)

  // Stock is read from the disposable fixture and must cover the phases before any phase runs.
  try { assertStock(await deps.stockRows(names.postgres), ctx.requiredSkus) } catch (error) { return finish(c, `stock: ${error.message}`) }
  const phaseCtx = { namespace: ctx.namespace, run: ctx.run, backendUrl: 'http://backend:19000', storefrontUrl: 'http://127.0.0.1:8000' }
  const plannedPhases = sha === ctx.base ? basePhases : candidatePhases
  const body = await deps.bodyFor(sha)
  for (const phase of plannedPhases) {
    await sample(ledger, runtimeNames, c.peaks, oom)
    try {
      await fixtures?.beforePhase?.(phase, { ...phaseCtx, phase })
      const source = browserSource(body, { phase, run: ctx.run })
      const file = `scripts/phase-${phase}.js`
      const written = await exec(['exec', '-i', names.browser, 'sh', '-c', `cat > /work/${file}`], { input: source })
      if (written.status !== 0) throw new Error(`writing the phase file exited ${written.status}`)
      const run = await exec(['exec', names.browser, 'playwright-cli', 'run-code', `--filename=${file}`], { allowFailure: true, timeout: 900000 })
      if (run.status !== 0) throw new Error(`run-code exited ${run.status}`)
      const result = resultBlock(run.stdout)
      const summary = checkResult(result)
      await deps.save(sha, phase, result)
      c.phases[phase] = { ok: summary.failed.length === 0 && summary.problems === 0, ...summary }
    } catch (error) {
      c.phases[phase] = { ok: false, error: error.message }
    } finally {
      try { await fixtures?.afterPhase?.(phase, { ...phaseCtx, phase }) } catch (error) { c.phases[phase] = { ...c.phases[phase], ok: false, teardown: error.message } }
      await sample(ledger, runtimeNames, c.peaks, oom)
    }
  }
  c.oom = [...oom]
  c.fixture = fixtures ? fixtures.fixture() : null
  c.peaks = Object.fromEntries(Object.entries(c.peaks).map(([name, mib]) => [name, Math.round(mib)]))
  const allPhases = Object.values(c.phases).every(phase => phase.ok)
  const covered = plannedPhases.every(phase => c.phases[phase])
  return finish(c, null, allPhases && covered && c.oom.length === 0)
}

// The CLI prints a "### Result" block that can span lines, and "### Error" on failure (qa-01-runner.mjs). Parse the block; an
// error block, a missing block, or a block that is not JSON is refused, never guessed at.
export function resultBlock(stdout) {
  const text = String(stdout)
  if (text.includes('### Error')) throw new Error('the run reported an error block')
  const match = /### Result\n([\s\S]*?)(?:\n### |$)/.exec(text)
  if (!match) throw new Error('the run printed no result block')
  return JSON.parse(match[1].trim())
}

export async function runLive(input) {
  const { namespace, run, base, candidate, admissionToken, deps } = input
  if (!admitted(deps.env, admissionToken)) throw new Error('live run refused: no supervised admission')
  labels(namespace, run)
  for (const sha of [base, candidate]) if (!/^[0-9a-f]{7,40}$/.test(sha ?? '')) throw new Error('a commit SHA is required for base and candidate')
  if (!input.images?.deps || !input.images?.browser) throw new Error('pinned images are required for the deps and browser stages')
  if (!Array.isArray(input.requiredSkus) || input.requiredSkus.length === 0) throw new Error('requiredSkus is required: an empty list would pass the stock check trivially')
  assertStages(stages, RUNTIME_ADMISSION_MIB)
  const ledger = new Ledger(deps, run)
  const drivers = new Map()
  const report = { namespace, run, admissionMiB: RUNTIME_ADMISSION_MIB, candidates: [], ok: false, cleanup: null, preflight: preflightGaps }
  const release = deps.lock(namespace)
  try {
    await deps.guard(input.images.deps, { label: `merqloom.c1-edit=${namespace}`, run: `merqloom.c1-edit-run=${run}` })
    const secrets = deps.secrets()
    const ctx = { namespace, run, base, candidate, drivers, images: input.images, secrets, binding: input.binding,
      requiredSkus: input.requiredSkus, databaseUrl: `postgres://c1:${secrets.password}@postgres:5432/${dbName}` }
    for (const sha of [base, candidate]) {
      const result = await runCandidate(sha, ctx, deps, ledger, report)
      if (result.fixtureStarted && drivers.get(sha)) {
        // The driver stops before any container is removed: its sessions, lock and adapter die with the backend container anyway.
        result.fixtureStop = await drivers.get(sha).stop().catch(error => ({ ok: false, errors: [error.message] }))
        if (!result.fixtureStop?.ok) result.ok = false
      }
      if (result.browserContainer && deps.copyOut) {
        result.copiedOut = await deps.copyOut(result.browserContainer, sha).then(() => true, () => false)
        if (!result.copiedOut) result.ok = false
      }
      report.cleanup = await ledger.teardown()
      if (!report.cleanup.clean) break
    }
    report.ok = report.candidates.length === 2 && report.candidates.every(c => c.ok) && report.cleanup?.clean === true
  } catch (error) {
    report.error = error.message
  } finally {
    // A driver that started but was never stopped (an exception mid-run) is stopped here, before any container is removed.
    for (const result of report.candidates) {
      if (result.fixtureStarted && !result.fixtureStop && drivers.get(result.sha)) {
        result.fixtureStop = await drivers.get(result.sha).stop().catch(error => ({ ok: false, errors: [error.message] }))
        if (!result.fixtureStop?.ok) result.ok = false
      }
    }
    report.cleanup = await ledger.teardown()
    report.ok = report.ok && report.cleanup.clean
    release()
  }
  return report
}

// The real subprocess runner: argv only, no shell, a timeout, output kept in memory and never printed.
export function execReal(argv, { input, timeout = 300000, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0], argv.slice(1), { cwd, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout)
    child.on('error', reject)
    child.on('close', (status, signal) => { clearTimeout(timer); resolve({ status: status ?? -1, stdout, stderr, signal }) })
    if (input !== undefined) child.stdin.end(input)
  })
}

// Real dependencies for --live. Nothing here runs unless runLive is reached with the admission token.
export function realDeps({ env, candidate, outDir, repoRoot }) {
  return {
    env,
    exec: execReal,
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    lock: acquireLock,
    guard: (tag, target) => runnerGuard(tag, target),
    // git archive of the exact commit: the build worker receives this, never the working tree.
    archive: async sha => {
      mkdirSync(outDir, { recursive: true })
      const file = path.join(outDir, `${sha}.tar`)
      const r = await execReal(['git', 'archive', '--format=tar', '-o', file, sha], { cwd: repoRoot })
      if (r.status !== 0) throw new Error(`git archive exited ${r.status}`)
      const bytes = readFileSync(file)
      rmSync(file, { force: true })
      return bytes
    },
    bodyFor: async () => {
      const r = await execReal(['git', 'show', `${candidate}:scripts/c1-edit-browser.js`], { cwd: repoRoot })
      if (r.status !== 0) throw new Error('the browser body is not at the candidate SHA')
      return r.stdout
    },
    save: async (sha, phase, result) => {
      const dir = path.join(outDir, sha)
      mkdirSync(dir, { recursive: true })
      writeFileSync(path.join(dir, `result-${phase}.json`), JSON.stringify(result, null, 2) + '\n')
    },
    copyOut: async (container, sha) => {
      const dir = path.join(outDir, sha, 'screenshots')
      mkdirSync(dir, { recursive: true })
      const r = await execReal(['docker', 'cp', `${container}:/work/out/.`, dir])
      if (r.status !== 0) throw new Error(`copying screenshots exited ${r.status}`)
    },
    // Fresh per-run values. The password and the binding secret are never printed or reported.
    secrets: () => ({ password: randomBytes(16).toString('hex'), bindingSecret: randomBytes(32).toString('hex') }),
    stockRows: async postgres => {
      const sql = 'select ii.sku, il.stocked_quantity - il.reserved_quantity from inventory_level il join inventory_item ii on ii.id = il.inventory_item_id where il.deleted_at is null and ii.deleted_at is null'
      const r = await execReal(['docker', 'exec', postgres, 'psql', '-U', 'c1', '-d', dbName, '-At', '-F', '|', '-c', sql])
      if (r.status !== 0) throw new Error(`reading stock exited ${r.status}`)
      return r.stdout.split('\n').filter(Boolean).map(line => { const [sku, available] = line.split('|'); return { sku, available: Number(available) } })
    },
  }
}
