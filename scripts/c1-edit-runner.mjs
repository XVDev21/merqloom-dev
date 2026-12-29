#!/usr/bin/env node
// C1-EDIT-1 · sibling runner for the owner-edit lifecycle, backend only: LC1 (migration lifecycle on one disposable
// database), LD2 (on an incomplete schema, the three-flag schema-only db:migrate --skip-scripts --skip-links --skip-search exits 0,
// while --skip-scripts alone exits 1 (run 2), and the full db:migrate, which loads the app through db:migrate:scripts, refuses it;
// verified by run 3, 30/30) and LD1 (a started service refuses an incomplete schema, with a
// complete-schema control). It reuses the transfer runner's provisioning, image validation, labels, network, services,
// environment, secrets, run wrappers and cleanup from scripts/c1-transfer-matrix-runner.mjs, and adds its own lifecycle,
// the shared heavy lock (c5-heavy.lock) and the host/VM guard.
//
// It runs the HEAD of the checkout it is started from, so the checkout must contain the owner-edit module
// (apps/backend/src/modules/buyer-owner-edit). It never reads or writes a host database and publishes no port.
//
// Usage: node scripts/c1-edit-runner.mjs [--namespace c1e-q] [--timeout 1800] [--fail-after <step>]
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { docker, environment, image, owned, run, runAsync, secrets, setDeadline } from './c1-transfer-matrix-runner.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const LOCK = path.join(os.homedir(), 'merqloom-dev/.git/merqloom-handoffs/c5-heavy.lock')
const checkpoints = ['preflight', 'lock', 'logs', 'image', 'guard', 'network', 'services', 'source', 'lifecycle']
const MODULE = 'apps/backend/src/modules/buyer-owner-edit/index.ts'
const started = Date.now()
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const say = line => console.log(`[c1-edit ${Math.round((Date.now() - started) / 1000)}s] ${line}`)

function options(argv) {
  const result = { namespace: 'c1e-q', timeout: 1800, failAfter: undefined }
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index]
    const value = () => {
      if (index + 1 >= argv.length) throw new Error(`${flag} needs a value`)
      return argv[++index]
    }
    if (flag === '--namespace') result.namespace = value()
    else if (flag === '--timeout') result.timeout = Number(value())
    else if (flag === '--fail-after') result.failAfter = value()
    else throw new Error(`Unknown option ${flag}`)
  }
  if (!/^c1e[a-z0-9]*-[a-z0-9-]{1,22}$/.test(result.namespace)) throw new Error('The namespace must look like c1e-q')
  if (!Number.isSafeInteger(result.timeout) || result.timeout < 60 || result.timeout > 3600) throw new Error('--timeout must be 60-3600 seconds')
  if (result.failAfter !== undefined && !checkpoints.includes(result.failAfter)) throw new Error(`--fail-after must be one of ${checkpoints.join(', ')}`)
  return result
}

// Redacts every known secret value from anything this runner prints or logs.
const redact = (text, values) => values.filter(Boolean).reduce((out, value) => out.split(value).join('[redacted]'), String(text))

function names(namespace) {
  return {
    label: `merqloom.c1-edit=${namespace}`,
    // Cleanup only ever touches this run's own resources, even if another run shares the namespace.
    run: `merqloom.c1-edit-run=${randomBytes(8).toString('hex')}`,
    network: `${namespace}-net`,
    postgres: `${namespace}-pg`,
    redis: `${namespace}-redis`,
    runner: `${namespace}-runner`,
  }
}

