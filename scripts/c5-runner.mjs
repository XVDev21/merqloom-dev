#!/usr/bin/env node
// C5a proof (docs/handoffs/C5-MAPPING.md with Amendment 1, A1 to A7): the real Medusa production backend and its built native
// Admin on one disposable internal network with no published ports, tmpfs PostgreSQL and Redis, synthetic data only.
//   node scripts/c5-runner.mjs                 the C5-S producer stages at HEAD
//   node scripts/c5-runner.mjs --red           red baseline: the api stage must fail at this HEAD
//   node scripts/c5-runner.mjs --combined      the whole C5 tree at HEAD: unit tests, producer stages, then a fresh install for the
//                                              Admin browser phases of scripts/supplier-mapping-browser.js
//   node scripts/c5-runner.mjs --combined --browser-only [--from <phase>]
//                                              iteration only, never acceptance evidence: prepare, then the browser phases.
// The browser specification declares its phases on one line:  // c5-phases: [["phase", "off" | "on"], ...]
// Gate-off phases come first; the database marker and guarded migration are applied once, before the first gate-on phase.
// Every resource carries a unique label and is removed at the end, and the C5 heavy lock is taken atomically and released.
// Control faults are one-shot and the Admin mounts an extension route twice, cancelling the first read, so a fault armed for a
// page-load read can be used up by the cancelled request. Specs fault page-load reads in the browser (page.route) and keep the
// control faults for writes, which are sent once.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
// The accepted C5a contract merge (#119); HEAD must descend from it.
const base = '35e444ef33400bfb9e6cfee2e4a3e91e3f09d393'

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd, encoding:'utf8', timeout:60_000, maxBuffer:64 * 1024 ** 2, ...options })
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 2).join(' ')} failed: ${String(result.stderr ?? '').trim().slice(-400)}`)
  return Buffer.isBuffer(result.stdout) ? result.stdout : result.stdout?.trim()
}
const git = (...args) => run('git', args)
const docker = (args, options) => run('docker', args, options)
const id = randomBytes(8).toString('hex')
const label = 'merqloom.c5=' + id
const namespace = 'c5-opus-' + id
const network = namespace + '-net'
const worker = namespace + '-worker'
const browser = namespace + '-browser'
const specPath = 'scripts/supplier-mapping-browser.js'
const unitTests = ['scripts/supplier-exceptions.test.mjs', 'scripts/supplier-mapping-view.test.mjs'] // the API test's unit stage also runs offline
const apiTest = 'scripts/supplier-mapping-api.test.mjs'
const handoffs = join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'merqloom-handoffs')
const lock = join(handoffs, 'c5-heavy.lock')

function phasesOf(spec) {
  const line = spec.split('\n').find(text => text.startsWith('// c5-phases:'))
  if (!line) throw new Error(`${specPath} declares no "// c5-phases:" line`)
  const list = JSON.parse(line.slice('// c5-phases:'.length))
  const valid = Array.isArray(list) && list.length > 0 && list.every(item => Array.isArray(item) && item.length === 2 &&
    /^[a-z0-9-]+$/.test(item[0]) && ['off', 'on'].includes(item[1]))
  if (!valid || new Set(list.map(([name]) => name)).size !== list.length) throw new Error('c5-phases must list unique [name, "off" | "on"] pairs')
  const firstOn = list.findIndex(([, profile]) => profile === 'on')
  if (firstOn >= 0 && list.slice(firstOn).some(([, profile]) => profile === 'off')) throw new Error('c5-phases must list every "off" phase first')
  return list
}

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
  return stream(['exec', worker, 'bash', '/tmp/c5.sh', name, ...args])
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
  if (argv.length !== expected) throw new Error('Usage: node scripts/c5-runner.mjs [--red | --combined [--browser-only [--from <phase>]]]')
  if (git('status', '--porcelain')) throw new Error('Commit the proof inputs first. The runner uses only HEAD.')
  const head = git('rev-parse', 'HEAD')
  git('merge-base', '--is-ancestor', base, head)
  let phases = []
  if (combined) {
    const tracked = path => spawnSync('git', ['cat-file', '-e', 'HEAD:' + path], { cwd }).status === 0
    if (!tracked(specPath)) throw new Error(`${specPath} is not committed at HEAD`)
    phases = phasesOf(git('show', 'HEAD:' + specPath))
    if (from !== undefined && !phases.some(([name]) => name === from)) throw new Error(`unknown phase ${from}`)
    if (!browserOnly) for (const path of [...unitTests, apiTest]) if (!tracked(path)) throw new Error(`${path} is required for acceptance`)
  }
  console.log(`Inputs: HEAD ${head}; base ${base}${red ? '; RED BASELINE (expects the api stage to fail)' : combined ? '; COMBINED C5' : ''}${browserOnly ? '; BROWSER ONLY' + (from ? ' FROM ' + from : '') + ' (iteration only, not acceptance evidence)' : ''}`)
  if (combined) for (const path of [specPath, ...unitTests, apiTest]) {
    const blob = spawnSync('git', ['rev-parse', 'HEAD:' + path], { cwd, encoding:'utf8' })
    console.log(`  ${blob.status === 0 ? blob.stdout.trim() : '(absent)                                '}  ${path}`)
  }
  mkdirSync(lock)
  let scratch
  const stop = () => { interrupted = true; child?.kill('SIGTERM') }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const results = []
  try {
    writeFileSync(join(lock, 'owner'), `${namespace} ${process.env.USER ?? 'user'} C5 runner from ${cwd} ${new Date().toISOString()}\n`)
    scratch = mkdtempSync(join(tmpdir(), 'merqloom-c5-'))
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
    // The Admin is reached through the fault proxy on 19100, so that origin is the Admin origin everywhere.
    const env = {
      POSTGRES_PASSWORD:password,
      DATABASE_URL:`postgres://postgres:${password}@postgres:5432/mq_c5?sslmode=disable`,
      REDIS_URL:'redis://redis:6379',
      MERQLOOM_REDIS_URL:'redis://redis:6379',
      MERQLOOM_BOOTSTRAP_PROFILE:'commercial',
      MEDUSA_DISABLE_TELEMETRY:'true',
      MERQLOOM_LOOPBACK_HTTP:'true',
      MERQLOOM_SUPPLIER_OWNER_FILE:'/tmp/c5-binding/owner.json',
      C5_WORKER:'yes',
      JWT_SECRET:randomBytes(32).toString('hex'),
      COOKIE_SECRET:randomBytes(32).toString('hex'),
      STORE_CORS:'http://127.0.0.1:8000',
      ADMIN_CORS:'http://127.0.0.1:19100,http://127.0.0.1:19000',
      AUTH_CORS:'http://127.0.0.1:19100,http://127.0.0.1:19000',
    }
    writeFileSync(envFile, Object.entries(env).map(([key, value]) => `${key}=${value}\n`).join(''), { mode:0o600 })
    docker(['run', ...common, '--name', namespace + '-pg', '--network-alias', 'postgres', '--memory', '768m',
      '--tmpfs', '/var/lib/postgresql/data', '--env-file', envFile, '-e', 'POSTGRES_DB=mq_c5', 'postgres:16-alpine'])
    docker(['run', ...common, '--name', namespace + '-redis', '--network-alias', 'redis', '--memory', '128m', 'redis:7-alpine'])
    docker(['run', ...common, '--name', worker, '--memory', '6g', '--env-file', envFile, '--entrypoint', 'sleep', dependencies, 'infinity'])
    docker(['cp', '-', worker + ':/workspace'], { input:archive('HEAD'), timeout:120_000 })
    for (const [name, content] of [['c5.sh', workerScript], ['c5-control.cjs', controlService], ['c5-fixture.ts', fixtureScript]]) {
      writeFileSync(join(scratch, name), content)
      docker(['cp', join(scratch, name), worker + ':/tmp/' + name])
    }

    await step('prepare', red ? 'red' : combined ? (browserOnly ? 'iterate' : 'combined') : 'full')
    if (combined) {
      if (!browserOnly) results.push(...await producerStages())
      results.push(...await browserPhases())
    } else if (red) {
      // The red run seeds the same fixture as the producer stages, so the api stage fails for missing behaviour, not missing data.
      await step('fixture')
      await step('mark-c5')
      await step('migrate-c5', 'applied')
      await step('start-backend', 'on')
      let failed = false
      try { await step('api', 'api') } catch { failed = true }
      if (!failed) throw new Error('The api stage unexpectedly passed at this HEAD')
      results.push('RED BASELINE: the C5 api stage fails at this HEAD')
    } else {
      results.push(...await producerStages())
    }
    async function producerStages() {
      // Stage names are agreed with C5-S; each runs scripts/supplier-mapping-api.test.mjs with C5_STAGE set.
      await step('fixture')
      for (const profile of ['off', 'on']) {
        await step('start-backend', profile)
        await step('api', 'closed')
      }
      await step('api', 'gate-off')
      await step('halt-backend')
      await step('migrate-c5', 'refused')
      await step('api', 'migration', 'absent')
      await step('mark-c5')
      await step('migrate-c5', 'applied')
      await step('api', 'migration', 'present')
      await step('start-backend', 'on')
      await step('api', 'api')
      await step('api', 'api-concurrency')
      await step('start-backend', 'off')
      await step('api', 'closed')
      await step('api', 'gate-off')
      await step('leak-check')
      return ['C5-S: routes absent with the gate off and with the flag but no marker; guarded migration refused without the marker; producer suite; gate-off supplier behaviour unchanged before and after the migration; no synthetic cost, SKU or binding marker in any log']
    }
    async function browserPhases() {
      const passed = []
      await step('reset')
      await step('fixture')
      await step('start-backend', 'off')
      await step('start-control')
      docker(['run', '--detach', '--label', label, '--name', browser, '--network', 'container:' + worker, '--memory', '2g',
        '--entrypoint', 'sleep', namespace + ':browser', 'infinity'])
      const spec = git('show', 'HEAD:' + specPath).trim()
      const captures = join(handoffs, `c5-captures-${id}`)
      let gate = 'off'
      try {
        await cli('open')
        for (const [phase, profile] of phases.slice(from ? phases.findIndex(([name]) => name === from) : 0)) {
          if (profile === 'on' && gate === 'off') {
            await step('halt-backend')
            await step('mark-c5')
            await step('migrate-c5', 'applied')
            await step('start-backend', 'on')
            gate = 'on'
          }
          await step('fault-clear')
          docker(['exec', browser, 'mkdir', '-p', '/work/out/' + phase])
          const wrapper = `async page => {\n  globalThis.C5 = ${JSON.stringify({ phase, base:'http://127.0.0.1:19100', control:'http://127.0.0.1:19102' })}\n` +
            `  return await (${spec.split('\n').filter(text => !text.startsWith('// c5-phases:')).join('\n')})(page)\n}\n`
          writeFileSync(join(scratch, 'phase.js'), wrapper)
          docker(['cp', join(scratch, 'phase.js'), browser + ':/work/scripts/phase.js'])
          await cli('cookie-clear')
          console.log(`\n== C5 browser phase: ${phase} (gate ${profile})`)
          await cli('goto', 'http://127.0.0.1:19100/app/login')
          const output = await cli('run-code', '--filename=scripts/phase.js').catch(error => error.output ?? '')
          if (!output.includes('### Result') || output.includes('### Error')) throw new Error(`C5 browser phase ${phase} failed`)
          passed.push(`C5 browser phase ${phase} passed (gate ${profile})`)
        }
        await step('leak-check')
        passed.push('no synthetic cost, SKU or binding marker in any backend, proxy or control log after the browser phases')
      } finally {
        await cli('close').catch(() => {})
        mkdirSync(captures)
        const copied = spawnSync('docker', ['cp', browser + ':/work/out/.', captures], { cwd, encoding:'utf8', timeout:120_000 })
        // The playwright-cli console logs are synthetic page output; keeping them lets a reviewer read every console entry a
        // phase reported instead of inferring it from the count.
        mkdirSync(join(captures, 'console'))
        const consoles = spawnSync('docker', ['cp', browser + ':/work/.playwright-cli/.', join(captures, 'console')], { cwd, encoding:'utf8', timeout:120_000 })
        console.log(consoles.status === 0 ? 'Browser console logs copied with the captures' : 'No browser console logs to copy')
        console.log(copied.status === 0 ? `C5 browser captures copied to ${captures}` : 'No C5 browser captures to copy')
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
  if (!process.exitCode) for (const line of results) console.log('PASS ' + line)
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
units() { # required | optional
  for test in scripts/supplier-exceptions.test.mjs scripts/supplier-mapping-view.test.mjs scripts/supplier-mapping-api.test.mjs; do
    if [ -f "$test" ]; then node --test --test-reporter=spec "$test"
    elif [ "$1" = required ]; then echo "$test is missing"; exit 1
    else echo "skipping absent $test (iteration only)"; fi
  done
}
case "$1" in
  prepare) # full | red | combined | iterate
    install
    pnpm --dir apps/backend lint
    pnpm --dir apps/backend typecheck
    case "$2" in combined) units required ;; iterate) units optional ;; esac
    NODE_OPTIONS=--max-old-space-size=3072 pnpm --dir apps/backend build
    [ -f apps/backend/.medusa/server/public/admin/index.html ] || { echo "Admin was not built"; exit 1; }
    # The fixture runs from the source tree with medusa exec; it is copied in after the build so it never enters the build.
    mkdir -p /tmp/c5-binding && chmod 700 /tmp/c5-binding
    cp /tmp/c5-fixture.ts apps/backend/src/scripts/c5-fixture.ts
    ;;
  start-backend) # off | on
    halt backend; halt proxy
    case "$2" in
      off) flags="-u MERQLOOM_C5_MAPPING_PROOF" ;;
      on) flags="MERQLOOM_C5_MAPPING_PROOF=yes" ;;
      *) echo "unknown backend profile"; exit 1 ;;
    esac
    # shellcheck disable=SC2086
    launch backend apps/backend/.medusa/server env $flags NODE_ENV=production node ../../node_modules/@medusajs/cli/cli.js start --host 127.0.0.1 --port 19000
    ready http://127.0.0.1:19000/health backend
    ready http://127.0.0.1:19000/app backend
    ;;
  halt-backend)
    halt backend
    ;;
  reset)
    halt control; halt backend
    sql postgres "drop database mq_c5 with (force)"
    sql postgres "create database mq_c5"
    node -e 'const R = require("./apps/storefront/node_modules/ioredis"); const r = new R(process.env.REDIS_URL); r.flushall().then(() => r.disconnect())'
    rm -f /tmp/c5-binding/owner.json /tmp/c5-fixture.json
    install
    ;;
  fixture)
    pnpm --dir apps/backend exec medusa exec ./src/scripts/c5-fixture.ts >/tmp/fixture.log 2>&1 || { tail -30 /tmp/fixture.log; exit 1; }
    [ -s /tmp/c5-fixture.json ] || { echo "the fixture wrote no summary"; exit 1; }
    ;;
  start-control)
    halt control
    launch control /workspace node /tmp/c5-control.cjs
    ready http://127.0.0.1:19102/state control
    ready http://127.0.0.1:19100/app control
    ;;
  fault-clear)
    node -e 'fetch("http://127.0.0.1:19102/fault",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({mode:"none"})}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))'
    ;;
  mark-c5)
    sql mq_c5 "alter database mq_c5 set merqloom.c5_mapping = enabled"
    ;;
  migrate-c5) # expected: refused | applied
    if env MERQLOOM_C5_MAPPING_PROOF=yes pnpm --dir apps/backend exec medusa db:migrate >/tmp/migrate-c5.log 2>&1; then
      [ "$2" = applied ] || { echo "the C5 migration ran without the database marker"; exit 1; }
    else
      [ "$2" = refused ] || { tail -20 /tmp/migrate-c5.log; exit 1; }
    fi
    ;;
  api) # stage [expect]
    expect=; if [ $# -ge 3 ]; then expect=$3; fi
    C5_STAGE=$2 C5_EXPECT=$expect node --test --test-reporter=spec scripts/supplier-mapping-api.test.mjs
    ;;
  leak-check)
    [ -s /tmp/c5-markers.txt ] || { echo "no markers were recorded"; exit 1; }
    found=0
    while IFS= read -r marker; do
      [ -n "$marker" ] || continue
      for log in /tmp/backend.log /tmp/migrate.log /tmp/migrate-c5.log /tmp/control.log; do
        [ -f "$log" ] && grep -qF -- "$marker" "$log" && { echo "a synthetic marker reached $log"; found=1; }
      done
    done < /tmp/c5-markers.txt
    [ "$found" = 0 ]
    echo "leak check: $(wc -l < /tmp/c5-markers.txt) markers, none in any log"
    ;;
  logs)
    for name in backend migrate-c5 fixture control; do [ -f /tmp/$name.log ] && { echo "== $name (last 25 lines)"; tail -25 /tmp/$name.log; }; done
    ;;
  *) echo "unknown step $1"; exit 1 ;;
