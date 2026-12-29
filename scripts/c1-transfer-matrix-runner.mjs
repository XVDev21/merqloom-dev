#!/usr/bin/env node
// C1-P2-O · One-command runner for the C1-TRANSFER interruption matrix.
//
// It runs the existing matrix in scripts/c1-ownership.test.mjs, unchanged, against disposable
// synthetic containers on an internal Docker network. It never reads or writes a host database,
// publishes no port and kills nothing except its own labelled containers. See
// docs/verification/C1-MATRIX-RUNNER.md.
//
// Usage: node scripts/c1-transfer-matrix-runner.mjs [--namespace c1p2-opus] [--expect 26]
//          [--timeout 1500] [--fail-after <step>]
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const steps = ['preflight', 'image', 'network', 'services', 'source', 'database', 'migrate', 'matrix']

function options(argv) {
  const result = { namespace: 'c1p2-opus', expect: 26, timeout: 1500, failAfter: undefined }
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index]
    const value = () => {
      if (index + 1 >= argv.length) throw new Error(`${flag} needs a value`)
      return argv[++index]
    }
    if (flag === '--namespace') result.namespace = value()
    else if (flag === '--expect') result.expect = Number(value())
    else if (flag === '--timeout') result.timeout = Number(value())
    else if (flag === '--fail-after') result.failAfter = value()
    else throw new Error(`Unknown option ${flag}`)
  }
  if (!/^c1[a-z0-9]*-[a-z0-9-]{2,24}$/.test(result.namespace)) throw new Error('The namespace must look like c1p2-opus')
  if (!Number.isSafeInteger(result.expect) || result.expect < 1) throw new Error('--expect must be a positive integer')
  if (!Number.isSafeInteger(result.timeout) || result.timeout < 60 || result.timeout > 3600) throw new Error('--timeout must be 60-3600 seconds')
  if (result.failAfter !== undefined && !steps.includes(result.failAfter)) throw new Error(`--fail-after must be one of ${steps.join(', ')}`)
  return result
}

const started = Date.now()
let deadline = Infinity
const remaining = () => Math.max(1, Math.floor((deadline - Date.now()) / 1000))
// Shared with scripts/c1-edit-runner.mjs: the sibling sets its own deadline before it provisions anything.
export function setDeadline(value) { deadline = value }

// Arguments are passed as an array. Nothing goes through a shell on the host.
export function run(command, args, { input, allowFailure = false, timeout, quiet = false } = {}) {
  const limit = Math.min(timeout ?? remaining(), remaining())
  const result = spawnSync(command, args, {
    cwd: root, input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: limit * 1000, killSignal: 'SIGTERM',
  })
  if (result.error?.code === 'ETIMEDOUT') throw new Error(`${command} ${args[0]} exceeded the time limit`)
  if (result.error) throw result.error
  if (result.status !== 0 && !allowFailure) {
    const detail = quiet ? '' : `\n${(result.stderr || result.stdout || '').trim().split('\n').slice(-15).join('\n')}`
    throw new Error(`${command} ${args.slice(0, 2).join(' ')} failed with ${result.status}${detail}`)
  }
  return result
}
export const docker = (args, extra) => run('docker', args, extra)

// Long steps run asynchronously, so SIGINT and SIGTERM handlers can clean up while they are in flight.
let active
export function runAsync(command, args, { input, allowFailure = false, timeout } = {}) {
  const limit = Math.min(timeout ?? remaining(), remaining())
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] })
    active = child
    const out = [], err = []
    child.stdout.on('data', chunk => out.push(chunk))
    child.stderr.on('data', chunk => err.push(chunk))
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM') }, limit * 1000)
    child.on('error', error => { clearTimeout(timer); active = undefined; reject(error) })
    child.on('close', status => {
      clearTimeout(timer)
      active = undefined
      const result = { status, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') }
      if (timedOut) return reject(new Error(`${command} ${args[0]} exceeded the time limit`))
      if (status !== 0 && !allowFailure) {
        return reject(new Error(`${command} ${args.slice(0, 2).join(' ')} failed with ${status}\n${(result.stderr || result.stdout).trim().split('\n').slice(-15).join('\n')}`))
      }
      resolve(result)
    })
    child.stdin.end(input ?? '')
  })
}
const say = line => console.log(`[c1-matrix ${Math.round((Date.now() - started) / 1000)}s] ${line}`)

