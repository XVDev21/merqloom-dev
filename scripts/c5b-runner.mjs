#!/usr/bin/env node
// C5b-0 proof (docs/handoffs/C5B-0-PAYMENT-DISPATCH.md): the real Medusa production backend on one disposable internal network
// with no published ports, tmpfs PostgreSQL, Redis and key material, synthetic data only.
//   node scripts/c5b-runner.mjs           acceptance: lint, typecheck, build, unit stage, gate cases, sequences, MQ-203 suite, leak check
//   node scripts/c5b-runner.mjs --red     red baseline: the C5b-0-S unit stage, offline, must fail by named tests at this HEAD
//   node scripts/c5b-runner.mjs --cases   iteration only: the C5b-0-S api stage, one boot per gate case, and the boot refusals
//   node scripts/c5b-runner.mjs --sequences  iteration only: the dispatch sequences, one freshly reset database per group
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
const sequenceTest = 'scripts/c5b-dispatch-sequences.test.mjs'
const sequenceGroups = ['payment', 'webhook-first', 'ordering', 'holds', 'fenced']
const gateCases = ['combined', 'unmarked-c5b', 'unmarked-c4', 'no-routing-flag', 'no-dispatch-flag', 'no-disposable-flag', 'no-c4-flag']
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
  const mode = argv.length === 0 ? 'full'
    : argv.length === 1 && ['--red', '--cases', '--sequences', '--mq203'].includes(argv[0]) ? argv[0].slice(2) : null
  if (!mode) throw new Error('Usage: node scripts/c5b-runner.mjs [--red | --cases | --sequences | --mq203]')
  if (git('status', '--porcelain')) throw new Error('Commit the proof inputs first. The runner uses only HEAD.')
  const head = git('rev-parse', 'HEAD')
  git('merge-base', '--is-ancestor', base, head)
  if (mode !== 'mq203' && spawnSync('git', ['cat-file', '-e', 'HEAD:' + apiTest], { cwd }).status !== 0) {
    throw new Error(`${apiTest} is required for --${mode}`)
  }
  if ((mode === 'sequences' || mode === 'full') && spawnSync('git', ['cat-file', '-e', 'HEAD:' + sequenceTest], { cwd }).status !== 0) {
    throw new Error(`${sequenceTest} is required for --${mode}`)
  }
  console.log(`Inputs: HEAD ${head}; base ${git('rev-parse', base)}; ${mode === 'red'
    ? `RED BASELINE, ${apiTest} ${git('rev-parse', 'HEAD:' + apiTest)}` : mode === 'cases' ? 'GATE CASES, ITERATION ONLY, not acceptance evidence'
    : mode === 'sequences' ? 'SEQUENCES, ITERATION ONLY, not acceptance evidence' : mode === 'full' ? 'FULL RUN' : 'MQ-203 REGRESSION with the combined flag unset'}`)
  mkdirSync(lock)
  let scratch
  const stop = () => { interrupted = true; child?.kill('SIGTERM') }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const failed = []
  // A failed gate case is recorded and the later ones still run; the exit code is still non-zero.
  const check = (...args) => step(...args).catch(error => {
    if (interrupted) throw error
    failed.push(args.join(' '))
  })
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
    for (const [name, content] of [['c5b.sh', workerScript], ['c5b-fixture.ts', fixtureScript], ['c5b-operators.mjs', operatorScript]]) {
      writeFileSync(join(scratch, name), content)
      docker(['cp', join(scratch, name), worker + ':/tmp/' + name])
    }

    const mq203 = async () => {
      await step('mq203-install')
      await step('mq203-backend')
      await step('mq203-suite')
    }
    const gates = async () => {
      // no-c4-flag runs last: a boot without the C4 flag disables the simulator's payment_provider row (C4-0 A9).
      for (const gateCase of gateCases) {
        await step('reset', gateCase)
        await step('seed')
        await step('start', gateCase)
        await check('api', gateCase)
      }
      await check('refused', 'no-combined-flag')
      await check('refused', 'wrong-database')
    }
    const sequences = async () => {
      for (const groupName of sequenceGroups) {
        await step('reset', 'combined')
        await step('seed')
        await step('start', 'combined')
        await check('suite', groupName)
      }
    }

    await step('build', ...(mode === 'full' ? ['checked'] : []))
    if (mode === 'full') await step('unit')
    if (mode !== 'mq203') await step('template')
    if (mode === 'full' || mode === 'cases') await gates()
    if (mode === 'full' || mode === 'sequences') await sequences()
    if (mode === 'full' || mode === 'mq203') await mq203()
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
    if (failed.length) { console.error('FAILED steps: ' + failed.join('; ')); process.exitCode = 1 }
    if (!process.exitCode) console.log(mode === 'red' ? 'PASS RED BASELINE: the C5b-0 unit stage fails at this HEAD'
      : mode === 'cases' ? 'PASS gate cases and boot refusals (iteration only)'
      : mode === 'sequences' ? 'PASS dispatch sequences (iteration only)'
      : mode === 'full' ? 'PASS unit stage, MQ-203 suite, gate cases, boot refusals, dispatch sequences and leak check'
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
sql() { # database, statement
  node -e '
    const { Client } = require("./apps/storefront/node_modules/pg")
    const url = new URL(process.env.DATABASE_SERVER); url.pathname = "/" + process.argv[1]
    ;(async () => {
      const db = new Client({ connectionString:url.href }); await db.connect()
      try { await db.query(process.argv[2]) } finally { await db.end() }
    })().catch(error => { console.error(error.message); process.exit(1) })
  ' "$1" "$2"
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
# Every combined flag (D1); a gate case removes exactly one piece.
combined_env() {
  export DATABASE_URL="$DATABASE_SERVER/mq_c5b?sslmode=disable"
  export MQ203A_PROOF_DATABASE_URL="$DATABASE_URL" MQ203A_PROOF_ORIGIN=http://127.0.0.1:19001
  export MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF=yes MERQLOOM_C4_PAYMENT_PROOF=yes MERQLOOM_MQ203A_DISPOSABLE=yes
  export MERQLOOM_SUPPLIER_ROUTING_PROOF=true MERQLOOM_SUPPLIER_DISPATCH_PROOF=true
  export MERQLOOM_C4_SIM_KEY_FILE=/run/c5b/sim.key MERQLOOM_C4_OWNER_FILE=/run/c5b/owner.json
  export MQ204_TEST_BINDING_DIR=/run/c5b MERQLOOM_SUPPLIER_OWNER_FILE=/run/c5b/supplier-owner.json
  export SUPPLIER_FRESHNESS_MS=86400000 C5B_FIXTURE=/tmp/c5b-fixture.json
}
case_env() { # gate case
  combined_env
  case "$1" in
    combined|unmarked-c5b|unmarked-c4) ;;
    no-c4-flag) unset MERQLOOM_C4_PAYMENT_PROOF ;;
    no-routing-flag) unset MERQLOOM_SUPPLIER_ROUTING_PROOF ;;
    no-dispatch-flag) unset MERQLOOM_SUPPLIER_DISPATCH_PROOF ;;
    no-disposable-flag) unset MERQLOOM_MQ203A_DISPOSABLE ;;
    *) echo "unknown gate case $1"; exit 1 ;;
  esac
}
serve() { # start the built backend with the current environment, in shared mode so webhooks and subscribers run
  (cd apps/backend/.medusa/server && setsid bash -c 'echo $$ > /tmp/backend.pid; exec "$@"' _ env NODE_ENV=production \
    node ../../node_modules/@medusajs/cli/cli.js start --host 127.0.0.1 --port 19001 >>/tmp/backend.log 2>&1 &)
}
fixture() { # script, then NAME=value settings
  local script=$1; shift
  env "$@" pnpm --dir apps/backend exec medusa exec "./src/scripts/$script" >>/tmp/fixture.log 2>&1 || { tail -30 /tmp/fixture.log; exit 1; }
}
case "$1" in
  template) # one demo install; each case copies it. Database settings (the markers) are never copied.
    node -e '
      const { randomBytes } = require("node:crypto"); const { writeFileSync, appendFileSync } = require("node:fs")
      const key = randomBytes(32)
      writeFileSync("/run/c5b/sim.key", key.toString("hex"), { mode:0o600 })
      appendFileSync("/run/c5b/markers.txt", key.toString("hex") + "\n" + key.toString("base64") + "\n", { mode:0o600 })
    '
    install c5b_template
    # Run from the source tree with medusa exec; copied in after the build so it never enters the build.
    cp /tmp/c5b-fixture.ts apps/backend/src/scripts/c5b-fixture.ts
    ;;
  reset) # gate case: a fresh mq_c5b with exactly the markers that case has
    halt
    sql postgres "drop database if exists mq_c5b with (force)"
    sql postgres "create database mq_c5b template c5b_template"
    node -e 'const R = require("./apps/storefront/node_modules/ioredis"); const r = new R(process.env.REDIS_URL); r.flushall().then(() => r.disconnect())'
    rm -f /run/c5b/owner.json /run/c5b/supplier-owner.json /run/c5b/operators.json /tmp/c5b-fixture.json
    combined_env
    [ "$2" = unmarked-c4 ] || sql mq_c5b "alter database mq_c5b set merqloom.c4_payment = enabled"
    [ "$2" = unmarked-c5b ] || sql mq_c5b "alter database mq_c5b set merqloom.c5b_dispatch = enabled"
    # The C4 ledger migration refuses an unmarked database, which is what unmarked-c4 starts from.
    if pnpm --dir apps/backend exec medusa db:migrate >>/tmp/migrate.log 2>&1; then
      [ "$2" != unmarked-c4 ] || { echo "the C4 migration ran without its marker"; exit 1; }
    else
      [ "$2" = unmarked-c4 ] || { tail -20 /tmp/migrate.log; exit 1; }
    fi
    ;;
  seed) # always with every flag, before the case removes one
    combined_env
    for action in init-operation link; do fixture mq203a-routing-fixture.ts MQ203A_FIXTURE_ACTION=$action; done
    fixture mq203a-routing-fixture.ts MQ203A_FIXTURE_ACTION=import MQ203A_IMPORT_KEY=routing-c5b MQ203A_IMPORT_QUANTITY=1000
    fixture c5b-fixture.ts C5B_SEED=yes
    [ -s /tmp/c5b-fixture.json ] || { echo "the fixture wrote no summary"; exit 1; }
    ;;
  start) # gate case
    halt
    case_env "$2"
    serve
    wait_health 19001
    node /tmp/c5b-operators.mjs
    ;;
  suite) # group
    case_env combined
    C5B_GROUP=$2 node --test --test-concurrency=1 --test-reporter=spec scripts/c5b-dispatch-sequences.test.mjs
    ;;
  api) # gate case
    case_env "$2"
    C5B_STAGE=api C5B_CASE=$2 node --test --test-concurrency=1 --test-reporter=spec scripts/c5b-dispatch-api.test.mjs
    ;;
  refused) # no-combined-flag | wrong-database: configuration must refuse before it connects
    halt
    combined_env
    case "$2" in
      no-combined-flag) unset MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF ;;
      wrong-database) export DATABASE_URL="$DATABASE_SERVER/mq_c5b_other?sslmode=disable" MQ203A_PROOF_DATABASE_URL="$DATABASE_SERVER/mq_c5b_other?sslmode=disable" ;;
      *) echo "unknown refusal $2"; exit 1 ;;
    esac
    status=0
    (cd apps/backend/.medusa/server && NODE_ENV=production timeout 90 node ../../node_modules/@medusajs/cli/cli.js start \
      --host 127.0.0.1 --port 19001 >/tmp/refused.log 2>&1) || status=$?
    cat /tmp/refused.log >>/tmp/backend.log
    [ "$status" != 0 ] && [ "$status" != 124 ] || { echo "$2: the backend was not refused (status $status)"; exit 1; }
    grep -qiE 'proof requires|proof database' /tmp/refused.log || { echo "$2: it failed for another reason"; tail -20 /tmp/refused.log; exit 1; }
    echo "$2: refused at configuration"
    ;;
  unit) rm -f /tmp/unit.tap
    env -u C5B_STAGE node --test --test-reporter=spec --test-reporter-destination=stdout \
      --test-reporter=tap --test-reporter-destination=/tmp/unit.tap scripts/c5b-dispatch-api.test.mjs ;;
  red-verdict) node /tmp/c5b-red.cjs /tmp/unit.tap ;;
  build)
    printf '%s\n' "$MERQLOOM_CHECKOUT_SECRET" >/run/c5b/markers.txt
    if [ "${2:-}" = checked ]; then pnpm --dir apps/backend lint; pnpm --dir apps/backend typecheck; fi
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
    for log in /tmp/backend.log /tmp/migrate.log /tmp/fixture.log; do
      [ -f "$log" ] && grep -qF -f /run/c5b/markers.txt -- "$log" && { echo "a synthetic marker reached $log"; exit 1; }
    done
    # Event ids the suites send (c5bmk_ prefix).
    for log in /tmp/backend.log /tmp/migrate.log /tmp/fixture.log; do
      [ -f "$log" ] && grep -qE 'c5bmk_[0-9a-z]+' -- "$log" && { echo "a marker event id reached $log"; exit 1; }
    done
    echo "leak check: $(wc -l < /run/c5b/markers.txt) markers, none in any log"
    ;;
  logs)
    for name in backend migrate fixture; do [ -f /tmp/$name.log ] && { echo "== $name (last 60 lines)"; tail -60 /tmp/$name.log; }; done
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