esac
`

// Runs in the worker with medusa exec, from the source tree. Synthetic catalog for C5: two suppliers (north is in the binding's
// scope, south is not), their stock locations, one supplier sales channel, supplied variants covering the price and
// availability cases, and one legacy MQ-201 mapping. Prices are Medusa major units (25 = USD 25.00).
// The in-scope supplier is the one MQ-202 pins (import-plan.ts supplierLocation): code fictional-north and its synthetic
// "Fictional North supplier stock" location, which must have no sales channel link. The channel is on the products only.
const fixtureScript = String.raw`
import { writeFileSync } from 'node:fs'
import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys } from '@medusajs/framework/utils'
import { createInventoryLevelsWorkflow, createProductsWorkflow, createSalesChannelsWorkflow, createStockLocationsWorkflow } from '@medusajs/medusa/core-flows'
import { SUPPLIER_MODULE } from '../modules/supplier'
import SupplierModuleService from '../modules/supplier/service'
import { createSupplierMappingWorkflow } from '../workflows/create-supplier-mapping'

const items = [
  { sku:'C5-PRICED-A', usd:25, status:'published', supplier:'north' },
  { sku:'C5-PRICED-B', usd:40, status:'published', supplier:'north' },
  { sku:'C5-CHEAP', usd:5, status:'published', supplier:'north' },
  { sku:'C5-NO-USD', usd:null, status:'published', supplier:'north' },
  { sku:'C5-DRAFT', usd:25, status:'draft', supplier:'north' },
  { sku:'C5-LEGACY', usd:25, status:'published', supplier:'north' },
  { sku:'C5-SOUTH', usd:25, status:'published', supplier:'south' },
]

