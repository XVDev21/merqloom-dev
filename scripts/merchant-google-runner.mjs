#!/usr/bin/env node
// MG v1 guarded runner (docs/handoffs/MERCHANT-GOOGLE.md; START 20261223T0654Z-MG-START.md).
// Real Medusa production backend, PostgreSQL and Redis on one disposable internal network with no published ports.
//   node scripts/merchant-google-runner.mjs              the MG-S API stages at the committed HEAD
//   node scripts/merchant-google-runner.mjs --baseline   red baseline: the on stage must fail where the provider is absent
// Every resource carries a unique label and is removed at the end. The shared MG heavy lock is taken atomically and
// released. Synthetic issuer and accounts only: no tenant, provider, real account or published endpoint is used.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
// Accepted main for MG v1: #105 merged after both delta reviews and four green checks.
const base = '509813120266a0e64304ca57511826c7028aae13'

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd, encoding:'utf8', timeout:60_000, maxBuffer:64 * 1024 ** 2, ...options })
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 2).join(' ')} failed: ${String(result.stderr ?? '').trim().slice(-400)}`)
  return Buffer.isBuffer(result.stdout) ? result.stdout : result.stdout?.trim()
}
const git = (...args) => run('git', args)
const docker = (args, options) => run('docker', args, options)
const id = randomBytes(8).toString('hex')
const label = 'merqloom.mg-runner=' + id
const namespace = 'mg-opus-' + id
const network = namespace + '-net'
const worker = namespace + '-worker'
const redis = namespace + '-redis'
const handoffs = join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'merqloom-handoffs')
const lock = join(handoffs, 'mg-heavy.lock')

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
      else reject(new Error(`${args.slice(-2).join(' ')} failed`))
    })
  })
}
const step = (name, ...args) => {
  console.log(`\n== worker: ${[name, ...args].join(' ')}`)
  return stream(['exec', worker, 'bash', '/tmp/mg-runner.sh', name, ...args])
}

async function main() {
  const args = process.argv.slice(2)
  const baseline = args.length === 1 && args[0] === '--baseline'
  if (args.length > (baseline ? 1 : 0)) throw new Error('Usage: node scripts/merchant-google-runner.mjs [--baseline]')
  if (git('status', '--porcelain')) throw new Error('Commit the proof inputs first. The runner uses only HEAD.')
  const head = git('rev-parse', 'HEAD')
  git('merge-base', '--is-ancestor', base, head)
  console.log(`Inputs: HEAD ${head}; base ${base}${baseline ? '; RED BASELINE (expects the on stage to fail)' : ''}`)
  mkdirSync(handoffs, { recursive:true })
  mkdirSync(lock)
  let scratch
  const stop = () => { interrupted = true; child?.kill('SIGTERM') }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const results = []
  try {
    writeFileSync(join(lock, 'owner'), `${namespace} opus MG-S ${new Date().toISOString()}\n`)
    scratch = mkdtempSync(join(tmpdir(), 'merqloom-mg-'))
    const archive = (ref, paths = []) => run('git', ['archive', ref, '--', ...paths], { encoding:'buffer', timeout:120_000 })
    const manifests = ['Dockerfile', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'apps/backend/package.json', 'apps/storefront/package.json']
    const dependencies = namespace + ':dependencies'
    docker(['build', '--target', 'dependencies', '--label', label, '-t', dependencies, '-'],
      { input:archive('HEAD', manifests), timeout:900_000, stdio:['pipe', 'inherit', 'inherit'] })

    docker(['network', 'create', '--internal', '--label', label, network])
    const common = ['--detach', '--network', network, '--label', label]
    const password = randomBytes(24).toString('hex')
    const database = `postgres://postgres:${password}@postgres:5432/mq_mg_api?sslmode=disable`
    const envFile = join(scratch, 'proof.env')
    const env = {
      POSTGRES_PASSWORD:password,
      DATABASE_URL:database,
      MG_API_DATABASE_URL:database,
      MG_API_DISPOSABLE:'yes',
      REDIS_URL:'redis://redis:6379',
      MEDUSA_DISABLE_TELEMETRY:'true',
      MERQLOOM_LOOPBACK_HTTP:'true',
      JWT_SECRET:randomBytes(32).toString('hex'),
      COOKIE_SECRET:randomBytes(32).toString('hex'),
      STORE_CORS:'http://127.0.0.1:8000',
      ADMIN_CORS:'http://127.0.0.1:19000',
      AUTH_CORS:'http://127.0.0.1:19000,http://127.0.0.1:8000',
      // Synthetic issuer host only; nothing resolves or calls it from the backend.
      AUTH0_DOMAIN:'merchant-issuer.test',
      MERQLOOM_AUTH0_GOOGLE_CONNECTION:'google-oauth2',
      MERQLOOM_MERCHANT_ASSERTION_SECRET:randomBytes(32).toString('hex'),
    }
    writeFileSync(envFile, Object.entries(env).map(([key, value]) => `${key}=${value}\n`).join(''), { mode:0o600 })
    docker(['run', ...common, '--name', namespace + '-pg', '--network-alias', 'postgres', '--memory', '768m',
      '--tmpfs', '/var/lib/postgresql/data', '--env-file', envFile, '-e', 'POSTGRES_DB=mq_mg_api', 'postgres:16-alpine'])
    docker(['run', ...common, '--name', redis, '--network-alias', 'redis', '--memory', '128m', 'redis:7-alpine'])
    docker(['run', ...common, '--name', worker, '--memory', '6g', '--env-file', envFile, '--entrypoint', 'sleep', dependencies, 'infinity'])
    docker(['cp', '-', worker + ':/workspace'], { input:archive('HEAD'), timeout:120_000 })
    writeFileSync(join(scratch, 'mg-runner.sh'), workerScript)
    docker(['cp', join(scratch, 'mg-runner.sh'), worker + ':/tmp/mg-runner.sh'])

    if (baseline) {
      await step('prepare', 'baseline')
      await step('start-backend', 'on')
      const failed = await step('api', 'on').then(() => false, () => true)
      if (!failed) throw new Error('Baseline unexpectedly passed: the merchant Google exchange already exists')
      results.push('RED BASELINE: the on stage fails with the switch on because the merchant Google provider is absent')
      console.log('\n' + results.map(line => 'PASS ' + line).join('\n'))
      return
    }
    await step('prepare')
    results.push('prepare: install, backend lint, typecheck and build, pure provider tests')
    await step('start-backend', 'off')
    await step('api', 'off')
    results.push('API off: provider absent, passwords unchanged')
    await step('start-backend', 'partial')
    await step('api', 'partial')
    results.push('API partial: incomplete settings keep the provider absent')
    await step('start-backend', 'on')
    await step('api', 'on')
    results.push('API on: registration, login, replay, concurrency, rejection, isolation, assignment and revocation')
    // Nonce storage unavailable: stop only this run's Redis container, then restore it.
    docker(['stop', '--time', '5', redis], { timeout:60_000 })
    try { await step('api', 'redis-down') } finally { docker(['start', redis], { timeout:60_000 }) }
    await step('wait-redis')
    results.push('API redis-down: exchange fails closed, passwords still work')
    await step('start-backend', 'off')
    await step('api', 'switch-off')
    results.push('API switch-off: existing Google sessions refused at once, passwords continue')
    await step('leak-check')
    results.push('Logs contain no assertion, subject or synthetic email')
    console.log('\n' + results.map(line => 'PASS ' + line).join('\n'))
  } catch (error) {
    if (results.length) console.log('\n' + results.map(line => 'PASS ' + line).join('\n'))
    spawnSync('docker', ['exec', worker, 'bash', '/tmp/mg-runner.sh', 'logs'], { cwd, stdio:'inherit', timeout:60_000 })
    throw error
  } finally {
    try {
      const containers = docker(['ps', '-aq', '--filter', 'label=' + label]).split(/\s+/).filter(Boolean)
      if (containers.length) docker(['rm', '-fv', ...containers], { timeout:120_000 })
      const networks = docker(['network', 'ls', '-q', '--filter', 'label=' + label]).split(/\s+/).filter(Boolean)
      if (networks.length) docker(['network', 'rm', ...networks])
      const images = docker(['image', 'ls', '-q', '--filter', 'label=' + label]).split(/\s+/).filter(Boolean)
      if (images.length) docker(['image', 'rm', '-f', ...new Set(images)], { timeout:120_000 })
      if (docker(['ps', '-aq', '--filter', 'label=' + label]) || docker(['network', 'ls', '-q', '--filter', 'label=' + label]) ||
        docker(['image', 'ls', '-q', '--filter', 'label=' + label])) throw new Error('Proof resources remain')
      console.log('Disposable containers, network and images removed; cleanup verified.')
    } finally {
      if (scratch) rmSync(scratch, { recursive:true, force:true })
      rmSync(join(lock, 'owner'), { force:true })
      rmdirSync(lock)
    }
  }
}