// The shared heavy lock: one heavy run at a time. The runner refuses when the file exists and removes only its own.
export function acquireLock(namespace) {
  fs.mkdirSync(path.dirname(LOCK), { recursive: true })
  let fd
  try {
    fd = fs.openSync(LOCK, 'wx')
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`the shared heavy lock is held (${LOCK}); no heavy run starts`)
    throw error
  }
  fs.writeSync(fd, JSON.stringify({ pid: process.pid, owner: 'Q', namespace, started: new Date().toISOString() }) + '\n')
  fs.closeSync(fd)
  return () => {
    try {
      if (JSON.parse(fs.readFileSync(LOCK, 'utf8')).pid === process.pid) fs.unlinkSync(LOCK)
    } catch {
      // Already gone or not ours: nothing to remove.
    }
  }
}

function preflight(target, namespace) {
  const status = run('git', ['status', '--porcelain', '--untracked-files=no', '--', 'apps/backend', 'scripts', 'package.json', 'pnpm-lock.yaml'])
  if (status.stdout.trim()) throw new Error('Commit or stash tracked changes under apps/backend or scripts first; the runner tests HEAD only')
  if (!/^[0-9a-f]{40}$/.test(run('git', ['rev-parse', 'HEAD']).stdout.trim())) throw new Error('Not a git checkout')
  if (!run('git', ['ls-files', '--', MODULE]).stdout.trim()) throw new Error(`HEAD has no ${MODULE}; run from the owner-edit head`)
  docker(['version', '--format', '{{.Server.Version}}'])
  const leftovers = owned(target.label)
  if (leftovers.containers.length || leftovers.networks.length || leftovers.volumes.length) {
    throw new Error(`Resources labelled ${target.label} already exist: ${JSON.stringify(leftovers)}. Remove them first; the runner never adopts a previous run`)
  }
  for (const name of [target.postgres, target.redis, target.runner]) {
    if (docker(['container', 'inspect', name], { allowFailure: true, quiet: true }).status === 0) {
      throw new Error(`Container ${name} exists without this run's label. Refusing a wrong target`)
    }
  }
  if (docker(['network', 'inspect', target.network], { allowFailure: true, quiet: true }).status === 0) {
    throw new Error(`Network ${target.network} exists without this run's label. Refusing a wrong target`)
  }
  // Canary preflight: a synthetic canary must be redacted before any probe output is printed.
  const canary = `canary-${randomBytes(8).toString('hex')}`
  if (redact(`probe ${canary}`, [canary]).includes(canary)) throw new Error('redaction preflight failed; refusing to print probe output')
  say(`preflight passed for namespace ${namespace}; canary redaction verified`)
}

const kib = (text, key) => {
  const match = new RegExp(`^${key}:\\s+(\\d+) kB`, 'm').exec(text)
  return match ? Number(match[1]) : Number.NaN
}

// The host/VM guard: host available memory, the Docker VM's memory read from a throwaway networkless container, PSI and
// swap-out. It must pass at two samples a minute apart; any failure refuses the run before anything heavy starts.
export async function guard(tag, target) {
  const sample = async () => {
    const host = kib(fs.readFileSync('/proc/meminfo', 'utf8'), 'MemAvailable') / 1048576
    const guestText = docker(['run', '--rm', '--label', target.label, '--label', target.run, '--memory', '64m', '--network', 'none', tag,
      'grep', 'MemAvailable', '/proc/meminfo'], { allowFailure: true, quiet: true }).stdout
    const guest = kib(guestText, 'MemAvailable') / 1048576
    const psi = Number(/^some avg10=([\d.]+)/m.exec(fs.readFileSync('/proc/pressure/memory', 'utf8'))?.[1] ?? Number.NaN)
    const swapBefore = Number(/^pswpout (\d+)/m.exec(fs.readFileSync('/proc/vmstat', 'utf8'))?.[1] ?? Number.NaN)
    await sleep(5000)
    const swapAfter = Number(/^pswpout (\d+)/m.exec(fs.readFileSync('/proc/vmstat', 'utf8'))?.[1] ?? Number.NaN)
    return { host, guest, psi, swaps: swapAfter - swapBefore }
  }
  const passes = s => s.host >= 2 && s.guest >= 5 && s.psi < 5 && s.swaps === 0
  const describe = s => `host ${s.host.toFixed(2)} GiB, guest ${s.guest.toFixed(2)} GiB, PSI ${s.psi}, swap-out ${s.swaps}`
  const first = await sample()
  if (!passes(first)) throw new Error(`guard failed (first sample): ${describe(first)}`)
  await sleep(55000)
  const second = await sample()
  if (!passes(second)) throw new Error(`guard failed (second sample): ${describe(second)}`)
  say(`guard passed twice, a minute apart: ${describe(second)}`)
}