export default async function c5Fixture({ container }: { container:MedusaContainer }) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const service = container.resolve<SupplierModuleService>(SUPPLIER_MODULE)
  const [north, south] = await service.createSuppliers([{ code:'fictional-north', name:'Fictional North' }, { code:'c5-south', name:'C5 South (synthetic)' }])
  const { result:locations } = await createStockLocationsWorkflow(container).run({ input:{ locations:[
    { name:'Fictional North supplier stock', metadata:{ supplier_code:'fictional-north', synthetic:true } },
    { name:'C5 South supplier stock', metadata:{ supplier_code:'c5-south', synthetic:true } },
  ] } })
  const location = { north:locations[0].id, south:locations[1].id }
  const { result:[channel] } = await createSalesChannelsWorkflow(container).run({ input:{ salesChannelsData:[{ name:'C5 supplier channel' }] } })
  await createProductsWorkflow(container).run({ input:{ products:items.map(item => ({
    title:'C5 synthetic ' + item.sku, status:item.status as 'published' | 'draft',
    metadata:{ source:'supplier', synthetic:true },
    options:[{ title:'Default', values:['Default'] }],
    variants:[{ title:'Default', sku:item.sku, manage_inventory:true, options:{ Default:'Default' },
      prices:item.usd === null ? [] : [{ currency_code:'usd', amount:item.usd }] }],
    sales_channels:[{ id:channel.id }],
  })) } })
  const { data:variants } = await query.graph({ entity:'product_variant', fields:['id', 'sku', 'product_id', 'inventory_items.inventory_item_id'],
    filters:{ sku:items.map(item => item.sku) } })
  const bySku = Object.fromEntries(variants.map(variant => [variant.sku, variant]))
  await createInventoryLevelsWorkflow(container).run({ input:{ inventory_levels:items.map(item => ({
    inventory_item_id:bySku[item.sku].inventory_items[0].inventory_item_id, location_id:location[item.supplier as 'north' | 'south'], stocked_quantity:0,
  })) } })
  const { result:legacy } = await createSupplierMappingWorkflow(container).run({ input:{ supplierId:north.id, externalSku:'C5-EXT-LEGACY',
    variantId:bySku['C5-LEGACY'].id } })
  const { data:[store] } = await query.graph({ entity:'store', fields:['id'] })
  writeFileSync('/tmp/c5-fixture.json', JSON.stringify({
    store:store.id, channel:channel.id,
    suppliers:{ north:{ id:north.id, code:'fictional-north', locationId:location.north }, south:{ id:south.id, code:'c5-south', locationId:location.south } },
    variants:Object.fromEntries(items.map(item => [item.sku, { id:bySku[item.sku].id, productId:bySku[item.sku].product_id, supplier:item.supplier,
      status:item.status, usd:item.usd }])),
    legacy:{ mappingId:legacy.id, externalSku:'C5-EXT-LEGACY', variantSku:'C5-LEGACY' },
  }), { mode:0o600 })
}
`

// Runs in the worker. 19100 is a pass-through proxy in front of the backend and its built Admin, with one-shot faults on the
// C5 routes; 19102 is the control endpoint the browser specification calls. Both listen on loopback inside the namespace only.
const controlService = String.raw`
const http = require('node:http')
const { randomBytes, randomUUID } = require('node:crypto')
const { appendFileSync, readFileSync, renameSync, writeFileSync } = require('node:fs')
const local = require('node:module').createRequire('/workspace/apps/storefront/package.json')
const { Client } = local('pg')
const backend = 'http://127.0.0.1:19000'
const origin = 'http://127.0.0.1:19100'
const binding = process.env.MERQLOOM_SUPPLIER_OWNER_FILE
const modes = ['none', 'down', 'lose', 'hold']
const routes = ['mappings', 'mapping', 'write', 'exceptions', 'imports']
const capabilities = ['read', 'import', 'retry', 'map']
let fault = null
let bound = null
const mark = value => { appendFileSync('/tmp/c5-markers.txt', value + '\n'); return value }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const fixture = () => JSON.parse(readFileSync('/tmp/c5-fixture.json', 'utf8'))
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
  if (path === '/admin/supplier/mappings' && method === 'GET') return 'mappings'
  if (/^\/admin\/supplier\/mappings\/[^/]+$/.test(path) && method === 'GET') return 'mapping'
  if (path.startsWith('/admin/supplier/mappings') && method === 'POST') return 'write'
  if (path === '/admin/supplier/exceptions' && method === 'GET') return 'exceptions'
  if (path === '/admin/supplier/imports' && method === 'POST') return 'imports'
  return null
}
const hop = ['host', 'connection', 'content-length', 'transfer-encoding', 'keep-alive', 'upgrade', 'expect']
async function forward(request, body) {
  const headers = Object.fromEntries(Object.entries(request.headers).filter(([key]) => !hop.includes(key)))
  return fetch(backend + request.url, { method:request.method, headers, body:['GET', 'HEAD'].includes(request.method) ? undefined : body, redirect:'manual' })
}
http.createServer(async (request, response) => {
  try {
    const body = await read(request)
    const route = routeOf(request.method, request.url)
    const active = fault && fault.route === route ? fault : null
    if (active) fault = null
    if (active && active.mode === 'down') { response.writeHead(503); return response.end() }
    if (active && active.mode === 'hold') await sleep(5000)
    const answer = await forward(request, body)
    const payload = Buffer.from(await answer.arrayBuffer())
    if (active && active.mode === 'lose') { response.writeHead(504); return response.end() }
    const headers = {}
    answer.headers.forEach((value, key) => { if (!hop.includes(key) && key !== 'content-encoding') headers[key] = value })
    const cookies = answer.headers.getSetCookie ? answer.headers.getSetCookie() : []
    if (cookies.length) headers['set-cookie'] = cookies
    response.writeHead(answer.status, headers)
    response.end(payload)
  } catch {
    response.writeHead(502)
    response.end()
  }
}).listen(19100, '127.0.0.1')
mark('C5-EXT-LEGACY')

