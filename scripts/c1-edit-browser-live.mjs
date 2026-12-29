// C1-EDIT-1 · the live browser run, as code. NOT READY FOR A RUN. Still unimplemented, and the offline tests do not cover them:
// Still open: (1) staging the candidate source into the stack (the runner copies it with docker cp; this module assumes it is in the image);
// (2) the storefront's buyer issuer env (MERQLOOM_C1_BINDING_ISSUER, MERQLOOM_C1_BINDING_SECRET, NODE_EXTRA_CA_CERTS for the synthetic
// issuer, the owner-edit and fixture flags) and the backend's JWT and cookie secrets; (3) S's fixture driver (deps.fixtures) and the
// read-failed adapter; (4) U's browser image is taken as given (images.browser), not built here; (5) measured peaks and stock are not known yet.
// Done: database created and marked as the runner does; storefront on 8000 with the browser in its network namespace;
// playwright-cli open before run-code; screenshots copied out before teardown; Result block parsed, Error block refused.
// The offline tests check ordering, failures, cleanup and admission only. Paths follow the runner: /workspace/apps/... in the deps image. Every subprocess goes through deps.exec(argv), so the whole lifecycle can be
// exercised offline with fakes. Live invocation is refused unless deps.env carries the admission token the caller supplies.
// Order: for base, then candidate, one stack at a time: build (serialized, one worker), migrate-seed (worker removed first),
// runtime (PG, Redis, compiled backend, compiled storefront, one browser), phases, then teardown before the next candidate.
// Phase 'before' runs on base only; the candidate runs every other phase. A failed phase is recorded; it is never skipped.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertStock, browserSource, checkResult, phases } from './c1-edit-browser-run.mjs'
import { acquireLock, guard as runnerGuard } from './c1-edit-runner.mjs'
import { assertStages, labels, RUNTIME_ADMISSION_MIB, stages } from './c1-edit-stack.mjs'