// Runs inside the runner container, from stdin, one step at a time. Each step prints exactly one CHECK line.
const inside = String.raw`
import { createRequire } from 'node:module'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
const require = createRequire('/workspace/apps/storefront/package.json')
const { Client } = require('pg')
const [step, flag = 'no', expect = ''] = process.argv.slice(2)
const url = new URL(process.env.DATABASE_URL)
const admin = new URL(process.env.DATABASE_URL)
admin.pathname = '/postgres'
const dbName = url.pathname.slice(1)
if (!/^c1_buyer_binding_[a-z_]+$/.test(dbName)) { console.log('CHECK guard FAIL unexpected database name'); process.exit(3) }
const check = (name, pass, detail) => { console.log('CHECK ' + name + ' ' + (pass ? 'PASS' : 'FAIL') + ' ' + detail); return pass }
const query = async (target, sql) => { const c = new Client({ connectionString: target.toString() }); await c.connect(); try { return (await c.query(sql)).rows } finally { await c.end() } }
const waitForDatabase = async () => { for (let i = 0; i < 60; i++) { try { await query(admin, 'select 1'); return } catch { await new Promise(r => setTimeout(r, 1000)) } } throw new Error('postgres did not answer') }
const createFresh = async () => {
  await query(admin, 'create database ' + dbName)
  await query(admin, "alter database " + dbName + " set merqloom.c1_buyer_binding = 'enabled'")
}
const medusa = (args, timeout) => spawnSync('node_modules/.bin/medusa', args, {
  cwd: '/workspace/apps/backend', encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024,
  env: { ...process.env, MERQLOOM_C1_OWNER_EDIT_PROOF: flag },
})
const schema = async () => {
  const history = (await query(url, "select count(*)::int as n from mikro_orm_migrations where name = 'Migration20261229000100'"))[0].n
  const tables = (await query(url, "select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_name in ('buyer_owner_edit_lease', 'buyer_cart_totals')"))[0].n
  const fence = (await query(url, "select count(*)::int as n from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'cart_line_item' and t.tgname = 'merqloom_owner_edit_fence' and not t.tgisinternal"))[0].n
  const commit = (await query(url, "select count(*)::int as n from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'buyer_owner_edit_lease' and t.tgname = 'merqloom_owner_edit_commit' and not t.tgisinternal"))[0].n
  return { history, tables, fence, commit }
}
if (step === 'prepare') {
  const file = '/workspace/apps/backend/medusa-config.ts'
  const text = readFileSync(file, 'utf8')
  if (!text.includes('  logger: safeLogger,\n')) { check('prepare', false, 'medusa-config.ts changed; update the runner'); process.exit(3) }
  if (!text.includes('admin: { disable: true }')) writeFileSync(file, text.replace('  logger: safeLogger,\n', '  logger: safeLogger,\n  admin: { disable: true },\n'))
  check('prepare', true, 'admin UI disabled in the proof container only')
} else if (step === 'database' || step === 'reset') {
  await waitForDatabase()
  if (step === 'database') {
    const existing = (await query(admin, "select count(*)::int as n from pg_database where datname like 'c1_buyer_binding_%'"))[0].n
    if (existing !== 0) { check('database', false, 'refusing: a c1_buyer_binding database already exists'); process.exit(3) }
  } else {
    await query(admin, 'drop database if exists ' + dbName + ' with (force)')
  }
  await createFresh()
  const tables = (await query(url, "select count(*)::int as n from information_schema.tables where table_schema = 'public'"))[0].n
  check(step, tables === 0, 'fresh empty database ' + dbName + ' with the binding marker (tables ' + tables + ')')
} else if (step === 'build') {
  // The same build the published start command uses; the boot step starts from its output and nothing else.
  const r = spawnSync('node_modules/.bin/medusa', ['build'], { cwd: '/workspace/apps/backend', encoding: 'utf8', timeout: 900000, maxBuffer: 64 * 1024 * 1024 })
  check('build', r.status === 0 && existsSync('/workspace/apps/backend/.medusa/server'), 'medusa build exit ' + r.status +
    (r.status === 0 ? ', output present' : ' (see the run log)'))
} else if (step === 'migrate') {
  const r = medusa(['db:migrate'], 900000)
  check('migrate', r.status === 0, 'db:migrate with the edit flag ' + flag + ' exit ' + r.status + (r.status === 0 ? '' : ' (see the run log)'))
} else if (step === 'migrate-schema') {
  // Schema only. Run 2: --skip-scripts alone exits 1 on the incomplete schema, so the ok variant also skips links and search
  // (run 3: exit 0). A refusal must be exactly exit 1 with no signal, never a timeout or a kill.
  const args = ['db:migrate', '--skip-scripts']
  if (expect === 'ok') args.push('--skip-links', '--skip-search')
  const r = medusa(args, 900000)
  check('migrate-schema-' + expect, r.status === (expect === 'ok' ? 0 : 1) && !r.signal,
    args.join(' ') + ' with the edit flag ' + flag + ' exit ' + r.status + ' signal ' + (r.signal ?? 'none') + ', expected ' + expect)
} else if (step === 'migrate-full') {
  // The full command, which loads the app through db:migrate:scripts. expect=refused: the loader refuses the incomplete schema,
  // shown by a non-zero exit and only the fixed safe log line (no logger change). expect=ok: the same state with the switch off succeeds.
  const r = medusa(['db:migrate'], 900000)
  const safeLines = ((r.stdout || '') + (r.stderr || '')).split('\n').filter(line => line.includes('"event":"medusa_internal"')).length
  // A refusal is exactly exit 1 with no signal, plus the safe line; the switch-off control must exit 0.
  const pass = expect === 'refused' ? r.status === 1 && !r.signal && safeLines > 0 : r.status === 0 && !r.signal
  check('migrate-full-' + expect, pass, 'db:migrate with the edit flag ' + flag + ' exit ' + r.status + ', safe log lines ' + safeLines)
} else if (step === 'dropfence') {
  await query(url, 'drop trigger merqloom_owner_edit_fence on cart_line_item')
  check('dropfence', true, 'fence trigger dropped on cart_line_item (incomplete schema for LD1 and LD2)')
} else if (step === 'inspect') {
  const s = await schema()
  const detail = 'history ' + s.history + ', tables ' + s.tables + ', fence ' + s.fence + ', commit ' + s.commit
  const pass = expect === 'absent' ? s.history === 0 && s.tables === 0 && s.fence === 0 && s.commit === 0
    : expect === 'complete' ? s.history === 1 && s.tables === 2 && s.fence === 1 && s.commit === 1
    : s.history === 1 && s.fence === 0
  check('inspect-' + expect, pass, detail)
} else if (step === 'boot') {
  // The published start command, from the built output: the logger is safe by design, so the loader's own text never reaches
  // stdout. Refusal evidence is therefore behavioural and not text-based: no /health answer, a non-zero exit, and only the
  // fixed safe log line. expect=runs: /health answers 200 within the bound; the probe then stops the service.
  const cwd = '/workspace/apps/backend/.medusa/server'
  if (!existsSync(cwd)) { check('boot-' + expect, false, 'no built output: the build step did not run'); process.exit(3) }
  const child = spawn(process.execPath, ['../../node_modules/@medusajs/cli/cli.js', 'start', '--host', '127.0.0.1', '--port', '19000'], {
    cwd, env: { ...process.env, MERQLOOM_LOOPBACK_HTTP: 'true', NODE_ENV: 'production', MERQLOOM_C1_OWNER_EDIT_PROOF: flag },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let out = ''
  child.stdout.on('data', chunk => { out += chunk })
  child.stderr.on('data', chunk => { out += chunk })
  const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })))
  let ready = false
  let stoppedByProbe = false
  const deadline = Date.now() + 150000
  while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) {
    try {
      const response = await fetch('http://127.0.0.1:19000/health', { signal: AbortSignal.timeout(2000) })
      if (response.status === 200) { ready = true; break }
    } catch {
      // Not answering yet: keep polling within the bound.
    }
    await new Promise(resolve => setTimeout(resolve, 2000))
  }
  if (child.exitCode === null && child.signalCode === null) {
    stoppedByProbe = true
    child.kill('SIGTERM')
  }
  const end = await exited
  const safeLines = out.split('\n').filter(line => line.includes('"event":"medusa_internal"')).length
  const pass = expect === 'refused'
    ? !ready && !stoppedByProbe && end.code === 1 && end.signal === null && safeLines > 0
    : ready && stoppedByProbe
  check('boot-' + expect, pass, 'ready ' + (ready ? 'yes' : 'no') + ', exit ' + (end.code ?? 'none') + ', signal ' + (end.signal ?? 'none') +
    ', safe log lines ' + safeLines + ', stopped by probe ' + (stoppedByProbe ? 'yes' : 'no'))
} else {
  console.log('CHECK unknown FAIL step ' + step); process.exit(3)
}
`

