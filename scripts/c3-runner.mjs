#!/usr/bin/env node
// C3 combined proof (docs/handoffs/C3-PLATFORM.md with Amendment 1): the real Medusa production backend on one disposable
// internal network with no published ports, tmpfs PostgreSQL and Redis, synthetic identities only.
//   node scripts/c3-runner.mjs            the C3-S producer stages at HEAD
//   node scripts/c3-runner.mjs --red      red baseline: the api stage must fail at this HEAD
//   node scripts/c3-runner.mjs --combined the whole C3 tree at HEAD (C3-S, C3-U and C3-I merged): every unit and producer stage,
//                                         the storefront read tests, then a fresh install for the browser phases of
//                                         scripts/platform-browser.js behind a pass-through fault proxy and a control endpoint.
//   node scripts/c3-runner.mjs --combined --browser-only [--from <phase>]
//                                         iteration only, never acceptance evidence: prepare, then the browser phases from <phase>.
// Every resource carries a unique label and is removed at the end, and the C3 heavy lock is taken atomically and released.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
const browser = namespace + '-browser'
// Sonnet's phase list (C3-U), with the profile each needs. Revocation is final, so it runs last.
const phases = [['platform-off', 'off'], ['platform-on', 'on'], ['quote-journey', 'on'], ['quote-outcomes', 'on'], ['quote-limit', 'on'],
  ['quote-uncertain', 'on'], ['quote-conflict', 'on'], ['quote-expiry', 'on'], ['quote-service', 'storefront-only'], ['quote-revoked', 'on']]
const browserInputs = ['scripts/platform-browser.js', 'scripts/merchant-quote-read.test.mjs', 'scripts/merchant-quote-panel.test.mjs',
  'apps/storefront/src/app/offer.ts', 'apps/storefront/src/app/(merchant)/onboarding/quote/read.ts', 'apps/storefront/src/app/(merchant)/onboarding/quote/view.ts']
const handoffs = join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'merqloom-handoffs')
const lock = join(handoffs, 'c3-heavy.lock')

