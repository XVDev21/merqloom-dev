// C1-EDIT-1 · the live browser run, as code. NOT READY FOR A RUN: see preflightGaps in the report for what is still open.
// Every subprocess goes through deps.exec(argv), so the lifecycle is exercised offline with fakes. Live invocation is refused
// unless deps.env carries the admission token the caller supplies. There is no command-line entry point.
// Order: admission, pins (exact commits, candidate carries the body, driver and owner-edit server), browser image (through the
// caller's helper), synthetic certificate on the host, then per candidate: stage build worker, commit image, migration (proof
// inputs only), seed-derived binding, live stock gate, issuer, backend, driver, storefront, browser, phases, teardown.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertStock, browserSource, checkResult, phases } from './c1-edit-browser-run.mjs'
import { acquireLock, guard as runnerGuard } from './c1-edit-runner.mjs'
import { setDeadline } from './c1-transfer-matrix-runner.mjs'
import { assertStages, browserRecipe, labels, RUNTIME_ADMISSION_MIB, services, stages } from './c1-edit-stack.mjs'
import { backendCorsEnv, builtTag, issuerClientId, caCertPath, caDirName, caMountArgs, dbName, deriveBinding, faultHook, hookPresenceArgs, issuerArgs, issuerCertArgs, issuerDirName, issuerHost, issuerUrl, migrationEnv, pinCommands, runtimeEnrichment, sourceWriteArgs, stageName, storefrontAuthEnv } from './c1-edit-stage.mjs'