// Runs inside the worker only. The backend is its own session leader, so it is stopped by process group.
const workerScript = String.raw`
set -euo pipefail
cd /workspace
launch() { # name, directory, command...
  local name=$1 dir=$2; shift 2
  (cd "$dir" && setsid bash -c 'echo $$ > /tmp/'"$name"'.pid; exec "$@"' _ "$@" >>/tmp/"$name".log 2>&1 &)
  for _ in $(seq 50); do [ -s /tmp/"$name".pid ] && return 0; sleep 0.1; done
  echo "$name did not start"; exit 1
}
halt() {
  [ -s /tmp/"$1".pid ] || return 0
  local group; group=$(cat /tmp/"$1".pid)
  kill -TERM -- -"$group" 2>/dev/null || true
  for _ in $(seq 100); do kill -0 -- -"$group" 2>/dev/null || break; sleep 0.1; done
  kill -KILL -- -"$group" 2>/dev/null || true
  rm -f /tmp/"$1".pid
}
ready() { # url
  node --input-type=module -e '
    for (let i = 0; i < 240; i++) {
      if (await fetch(process.argv[1], { redirect:"manual" }).then(r => r.status < 500, () => false)) process.exit(0)
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
    process.exit(1)
  ' "$1" || { echo "backend did not become ready"; tail -30 /tmp/backend.log; exit 1; }
}
sql() { # database, statement
  node -e '
    const { Client } = require("./apps/storefront/node_modules/pg");
    (async () => {
      const url = new URL(process.env.DATABASE_URL); url.pathname = "/" + process.argv[1];
      const db = new Client({ connectionString:url.href });
      await db.connect();
      try { await db.query(process.argv[2]) } finally { await db.end() }
    })().catch(error => { console.error(error.message); process.exit(1) })
  ' "$1" "$2"
}
case "$1" in
  prepare)
    node scripts/container/wait-dependencies.cjs
    node scripts/container/bootstrap-preflight.cjs
    pnpm --dir apps/backend exec medusa db:migrate >/tmp/migrate.log 2>&1 || { tail -20 /tmp/migrate.log; exit 1; }
    node scripts/container/bootstrap-preflight.cjs verify
    sql mq_mg_api "alter database mq_mg_api set merqloom.mg_api = enabled"
    pnpm --dir apps/backend lint
    pnpm --dir apps/backend typecheck
    NODE_OPTIONS=--max-old-space-size=3072 pnpm --dir apps/backend build
    [ $# -lt 2 ] || [ "$2" != baseline ] || exit 0
    [ -f apps/backend/.medusa/server/src/providers/merchant-google/index.js ] || { echo "Merchant Google provider was not built"; exit 1; }
    MG_API_STAGE=pure node --test --test-reporter=spec scripts/merchant-google-api.test.mjs
    ;;
  start-backend) # profile: off | partial | on
    halt backend
    case "$2" in
      off) flags="-u MERQLOOM_MERCHANT_GOOGLE" ;;
      partial) flags="MERQLOOM_MERCHANT_GOOGLE=yes -u MERQLOOM_MERCHANT_ASSERTION_SECRET" ;;
      on) flags="MERQLOOM_MERCHANT_GOOGLE=yes" ;;
      *) echo "unknown backend profile"; exit 1 ;;
    esac
    echo "== backend profile $2 $(date -u +%FT%TZ)" >> /tmp/backend.log
    # shellcheck disable=SC2086
    launch backend apps/backend/.medusa/server env $flags NODE_ENV=production node ../../node_modules/@medusajs/cli/cli.js start --host 127.0.0.1 --port 19000
    ready http://127.0.0.1:19000/health
    ;;
  api) # stage
    MG_API_STAGE=$2 node --test --test-reporter=spec scripts/merchant-google-api.test.mjs
    ;;
  wait-redis)
    node -e '
      const R = require("./apps/storefront/node_modules/ioredis");
      const r = new R(process.env.REDIS_URL, { maxRetriesPerRequest:1, retryStrategy:t => t > 30 ? null : 1000 });
      r.ping().then(() => r.disconnect(), () => process.exit(1))'
    ;;
  leak-check)
    [ -s /tmp/mg-api-markers.txt ] || { echo "no synthetic markers were recorded"; exit 1; }
    if grep -F -f /tmp/mg-api-markers.txt /tmp/backend.log >/dev/null; then echo "backend log contains a synthetic subject or email"; exit 1; fi
    if grep -E 'v1\.[A-Za-z0-9_-]{20,}\.[a-f0-9]{64}' /tmp/backend.log >/dev/null; then echo "backend log contains an assertion"; exit 1; fi
    echo "no synthetic identifiers or assertions in $(wc -l < /tmp/backend.log) backend log lines"
    ;;
  logs)
    [ -f /tmp/backend.log ] && { echo "== backend (last 40 lines)"; tail -40 /tmp/backend.log; }
    ;;
  *) echo "unknown step $1"; exit 1 ;;
esac
`

main().catch(error => { console.error(error.message); process.exitCode = 1 })