let child
let interrupted = false
function stream(args, { timeout = 1_800_000, capture = false } = {}) {
  return new Promise((resolve, reject) => {
    let output = ''
    child = spawn('docker', args, { cwd, stdio:['ignore', 'pipe', 'pipe'] })
    const timer = setTimeout(() => child.kill('SIGTERM'), timeout)
    const relay = target => chunk => { if (capture) output += chunk; target.write(chunk) }
    child.stdout.on('data', relay(process.stdout))
    child.stderr.on('data', relay(process.stderr))
    child.once('error', reject)
    child.once('close', code => {
      clearTimeout(timer)
      child = undefined
      if (code === 0 && !interrupted) resolve(output)
      else reject(Object.assign(new Error(`${args.slice(-2).join(' ')} failed`), { output }))
    })
  })
}
const cli = (...args) => stream(['exec', '-w', '/work', browser, 'playwright-cli', ...args], { timeout:900_000, capture:true })
const step = (name, ...args) => {
  console.log(`\n== worker: ${[name, ...args].join(' ')}`)
  return stream(['exec', worker, 'bash', '/tmp/c3.sh', name, ...args])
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
  const red = argv.length === 1 && argv[0] === '--red'
  const combined = argv[0] === '--combined'
  const browserOnly = combined && argv[1] === '--browser-only'
  const from = browserOnly && argv[2] === '--from' ? argv[3] : undefined
  const expected = !combined ? (red ? 1 : 0) : !browserOnly ? 1 : from === undefined ? 2 : 4
  if (argv.length !== expected || (from !== undefined && !phases.some(([name]) => name === from))) {
    throw new Error('Usage: node scripts/c3-runner.mjs [--red | --combined [--browser-only [--from <phase>]]]')
  }
  if (git('status', '--porcelain')) throw new Error('Commit the proof inputs first. The runner uses only HEAD.')
  const head = git('rev-parse', 'HEAD')
  git('merge-base', '--is-ancestor', base, head)
  console.log(`Inputs: HEAD ${head}; base ${base}${red ? '; RED BASELINE (expects the api stage to fail)' : combined ? '; COMBINED C3' : ''}${browserOnly ? '; BROWSER ONLY' + (from ? ' FROM ' + from : '') + ' (iteration only, not acceptance evidence)' : ''}`)
  if (combined) for (const path of browserInputs) console.log(`  ${git('rev-parse', 'HEAD:' + path)}  ${path}`)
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
    if (combined) {
      // Network is used only while building this image; at run time the browser shares the worker's internal namespace.
      const recipe = [
        `FROM ${dependencies}`,
        'RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-dejavu-core && rm -rf /var/lib/apt/lists/*',
        'RUN npm install --global @playwright/cli@0.1.24',
        'WORKDIR /work',
        `RUN mkdir -p .playwright scripts out && printf '%s' '{"browser":{"browserName":"chromium","launchOptions":{"executablePath":"/usr/bin/chromium"}}}' > .playwright/cli.config.json`,
      ].join('\n')
      docker(['build', '--label', label, '-t', namespace + ':browser', '-'], { input:recipe, timeout:900_000, stdio:['pipe', 'inherit', 'inherit'] })
    }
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
      MEDUSA_BACKEND_URL:'http://127.0.0.1:19100',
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
    writeFileSync(join(scratch, 'c3-control.cjs'), controlService)
    docker(['cp', join(scratch, 'c3-control.cjs'), worker + ':/tmp/c3-control.cjs'])

    await step('prepare', red ? 'red' : combined ? 'combined' : 'full')
    if (combined) {
      if (!browserOnly) for (const stage of await producerStages()) results.push(stage)
      results.push(...await browserPhases())
    } else if (red) {
      await step('start-backend', 'quote')
      try { await step('quote', 'api') } catch { failed = true }
      if (!failed) throw new Error('The api stage unexpectedly passed at this HEAD')
      results.push('RED BASELINE: the quote api stage fails at this HEAD')
    } else {
      for (const stage of await producerStages()) results.push(stage)
    }
    async function producerStages() {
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
      return ['C3-S: absent by default; an empty private 404 with the proof off, and with the flag but no marker; guarded migration refused without the marker; configuration refusal; producer suite; requests preserved when disabled; no request text, address or key in any log']
    }
    async function browserPhases() {
      const passed = []
      // A fresh install: the producer suite used the deployment's one assignment.
      await step('reset')
      await step('mark-quote')
      await step('migrate-quote', 'applied')
      await step('start-backend', 'quote')
      await step('start-control')
      await step('start-storefront', 'quote')
      await step('public-copy')
      passed.push('public copy: the Platform page, every destination on it and the help entry links against the built storefront (proof on)')
      docker(['run', '--detach', '--label', label, '--name', browser, '--network', 'container:' + worker, '--memory', '2g',
        '--entrypoint', 'sleep', namespace + ':browser', 'infinity'])
      const spec = readFileSync(join(cwd, 'scripts/platform-browser.js'), 'utf8').trim()
      const captures = join(handoffs, `c3-captures-${id}`)
      const profiles = { off:['none', 'off'], on:['quote', 'quote'], 'storefront-only':['none', 'quote'] }
      let current
      try {
        await cli('open')
        for (const [phase, profile] of phases.slice(from ? phases.findIndex(([name]) => name === from) : 0)) {
          if (current !== profile) {
            await step('start-backend', profiles[profile][0])
            await step('start-storefront', profiles[profile][1])
            current = profile
          }
          await step('fault-clear')
          docker(['exec', browser, 'mkdir', '-p', '/work/out/' + phase])
          const wrapper = `async page => {\n  globalThis.C3 = ${JSON.stringify({ phase, base:'http://127.0.0.1:8000', control:'http://127.0.0.1:19102' })}\n` +
            `  return await (${spec})(page)\n}\n`
          writeFileSync(join(scratch, 'phase.js'), wrapper)
          docker(['cp', join(scratch, 'phase.js'), browser + ':/work/scripts/phase.js'])
          await cli('cookie-clear')
          console.log(`\n== C3 browser phase: ${phase} (${profile})`)
          await cli('goto', 'http://127.0.0.1:8000/sign-in')
          const output = await cli('run-code', '--filename=scripts/phase.js').catch(error => error.output ?? '')
          if (!output.includes('### Result') || output.includes('### Error')) throw new Error(`C3 browser phase ${phase} failed`)
          passed.push(`C3 browser phase ${phase} passed (${profile})`)
        }
        await step('leak-check')
        passed.push('no request text, address or key in any backend, storefront or proxy log after the browser phases')
      } finally {
        await cli('close').catch(() => {})
        mkdirSync(captures)
        const copied = spawnSync('docker', ['cp', browser + ':/work/out/.', captures], { cwd, encoding:'utf8', timeout:120_000 })
        console.log(copied.status === 0 ? `C3 browser captures copied to ${captures}` : 'No C3 browser captures to copy')
        spawnSync('docker', ['rm', '--force', browser], { stdio:'ignore' })
      }
      return passed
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
install() {
  node scripts/container/wait-dependencies.cjs
  node scripts/container/bootstrap-preflight.cjs
  pnpm --dir apps/backend exec medusa db:migrate >/tmp/migrate.log 2>&1 || { tail -20 /tmp/migrate.log; exit 1; }
  node scripts/container/bootstrap-preflight.cjs verify
}
case "$1" in
  prepare) # full | red | combined
    if [ "$2" = combined ]; then
      install
      pnpm --dir apps/backend lint
      pnpm --dir apps/backend typecheck
      pnpm --dir apps/storefront lint
      pnpm --dir apps/storefront typecheck
      node --test --test-reporter=spec scripts/merchant-quote-read.test.mjs
      node --test --test-reporter=spec scripts/merchant-quote-panel.test.mjs
      NODE_OPTIONS=--max-old-space-size=3072 pnpm --dir apps/backend build
      [ -f apps/backend/.medusa/server/src/modules/merchant-quote/quote.js ] || { echo "Quote module was not built"; exit 1; }
      node --test --test-reporter=spec scripts/merchant-quote-api.test.mjs
      NODE_OPTIONS=--max-old-space-size=2048 pnpm --dir apps/storefront build
      exit 0
    fi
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
  reset)
    halt storefront; halt control; halt backend
    sql postgres "drop database mq_c2_setup with (force)"
    sql postgres "create database mq_c2_setup"
    node -e 'const R = require("./apps/storefront/node_modules/ioredis"); const r = new R(process.env.REDIS_URL); r.flushall().then(() => r.disconnect())'
    install
    ;;
  start-control)
    halt control
    launch control /workspace node /tmp/c3-control.cjs
    ready http://127.0.0.1:19102/state control
    ;;
  fault-clear)
    node -e 'fetch("http://127.0.0.1:19102/fault",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({mode:"none"})}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))'
    ;;
  start-storefront) # profile: off | quote
    halt storefront
    case "$2" in
      off) flags="-u MERQLOOM_C3_QUOTE_PROOF" ;;
      quote) flags="MERQLOOM_C3_QUOTE_PROOF=yes" ;;
      *) echo "unknown storefront profile"; exit 1 ;;
    esac
    # shellcheck disable=SC2086
    launch storefront apps/storefront env $flags node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 8000
    ready http://127.0.0.1:8000/sign-in storefront
    ;;
  public-copy)
    # The C3 cases: the Platform page, its live destinations and the help entry links. The catalog cases need a seeded
    # retail catalog with a publishable key, which this commercial proof database does not have.
    MERQLOOM_TEST_ORIGIN=http://127.0.0.1:8000 node --test --test-reporter=spec \
      --test-name-pattern='^(The Platform page links to the store and carries no illustrative proof|Every destination on the Platform page answers or redirects as documented|Public help entry links to the merchant and buyer guide)$' \
      scripts/public-copy.test.mjs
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
      for log in /tmp/backend.log /tmp/migrate.log /tmp/migrate-quote.log /tmp/storefront.log /tmp/control.log; do
        [ -f "$log" ] && grep -qF -- "$marker" "$log" && { echo "a synthetic marker reached $log"; found=1; }
      done
    done < /tmp/c3-markers.txt
    if grep -Eq '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}' /tmp/backend.log; then echo "a request key shape reached the backend log"; found=1; fi
    [ "$found" = 0 ]
    echo "leak check: $(wc -l < /tmp/c3-markers.txt) markers, none in any log"
    ;;
  logs)
    for name in backend migrate-quote storefront control; do [ -f /tmp/$name.log ] && { echo "== $name (last 25 lines)"; tail -25 /tmp/$name.log; }; done
    ;;
  *) echo "unknown step $1"; exit 1 ;;