// Runs in the worker with medusa exec, after the MQ-203 fixture has linked the supplier topology (D7). Disposable data only: the
// demo region that holds `ph` is switched to USD (a country belongs to one region), and the supplier variant and shipping option
// gain USD prices beside their PHP ones.
const fixtureScript = String.raw`
import { writeFileSync } from 'node:fs'
import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys, MedusaError } from '@medusajs/framework/utils'
import { updateProductVariantsWorkflow, updateRegionsWorkflow, updateShippingOptionsWorkflow } from '@medusajs/medusa/core-flows'

export default async function c5bFixture({ container }: { container:MedusaContainer }) {
  if (process.env.C5B_SEED !== 'yes') throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Disposable C5b seed only.')
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const one = async (entity: string, fields: string[], filters: Record<string, unknown>) => {
    const { data } = await query.graph({ entity, fields, filters })
    if (data.length !== 1) throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Expected one ' + entity)
    return data[0] as Record<string, any>
  }
  const variant = await one('product_variant', ['id'], { sku:'MQ-SUPPLIER-POUCH' })
  const option = await one('shipping_option', ['id'], { name:'Simulated supplier shipping' })
  const region = await one('region', ['id'], { currency_code:'php' })
  const supplier = await one('supplier', ['id'], { code:'fictional-north' })
  const channel = await one('sales_channel', ['id'], { name:'MQ-203a supplier routing proof' })
  const key = await one('api_key', ['token'], { title:'MQ-203a supplier proof key' })
  const store = await one('store', ['id'], {})
  await updateProductVariantsWorkflow(container).run({ input:{ selector:{ id:variant.id },
    update:{ prices:[{ currency_code:'php', amount:320 }, { currency_code:'usd', amount:7 }] } } })
  await updateShippingOptionsWorkflow(container).run({ input:[{ id:option.id,
    prices:[{ currency_code:'php', amount:10 }, { currency_code:'usd', amount:5 }] }] })
  await updateRegionsWorkflow(container).run({ input:{ selector:{ id:region.id },
    update:{ currency_code:'usd', payment_providers:['pp_system_default', 'pp_mq-sim_mq-sim'] } } })
  writeFileSync('/tmp/c5b-fixture.json', JSON.stringify({ storeId:store.id, regionId:region.id, publishableKey:key.token,
    channelId:channel.id, variantId:variant.id, supplierId:supplier.id, shippingOptionName:'Simulated supplier shipping',
    providerId:'pp_mq-sim_mq-sim', otherProviderId:'pp_system_default' }), { mode:0o600 })
}
`