async function login(email, password) {
  const answer = await fetch(backend + '/auth/user/emailpass', { method:'POST', headers:{ 'content-type':'application/json' }, body:JSON.stringify({ email, password }) })
  if (!answer.ok) throw new Error('operator login answered ' + answer.status)
  return (await answer.json()).token
}
function writeBinding(ownerId, permissions) {
  const f = fixture()
  const next = binding + '.next'
  writeFileSync(next, JSON.stringify({ ownerId, storeId:f.store, adminOrigin:origin, channelIds:[f.channel],
    sources:[{ supplierId:f.suppliers.north.id, locationId:f.suppliers.north.locationId }], permissions }), { mode:0o600 })
  renameSync(next, binding)
}
const handlers = {
  // A new native Admin user. bind (default true) makes it the binding's owner with the given permissions.
  'POST /operator':async body => {
    const permissions = body.permissions ?? ['read', 'import', 'retry']
    if (!Array.isArray(permissions) || permissions.some(item => !capabilities.includes(item))) throw new Error('unknown permission')
    const { createOperator } = await import('/workspace/scripts/native-admin-test-helper.mjs')
    const email = mark('c5-op-' + randomBytes(6).toString('hex') + '@c5.example.test')
    const password = randomBytes(20).toString('hex')
    const db = new Client({ connectionString:process.env.DATABASE_URL })
    await db.connect()
    try { await createOperator(db, backend, email, password) } finally { await db.end() }
    const [user] = await query('select id from "user" where email=$1 and deleted_at is null', [email])
    if (body.bind !== false) { writeBinding(user.id, permissions); bound = { email, password } }
    return { email, password, id:user.id }
  },
  // The binding's owner keeps its identity and changes its permissions (or the binding file is removed).
  'POST /binding':async body => {
    if (body.remove) { require('node:fs').rmSync(binding, { force:true }); return { ok:true } }
    if (!bound) throw new Error('no bound operator')
    const permissions = body.permissions
    if (!Array.isArray(permissions) || permissions.some(item => !capabilities.includes(item))) throw new Error('unknown permission')
    const [user] = await query('select id from "user" where email=$1 and deleted_at is null', [bound.email])
    writeBinding(user.id, permissions)
    return { ok:true }
  },
  // A real import through the native route as the bound operator: one row, observed ageMinutes ago (negative is the future).
  'POST /stock':async body => {
    if (!bound) throw new Error('no bound operator')
    if (typeof body.externalSku !== 'string' || typeof body.variantSku !== 'string' || !Number.isSafeInteger(body.quantity) ||
      !Number.isFinite(body.ageMinutes)) throw new Error('stock needs externalSku, variantSku, quantity and ageMinutes')
    const observed = new Date(Date.now() - body.ageMinutes * 60000).toISOString()
    const token = await login(bound.email, bound.password)
    const answer = await fetch(backend + '/admin/supplier/imports', { method:'POST',
      headers:{ 'content-type':'application/json', authorization:'Bearer ' + token },
      body:JSON.stringify({ supplierId:fixture().suppliers.north.id, idempotencyKey:randomUUID(),
        csv:'external_sku,variant_sku,quantity,observed_at\n' + body.externalSku + ',' + body.variantSku + ',' + body.quantity + ',' + observed + '\n' }) })
    return { status:answer.status, body:await answer.json().catch(() => null) }
  },
  'POST /mark':async body => {
    if (typeof body.value !== 'string' || body.value.length < 6) throw new Error('a marker needs at least six characters')
    mark(body.value)
    return { ok:true }
  },
  'POST /fault':async body => {
    if (!modes.includes(body.mode) || (body.mode !== 'none' && !routes.includes(body.route))) throw new Error('unknown fault')
    fault = body.mode === 'none' ? null : { mode:body.mode, route:body.route }
    return { ok:true }
  },
  'GET /fixture':async () => fixture(),
  'GET /state':async () => {
    let reviews = []
    try { reviews = await query('select id, status, revision, external_sku from supplier_mapping_review order by created_at') } catch {}
    return { fault, bound:Boolean(bound), reviews }
  },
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