function names(namespace) {
  return {
    label: `merqloom.c1-matrix=${namespace}`,
    // Cleanup only ever touches this run's own resources, even if another run shares the namespace.
    run: `merqloom.c1-matrix-run=${randomBytes(8).toString('hex')}`,
    network: `${namespace}-net`,
    postgres: `${namespace}-pg`,
    redis: `${namespace}-redis`,
    runner: `${namespace}-runner`,
  }
}

export function owned(label) {
  const list = kind => docker([kind, 'ls', ...(kind === 'container' ? ['-a'] : []), '--filter', `label=${label}`,
    '--format', kind === 'container' ? '{{.Names}}' : '{{.Name}}'])
    .stdout.split('\n').map(line => line.trim()).filter(Boolean)
  return { containers: list('container'), networks: list('network'), volumes: list('volume') }
}

// Refuses before any write when the target is not clearly this task's own disposable namespace.
function preflight(target, namespace) {
  const status = run('git', ['status', '--porcelain', '--untracked-files=no', '--', 'apps/backend', 'scripts', 'package.json', 'pnpm-lock.yaml'])
  if (status.stdout.trim()) throw new Error('Commit or stash tracked changes under apps/backend or scripts first; the runner tests HEAD only')
  if (!/^[0-9a-f]{40}$/.test(run('git', ['rev-parse', 'HEAD']).stdout.trim())) throw new Error('Not a git checkout')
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
  for (const variable of ['DATABASE_URL', 'MERQLOOM_C1_BINDING_DATABASE_URL', 'REDIS_URL']) {
    if (process.env[variable]) say(`ignoring host ${variable}; the runner only uses its own disposable services`)
  }
  say(`preflight passed for namespace ${namespace}`)
}

// The dependency image is built from committed manifests and tagged by their hash, so it matches HEAD.
export async function image() {
  const manifests = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'apps/backend/package.json', 'apps/storefront/package.json']
  const digest = createHash('sha256')
  for (const file of manifests) digest.update(file).update(run('git', ['show', `HEAD:${file}`]).stdout)
  const tag = `merqloom-c1-matrix-deps:${digest.digest('hex').slice(0, 16)}`
  if (docker(['image', 'inspect', tag], { allowFailure: true, quiet: true }).status === 0) {
    say(`reusing dependency image ${tag}`)
    return tag
  }
  say(`building dependency image ${tag} from committed manifests (first run only)`)
  const archive = spawnSync('git', ['archive', '--format=tar', 'HEAD', 'Dockerfile', ...manifests], { cwd: root, maxBuffer: 64 * 1024 * 1024 })
  if (archive.status !== 0) throw new Error('git archive failed')
  await runAsync('docker', ['build', '--target', 'dependencies', '--label', 'merqloom.c1-matrix=deps', '-t', tag, '-'], { input: archive.stdout })
  return tag
}

export function secrets() {
  const hex = bytes => randomBytes(bytes).toString('hex')
  return { password: hex(24), binding: hex(32), checkout: hex(32), jwt: hex(32), cookie: hex(32) }
}