// The lifecycle, in order. Every entry prints exactly one CHECK line; the run passes only if all of them pass.
// The argument shape each step needs. A tuple that does not match is refused before anything runs (see validatePlan).
const shapes = {
  prepare: [], build: [], database: [], dropfence: [], reset: [],
  migrate: [['yes', 'no']],
  'migrate-schema': [['yes', 'no'], ['ok', 'refused']],
  'migrate-full': [['yes', 'no'], ['ok', 'refused']],
  inspect: [['yes', 'no'], ['absent', 'complete', 'incomplete']],
  boot: [['yes', 'no'], ['refused', 'runs']],
}

export function validatePlan(entries) {
  entries.forEach((entry, index) => {
    const [name, ...args] = entry
    if (!Object.hasOwn(shapes, name)) throw new Error(`plan entry ${index}: unknown step ${name}`)
    const expected = shapes[name]
    if (args.length !== expected.length) throw new Error(`plan entry ${index} (${name}): expects ${expected.length} argument(s), got ${args.length}`)
    expected.forEach((allowed, position) => {
      if (!allowed.includes(args[position])) throw new Error(`plan entry ${index} (${name}): argument ${position + 1} must be one of ${allowed.join(', ')}, got ${args[position]}`)
    })
  })
  return entries
}

export const plan = validatePlan([
  ['prepare'], ['build'], ['database'],
  ['migrate', 'no'], ['inspect', 'no', 'absent'],            // LC1 pristine transfer-only: no schema, no history row
  ['migrate', 'yes'], ['inspect', 'no', 'complete'],         // LC1 enable and migrate: one history row, both tables, both triggers
  ['migrate', 'yes'], ['inspect', 'no', 'complete'],         // LC1 repeat: still one row, no duplicate migration
  ['migrate', 'no'], ['inspect', 'no', 'complete'],          // LC1 disable: module absent, nothing dropped, history kept
  ['migrate', 'yes'], ['inspect', 'no', 'complete'],         // LC1 re-enable: history and tables intact
  ['dropfence'],
  ['migrate-schema', 'yes', 'ok'],                     // LD2 schema only: --skip-links --skip-search --skip-scripts applies nothing, exit 0
  ['migrate-schema', 'yes', 'refused'],                // --skip-scripts alone exits 1 on the incomplete schema (run 2): exactly 1, no signal
  ['migrate-full', 'yes', 'refused'],                  // the full command loads the app (db:migrate:scripts) and refuses the incomplete schema
  ['migrate-full', 'no', 'ok'],                        // same incomplete schema, switch off: the full command succeeds (control)
  ['inspect', 'no', 'incomplete'],
  ['boot', 'yes', 'refused'],                          // LD1: a started service refuses the incomplete schema
  ['boot', 'no', 'runs'],                              // same state, switch off: starts, so the module loader is the cause
  ['reset'], ['migrate', 'no'], ['inspect', 'no', 'absent'], ['boot', 'yes', 'refused'], // LD1 absent schema: the loader refuses too
  ['boot', 'no', 'runs'],                              // same absent state, switch off: starts, so the loader is the cause
  // The complete-schema control below runs on a separate reset database; the switch-off checks above are the same-state comparison.
  ['reset'], ['migrate', 'yes'], ['inspect', 'no', 'complete'], ['boot', 'yes', 'runs'], // LD1 control: complete schema starts
])

