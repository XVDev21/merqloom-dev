#!/usr/bin/env node
// C5b-0 proof (docs/handoffs/C5B-0-PAYMENT-DISPATCH.md): the real Medusa production backend on one disposable internal network
// with no published ports, tmpfs PostgreSQL, Redis and key material, synthetic data only.
//   node scripts/c5b-runner.mjs --red     red baseline: the C5b-0-S unit stage, offline, must fail by named tests at this HEAD
//   node scripts/c5b-runner.mjs --mq203   the MQ-203 routing and dispatch suite, unchanged, with the combined flag unset
// The C4-0 regression is its own command, run first (it takes the same lock): node scripts/c4-runner.mjs
// Every resource carries a unique label and is removed at the end, and the shared heavy lock is taken atomically and released.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
// main with the merged C5b-0 contract (#129); HEAD must descend from it.
const base = '2b07bc8'

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd, encoding:'utf8', timeout:60_000, maxBuffer:64 * 1024 ** 2, ...options })
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 2).join(' ')} failed: ${String(result.stderr ?? '').trim().slice(-400)}`)
  return Buffer.isBuffer(result.stdout) ? result.stdout : result.stdout?.trim()
}
const git = (...args) => run('git', args)
const docker = (args, options) => run('docker', args, options)
const id = randomBytes(8).toString('hex')
const label = 'merqloom.c5b=' + id
const namespace = 'c5b-coeng-' + id
const network = namespace + '-net'
const worker = namespace + '-worker'
const apiTest = 'scripts/c5b-dispatch-api.test.mjs'
const handoffs = join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'merqloom-handoffs')
const lock = join(handoffs, 'c5-heavy.lock') // shared by every heavy proof run

let child
let interrupted = false
function stream(args, { timeout = 1_800_000 } = {}) {
  return new Promise((resolve, reject) => {
    child = spawn('docker', args, { cwd, stdio:['ignore', 'inherit', 'inherit'] })
    const timer = setTimeout(() => child.kill('SIGTERM'), timeout)
    child.once('error', reject)
    child.once('close', code => {
      clearTimeout(timer)
      child = undefined
      if (code === 0 && !interrupted) resolve()
      else reject(new Error(`${args.slice(3).join(' ')} failed`))
    })
  })
}
const step = (name, ...args) => {
  console.log(`\n== worker: ${[name, ...args].join(' ')}`)
  return stream(['exec', worker, 'bash', '/tmp/c5b.sh', name, ...args])
}

// Only containers take -a; "docker network ls -a" is an error, and an unchecked error would read as "nothing left".
function listed(kind) {
  const result = spawnSync('docker', [kind, 'ls', ...(kind === 'container' ? ['-a'] : []), '-q', '--filter', 'label=' + label], { encoding:'utf8' })
  if (result.status !== 0) throw new Error(`docker ${kind} ls failed during cleanup`)
  return result.stdout.trim()
}
function cleanup() {
  for (const kind of ['container', 'network', 'image']) {
    const list = listed(kind)
    if (!list) continue
    const remove = kind === 'container' ? ['rm', '-f'] : kind === 'network' ? ['network', 'rm'] : ['image', 'rm', '-f']
    spawnSync('docker', [...remove, ...list.split('\n')], { stdio:'ignore' })
  }
  const left = ['container', 'network', 'image'].map(listed)
  if (left.some(Boolean)) throw new Error('Disposable resources remain for ' + label)
}

async function main() {
  const argv = process.argv.slice(2)
  const mode = argv.length === 1 && ['--red', '--mq203'].includes(argv[0]) ? argv[0].slice(2) : null
  if (!mode) throw new Error('Usage: node scripts/c5b-runner.mjs --red | --mq203')
  if (git('status', '--porcelain')) throw new Error('Commit the proof inputs first. The runner uses only HEAD.')
  const head = git('rev-parse', 'HEAD')
  git('merge-base', '--is-ancestor', base, head)
  if (mode === 'red' && spawnSync('git', ['cat-file', '-e', 'HEAD:' + apiTest], { cwd }).status !== 0) {
    throw new Error(`${apiTest} is required for the red baseline`)
  }
  console.log(`Inputs: HEAD ${head}; base ${git('rev-parse', base)}; ${mode === 'red'
    ? `RED BASELINE, ${apiTest} ${git('rev-parse', 'HEAD:' + apiTest)}` : 'MQ-203 REGRESSION with the combined flag unset'}`)
  mkdirSync(lock)
  let scratch
  const stop = () => { interrupted = true; child?.kill('SIGTERM') }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    writeFileSync(join(lock, 'owner'), `${namespace} ${process.env.USER ?? 'user'} C5b runner from ${cwd} ${new Date().toISOString()}\n`)
    scratch = mkdtempSync(join(tmpdir(), 'merqloom-c5b-'))
    const archive = (ref, paths = []) => run('git', ['archive', ref, '--', ...paths], { encoding:'buffer', timeout:120_000 })
    const manifests = ['Dockerfile', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'apps/backend/package.json', 'apps/storefront/package.json']
    const dependencies = namespace + ':dependencies'
    docker(['build', '--target', 'dependencies', '--label', label, '-t', dependencies, '-'],
      { input:archive('HEAD', manifests), timeout:900_000, stdio:['pipe', 'inherit', 'inherit'] })
    if (mode === 'red') {
      // Offline: no network, database or backend. A stack boot on mq_c5b is refused on main and would prove nothing.
      docker(['run', '--detach', '--network', 'none', '--label', label, '--name', worker, '--memory', '2g', '--entrypoint', 'sleep',
        dependencies, 'infinity'])
      docker(['cp', '-', worker + ':/workspace'], { input:archive('HEAD'), timeout:120_000 })
      for (const [name, content] of [['c5b.sh', workerScript], ['c5b-red.cjs', redScript]]) {
        writeFileSync(join(scratch, name), content)
        docker(['cp', join(scratch, name), worker + ':/tmp/' + name])
      }
      let failed = false
      try { await step('unit') } catch { failed = true }
      if (!failed || interrupted) throw new Error('The unit stage unexpectedly passed at this HEAD')
      await step('red-verdict') // a file that fails to load also exits non-zero, and proves nothing
      return
    }
    docker(['network', 'create', '--internal', '--label', label, network])
    const common = ['--detach', '--network', network, '--label', label]
    const password = randomBytes(24).toString('hex')
    const envFile = join(scratch, 'proof.env')
    // The database name and every proof flag are set per step inside the worker, never here.
    const env = {
      POSTGRES_PASSWORD:password,
      DATABASE_SERVER:`postgres://postgres:${password}@postgres:5432`,
      REDIS_URL:'redis://redis:6379',
      MERQLOOM_REDIS_URL:'redis://redis:6379',
      MEDUSA_DISABLE_TELEMETRY:'true',
      MERQLOOM_LOOPBACK_HTTP:'true',
      MERQLOOM_CHECKOUT_SECRET:randomBytes(32).toString('hex'),
      JWT_SECRET:randomBytes(32).toString('hex'),
      COOKIE_SECRET:randomBytes(32).toString('hex'),
      STORE_CORS:'http://127.0.0.1:8000',
      ADMIN_CORS:'http://127.0.0.1:19001',
      AUTH_CORS:'http://127.0.0.1:19001',
    }
    writeFileSync(envFile, Object.entries(env).map(([key, value]) => `${key}=${value}\n`).join(''), { mode:0o600 })
    docker(['run', ...common, '--name', namespace + '-pg', '--network-alias', 'postgres', '--memory', '768m',
      '--tmpfs', '/var/lib/postgresql/data', '--env-file', envFile, 'postgres:16-alpine'])
    docker(['run', ...common, '--name', namespace + '-redis', '--network-alias', 'redis', '--memory', '128m', 'redis:7-alpine'])
    docker(['run', ...common, '--name', worker, '--memory', '6g', '--tmpfs', '/run/c5b:mode=0700', '--env-file', envFile,
      '--entrypoint', 'sleep', dependencies, 'infinity'])
    docker(['cp', '-', worker + ':/workspace'], { input:archive('HEAD'), timeout:120_000 })
    writeFileSync(join(scratch, 'c5b.sh'), workerScript)
    docker(['cp', join(scratch, 'c5b.sh'), worker + ':/tmp/c5b.sh'])

    await step('build')
    await step('mq203-install')
    await step('mq203-backend')
    await step('mq203-suite')
    await step('leak-check')
  } catch (error) {
    console.error(error.message)
    await step('logs').catch(() => {})
    process.exitCode = 1
  } finally {
    try { cleanup(); console.log('\nDisposable containers, network and images removed; cleanup verified.') }
    catch (error) { console.error(error.message); process.exitCode = 1 }
    if (scratch) rmSync(scratch, { recursive:true, force:true })
    rmSync(lock, { recursive:true, force:true })
    if (!process.exitCode) console.log(mode === 'red' ? 'PASS RED BASELINE: the C5b-0 unit stage fails at this HEAD'
      : 'PASS MQ-203 routing and dispatch suite with the combined flag unset; checkout secret in no log')
  }
}