// Runs in the worker against the started backend: two native Admin users (one the C4 owner, A7) and one buyer for the suites.
const operatorScript = String.raw`
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const { createOperator } = await import('/workspace/scripts/native-admin-test-helper.mjs')
const { Client } = createRequire('/workspace/apps/storefront/package.json')('pg')
const backend = 'http://127.0.0.1:19001'
const fixture = JSON.parse(readFileSync('/tmp/c5b-fixture.json', 'utf8'))

const db = new Client({ connectionString:process.env.DATABASE_URL })
await db.connect()
const operators = {}
try {
  for (const role of ['owner', 'other']) {
    const email = 'c5b-' + role + '-' + randomBytes(6).toString('hex') + '@c5b.example.test'
    const password = randomBytes(20).toString('hex')
    await createOperator(db, backend, email, password)
    const { rows:[user] } = await db.query('select id from "user" where email=$1 and deleted_at is null', [email])
    operators[role] = { id:user.id, email, password }
  }
} finally { await db.end() }
writeFileSync('/run/c5b/operators.json', JSON.stringify(operators), { mode:0o600 })
writeFileSync('/run/c5b/owner.json', JSON.stringify({ ownerId:operators.owner.id, storeId:fixture.storeId, adminOrigin:backend,
  channelIds:[fixture.channelId], sources:[], permissions:['read'] }), { mode:0o600 })

async function call(path, body, headers = {}) {
  const answer = await fetch(backend + path, { method:'POST', headers:{ 'content-type':'application/json',
    'x-publishable-api-key':fixture.publishableKey, ...headers }, body:JSON.stringify(body) })
  assert.equal(answer.status, 200, path + ' answered ' + answer.status)
  return answer.json()
}
const customerEmail = 'c5b-buyer-' + randomBytes(6).toString('hex') + '@c5b.example.test'
const customerPassword = randomBytes(20).toString('hex')
appendFileSync('/run/c5b/markers.txt', customerPassword + '\n')
const credentials = { email:customerEmail, password:customerPassword }
const registered = await call('/auth/customer/emailpass/register', credentials)
await call('/store/customers', { email:customerEmail, first_name:'Synthetic', last_name:'Buyer' }, { authorization:'Bearer ' + registered.token })
writeFileSync('/tmp/c5b-fixture.json', JSON.stringify({ ...fixture, customerEmail, customerPassword }), { mode:0o600 })
`

main().catch(error => { console.error(error.message); process.exitCode = 1 })