export const admissionEnv = 'MERQLOOM_C1_EDIT_ADMITTED'
const envArgs = env => Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`])
export const dbName = 'c1_buyer_binding_fresh' // the only name S's migration accepts with the marker
export const phaseOrder = phases.filter(phase => phase !== 'visual')
const basePhases = ['before']
const candidatePhases = phaseOrder.filter(phase => phase !== 'before')
const buildMiB = 2500
const healthBudgetMs = 120000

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

// Records every container and network this run creates, so teardown removes exactly those, newest first.
class Ledger {
  constructor(deps, run) { this.deps = deps; this.run = run; this.containers = []; this.networks = [] }
  async docker(args, options) { return this.deps.exec(['docker', ...args], options) }
  async start(name, args) {
    const result = await this.docker(['run', '--detach', '--name', name, ...args])
    if (result.status === 0) this.containers.push(name)
    return result
  }
  async network(name) {
    const result = await this.docker(['network', 'create', '--internal', '--label', `merqloom.c1-edit-run=${this.run}`, name])
    if (result.status === 0) this.networks.push(name)
    return result
  }
  // Removes everything recorded (containers, then networks), then checks nothing labelled with this run is left.
  async teardown() {
    const errors = []
    for (const name of this.containers.splice(0).reverse()) {
      const r = await this.docker(['rm', '-f', '-v', name], { allowFailure: true })
      if (r.status !== 0) errors.push(`remove ${name} exited ${r.status}`)
    }
    for (const name of this.networks.splice(0).reverse()) {
      const r = await this.docker(['network', 'rm', name], { allowFailure: true })
      if (r.status !== 0) errors.push(`remove network exited ${r.status}`)
    }
    const left = await this.docker(['ps', '-aq', '--filter', `label=merqloom.c1-edit-run=${this.run}`], { allowFailure: true })
    if (left.status !== 0 || left.stdout.trim()) errors.push('containers labelled for this run remain')
    return { clean: errors.length === 0, errors }
  }
}

// A small sampler: per-container memory peaks and OOM flags, from docker stats and inspect. Never prints raw output.
async function sample(ledger, containers, peaks, oom) {
  if (!containers.length) return
  const stats = await ledger.docker(['stats', '--no-stream', '--format', '{{.Name}} {{.MemUsage}}', ...containers], { allowFailure: true })
  for (const line of stats.stdout.split('\n').filter(Boolean)) {
    const [name, ...usage] = line.split(' ')
    const mib = mibOf(usage.join(' ').split('/')[0])
    peaks[name] = Math.max(peaks[name] ?? 0, mib)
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

// One candidate on one stack, from build to teardown. Returns its report; the caller tears down between candidates.
async function runCandidate(sha, ctx, deps, ledger, report) {
  const c = { sha, stages: [], phases: {}, peaks: {}, oom: [], ok: false }
  report.candidates.push(c)
  const names = { backend: `${ctx.namespace}-backend-${ctx.run.slice(0, 8)}`, storefront: `${ctx.namespace}-storefront-${ctx.run.slice(0, 8)}`,
    browser: `${ctx.namespace}-browser-${ctx.run.slice(0, 8)}`, postgres: `${ctx.namespace}-pg-${ctx.run.slice(0, 8)}`,
    redis: `${ctx.namespace}-redis-${ctx.run.slice(0, 8)}`, runner: `${ctx.namespace}-runner-${ctx.run.slice(0, 8)}` }
  const network = `${ctx.namespace}-net-${ctx.run.slice(0, 8)}`
  c.browserContainer = names.browser
  const oom = new Set()
  const runtimeNames = []
  const runLabels = labels(ctx.namespace, ctx.run).flatMap(entry => ['--label', entry])
  const memory = mib => ['--memory', `${mib}m`, '--memory-swap', `${mib}m`]

  // Build stage: serialized, one worker, removed before the next step starts.
  for (const [name, cwd, command] of [['backend-build', '/workspace/apps/backend', ['node_modules/.bin/medusa', 'build']],
    ['storefront-build', '/workspace/apps/storefront', ['node_modules/.bin/next', 'build']]]) {
    const r = await ledger.docker(['run', '--rm', ...memory(buildMiB), ...runLabels, '-w', cwd, ctx.images.deps, ...command],
      { allowFailure: true, timeout: 900000 })
    c.stages.push({ name, exit: r.status })
    if (r.status !== 0) return finish(c, `${name} exited ${r.status}`)
  }

  // Migrate-seed stage: PG, Redis and the runner worker; the full db:migrate runs the seed scripts. The worker is removed after.
  const net = await ledger.network(network)
  if (net.status !== 0) return finish(c, 'network create failed')
  await ledger.start(names.postgres, ['--network', network, '--network-alias', 'postgres', ...memory(512), ...runLabels,
    '-e', 'POSTGRES_USER=c1', '-e', `POSTGRES_PASSWORD=${ctx.secrets.password}`, '-e', 'POSTGRES_DB=postgres', 'postgres:16-alpine'])
  await ledger.start(names.redis, ['--network', network, '--network-alias', 'redis', ...memory(128), ...runLabels, 'redis:7-alpine'])
  let ready = false
  for (let waited = 0; waited < 60000 && !ready; waited += 2000) {
    ready = (await ledger.docker(['exec', names.postgres, 'pg_isready', '-U', 'c1'], { allowFailure: true })).status === 0
    if (!ready) await deps.sleep(2000)
  }
  if (!ready) return finish(c, 'postgres did not become ready')
  for (const sql of [`create database ${dbName}`, `alter database ${dbName} set merqloom.c1_buyer_binding = 'enabled'`]) {
    const r = await ledger.docker(['exec', names.postgres, 'psql', '-U', 'c1', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', sql], { allowFailure: true })
    if (r.status !== 0) return finish(c, `database setup exited ${r.status}`)
  }
  await ledger.start(names.runner, ['--network', network, ...memory(buildMiB), ...runLabels, '--entrypoint', 'sleep', ctx.images.deps, 'infinity'])
  const migrate = await ledger.docker(['exec', '-w', '/workspace/apps/backend', '-e', `DATABASE_URL=${ctx.databaseUrl}`, '-e', 'REDIS_URL=redis://redis:6379',
    names.runner, 'node_modules/.bin/medusa', 'db:migrate'], { allowFailure: true, timeout: 900000 })
  c.stages.push({ name: 'migrate-seed', exit: migrate.status })
  await ledger.docker(['rm', '-f', '-v', names.runner], { allowFailure: true })
  ledger.containers = ledger.containers.filter(name => name !== names.runner)
  if (migrate.status !== 0) return finish(c, `migrate-seed exited ${migrate.status}`)

  // Runtime stage: compiled backend and storefront, then the browser. Health is checked before any phase.
  // The fixture driver belongs to the candidate only. Order: backend, backend healthy, driver start (it needs the backend
  // container and its DATABASE_URL), then storefront with the driver's env, then browser, storefront healthy, open.
  // deps.fixtures is a factory: exec => driver. The driver's exec takes docker args without the 'docker' word, as ledger.docker does.
  const fixtures = sha === ctx.candidate && deps.fixtures ? deps.fixtures((args, options) => ledger.docker(args, options)) : undefined
  if (fixtures) ctx.drivers.set(sha, fixtures)
  c.fixtures = Boolean(fixtures)
  await ledger.start(names.backend, ['--network', network, '--network-alias', 'backend', ...memory(1024), ...runLabels,
    ...envArgs({ DATABASE_URL: ctx.databaseUrl, REDIS_URL: 'redis://redis:6379', ...(fixtures?.backendEnv?.() ?? {}) }),
    '-w', '/workspace/apps/backend/.medusa/server',
    ctx.images.deps, 'node', '../../node_modules/@medusajs/cli/cli.js', 'start', '--host', '0.0.0.0', '--port', '19000'])
  runtimeNames.push(names.backend)
  if (!await healthy(ledger, names.backend, 'http://127.0.0.1:19000/health', deps)) return finish(c, 'backend did not become healthy')
  if (fixtures) {
    c.fixtureStarted = true
    // The driver's start resolves with its ready report ({ database, adapter }) and throws on failure: no ok flag.
    try { c.fixtureReady = await fixtures.start({ backend: names.backend }) } catch (error) { return finish(c, `fixture driver did not start: ${error.message}`) }
  }
  const storefrontEnv = fixtures ? fixtures.storefrontEnv() : { MEDUSA_BACKEND_URL: 'http://backend:19000' }
  await ledger.start(names.storefront, ['--network', network, '--network-alias', 'storefront', ...memory(512), ...runLabels,
    ...envArgs({ ...storefrontEnv, APP_BASE_URL: 'http://127.0.0.1:8000', MERQLOOM_LOOPBACK_HTTP: 'true' }),
    '-w', '/workspace/apps/storefront', ctx.images.deps, 'node_modules/.bin/next', 'start', '-p', '8000'])
  runtimeNames.push(names.storefront)
  await ledger.start(names.browser, ['--network', `container:${names.storefront}`, ...memory(1024), ...runLabels, ctx.images.browser, 'sleep', 'infinity'])
  runtimeNames.push(names.browser)
  if (!await healthy(ledger, names.storefront, 'http://127.0.0.1:8000/store', deps)) return finish(c, 'storefront did not become healthy')
  // The body reads the storefront from the browser's own loopback, so the browser must open that URL before run-code.
  const opened = await ledger.docker(['exec', names.browser, 'playwright-cli', 'open', 'http://127.0.0.1:8000/store'], { allowFailure: true, timeout: 120000 })
  if (opened.status !== 0) return finish(c, `playwright-cli open exited ${opened.status}`)

  // Stock is read from the disposable fixture and must cover the phases before any phase runs.
  try { assertStock(await deps.stockRows(names.postgres), ctx.requiredSkus) } catch (error) { return finish(c, `stock: ${error.message}`) }
  // Fixtures are the driver's: it arms and disarms per phase, through the hooks. The base run has none.
  const phaseCtx = { namespace: ctx.namespace, run: ctx.run, backendUrl: 'http://backend:19000', storefrontUrl: 'http://127.0.0.1:8000' }
  const plannedPhases = sha === ctx.base ? basePhases : candidatePhases
  const body = await deps.bodyFor(sha)
  for (const phase of plannedPhases) {
    await sample(ledger, runtimeNames, c.peaks, oom)
    try {
      await fixtures?.beforePhase?.(phase, { ...phaseCtx, phase })
      const source = browserSource(body, { phase, run: ctx.run })
      const file = `scripts/phase-${phase}.js`
      const written = await ledger.docker(['exec', '-i', names.browser, 'sh', '-c', `cat > /work/${file}`], { input: source })
      if (written.status !== 0) throw new Error(`writing the phase file exited ${written.status}`)
      const exec = await ledger.docker(['exec', names.browser, 'playwright-cli', 'run-code', `--filename=${file}`], { allowFailure: true, timeout: 900000 })
      if (exec.status !== 0) throw new Error(`run-code exited ${exec.status}`)
      const result = resultBlock(exec.stdout)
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

function finish(c, error, ok = false) {
  if (error) c.error = error
  c.ok = !error && ok
  return c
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
  const report = { namespace, run, admissionMiB: RUNTIME_ADMISSION_MIB, candidates: [], ok: false, cleanup: null }
  const release = deps.lock(namespace)
  try {
    await deps.guard(input.images.deps, { label: `merqloom.c1-edit=${namespace}`, run: `merqloom.c1-edit-run=${run}` })
    const secrets = deps.secrets()
    const ctx = { namespace, run, base, candidate, drivers, images: input.images, secrets, requiredSkus: input.requiredSkus ?? [],
      databaseUrl: `postgres://c1:${secrets.password}@postgres:5432/${dbName}` }
    for (const sha of [base, candidate]) {
      const candidate = await runCandidate(sha, ctx, deps, ledger, report)
      if (candidate.fixtureStarted && ctx.drivers.get(sha)) {
        // The driver stops before any container is removed: its sessions, lock and adapter die with the backend container anyway.
        const stopped = await ctx.drivers.get(sha).stop().catch(error => ({ ok: false, errors: [error.message] }))
        candidate.fixtureStop = stopped
        if (!stopped?.ok) candidate.ok = false
      }
      if (candidate.browserContainer && deps.copyOut) {
        const copied = await deps.copyOut(candidate.browserContainer, sha).then(() => true, () => false)
        candidate.copiedOut = copied
        if (!copied) candidate.ok = false
      }
      report.cleanup = await ledger.teardown()
      if (!report.cleanup.clean) break
    }
    report.ok = report.candidates.length === 2 && report.candidates.every(c => c.ok) && report.cleanup?.clean === true
  } catch (error) {
    report.error = error.message
  } finally {
    // A driver that started but was never stopped (an exception mid-run) is stopped here, before any container is removed.
    for (const candidate of report.candidates) {
      if (candidate.fixtureStarted && !candidate.fixtureStop && drivers.get(candidate.sha)) {
        candidate.fixtureStop = await drivers.get(candidate.sha).stop().catch(error => ({ ok: false, errors: [error.message] }))
        if (!candidate.fixtureStop?.ok) candidate.ok = false
      }
    }
    if (!report.cleanup) report.cleanup = await ledger.teardown()
    report.ok = report.ok && report.cleanup.clean
    release()
  }
  return report
}