esac
`

// Runs in the worker. 19100 is a pass-through proxy from the storefront to the backend with one-shot faults; 19102 is the
// control endpoint the browser specification calls. Both listen on loopback inside the disposable network namespace only.
const controlService = String.raw`
'use strict'
const http = require('node:http')
const { execFile } = require('node:child_process')
const { randomBytes } = require('node:crypto')
const { appendFileSync } = require('node:fs')
const local = require('node:module').createRequire('/workspace/apps/storefront/package.json')
const { Client } = local('pg')
const Redis = local('ioredis')
const backend = 'http://127.0.0.1:19000'
const redis = new Redis(process.env.MERQLOOM_REDIS_URL)
const modes = ['none', 'lose', 'slow', 'down']
const routes = ['submit', 'withdraw', 'view']
let kit = null
let fault = null
let operator = null
for (const fixed of ['Halo Desk Goods', 'Small-batch timber desk accessories', 'Halo Tab One', 'Halo Tab Two']) appendFileSync('/tmp/c3-markers.txt', fixed + '\n')
const mark = value => { appendFileSync('/tmp/c3-markers.txt', value + '\n'); return value }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function query(text, values) {
  const db = new Client({ connectionString:process.env.DATABASE_URL })
  await db.connect()
  try { return (await db.query(text, values)).rows } finally { await db.end() }
}
const read = request => new Promise((resolve, reject) => {
  const chunks = []
  request.on('data', chunk => chunks.push(chunk))
  request.on('end', () => resolve(Buffer.concat(chunks)))
  request.on('error', reject)
})
function routeOf(method, url) {
  const path = url.split('?')[0]
  if (method === 'POST' && path === '/merchant/applicant/quote-request/withdraw') return 'withdraw'
  if (method === 'POST' && path === '/merchant/applicant/quote-request') return 'submit'
  if (method === 'GET' && path === '/merchant/applicant/quote-request') return 'view'
  return null
}
const hop = ['host', 'connection', 'content-length', 'transfer-encoding', 'keep-alive', 'upgrade', 'expect']