function cleanup(target) {
  // Cleanup gets its own short budget, even after the run's time limit has passed.
  setDeadline(Date.now() + 180_000)
  const leftovers = owned(target.run)
  if (leftovers.containers.length) docker(['rm', '-f', '-v', ...leftovers.containers], { allowFailure: true, timeout: 120 })
  for (const network of owned(target.run).networks) docker(['network', 'rm', network], { allowFailure: true, timeout: 60 })
  const volumes = owned(target.run).volumes
  if (volumes.length) docker(['volume', 'rm', ...volumes], { allowFailure: true, timeout: 60 })
  const after = owned(target.run)
  const clean = !after.containers.length && !after.networks.length && !after.volumes.length
  say(clean ? `cleanup verified: no ${target.run} containers, networks or volumes remain` : `cleanup incomplete: ${JSON.stringify(after)}`)
  return clean
}

async function main() {
  const option = options(process.argv.slice(2))
  validatePlan(plan) // a malformed plan is refused before any lock, container or network is taken
  setDeadline(started + option.timeout * 1000)
  const target = names(option.namespace)
  const checkpoint = name => {
    if (option.failAfter === name) throw new Error(`injected failure after ${name} (--fail-after)`)
  }
  let created = false
  let envFile
  let release = () => {}
  const interrupt = signal => {
    say(`received ${signal}; cleaning up`)
    try {
      if (created) cleanup(target)
      if (envFile) fs.rmSync(path.dirname(envFile), { recursive: true, force: true })
    } catch (error) {
      say(`interrupt cleanup failed: ${redact(error.message, [])}`)
    } finally {
      release()
    }
    process.exit(130)
  }
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)

  preflight(target, option.namespace)
  checkpoint('preflight')
  release = acquireLock(option.namespace)
  const results = []
  let outcome = { ok: false }
  let logs
  try {
    // Everything after the lock is inside this try: any throw, including the temp-directory creation, reaches the finally.
    checkpoint('lock')
    logs = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-edit-log-'))
    checkpoint('logs')
    const tag = await image()
    checkpoint('image')
    created = true
    await guard(tag, target)
    checkpoint('guard')
    docker(['network', 'create', '--internal', '--label', target.label, '--label', target.run, target.network])
    checkpoint('network')
    const secret = secrets()
    const common = ['--detach', '--label', target.label, '--label', target.run, '--network', target.network]
    docker(['run', ...common, '--name', target.postgres, '--network-alias', 'postgres', '--memory', '512m',
      '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_USER=c1', '-e', `POSTGRES_PASSWORD=${secret.password}`,
      '-e', 'POSTGRES_DB=postgres', 'postgres:16-alpine'])
    docker(['run', ...common, '--name', target.redis, '--network-alias', 'redis', '--memory', '128m', 'redis:7-alpine'])
    docker(['run', ...common, '--name', target.runner, '--memory', '2500m', '--entrypoint', 'sleep', tag, 'infinity'])
    checkpoint('services')

    const files = run('git', ['ls-files', '-z', '--', 'apps/backend', 'scripts', 'apps/storefront/package.json', 'tsconfig.json']).stdout
      .split('\0').filter(Boolean)
    const archive = spawnSync('git', ['archive', '--format=tar', 'HEAD', ...files], { cwd: root, maxBuffer: 256 * 1024 * 1024 })
    if (archive.status !== 0) throw new Error('git archive of the test source failed')
    const copy = spawnSync('docker', ['cp', '-', `${target.runner}:/workspace`], { input: archive.stdout, timeout: 600_000 })
    if (copy.status !== 0) throw new Error('copying the test source into the runner failed')
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-edit-env-'))
    envFile = path.join(directory, 'env')
    fs.writeFileSync(envFile, Object.entries(environment(secret)).map(([key, value]) => `${key}=${value}`).join('\n') + '\n', { mode: 0o600 })
    checkpoint('source')
    const values = Object.values(secret)

    say(`running the lifecycle: ${plan.length} checks on one disposable database, plus the complete-schema control`)
    let index = 0
    for (const [name, flag = 'no', expect = ''] of plan) {
      index += 1
      const args = ['exec', '-i', '--env-file', envFile, target.runner, 'node', '--input-type=module', '-', name, flag, expect]
      const timeout = name === 'build' || name.startsWith('migrate') ? 900 : 300
      const result = await runAsync('docker', args, { input: inside, allowFailure: true, timeout })
      const text = redact(`${result.stdout}\n${result.stderr ? '# stderr\n' + result.stderr : ''}`, values)
      fs.appendFileSync(path.join(logs, 'lifecycle.log'), `### ${index} ${name} ${flag} ${expect}\n${text}\n`)
      const lines = text.split('\n').filter(line => line.startsWith('CHECK '))
      const check = lines.at(-1) ?? `CHECK ${name} FAIL no check line (exit ${result.status})`
      results.push(check)
      say(check.replace(/^CHECK /, ''))
    }
    checkpoint('lifecycle')
    const passed = results.filter(line => / PASS /.test(line)).length
    outcome = { ok: passed === plan.length, passed }
  } catch (error) {
    say(`run failed: ${redact(error.message, [])}`)
    outcome = { ok: false, passed: results.filter(line => / PASS /.test(line)).length }
  } finally {
    // The lock is released last but unconditionally: a failing cleanup or local removal must not leave it behind.
    let clean = true
    try {
      if (envFile) fs.rmSync(path.dirname(envFile), { recursive: true, force: true })
    } catch (error) {
      say(`local removal of the env file failed: ${redact(error.message, [])}`)
      clean = false
    }
    if (created) {
      try {
        clean = cleanup(target) && clean
      } catch (error) {
        say(`cleanup threw: ${redact(error.message, [])}`)
        clean = false
      }
    }
    if (!clean) outcome.ok = false
    try {
      console.log(`C1_EDIT_LIFECYCLE_RESULT ${outcome.ok ? 'PASS' : 'FAIL'} passed=${outcome.passed ?? 0} expected=${plan.length}` +
        ` cleanup=${clean ? 'verified' : 'INCOMPLETE'} seconds=${Math.round((Date.now() - started) / 1000)} logs=${logs ?? 'not created'}`)
      process.exitCode = outcome.ok ? 0 : 1
    } finally {
      release()
    }
  }
}

// Direct invocation only: importing this module must not start a run.
if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(`[c1-edit] refused: ${error.message}`)
    console.log('C1_EDIT_LIFECYCLE_RESULT REFUSED nothing was created')
    process.exitCode = 2
  })
}