// The real subprocess runner: argv only, no shell, a timeout, and stdout and stderr kept in memory and never printed.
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
export function realDeps({ env, candidate, outDir, repoRoot, database = 'c1_buyer_binding_fresh' }) {
  return {
    env,
    exec: execReal,
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    lock: acquireLock,
    guard: (tag, target) => runnerGuard(tag, target),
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
    secrets: () => ({ password: randomBytes(16).toString('hex') }),
    copyOut: async (container, sha) => {
      const dir = path.join(outDir, sha, 'screenshots')
      mkdirSync(dir, { recursive: true })
      const r = await execReal(['docker', 'cp', `${container}:/work/out/.`, dir])
      if (r.status !== 0) throw new Error(`copying screenshots exited ${r.status}`)
    },
    stockRows: async postgres => {
      const sql = "select ii.sku, il.stocked_quantity - il.reserved_quantity from inventory_level il join inventory_item ii on ii.id = il.inventory_item_id where il.deleted_at is null and ii.deleted_at is null"
      const r = await execReal(['docker', 'exec', postgres, 'psql', '-U', 'c1', '-d', database, '-At', '-F', '|', '-c', sql])
      if (r.status !== 0) throw new Error(`reading stock exited ${r.status}`)
      return r.stdout.split('\n').filter(Boolean).map(line => { const [sku, available] = line.split('|'); return { sku, available: Number(available) } })
    },
  }
}