http.createServer(async (request, response) => {
  try {
    const payload = await read(request)
    const route = routeOf(request.method, request.url)
    const active = route && fault && fault.route === route ? fault : null
    if (active) fault = null
    if (active && active.mode === 'down') {
      response.writeHead(503, { 'content-type':'application/json' })
      return response.end('{"code":"UNAVAILABLE"}')
    }
    // Shorter than the storefront's ten-second request timeout, so the pending state is visible and the request still completes.
    if (active && active.mode === 'slow') await sleep(5000)
    const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => !hop.includes(name)))
    const upstream = await fetch(backend + request.url, { method:request.method, headers, redirect:'manual',
      body:['GET', 'HEAD'].includes(request.method) ? undefined : payload })
    const data = Buffer.from(await upstream.arrayBuffer())
    // The write has committed upstream; the reply is lost on the way back.
    if (active && active.mode === 'lose') { response.writeHead(504); return response.end() }
    const out = {}
    upstream.headers.forEach((value, name) => { if (!hop.includes(name) && name !== 'content-encoding' && name !== 'set-cookie') out[name] = value })
    const cookies = upstream.headers.getSetCookie()
    if (cookies.length) out['set-cookie'] = cookies
    response.writeHead(upstream.status, out)
    response.end(data)
  } catch {
    response.writeHead(502)
    response.end()
  }
}).listen(19100, '127.0.0.1')