export const admissionEnv = 'MERQLOOM_C1_EDIT_ADMITTED'
export const phaseOrder = phases.filter(phase => phase !== 'visual')
const basePhases = ['before']
const candidatePhases = phaseOrder.filter(phase => phase !== 'before')
const buildMiB = 2500
const healthBudgetMs = 120000
const envArgs = env => Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`])
const memory = mib => ['--memory', `${mib}m`, '--memory-swap', `${mib}m`]

// What is still not executable before a live run. Reported with every run so nobody mistakes the module for ready.
// The migrate env differences from the proven transfer-matrix environment() (scripts/c1-transfer-matrix-runner.mjs 155-175). Listed so the
// migrate log can be matched to them. The env is NOT changed here: the diagnostic run first captures the log.
export const migrateEnvGaps = [
  'migrate env vs transfer-matrix environment(): NODE_ENV=production is set here and not there (suspected: migrate runs from apps/backend source, and production mode may change config and script loading)',
  'migrate env vs transfer-matrix environment(): MERQLOOM_CHECKOUT_SECRET and MERQLOOM_CHECKOUT_MODE=simulation are missing here',
  'migrate env vs transfer-matrix environment(): MERQLOOM_C1_BINDING_ISSUER and MERQLOOM_C1_BINDING_SECRET are missing at migrate time here',
  'migrate env vs transfer-matrix environment(): STORE_CORS, ADMIN_CORS and AUTH_CORS are missing here',
  'migrate env vs transfer-matrix environment(): MEDUSA_DISABLE_TELEMETRY=true is missing here',
]

// Redaction for anything a report keeps from a container: every generated value is replaced, not only the token.
export function redactSecrets(text, values) {
  let out = String(text)
  for (const value of values) if (typeof value === 'string' && value.length > 0) out = out.split(value).join('[redacted]')
  return out
}

// The last lines of a container's output (stdout, then stderr).
export function tailLines(text, count = 60) {
  return String(text).split('\n').slice(-count).join('\n')
}

export const preflightGaps = [
  ...migrateEnvGaps,
  'the candidate SHA must carry the fixture driver and the browser body together: they are on different branches today (feat/c1-edit-server at da308e7, feat/c1-edit-account at d7e5b25); an integration commit is needed, and it is for U and S to make',
  'the sign-out in the edit phase looks up the issuer discovery document (S, static read): the synthetic issuer serves it for both runs, reached through the mounted CA; not exercised live',
  'the browser image: the caller supplies deps.browserImage (U\'s ensureBrowserImage from feat/c1-edit-account); nothing in this worktree imports it',
  'stock: the required SKUs are read live after the seed; the live read has not run',
  'peaks and RSS: sampled during builds and phases; not measured on this host; calibration outputs',
  'the guard runs on the local host through the runner\'s guard; its output is recorded, not interpreted here',
]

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
  async gone(kind, name) { return (await this.docker([kind, 'inspect', name], { allowFailure: true })).status !== 0 }
  async start(name, args) { this.containers.push(name); return this.docker(['run', '--detach', '--name', name, ...args]) }
  async network(name) { this.networks.push(name); return this.docker(['network', 'create', '--internal', '--label', `merqloom.c1-edit-run=${this.run}`, name]) }
  async commit(container, tag) { this.images.push(tag); return this.docker(['commit', container, tag]) }
  async removeContainer(name) {
    const r = await this.docker(['rm', '-f', '-v', name], { allowFailure: true })
    if (r.status === 0 || await this.gone('container', name)) { this.containers = this.containers.filter(entry => entry !== name); return true }
    return false
  }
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

// Memory peaks and OOM flags from docker stats and inspect. Never prints raw output.
export async function sample(ledger, containers, peaks, oom) {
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

async function healthy(ledger, container, url, deps) {
  const script = `fetch(${JSON.stringify(url)}).then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))`
  for (let waited = 0; waited < healthBudgetMs; waited += 2000) {
    const r = await ledger.docker(['exec', container, 'node', '-e', script], { allowFailure: true })
    if (r.status === 0) return true
    await deps.sleep(2000)
  }
  return false
}

const exists = async (ledger, container, flag, target) => (await ledger.docker(['exec', container, 'test', flag, target], { allowFailure: true })).status === 0

function finish(c, error, ok = false) {
  if (error) c.error = error
  c.ok = !error && ok
  return c
}

// The host/VM guard, with the runner's own rules, before each build and before runtime. A breach is recorded and stops this candidate.
async function checkGuard(deps, ctx, c, when) {
  let detail
  try {
    detail = await deps.guard(ctx.images.deps, { label: `merqloom.c1-edit=${ctx.namespace}`, run: `merqloom.c1-edit-run=${ctx.run}` })
  } catch (error) {
    c.guards.push({ when, passed: false, error: error.message })
    throw new Error(`guard breach ${when}: ${error.message}`)
  }
  c.guards.push({ when, passed: true, detail: detail ?? null })
}

// One candidate (or the base) on one stack, from source staging to teardown.
async function runCandidate(sha, ctx, deps, ledger, report) {
  const candidate = sha === ctx.candidate
  const c = { sha, candidate, stages: [], phases: {}, peaks: {}, oom: [], guards: [], ok: false }
  report.candidates.push(c)
  const r8 = ctx.run.slice(0, 8)
  const names = { backend: `${ctx.namespace}-backend-${r8}`, storefront: `${ctx.namespace}-storefront-${r8}`, browser: `${ctx.namespace}-browser-${r8}`,
    postgres: `${ctx.namespace}-pg-${r8}`, redis: `${ctx.namespace}-redis-${r8}`, runner: `${ctx.namespace}-runner-${r8}`, issuer: `${ctx.namespace}-issuer-${r8}` }
  const network = `${ctx.namespace}-net-${r8}`
  const stage = stageName(ctx.namespace, ctx.run, sha)
  const tag = builtTag(ctx.run, sha)
  c.browserContainer = names.browser
  c.image = tag
  const runLabels = labels(ctx.namespace, ctx.run).flatMap(entry => ['--label', entry])
  const exec = (args, options) => ledger.docker(args, options)
  const oom = new Set()
  const runtimeNames = []

  // Migration inputs first: a refusal (non-disposable database, bad boot secrets) costs nothing.
  let migration
  try {
    migration = migrationEnv({ candidate, databaseUrl: ctx.databaseUrl, redisUrl: 'redis://redis:6379', bootSecrets: { jwt: ctx.secrets.bootJwt, cookie: ctx.secrets.bootCookie } })
  } catch (error) { return finish(c, error.message) }

  const fixtures = candidate && deps.fixtures ? deps.fixtures(exec) : undefined
  if (candidate && !fixtures) return finish(c, 'the candidate needs the fixture driver: its hook is part of the candidate build')
  if (fixtures) ctx.drivers.set(sha, fixtures)
  c.fixtures = Boolean(fixtures)
  const hookFiles = fixtures ? fixtures.sourceFiles() : []

  // Stage: no network, memory-capped, the source from git archive. Samples are taken around each build.
  await ledger.start(stage, ['--network', 'none', ...memory(buildMiB), ...runLabels, ctx.images.deps, 'sleep', 'infinity'])
  const archive = await deps.archive(sha)
  const copied = await exec(['cp', '-', `${stage}:/workspace`], { input: archive, allowFailure: true, timeout: 600000 })
  c.stages.push({ name: 'stage-source', exit: copied.status })
  if (copied.status !== 0) return finish(c, `staging the source exited ${copied.status}`)
  if (!await exists(ledger, stage, '-f', '/workspace/apps/backend/package.json')) return finish(c, 'the staged source has no backend package.json')
  if (candidate) {
    if (hookFiles.length !== 1 || hookFiles[0].path !== faultHook) return finish(c, 'the driver must supply exactly one hook file at the fixed path')
    const written = await exec(sourceWriteArgs(stage, hookFiles[0]), { input: hookFiles[0].content, allowFailure: true, timeout: 30000 })
    if (written.status !== 0) return finish(c, `writing the fault hook exited ${written.status}`)
  }
  const presence = await exec(hookPresenceArgs(stage), { allowFailure: true })
  if (presence.status !== (candidate ? 0 : 1)) return finish(c, `the fault hook is ${candidate ? 'missing from' : 'present in'} the ${candidate ? 'candidate' : 'base'} stage`)

  try { await checkGuard(deps, ctx, c, 'before the build') } catch (error) { return finish(c, error.message) }
  const backendBuild = await exec(['exec', '-w', '/workspace/apps/backend', stage, 'node_modules/.bin/medusa', 'build'], { allowFailure: true, timeout: 900000 })
  c.stages.push({ name: 'backend-build', exit: backendBuild.status })
  await sample(ledger, [stage], c.peaks, oom)
  if (backendBuild.status !== 0) return finish(c, `backend-build exited ${backendBuild.status}`)
  const storefrontBuild = await exec(['exec', '-w', '/workspace/apps/storefront', stage, 'node_modules/.bin/next', 'build'], { allowFailure: true, timeout: 900000 })
  c.stages.push({ name: 'storefront-build', exit: storefrontBuild.status })
  await sample(ledger, [stage], c.peaks, oom)
  if (storefrontBuild.status !== 0) return finish(c, `storefront-build exited ${storefrontBuild.status}`)
  if (!await exists(ledger, stage, '-d', '/workspace/apps/backend/.medusa/server')) return finish(c, 'the backend build left no .medusa/server')
  if (!await exists(ledger, stage, '-d', '/workspace/apps/storefront/.next')) return finish(c, 'the storefront build left no .next')

  const committed = await ledger.commit(stage, tag)
  if (committed.status !== 0) return finish(c, `committing the built image exited ${committed.status}`)
  const outputInImage = await exec(['run', '--rm', '--network', 'none', ...memory(256), ...runLabels, '--entrypoint', 'sh', tag, '-c',
    'test -d /workspace/apps/backend/.medusa/server && test -d /workspace/apps/storefront/.next && test -d /workspace/node_modules'], { allowFailure: true, timeout: 120000 })
  if (outputInImage.status !== 0) return finish(c, 'the committed image lacks the compiled output')
  const hookInImage = await exec(['run', '--rm', '--network', 'none', ...memory(256), ...runLabels, '--entrypoint', 'sh', tag, '-c',
    `test -e "/workspace/${faultHook}"`], { allowFailure: true, timeout: 120000 })
  if (hookInImage.status !== (candidate ? 0 : 1)) return finish(c, 'the committed image hook does not match the candidate')
  if (!await ledger.removeContainer(stage)) c.stageKept = true

  // Migrate-seed: PG, Redis, database, then the migration from the committed image with the migration inputs only.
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
  await ledger.start(names.runner, ['--network', network, ...memory(buildMiB), ...runLabels, ...envArgs(migration), '--entrypoint', 'sleep', tag, 'infinity'])
  const migrate = await exec(['exec', '-w', '/workspace/apps/backend', ...envArgs(migration), names.runner, 'node_modules/.bin/medusa', 'db:migrate'],
    { allowFailure: true, timeout: 900000 })
  c.stages.push({ name: 'migrate-seed', exit: migrate.status, tail: redactSecrets(tailLines(`${migrate.stdout ?? ''}\n${migrate.stderr ?? ''}`), [...Object.values(ctx.secrets), ctx.databaseUrl]) })
  if (!await ledger.removeContainer(names.runner)) c.runnerKept = true
  // Diagnostic stop: whatever the result, the base stops here and the run is cleaned up.
  if (ctx.stopAfter === 'base-migrate-seed' && sha === ctx.base) return finish(c, `stopped after base migrate-seed by request (migrate exit ${migrate.status})`)
  if (migrate.status !== 0) return finish(c, `migrate-seed exited ${migrate.status}`)

  // Binding from the seed: exactly one live store and one default channel, as the transfer matrix runner reads them.
  let binding
  try {
    binding = deriveBinding(await deps.storeRows(names.postgres), await deps.channelRows(names.postgres))
  } catch (error) { return finish(c, `binding: ${error.message}`) }
  // Real stock before anything in the runtime starts: a short SKU stops the candidate here.
  try { assertStock(await deps.stockRows(names.postgres), ctx.requiredSkus) } catch (error) { return finish(c, `stock: ${error.message}`) }

  // The publishable key the storefront sends with every store call: read from the seeded database, exactly one, never printed.
  let publishable
  try {
    const keys = await deps.publishableRows(names.postgres)
    if (keys.length !== 1) throw new Error(`expected one publishable key, found ${keys.length}`)
    publishable = keys[0]
  } catch (error) { return finish(c, `publishable key: ${error.message}`) }

  let runtimeEnv
  try {
    runtimeEnv = { ...migration, ...runtimeEnrichment({ secret: ctx.secrets.bindingSecret, issuer: issuerUrl, store: binding.store,
      channel: binding.channel, caCertPath }) }
  } catch (error) { return finish(c, error.message) }
  c.binding = { store: binding.store, channel: binding.channel }

  // Issuer: the synthetic buyer issuer from the candidate image, reachable only as buyer.example.test; key and certificate read-only.
  await ledger.start(names.issuer, issuerArgs({ network, scratch: ctx.scratch, image: tag, labels: runLabels, memory: services.issuer.memory }))
  runtimeNames.push(names.issuer)

  try { await checkGuard(deps, ctx, c, 'before runtime') } catch (error) { return finish(c, error.message) }
  // Runtime: backend (image, runtime env, CA mount), its health, the issuer's discovery seen from the backend, the driver, storefront, browser.
  await ledger.start(names.backend, ['--network', network, '--network-alias', 'backend', ...memory(1024), ...runLabels, ...caMountArgs(ctx.scratch),
    ...envArgs({ ...runtimeEnv, ...backendCorsEnv, ...(fixtures?.backendEnv?.() ?? {}) }),
    '-w', '/workspace/apps/backend/.medusa/server', tag, 'node', '../../node_modules/@medusajs/cli/cli.js', 'start', '--host', '0.0.0.0', '--port', '19000'])
  runtimeNames.push(names.backend)
  if (!await healthy(ledger, names.backend, 'http://127.0.0.1:19000/health', deps)) return finish(c, 'backend did not become healthy')
  if (!await exists(ledger, names.backend, '-d', '/workspace/apps/backend/.medusa/server')) return finish(c, 'the runtime backend lacks the compiled output')
  if (!await healthy(ledger, names.backend, `${issuerUrl}.well-known/openid-configuration`, deps)) return finish(c, 'the synthetic issuer is not reachable from the backend')
  if (fixtures) {
    c.fixtureStarted = true
    try { c.fixtureReady = await fixtures.start({ backend: names.backend }) } catch (error) { return finish(c, `fixture driver did not start: ${error.message}`) }
  }
  const storefrontEnv = fixtures ? fixtures.storefrontEnv() : { MEDUSA_BACKEND_URL: 'http://backend:19000' }
  await ledger.start(names.storefront, ['--network', network, '--network-alias', 'storefront', ...memory(512), ...runLabels, ...caMountArgs(ctx.scratch),
    ...envArgs({ ...runtimeEnv, ...storefrontEnv, MEDUSA_PUBLISHABLE_KEY: publishable, MERQLOOM_REDIS_URL: 'redis://redis:6379', ...storefrontAuthEnv({ domain: issuerHost, clientId: ctx.secrets.authClientId,
      clientSecret: ctx.secrets.authClientSecret, authSecret: ctx.secrets.authSecret, appBaseUrl: 'http://127.0.0.1:8000/' }) }),
    '-w', '/workspace/apps/storefront', tag, 'node_modules/.bin/next', 'start', '-p', '8000'])
  runtimeNames.push(names.storefront)
  await ledger.start(names.browser, ['--network', `container:${names.storefront}`, ...memory(1024), ...runLabels, ctx.images.browser, 'sleep', 'infinity'])
  runtimeNames.push(names.browser)
  if (!await healthy(ledger, names.storefront, 'http://127.0.0.1:8000/store', deps)) return finish(c, 'storefront did not become healthy')
  const opened = await exec(['exec', names.browser, 'playwright-cli', 'open', 'http://127.0.0.1:8000/store'], { allowFailure: true, timeout: 120000 })
  if (opened.status !== 0) return finish(c, `playwright-cli open exited ${opened.status}`)

  const phaseCtx = { namespace: ctx.namespace, run: ctx.run, backendUrl: 'http://backend:19000', storefrontUrl: 'http://127.0.0.1:8000' }
  const plannedPhases = candidate ? candidatePhases : basePhases
  const body = await deps.bodyFor(ctx.candidate) // the browser spec is the same for both runs: read it from the candidate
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

export function resultBlock(stdout) {
  const text = String(stdout)
  if (text.includes('### Error')) throw new Error('the run reported an error block')
  const match = /### Result\n([\s\S]*?)(?:\n### |$)/.exec(text)
  if (!match) throw new Error('the run printed no result block')
  return JSON.parse(match[1].trim())
}

// Refuses before any container exists when the pins are not exact: each commit is a commit, the candidate carries what it must,
// and both SHAs equal the expected pins the caller supplied.
export async function checkPins({ base, candidate, expectedPins, exec, repoRoot }) {
  if (!expectedPins || expectedPins.base !== base || expectedPins.candidate !== candidate) throw new Error('the SHAs are not the expected pins')
  for (const check of pinCommands({ base, candidate })) {
    const r = await exec(check.argv, { allowFailure: true, cwd: repoRoot })
    const passed = check.expect === 'commit' ? r.stdout.trim() === 'commit' : r.status === check.expect
    if (!passed) throw new Error(`pin check failed: ${check.label}`)
  }
  return true
}

export async function runLive(input) {
  const { namespace, run, base, candidate, admissionToken, deps } = input
  if (!admitted(deps.env, admissionToken)) throw new Error('live run refused: no supervised admission')
  labels(namespace, run)
  for (const sha of [base, candidate]) if (!/^[0-9a-f]{7,40}$/.test(sha ?? '')) throw new Error('a commit SHA is required for base and candidate')
  if (!Array.isArray(input.requiredSkus) || input.requiredSkus.length === 0) throw new Error('requiredSkus is required: an empty list would pass the stock check trivially')
  const admissionMiB = input.admissionMiB ?? RUNTIME_ADMISSION_MIB
  assertStages(stages, admissionMiB)
  await checkPins({ base, candidate, expectedPins: input.expectedPins, exec: deps.exec, repoRoot: deps.repoRoot })
  const ledger = new Ledger(deps, run)
  const drivers = new Map()
  const report = { namespace, run, admissionMiB, stopAfter: input.stopAfter ?? null, pins: { base, candidate }, candidates: [], ok: false, cleanup: null,
    preflight: preflightGaps, guard: null, browserImage: null }
  const release = deps.lock(namespace)
  let scratch = null
  try {
    report.guard = { ran: true, detail: (await deps.guard(input.images.deps, { label: `merqloom.c1-edit=${namespace}`, run: `merqloom.c1-edit-run=${run}` })) ?? null }
    const images = { ...input.images }
    if (deps.browserImage) {
      const record = await deps.browserImage({ depsImage: images.deps, recipe: browserRecipe(images.deps), exec: deps.exec, labels: labels(namespace, run) })
      images.browser = record.id
      report.browserImage = { id: record.id, chromium: record.chromium, playwrightCli: record.playwrightCli }
    }
    if (!images.browser) throw new Error('the browser image is required: supply deps.browserImage or images.browser')
    scratch = deps.scratchDir()
    const cert = await deps.exec(issuerCertArgs(scratch), { allowFailure: true, timeout: 120000 })
    if (cert.status !== 0) throw new Error(`the synthetic certificate exited ${cert.status}`)
    const secrets = deps.secrets()
    const ctx = { namespace, run, base, candidate, drivers, images, secrets, scratch, requiredSkus: input.requiredSkus, stopAfter: input.stopAfter,
      // sslmode=disable: @medusajs/utils 2.25.1 asks for SSL on any URL it doesn't recognise as local, and this Postgres has none.
      databaseUrl: `postgres://c1:${secrets.password}@postgres:5432/${dbName}?sslmode=disable` }
    for (const sha of [base, candidate]) {
      const result = await runCandidate(sha, ctx, deps, ledger, report)
      if (result.fixtureStarted && drivers.get(sha)) {
        result.fixtureStop = await drivers.get(sha).stop().catch(error => ({ ok: false, errors: [error.message] }))
        if (!result.fixtureStop?.ok) result.ok = false
      }
      if (result.browserContainer && deps.copyOut) {
        result.copiedOut = await deps.copyOut(result.browserContainer, sha).then(() => true, () => false)
        if (!result.copiedOut) result.ok = false
      }
      report.cleanup = await ledger.teardown()
      // Stop rule: a failed run (guard breach, OOM, non-zero exit, failed cleanup) ends the whole run; nothing else starts.
      if (!result.ok || !report.cleanup.clean) break
    }
    report.ok = report.candidates.length === 2 && report.candidates.every(c => c.ok) && report.cleanup?.clean === true
  } catch (error) {
    report.error = error.message
  } finally {
    for (const result of report.candidates) {
      if (result.fixtureStarted && !result.fixtureStop && drivers.get(result.sha)) {
        result.fixtureStop = await drivers.get(result.sha).stop().catch(error => ({ ok: false, errors: [error.message] }))
        if (!result.fixtureStop?.ok) result.ok = false
      }
    }
    report.cleanup = await ledger.teardown()
    if (scratch) {
      try { deps.cleanScratch(scratch) } catch (error) { report.cleanup.errors.push(`scratch: ${error.message}`); report.cleanup.clean = false }
    }
    report.ok = report.ok && report.cleanup.clean
    release()
  }
  return report
}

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
// The runner's docker helpers take their timeout from a deadline that the runner's own main sets. The live path has no main, so
// without this the guard's docker call asks for an infinite timeout and Node rejects it (run 73a526820298bd3e, before any container).
export function guardWithDeadline(guardFn, now = Date.now) {
  return (tag, target) => {
    setDeadline(now() + 300000)
    return guardFn(tag, target)
  }
}