const workerScript = String.raw`
set -euo pipefail
cd /workspace
halt() {
  [ -s /tmp/backend.pid ] || return 0
  local group; group=$(cat /tmp/backend.pid)
  kill -TERM -- -"$group" 2>/dev/null || true
  for _ in $(seq 100); do kill -0 -- -"$group" 2>/dev/null || break; sleep 0.1; done
  kill -KILL -- -"$group" 2>/dev/null || true
  rm -f /tmp/backend.pid
}
install() { # database
  DATABASE_URL="$DATABASE_SERVER/postgres?sslmode=disable" node scripts/container/wait-dependencies.cjs
  DATABASE_URL="$DATABASE_SERVER/$1?sslmode=disable" node -e '
    const { Client } = require("./apps/storefront/node_modules/pg")
    const url = new URL(process.env.DATABASE_URL); const name = url.pathname.slice(1); url.pathname = "/postgres"
    ;(async () => {
      const db = new Client({ connectionString:url.href }); await db.connect()
      try { await db.query("create database " + name) } finally { await db.end() }
    })().catch(error => { console.error(error.message); process.exit(1) })
  '
  DATABASE_URL="$DATABASE_SERVER/$1?sslmode=disable" pnpm --dir apps/backend exec medusa db:migrate >>/tmp/migrate.log 2>&1 ||
    { tail -20 /tmp/migrate.log; exit 1; }
}
wait_health() { # port
  PORT=$1 node --input-type=module -e '
    for (let i = 0; i < 240; i++) {
      if (await fetch("http://127.0.0.1:" + process.env.PORT + "/health").then(r => r.ok, () => false)) process.exit(0)
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
    process.exit(1)
  ' || { echo "backend did not become ready"; tail -30 /tmp/backend.log; exit 1; }
}
# The same settings as the Foundation workflow's supplier routing step.
mq203_env() {
  export DATABASE_URL="$DATABASE_SERVER/mq203a_proof?sslmode=disable"
  export MQ203A_PROOF_DATABASE_URL="$DATABASE_URL" MQ203A_PROOF_ORIGIN=http://127.0.0.1:19001
  export MERQLOOM_MQ203A_DISPOSABLE=yes MERQLOOM_SUPPLIER_ROUTING_PROOF=true
  export MERQLOOM_SUPPLIER_DISPATCH_PROOF=true MERQLOOM_SUPPLIER_MERCHANT_RETRY_PROOF=true
  export MQ204_TEST_BINDING_DIR=/run/c5b/mq203 MERQLOOM_SUPPLIER_OWNER_FILE=/run/c5b/mq203/mq204-proof-owner.json
}
case "$1" in
  unit) rm -f /tmp/unit.tap
    env -u C5B_STAGE node --test --test-reporter=spec --test-reporter-destination=stdout \
      --test-reporter=tap --test-reporter-destination=/tmp/unit.tap scripts/c5b-dispatch-api.test.mjs ;;
  red-verdict) node /tmp/c5b-red.cjs /tmp/unit.tap ;;
  build)
    printf '%s\n' "$MERQLOOM_CHECKOUT_SECRET" >/run/c5b/markers.txt
    DATABASE_URL="$DATABASE_SERVER/build_only?sslmode=disable" NODE_OPTIONS=--max-old-space-size=3072 pnpm --dir apps/backend build
    ;;
  mq203-install) install mq203a_proof ;;
  mq203-backend)
    halt
    mq203_env
    mkdir -p -m 0700 /run/c5b/mq203
    (cd apps/backend/.medusa/server && setsid bash -c 'echo $$ > /tmp/backend.pid; exec "$@"' _ env NODE_ENV=production \
      MEDUSA_WORKER_MODE=server node ../../node_modules/@medusajs/cli/cli.js start --host 127.0.0.1 --port 19001 >>/tmp/backend.log 2>&1 &)
    wait_health 19001
    ;;
  mq203-suite)
    mq203_env
    MQ203A_INTERRUPTION_PROBE=yes pnpm test:supplier-routing
    ;;
  leak-check)
    [ -s /run/c5b/markers.txt ] || { echo "no markers were recorded"; exit 1; }
    for log in /tmp/backend.log /tmp/migrate.log; do
      [ -f "$log" ] && grep -qF -f /run/c5b/markers.txt -- "$log" && { echo "a synthetic marker reached $log"; exit 1; }
    done
    echo "leak check: $(wc -l < /run/c5b/markers.txt) markers, none in any log"
    ;;
  logs)
    [ -f /tmp/backend.log ] && { echo "== backend (last 60 lines)"; tail -60 /tmp/backend.log; }
    true
    ;;
  *) echo "unknown step $1"; exit 1 ;;
esac
`

// A red baseline counts only when the unit stage ran its tests and named ones failed. A file that crashes at load is reported
// by node as one test named after the file; a crash part way leaves fewer results than the stage declares.
const redScript = String.raw`
const { readFileSync } = require('node:fs')
const minimum = 30 // tests the C5b-0-S unit stage declares
const results = readFileSync(process.argv[2], 'utf8').split('\n')
  .map(line => /^\s*(not )?ok \d+ - (.*)$/.exec(line)).filter(Boolean)
  .map(match => ({ failed:Boolean(match[1]), name:match[2] }))
  .filter(result => !/ # (SKIP|TODO)\b/.test(result.name))
const failures = results.filter(result => result.failed)
const problem = results.some(result => /\.mjs$/.test(result.name)) ? 'a test file failed to load or exited on its own'
  : results.length < minimum ? 'only ' + results.length + ' of at least ' + minimum + ' tests ran'
  : failures.length === 0 ? 'no named test failed' : ''
if (problem) { console.log('RED INVALID: ' + problem); process.exit(1) }
console.log('red verdict: ' + failures.length + ' of ' + results.length + ' named tests failed')
`

main().catch(error => { console.error(error.message); process.exitCode = 1 })