export function environment(secret) {
  const database = `postgres://c1:${secret.password}@postgres:5432/c1_buyer_binding_fresh?sslmode=disable`
  return {
    DATABASE_URL: database,
    MERQLOOM_C1_BINDING_DATABASE_URL: database,
    MERQLOOM_C1_BINDING_PROOF: 'yes',
    MERQLOOM_C1_CART_TRANSFER_PROOF: 'yes',
    MERQLOOM_C1_BINDING_ISSUER: 'https://buyer.example.test/',
    MERQLOOM_C1_BINDING_SECRET: secret.binding,
    MERQLOOM_CHECKOUT_SECRET: secret.checkout,
    MERQLOOM_CHECKOUT_MODE: 'simulation',
    MERQLOOM_LOOPBACK_HTTP: 'true',
    MEDUSA_DISABLE_TELEMETRY: 'true',
    REDIS_URL: 'redis://redis:6379',
    JWT_SECRET: secret.jwt,
    COOKIE_SECRET: secret.cookie,
    STORE_CORS: 'http://127.0.0.1',
    ADMIN_CORS: 'http://127.0.0.1',
    AUTH_CORS: 'http://127.0.0.1',
  }
}

// Runs inside the runner container. The database guard repeats the test's own checks before migrating.
const inside = String.raw`
set -euo pipefail
cd /workspace
sql() { node -e '
  const { Client } = require(require.resolve("pg", { paths: ["/workspace/apps/storefront"] }))
  ;(async () => { const c = new Client({ connectionString: process.argv[1] }); await c.connect()
    const r = await c.query(process.argv[2]); console.log(JSON.stringify(r.rows)); await c.end() })()
    .catch(e => { console.error(e.message); process.exit(1) })' "$1" "$2"; }
admin="\${DATABASE_URL%/*}/postgres?sslmode=disable"
step="\${1:?step}"
case "$step" in
  database)
    for i in $(seq 60); do sql "$admin" "select 1" >/dev/null 2>&1 && break; sleep 1; done
    sql "$admin" "select 1" >/dev/null
    existing=$(sql "$admin" "select count(*)::int as n from pg_database where datname like 'c1_buyer_binding_%'")
    [ "$existing" = '[{"n":0}]' ] || { echo "refusing: a c1_buyer_binding database already exists on this server"; exit 3; }
    sql "$admin" "create database c1_buyer_binding_fresh" >/dev/null
    sql "$admin" "alter database c1_buyer_binding_fresh set merqloom.c1_buyer_binding = 'enabled'" >/dev/null
    tables=$(sql "$DATABASE_URL" "select count(*)::int as n from information_schema.tables where table_schema='public'")
    [ "$tables" = '[{"n":0}]' ] || { echo "refusing: the new database is not empty"; exit 3; }
    ;;
  migrate)
    cd apps/backend
    grep -q '^  logger: safeLogger,$' medusa-config.ts || { echo "medusa-config.ts changed; update the runner's admin switch"; exit 3; }
    # Container copy only: the proof backend runs from source without building the Admin UI.
    sed -i 's/^  logger: safeLogger,$/  logger: safeLogger,\n  admin: { disable: true },/' medusa-config.ts
    node_modules/.bin/medusa db:migrate > /tmp/migrate.log 2>&1 || { tail -20 /tmp/migrate.log; exit 1; }
    ;;
  matrix)
    export MERQLOOM_C1_BINDING_STORE=$(sql "$DATABASE_URL" "select id from store" | sed 's/.*"id":"\([^"]*\)".*/\1/')
    export MERQLOOM_C1_BINDING_CHANNEL=$(sql "$DATABASE_URL" "select default_sales_channel_id as c from store" | sed 's/.*"c":"\([^"]*\)".*/\1/')
    [ -n "$MERQLOOM_C1_BINDING_STORE" ] && [ -n "$MERQLOOM_C1_BINDING_CHANNEL" ]
    C1_TRANSFER_INTERRUPTION=matrix node --test --test-reporter=tap scripts/c1-ownership.test.mjs
    ;;
esac
`.replaceAll('\\$', '$')