export function realDeps({ env, outDir, repoRoot, browserImage }) {
  const hex = () => randomBytes(32).toString('hex')
  return {
    env,
    repoRoot,
    exec: execReal,
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    lock: acquireLock,
    guard: guardWithDeadline((tag, target) => runnerGuard(tag, target)),
    browserImage,
    scratchDir: () => {
      const dir = path.join(outDir, 'issuer-scratch')
      mkdirSync(path.join(dir, issuerDirName), { recursive: true, mode: 0o700 })
      mkdirSync(path.join(dir, caDirName), { recursive: true, mode: 0o755 })
      return dir
    },
    cleanScratch: dir => rmSync(dir, { recursive: true, force: true }),
    archive: async sha => {
      mkdirSync(outDir, { recursive: true })
      const file = path.join(outDir, `${sha}.tar`)
      const r = await execReal(['git', 'archive', '--format=tar', '-o', file, sha], { cwd: repoRoot })
      if (r.status !== 0) throw new Error(`git archive exited ${r.status}`)
      const bytes = readFileSync(file)
      rmSync(file, { force: true })
      return bytes
    },
    bodyFor: async sha => {
      const r = await execReal(['git', 'show', `${sha}:scripts/c1-edit-browser.js`], { cwd: repoRoot })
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
    // Fresh per-run values; none is printed or reported.
    secrets: () => ({ password: randomBytes(16).toString('hex'), bindingSecret: hex(), bootJwt: hex(), bootCookie: hex(), authSecret: hex(),
      authClientId: issuerClientId, authClientSecret: hex() }),
    publishableRows: async postgres => lines(await execReal(['docker', 'exec', postgres, 'psql', '-U', 'c1', '-d', dbName, '-At', '-c', "select token from api_key where type = 'publishable' and deleted_at is null and revoked_at is null"])),
    storeRows: async postgres => lines(await execReal(['docker', 'exec', postgres, 'psql', '-U', 'c1', '-d', dbName, '-At', '-c', 'select id from store'])),
    channelRows: async postgres => lines(await execReal(['docker', 'exec', postgres, 'psql', '-U', 'c1', '-d', dbName, '-At', '-c', 'select default_sales_channel_id from store'])),
    stockRows: async postgres => {
      const sql = 'select ii.sku, il.stocked_quantity - il.reserved_quantity from inventory_level il join inventory_item ii on ii.id = il.inventory_item_id where il.deleted_at is null and ii.deleted_at is null'
      const r = await execReal(['docker', 'exec', postgres, 'psql', '-U', 'c1', '-d', dbName, '-At', '-F', '|', '-c', sql])
      if (r.status !== 0) throw new Error(`reading stock exited ${r.status}`)
      return r.stdout.split('\n').filter(Boolean).map(line => { const [sku, available] = line.split('|'); return { sku, available: Number(available) } })
    },
  }
}

function lines(result) {
  if (result.status !== 0) throw new Error(`reading the seeded database exited ${result.status}`)
  return result.stdout.split('\n').map(value => value.trim()).filter(Boolean)
}