const backendJson = async (path, token, body) => {
  const answer = await fetch(backend + path, { method:'POST', headers:{ 'content-type':'application/json', ...(token && { authorization:'Bearer ' + token }) },
    body:JSON.stringify(body) })
  if (!answer.ok) throw new Error(path + ' answered ' + answer.status)
  return answer.json()
}
const medusa = (script, env) => new Promise((resolve, reject) => {
  execFile('pnpm', ['--dir', 'apps/backend', 'exec', 'medusa', 'exec', './src/scripts/' + script], { cwd:'/workspace', env:{ ...process.env, ...env }, timeout:180000 },
    (error, stdout) => error ? reject(new Error(script + ' failed')) : resolve(stdout))
})
async function owner() {
  if (operator) return operator
  const { createOperator } = await import('/workspace/scripts/native-admin-test-helper.mjs')
  const email = mark('c3-owner-' + randomBytes(6).toString('hex') + '@c3.example.test')
  const db = new Client({ connectionString:process.env.DATABASE_URL })
  await db.connect()
  try { await createOperator(db, backend, email, randomBytes(20).toString('hex')) } finally { await db.end() }
  const [user] = await query('select id from "user" where email=$1 and deleted_at is null', [email])
  const [store] = await query('select id from store where deleted_at is null')
  operator = { owner:user.id, store:store.id }
  return operator
}
const handlers = {
  'POST /applicant':async () => {
    const email = mark('c3-ui-' + randomBytes(6).toString('hex') + '@c3.example.test')
    const password = randomBytes(20).toString('hex')
    const { token } = await backendJson('/auth/merchant_applicant/merchant-emailpass/register', undefined, { email, password })
    const { applicant } = await backendJson('/merchant/applicant', token, {})
    kit = { id:applicant.id }
    return { email, password, id:applicant.id }
  },
  'POST /operator':async body => {
    if (!kit || !['contacted', 'close'].includes(body.action)) throw new Error('operator needs a kit applicant and an action')
    const [row] = await query("select id, revision from merchant_quote_request where applicant_id=$1 and status in ('open','contacted') and deleted_at is null order by created_at desc limit 1", [kit.id])
    if (!row) throw new Error('no active request')
    const stdout = await medusa('merchant-quote.ts', { MERQLOOM_C3_QUOTE_PROOF:'yes', MERQLOOM_QUOTE_ACTION:body.action, MERQLOOM_QUOTE_ID:row.id,
      MERQLOOM_QUOTE_REVISION:String(row.revision), ...(body.reason && { MERQLOOM_QUOTE_REASON:body.reason }) })
    const line = stdout.split('\n').reverse().find(text => text.startsWith('{'))
    return { result:JSON.parse(line).result }
  },
  'POST /fault':async body => {
    if (!modes.includes(body.mode) || (body.mode !== 'none' && !routes.includes(body.route))) throw new Error('unknown fault')
    fault = body.mode === 'none' ? null : { mode:body.mode, route:body.route }
    return { ok:true }
  },
  'POST /window':async body => {
    if (!kit || !Number.isInteger(body.hours) || body.hours < 1 || body.hours > 240) throw new Error('window needs a kit applicant and hours')
    await query('update merchant_quote_request set created_at = created_at - make_interval(hours => $2) where applicant_id=$1', [kit.id, body.hours])
    return { ok:true }
  },
  'POST /expire':async () => {
    const keys = await redis.keys('merqloom:applicant:session:*')
    if (keys.length) await redis.del(...keys)
    return { deleted:keys.length }
  },
  'POST /revoke':async () => {
    if (!kit) throw new Error('revoke needs a kit applicant')
    const { owner:ownerId, store } = await owner()
    for (const action of ['assign', 'revoke']) {
      await medusa('merchant-activation.ts', { MERQLOOM_ACTIVATION_ACTION:action, MERQLOOM_ACTIVATION_APPLICANT_ID:kit.id,
        MERQLOOM_ACTIVATION_STORE_ID:store, MERQLOOM_ACTIVATION_OWNER_ID:ownerId })
    }
    return { ok:true }
  },
  'GET /attempt-ttl':async () => {
    const keys = await redis.keys('merqloom:applicant:quote:*')
    let max = 0
    for (const key of keys) max = Math.max(max, await redis.pttl(key))
    return { max:Math.ceil(max / 1000), count:keys.length }
  },
  'GET /state':async () => ({ requests:kit ? (await query('select status, close_reason, revision from merchant_quote_request where applicant_id=$1 and deleted_at is null order by created_at', [kit.id]))
    .map(row => ({ status:row.status, closeReason:row.close_reason, revision:row.revision })) : [] }),
}
http.createServer(async (request, response) => {
  const handler = handlers[request.method + ' ' + request.url.split('?')[0]]
  try {
    if (!handler) throw Object.assign(new Error('not found'), { status:404 })
    const raw = (await read(request)).toString()
    const result = await handler(raw ? JSON.parse(raw) : {})
    response.writeHead(200, { 'content-type':'application/json' })
    response.end(JSON.stringify(result))
  } catch (error) {
    console.log('control ' + request.method + ' ' + request.url.split('?')[0] + ': ' + error.message)
    response.writeHead(error.status ?? 500, { 'content-type':'application/json' })
    response.end(JSON.stringify({ error:error.message }))
  }
}).listen(19102, '127.0.0.1')
`

main().catch(error => { console.error(error.message); process.exitCode = 1 })