function tally(tap) {
  const lines = tap.split('\n')
  // Skipped or TODO subtests are neither passes nor failures.
  const scenarios = lines.filter(line => /^ {4}(not )?ok \d+ - /.test(line) && !/ # (SKIP|TODO)\b/i.test(line))
  const passed = scenarios.filter(line => line.startsWith('    ok ')).length
  const failed = scenarios.filter(line => line.startsWith('    not ok ')).map(line => line.replace(/^ {4}not ok \d+ - /, '').replace(/ #.*$/, ''))
  const parent = lines.some(line => /^ok \d+ - transfer survives interruption, revocation and refresh failure$/.test(line))
  return { passed, failed, parent }
}

function cleanup(target) {
  // Cleanup gets its own short budget, even after the run's time limit has passed.
  deadline = Math.max(deadline, Date.now() + 180_000)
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
  deadline = started + option.timeout * 1000
  const target = names(option.namespace)
  const checkpoint = step => {
    if (option.failAfter === step) throw new Error(`injected failure after ${step} (--fail-after)`)
  }
  let created = false
  let envFile
  const interrupt = signal => {
    say(`received ${signal}; cleaning up`)
    active?.kill('SIGTERM')
    if (created) cleanup(target)
    if (envFile) fs.rmSync(path.dirname(envFile), { recursive: true, force: true })
    process.exit(130)
  }
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)

  preflight(target, option.namespace)
  checkpoint('preflight')
  let outcome = { ok: false }
  try {
    const tag = await image()
    checkpoint('image')
    created = true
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
    const copy = spawnSync('docker', ['cp', '-', `${target.runner}:/workspace`], { input: archive.stdout, timeout: remaining() * 1000 })
    if (copy.status !== 0) throw new Error('copying the test source into the runner failed')
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-matrix-env-'))
    envFile = path.join(directory, 'env')
    fs.writeFileSync(envFile, Object.entries(environment(secret)).map(([key, value]) => `${key}=${value}`).join('\n') + '\n', { mode: 0o600 })
    checkpoint('source')
    const step = (name, extra = {}) => runAsync('docker', ['exec', '-i', '--env-file', envFile, target.runner, 'bash', '-s', '--', name],
      { input: inside, ...extra })

    say('creating the disposable database')
    await step('database', { timeout: 180 })
    checkpoint('database')
    say('running migrations')
    await step('migrate', { timeout: 600 })
    checkpoint('migrate')
    say(`running the matrix (expecting ${option.expect} scenarios)`)
    const result = await step('matrix', { allowFailure: true })
    const logDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-matrix-log-'))
    const log = path.join(logDirectory, 'matrix.tap')
    fs.writeFileSync(log, result.stdout + (result.stderr ? '\n# stderr\n' + result.stderr : ''))
    const count = tally(result.stdout)
    say(`tap log: ${log}`)
    checkpoint('matrix')
    outcome = {
      ok: result.status === 0 && count.parent && count.failed.length === 0 && count.passed === option.expect,
      ...count,
      status: result.status,
    }
  } catch (error) {
    say(`run failed: ${error.message}`)
  } finally {
    if (envFile) fs.rmSync(path.dirname(envFile), { recursive: true, force: true })
    const clean = created ? cleanup(target) : true
    if (!clean) outcome.ok = false
    console.log(`C1_MATRIX_RESULT ${outcome.ok ? 'PASS' : 'FAIL'} passed=${outcome.passed ?? 0} expected=${option.expect}` +
      ` failed=${outcome.failed?.length ?? 0}${outcome.failed?.length ? ' [' + outcome.failed.join('; ') + ']' : ''}` +
      ` cleanup=${clean ? 'verified' : 'INCOMPLETE'} seconds=${Math.round((Date.now() - started) / 1000)}`)
    say('the labelled dependency image is kept as a build cache (docker image ls --filter label=merqloom.c1-matrix=deps)')
    process.exitCode = outcome.ok ? 0 : 1
  }
}

// Direct invocation only: importing the helpers must not start a matrix run.
if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(`[c1-matrix] refused: ${error.message}`)
    console.log('C1_MATRIX_RESULT REFUSED nothing was created')
    process.exitCode = 2
  })
}
