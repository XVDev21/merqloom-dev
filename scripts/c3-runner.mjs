#!/usr/bin/env node
// C3 combined proof (docs/handoffs/C3-PLATFORM.md with Amendment 1): the real Medusa production backend on one disposable
// internal network with no published ports, tmpfs PostgreSQL and Redis, synthetic identities only.
//   node scripts/c3-runner.mjs            the C3-S producer stages at HEAD
//   node scripts/c3-runner.mjs --red      red baseline: the api stage must fail at this HEAD
// Every resource carries a unique label and is removed at the end, and the C3 heavy lock is taken atomically and released.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
// The accepted C3 contract merge; HEAD must descend from it.
const base = 'af101f50313827ae86c63790ec0a2369607e7ca9'

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd, encoding:'utf8', timeout:60_000, maxBuffer:64 * 1024 ** 2, ...options })
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 2).join(' ')} failed: ${String(result.stderr ?? '').trim().slice(-400)}`)
  return Buffer.isBuffer(result.stdout) ? result.stdout : result.stdout?.trim()
}
const git = (...args) => run('git', args)
const docker = (args, options) => run('docker', args, options)
const id = randomBytes(8).toString('hex')
const label = 'merqloom.c3=' + id
const namespace = 'c3-opus-' + id
const network = namespace + '-net'
const worker = namespace + '-worker'
const handoffs = join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'merqloom-handoffs')
const lock = join(handoffs, 'c3-heavy.lock')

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
  return stream(['exec', worker, 'bash', '/tmp/c3.sh', name, ...args])
}

function cleanup() {
  for (const kind of ['container', 'network', 'image']) {
    const list = spawnSync('docker', [kind, 'ls', ...(kind === 'image' ? [] : ['-a']), '-q', '--filter', 'label=' + label], { encoding:'utf8' }).stdout.trim()
    if (!list) continue
    const remove = kind === 'container' ? ['rm', '-f'] : kind === 'network' ? ['network', 'rm'] : ['image', 'rm', '-f']
    spawnSync('docker', [...remove, ...list.split('\n')], { stdio:'ignore' })
  }
  const left = ['container', 'network', 'image'].map(kind =>
    spawnSync('docker', [kind, 'ls', ...(kind === 'image' ? [] : ['-a']), '-q', '--filter', 'label=' + label], { encoding:'utf8' }).stdout.trim())
  if (left.some(Boolean)) throw new Error('Disposable resources remain for ' + label)
}

async function main() {
  const argv = process.argv.slice(2)
  const red = argv.length === 1 && argv[0] === '--red'
  if (argv.length && !red) throw new Error('Usage: node scripts/c3-runner.mjs [--red]')
  if (git('status', '--porcelain')) throw new Error('Commit the proof inputs first. The runner uses only HEAD.')
  const head = git('rev-parse', 'HEAD')
  git('merge-base', '--is-ancestor', base, head)
  console.log(`Inputs: HEAD ${head}; base ${base}${red ? '; RED BASELINE (expects the api stage to fail)' : ''}`)
  mkdirSync(lock)
  let scratch
  const stop = () => { interrupted = true; child?.kill('SIGTERM') }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const results = []
  let failed = false
  try {
    writeFileSync(join(lock, 'owner'), `${namespace} opus C3-S ${new Date().toISOString()}\n`)
    scratch = mkdtempSync(join(tmpdir(), 'merqloom-c3-'))
    const archive = (ref, paths = []) => run('git', ['archive', ref, '--', ...paths], { encoding:'buffer', timeout:120_000 })
    const manifests = ['Dockerfile', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'apps/backend/package.json', 'apps/storefront/package.json']
    const dependencies = namespace + ':dependencies'
    docker(['build', '--target', 'dependencies', '--label', label, '-t', dependencies, '-'],
      { input:archive('HEAD', manifests), timeout:900_000, stdio:['pipe', 'inherit', 'inherit'] })
    docker(['network', 'create', '--internal', '--label', label, network])
    const common = ['--detach', '--network', network, '--label', label]
    const password = randomBytes(24).toString('hex')
    const envFile = join(scratch, 'proof.env')
    const env = {
      POSTGRES_PASSWORD:password,
      DATABASE_URL:`postgres://postgres:${password}@postgres:5432/mq_c2_setup?sslmode=disable`,
      REDIS_URL:'redis://redis:6379',
      MERQLOOM_REDIS_URL:'redis://redis:6379',
      MERQLOOM_BOOTSTRAP_PROFILE:'commercial',
      MEDUSA_DISABLE_TELEMETRY:'true',
      NEXT_TELEMETRY_DISABLED:'1',
      MERQLOOM_LOOPBACK_HTTP:'true',
      C3_WORKER:'yes',
      JWT_SECRET:randomBytes(32).toString('hex'),
      COOKIE_SECRET:randomBytes(32).toString('hex'),
      STORE_CORS:'http://127.0.0.1:8000',
      ADMIN_CORS:'http://127.0.0.1:19000',
      AUTH_CORS:'http://127.0.0.1:19000,http://127.0.0.1:8000',
    }
    writeFileSync(envFile, Object.entries(env).map(([key, value]) => `${key}=${value}\n`).join(''), { mode:0o600 })
    docker(['run', ...common, '--name', namespace + '-pg', '--network-alias', 'postgres', '--memory', '768m',
      '--tmpfs', '/var/lib/postgresql/data', '--env-file', envFile, '-e', 'POSTGRES_DB=mq_c2_setup', 'postgres:16-alpine'])
    docker(['run', ...common, '--name', namespace + '-redis', '--network-alias', 'redis', '--memory', '128m', 'redis:7-alpine'])
    docker(['run', ...common, '--name', worker, '--memory', '6g', '--env-file', envFile, '--entrypoint', 'sleep', dependencies, 'infinity'])
    docker(['cp', '-', worker + ':/workspace'], { input:archive('HEAD'), timeout:120_000 })
    writeFileSync(join(scratch, 'c3.sh'), workerScript)
    docker(['cp', join(scratch, 'c3.sh'), worker + ':/tmp/c3.sh'])

    await step('prepare', red ? 'red' : 'full')
    if (red) {
      await step('start-backend', 'quote')
      try { await step('quote', 'api') } catch { failed = true }
      if (!failed) throw new Error('The api stage unexpectedly passed at this HEAD')
      results.push('RED BASELINE: the quote api stage fails at this HEAD')
    } else {
      await step('quote', 'absent')
      for (const profile of ['none', 'quote']) {
        await step('start-backend', profile)
        await step('quote', 'closed')
      }
      await step('halt-backend')
      await step('migrate-quote', 'refused')
      await step('quote', 'absent')
      await step('mark-quote')
      await step('migrate-quote', 'applied')
      await step('quote', 'refuse')
      await step('start-backend', 'none')
      await step('quote', 'closed')
      await step('start-backend', 'quote')
      await step('quote', 'api')
      await step('start-backend', 'none')
      await step('quote', 'closed', 'stored')
      await step('leak-check')
      results.push('C3-S: absent by default; an empty private 404 with the proof off, and with the flag but no marker; guarded migration refused without the marker; configuration refusal; producer suite; requests preserved when disabled; no request text, address or key in any log')
    }
  } catch (error) {
    console.error(error.message)
    await step('logs').catch(() => {})
    process.exitCode = 1
  } finally {
    try { cleanup(); console.log('\nDisposable containers, network and images removed; cleanup verified.') }
    catch (error) { console.error(error.message); process.exitCode = 1 }
    if (scratch) rmSync(scratch, { recursive:true, force:true })
    rmSync(lock, { recursive:true, force:true })
  }
  for (const line of results) console.log('PASS ' + line)
}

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
ready() { # url, label
  node --input-type=module -e '
    for (let i = 0; i < 240; i++) {
      if (await fetch(process.argv[1], { redirect:"manual" }).then(r => r.status < 500, () => false)) process.exit(0)
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
    process.exit(1)
  ' "$1" || { echo "$2 did not become ready"; tail -30 /tmp/"$2".log; exit 1; }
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
  prepare) # full | red
    node scripts/container/wait-dependencies.cjs
    node scripts/container/bootstrap-preflight.cjs
    pnpm --dir apps/backend exec medusa db:migrate >/tmp/migrate.log 2>&1 || { tail -20 /tmp/migrate.log; exit 1; }
    node scripts/container/bootstrap-preflight.cjs verify
    pnpm --dir apps/backend lint
    pnpm --dir apps/backend typecheck
    node --test --test-reporter=spec scripts/merchant-quote-api.test.mjs
    NODE_OPTIONS=--max-old-space-size=3072 pnpm --dir apps/backend build
    if [ "$2" = full ]; then
      [ -f apps/backend/.medusa/server/src/modules/merchant-quote/quote.js ] || { echo "Quote module was not built"; exit 1; }
      node --test --test-reporter=spec scripts/merchant-quote-api.test.mjs
    fi
    ;;
  start-backend) # profile: none | quote
    halt backend
    case "$2" in
      none) flags="-u MERQLOOM_C3_QUOTE_PROOF" ;;
      quote) flags="MERQLOOM_C3_QUOTE_PROOF=yes" ;;
      *) echo "unknown backend profile"; exit 1 ;;
    esac
    # shellcheck disable=SC2086
    launch backend apps/backend/.medusa/server env $flags NODE_ENV=production node ../../node_modules/@medusajs/cli/cli.js start --host 127.0.0.1 --port 19000
    ready http://127.0.0.1:19000/health backend
    ;;
  halt-backend)
    halt backend
    ;;
  mark-quote)
    sql mq_c2_setup "alter database mq_c2_setup set merqloom.c3_quote = enabled"
    ;;
  migrate-quote) # expected: refused | applied
    if env MERQLOOM_C3_QUOTE_PROOF=yes pnpm --dir apps/backend exec medusa db:migrate >/tmp/migrate-quote.log 2>&1; then
      [ "$2" = applied ] || { echo "the quote migration ran without the database marker"; exit 1; }
    else
      # The safe logger withholds error text. Proven by difference: the table stays absent, and the identical command
      # succeeds once only the database marker is added (the runner's next steps).
      [ "$2" = refused ] || { tail -20 /tmp/migrate-quote.log; exit 1; }
    fi
    ;;
  quote) # stage [stored]
    rows=
    if [ $# -ge 3 ] && [ "$3" = stored ]; then
      rows=$(node -e '
        const { Client } = require("./apps/storefront/node_modules/pg");
        (async () => { const db = new Client({ connectionString:process.env.DATABASE_URL }); await db.connect();
          try { const { rows } = await db.query("select count(*)::int as n from merchant_quote_request"); process.stdout.write(String(rows[0].n)) }
          finally { await db.end() } })().catch(() => process.exit(1))')
      [ "$rows" -gt 0 ] || { echo "expected stored requests"; exit 1; }
    fi
    C3_STAGE=$2 C3_ROWS=$rows node --test --test-reporter=spec scripts/merchant-quote-api.test.mjs
    ;;
  leak-check)
    [ -s /tmp/c3-markers.txt ] || { echo "no markers were recorded"; exit 1; }
    found=0
    while IFS= read -r marker; do
      [ -n "$marker" ] || continue
      for log in /tmp/backend.log /tmp/migrate.log /tmp/migrate-quote.log; do
        [ -f "$log" ] && grep -qF -- "$marker" "$log" && { echo "a synthetic marker reached $log"; found=1; }
      done
    done < /tmp/c3-markers.txt
    if grep -Eq '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}' /tmp/backend.log; then echo "a request key shape reached the backend log"; found=1; fi
    [ "$found" = 0 ]
    echo "leak check: $(wc -l < /tmp/c3-markers.txt) markers, none in any log"
    ;;
  logs)
    for name in backend migrate-quote; do [ -f /tmp/$name.log ] && { echo "== $name (last 25 lines)"; tail -25 /tmp/$name.log; }; done
    ;;
  *) echo "unknown step $1"; exit 1 ;;
esac
`

main().catch(error => { console.error(error.message); process.exitCode = 1 })
