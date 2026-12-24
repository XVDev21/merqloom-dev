#!/usr/bin/env node
// C6 journeys (docs/handoffs/C6-JOURNEYS.md): the real Medusa backend, the production storefront and a real Chromium on one
// disposable internal network with no published ports, tmpfs PostgreSQL, Redis and key material, synthetic data only.
//   node scripts/c6-runner.mjs --boot      iteration only: build, then boot profiles C, A and B once each and probe them
//   node scripts/c6-runner.mjs --api       iteration only: the J2, denial and fault suites, one fresh profile B per group
//   node scripts/c6-runner.mjs --api NAME  iteration only: one API group
//   node scripts/c6-runner.mjs --red       red baseline: the same suites at a HEAD without C6-S must fail by named tests
//   node scripts/c6-runner.mjs --browser   iteration only: the browser rehearsal on profiles C, A and B
//   node scripts/c6-runner.mjs             acceptance: the C4-0 and C5b-0 regressions (with MQ-203), lint, typecheck, build,
//                                          the API groups with their fault screenshots, the browser rehearsal and the leak check
// Every resource carries a unique label and is removed at the end, and the shared heavy lock is taken atomically and released.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { supplierSeed } from './c6-fixtures.mjs'

const cwd = fileURLToPath(new URL('../', import.meta.url))
// main with the merged C6 contract (#132); HEAD must descend from it.
const base = '8953210'

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd, encoding:'utf8', timeout:60_000, maxBuffer:64 * 1024 ** 2, ...options })
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 2).join(' ')} failed: ${String(result.stderr ?? '').trim().slice(-400)}`)
  return Buffer.isBuffer(result.stdout) ? result.stdout : result.stdout?.trim()
}
const git = (...args) => run('git', args)
const docker = (args, options) => run('docker', args, options)
const id = randomBytes(8).toString('hex')
const label = 'merqloom.c6=' + id
const namespace = 'c6-coeng-' + id
const network = namespace + '-net'
const worker = namespace + '-worker'
// Each API group gets a freshly booted profile B. The D4 settings are read by the backend at start.
const groups = [
  ['journeys', 'scripts/c6-journeys.test.mjs'],
  ['states', 'scripts/c6-faults.test.mjs'],
  ['stock', 'scripts/c6-faults.test.mjs'],
  ['restart', 'scripts/c6-faults.test.mjs'],
  ['late', 'scripts/c6-faults.test.mjs', 'MERQLOOM_C6_LATE_SECONDS=30'],
  ['fail', 'scripts/c6-faults.test.mjs', 'MERQLOOM_C6_FAIL_SUBMITS=3'],
  ['off', 'scripts/c6-faults.test.mjs', 'MERQLOOM_C6_JOURNEY_PROOF=no', 'MERQLOOM_C6_LATE_SECONDS=30', 'MERQLOOM_C6_FAIL_SUBMITS=3'],
]
const handoffs = join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'merqloom-handoffs')
const lock = join(handoffs, 'c5-heavy.lock') // shared by every heavy proof run
const specPath = 'scripts/c6-browser.js'

let child
let interrupted = false
function stream(args, { timeout = 1_800_000 } = {}) {
  return new Promise((resolve, reject) => {
    child = spawn('docker', args, { cwd, stdio:['ignore', 'inherit', 'inherit'] })
    let expired = false // docker exec has exited 0 after this signal, so the code alone does not say the step finished
    const timer = setTimeout(() => { expired = true; child.kill('SIGTERM') }, timeout)
    child.once('error', reject)
    child.once('close', code => {
      clearTimeout(timer)
      child = undefined
      if (code === 0 && !expired && !interrupted) resolve()
      else reject(new Error(`${args.slice(3).join(' ')} failed`))
    })
  })
}
const browser = namespace + '-browser'
// playwright-cli runs inside the browser container; its report is echoed and returned.
function cli(...args) {
  return new Promise((resolve, reject) => {
    child = spawn('docker', ['exec', '-w', '/work', browser, 'playwright-cli', ...args], { cwd, stdio:['ignore', 'pipe', 'inherit'] })
    let output = ''
    child.stdout.on('data', data => { output += data })
    const timer = setTimeout(() => child.kill('SIGTERM'), 900_000)
    child.once('error', reject)
    child.once('close', code => {
      clearTimeout(timer)
      child = undefined
      if (args[0] === 'run-code') console.log(output.slice(-3000))
      if (code === 0 && !interrupted) resolve(output)
      else reject(new Error(`playwright-cli ${args[0]} failed`))
    })
  })
}
const step = (name, ...args) => {
  console.log(`\n== worker: ${[name, ...args].join(' ')}`)
  return stream(['exec', worker, 'bash', '/tmp/c6.sh', name, ...args])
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
    : argv.length === 1 && ['--boot', '--api', '--red', '--browser'].includes(argv[0]) ? argv[0].slice(2)
    : argv.length === 2 && argv[0] === '--api' ? 'api' : null
  if (!mode) throw new Error('Usage: node scripts/c6-runner.mjs [--boot | --api | --red | --browser]')
  if (git('status', '--porcelain')) throw new Error('Commit the proof inputs first. The runner uses only HEAD.')
  const head = git('rev-parse', 'HEAD')
  git('merge-base', '--is-ancestor', base, head)
  console.log(`Inputs: HEAD ${head}; base ${git('rev-parse', base)}; ${mode === 'red' ? 'RED BASELINE' : mode === 'full' ? 'FULL RUN' : mode.toUpperCase() + ' ONLY, not acceptance evidence'}`)
  const browsing = mode === 'browser' || mode === 'full'
  if (mode === 'full') for (const runner of ['c4-runner.mjs', 'c5b-runner.mjs']) {
    console.log(`\n== regression: ${runner}`)
    const result = spawnSync(process.execPath, ['scripts/' + runner], { cwd, stdio:'inherit', timeout:3_600_000 })
    if (result.status !== 0) throw new Error(`${runner} failed; the C6 stages did not run`)
  }
  mkdirSync(lock)
  let scratch
  const stop = () => { interrupted = true; child?.kill('SIGTERM') }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const failed = []
  const unsummarised = []
  const chosen = argv[1] ? groups.filter(([name]) => name === argv[1]) : groups
  if (!chosen.length) throw new Error('No such group: ' + argv[1])
  // The spec is a single async function preceded by comments; the wrapper calls it.
  const spec = git('show', 'HEAD:' + specPath).split('\n').filter(line => !line.startsWith('//')).join('\n').trim()
  try {
    writeFileSync(join(lock, 'owner'), `${namespace} ${process.env.USER ?? 'user'} C6 runner from ${cwd} ${new Date().toISOString()}\n`)
    scratch = mkdtempSync(join(tmpdir(), 'merqloom-c6-'))
    const archive = (ref, paths = []) => run('git', ['archive', ref, '--', ...paths], { encoding:'buffer', timeout:120_000 })
    const manifests = ['Dockerfile', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'apps/backend/package.json', 'apps/storefront/package.json']
    const dependencies = namespace + ':dependencies'
    docker(['build', '--target', 'dependencies', '--label', label, '-t', dependencies, '-'],
      { input:archive('HEAD', manifests), timeout:900_000, stdio:['pipe', 'inherit', 'inherit'] })
    if (browsing) {
      // Network is used only while building this image; at run time the browser shares the worker's internal namespace.
      const recipe = [
        'FROM node:22.23.4-bookworm-slim',
        'RUN apt-get -o Acquire::Retries=8 update && apt-get -o Acquire::Retries=8 install -y --no-install-recommends chromium fonts-dejavu-core && rm -rf /var/lib/apt/lists/*',
        'RUN npm install --global @playwright/cli@0.1.24',
        'WORKDIR /work',
        `RUN mkdir -p .playwright scripts out && printf '%s' '{"browser":{"browserName":"chromium","launchOptions":{"executablePath":"/usr/bin/chromium"}}}' > .playwright/cli.config.json`,
      ].join('\n')
      docker(['build', '--label', label, '-t', namespace + ':browser', '-'],
        { input:recipe, timeout:900_000, stdio:['pipe', 'inherit', 'inherit'] })
    }
    docker(['network', 'create', '--internal', '--label', label, network])
    const common = ['--detach', '--network', network, '--label', label]
    const password = randomBytes(24).toString('hex')
    const envFile = join(scratch, 'proof.env')
    // Database names and proof flags are set per profile inside the worker, never here.
    const env = {
      POSTGRES_PASSWORD:password,
      DATABASE_SERVER:`postgres://postgres:${password}@postgres:5432`,
      REDIS_URL:'redis://redis:6379',
      MERQLOOM_REDIS_URL:'redis://redis:6379',
      MEDUSA_DISABLE_TELEMETRY:'true',
      NEXT_TELEMETRY_DISABLED:'1',
      MERQLOOM_LOOPBACK_HTTP:'true',
      MERQLOOM_CHECKOUT_SECRET:randomBytes(32).toString('hex'),
      C6_BINDING_SECRET:randomBytes(32).toString('hex'),
      AUTH0_CLIENT_SECRET:randomBytes(32).toString('hex'),
      AUTH0_SECRET:randomBytes(32).toString('hex'),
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
    // The synthetic issuer listens inside the worker, so its name resolves to loopback there.
    docker(['run', ...common, '--name', worker, '--memory', '8g', '--add-host', 'buyer.example.test:127.0.0.1',
      '--tmpfs', '/run/c6:mode=0700', '--env-file', envFile, '--entrypoint', 'sleep', dependencies, 'infinity'])
    docker(['cp', '-', worker + ':/workspace'], { input:archive('HEAD'), timeout:120_000 })
    run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-keyout', join(scratch, 'issuer.key'),
      '-out', join(scratch, 'issuer.pem'), '-subj', '/CN=buyer.example.test', '-addext', 'subjectAltName=DNS:buyer.example.test'])
    for (const name of ['issuer.key', 'issuer.pem']) docker(['cp', join(scratch, name), worker + ':/tmp/' + name])
    for (const [name, content] of [['c6.sh', workerScript], ['c6-seed.ts', supplierSeed]]) {
      writeFileSync(join(scratch, name), content)
      docker(['cp', join(scratch, name), worker + ':/tmp/' + name])
    }

    await step('build', ...(mode === 'full' ? ['checked'] : []))
    await step('issuer')
    await step('template')
    const read = path => {
      const result = spawnSync('docker', ['exec', worker, 'cat', path], { encoding:'utf8' })
      return result.status === 0 ? result.stdout : ''
    }
    // One browser phase. The facts it may need are read from the worker and set as globalThis.C6.
    const phase = async (name, extra = {}) => {
      const facts = JSON.parse(read('/tmp/c6-fixture.json') || '{}')
      const users = JSON.parse(read('/run/c6/operators.json') || '{}')
      const orderId = JSON.parse(read('/tmp/c6-journey.json') || '{}').orderId
      const settings = { phase:name, buyer:facts.buyer, otherBuyer:facts.otherBuyer, operator:users.owner, orderId, ...extra }
      writeFileSync(join(scratch, 'phase.js'),
        `async page => {\n  globalThis.C6 = ${JSON.stringify(settings)}\n  return await (${spec})(page)\n}\n`)
      docker(['cp', join(scratch, 'phase.js'), browser + ':/work/scripts/phase.js'])
      const folder = name === 'state' ? 'state' : name
      docker(['exec', browser, 'mkdir', '-p', '/work/out/' + folder])
      console.log(`\n== browser: ${name}${extra.key ? ' ' + extra.key : ''}`)
      await cli('goto', 'http://127.0.0.1:8000/store')
      const output = await cli('run-code', '--filename=scripts/phase.js')
      if (!output.includes('### Result') || output.includes('### Error')) throw new Error(`browser phase ${name} failed`)
    }
    const act = name => step('act', name)
    // Every D1 state must be photographed in the full mode.
    const unphotographed = new Set(['refunded', 'partly_refunded', 'cancelled', 'payment_failed', 'awaiting_payment', 'delivered',
      'partly_delivered', 'shipped', 'partly_shipped', 'late', 'supplier_problem', 'paid_sending', 'retrying', 'preparing', 'confirmed'])
    const screenshotState = async (key, orderId) => {
      await phase('state', orderId ? { key, orderId } : { key })
      unphotographed.delete(key)
    }
    // The states the suites reached: the last one recorded for each order, one order per state.
    const reached = () => {
      const last = new Map(read('/tmp/c6-states.jsonl').split('\n').filter(Boolean).map(line => JSON.parse(line))
        .map(item => [item.orderId, item.key]))
      return [...new Map([...last].map(([orderId, key]) => [key, orderId]))]
    }
    const openBrowser = async () => {
      docker(['run', '--detach', '--label', label, '--name', browser, '--network', 'container:' + worker, '--memory', '2g',
        '--entrypoint', 'sleep', namespace + ':browser', 'infinity'])
      await cli('open')
    }
    // Screenshots of the faults' states while their profile is still booted.
    const faultScreens = async group => {
      // States the suites pass through but do not end on are made again here. A paid order not yet sent is one: the
      // reconciliation job sends it within a minute of its fence being released, so the fence is held for its captures.
      const held = { states:'paid_sending', late:'supplier_problem' }[group]
      if (group === 'states') {
        await act('direct'); await screenshotState('confirmed')
        await act('direct-ship'); await screenshotState('partly_shipped')
        await act('direct-deliver'); await screenshotState('partly_delivered')
        await act('open'); await act('hold-dispatch')
        try { await act('capture-unsent'); await screenshotState('paid_sending') }
        finally { await act('release-dispatch') }
      }
      if (group === 'late') {
        await act('order'); await act('wait-late'); await screenshotState('late')
        await act('open'); await act('hold-dispatch')
        try { await act('capture-unsent'); await act('wait-late'); await screenshotState('supplier_problem') }
        finally { await act('release-dispatch') }
      }
      if (group === 'fail') { await act('order'); await screenshotState('retrying') }
      for (const [key, orderId] of reached()) {
        if (key !== held) await screenshotState(key, orderId)
      }
    }
    const apiGroups = async () => {
      for (const [group, file, ...settings] of chosen) {
        // A failed group is recorded and the later ones still run; the exit code is still non-zero.
        await step('profile', 'b', ...settings)
        let refused = false
        await step('suite', file, group).catch(error => {
          if (interrupted) throw error
          refused = true
        })
        // The verdict is the summary the suite wrote inside the worker: an exec that lost its stream has reported success
        // over failing tests.
        const summary = read('/tmp/suite.tap')
        const count = name => Number(new RegExp(`^# ${name} (\\d+)$`, 'm').exec(summary)?.[1] ?? NaN)
        const passes = count('pass'), failures = count('fail')
        const summarised = Number.isInteger(passes) && Number.isInteger(failures)
        console.log(`group ${group}: ${summarised ? `${passes} passed, ${failures} failed` : 'no summary'}`)
        if (!summarised) unsummarised.push(group)
        if (refused || !summarised || failures !== 0 || passes === 0) failed.push(group)
        if (mode === 'full') await faultScreens(group).catch(error => {
          if (interrupted) throw error
          failed.push(group + ' screenshots')
        })
      }
    }
    const rehearsal = async () => {
      // Profile C: J1a, the support page and an expired guest session.
      await step('profile', 'c')
      await act('admin')
      await phase('j1a')
      await act('fulfil')
      await phase('support')
      await phase('j1a-add')
      await act('expire-guest')
      await phase('j1a-expired')
      // Profile A: J1b and lost direct stock.
      await step('profile', 'a')
      await phase('j1b')
      await phase('stock-add')
      await act('drain')
      await phase('stock-denied')
      await act('refused')
      // Profile B: J2 through the storefront, with the payment and completion through the API.
      await step('profile', 'b')
      await phase('j2-cart')
      await act('complete')
      await screenshotState('awaiting_payment')
      await phase('status-matrix', { key:'awaiting_payment' })
      await act('capture')
      await screenshotState('preparing')
      await act('ship')
      await screenshotState('shipped')
      await act('deliver')
      await screenshotState('delivered')
      await phase('denials')
      await act('expire-buyer')
      await phase('expired')
    }

    if (mode === 'boot') for (const profile of ['c', 'a', 'b']) {
      await step('profile', profile)
      await step('probe', profile)
    }
    if (mode === 'api' || mode === 'red') await apiGroups()
    if (browsing) {
      await openBrowser()
      const captures = join(handoffs, `c6-captures-${id}`)
      try {
        if (mode === 'full') await apiGroups()
        await rehearsal()
        if (mode === 'full' && unphotographed.size) failed.push(`no screenshot of ${[...unphotographed].join(', ')}`)
      } finally {
        await cli('close').catch(() => {})
        mkdirSync(captures)
        const copied = spawnSync('docker', ['cp', browser + ':/work/out/.', captures], { encoding:'utf8', timeout:120_000 })
        console.log(copied.status === 0 ? `Browser captures copied to ${captures}` : 'No browser captures to copy')
        spawnSync('docker', ['rm', '--force', browser], { stdio:'ignore' })
      }
    }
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
    if (mode === 'red') {
      // Red counts only when the run was sound and every group that needs C6-S failed. Lost stock already refuses on main.
      const expected = groups.map(([group]) => group).filter(group => group !== 'stock')
      const valid = !process.exitCode && !unsummarised.length && expected.every(group => failed.includes(group)) && failed.length === expected.length
      console.log(valid ? `PASS RED BASELINE: ${expected.join(', ')} fail at this HEAD`
        : `RED INVALID: failed groups were ${failed.join(', ') || 'none'}`)
      if (!valid) process.exitCode = 1
    } else {
      if (failed.length) { console.error('FAILED groups: ' + failed.join(', ')); process.exitCode = 1 }
      if (!process.exitCode) console.log(mode === 'boot' ? 'PASS profiles C, A and B boot and answer (iteration only)'
        : mode === 'api' ? 'PASS the C6 API groups (iteration only)'
        : mode === 'browser' ? 'PASS the browser rehearsal (iteration only)'
        : 'PASS regressions, lint, typecheck, API groups, browser rehearsal and leak check')
    }
  }
}

const workerScript = String.raw`
set -euo pipefail
cd /workspace
halt() { # name
  [ -s /tmp/"$1".pid ] || return 0
  local group; group=$(cat /tmp/"$1".pid)
  kill -TERM -- -"$group" 2>/dev/null || true
  for _ in $(seq 100); do kill -0 -- -"$group" 2>/dev/null || break; sleep 0.1; done
  kill -KILL -- -"$group" 2>/dev/null || true
  rm -f /tmp/"$1".pid
}
launch() { # name, directory, command...
  local name=$1 dir=$2; shift 2
  (cd "$dir" && setsid bash -c 'echo $$ > /tmp/'"$name"'.pid; exec "$@"' _ "$@" >>/tmp/"$name".log 2>&1 &)
}
ready() { # url, log name
  URL=$1 node --input-type=module -e '
    for (let i = 0; i < 240; i++) {
      if (await fetch(process.env.URL, { redirect:"manual" }).then(r => r.status < 500, () => false)) process.exit(0)
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
    process.exit(1)
  ' || { echo "$2 did not become ready"; tail -30 /tmp/"$2".log; exit 1; }
}
sql() { # database, statement
  node -e '
    const { Client } = require("./apps/storefront/node_modules/pg")
    const url = new URL(process.env.DATABASE_SERVER); url.pathname = "/" + process.argv[1]
    ;(async () => {
      const db = new Client({ connectionString:url.href }); await db.connect()
      try {
        const { rows } = await db.query(process.argv[2])
        if (rows.length) process.stdout.write(String(Object.values(rows[0])[0]))
      } finally { await db.end() }
    })().catch(error => { console.error(error.message); process.exit(1) })
  ' "$1" "$2"
}
migrate() { # database
  DATABASE_URL="$DATABASE_SERVER/$1?sslmode=disable" pnpm --dir apps/backend exec medusa db:migrate >>/tmp/migrate.log 2>&1 ||
    { tail -20 /tmp/migrate.log; exit 1; }
}
fresh() { # database, template
  sql postgres "drop database if exists $1 with (force)"
  if [ "$#" -gt 1 ]; then sql postgres "create database $1 template $2"; else sql postgres "create database $1"; fi
}
exec_script() { # script, then NAME=value settings
  local script=$1; shift
  env "$@" pnpm --dir apps/backend exec medusa exec "./src/scripts/$script" >>/tmp/fixture.log 2>&1 || { tail -30 /tmp/fixture.log; exit 1; }
}
# Each profile writes its whole environment to /tmp/c6-profile.sh, which every later step sources.
profile_env() { # a | b | c, then NAME=value settings read by the backend at start
  {
    echo "export C6_PROFILE=$1"
    case "$1" in
      c) echo 'export DATABASE_URL="$DATABASE_SERVER/c6_plain?sslmode=disable"' ;;
      a) echo 'export DATABASE_URL="$DATABASE_SERVER/c1_buyer_binding_fresh?sslmode=disable"'
         echo 'export MERQLOOM_C1_BINDING_DATABASE_URL="$DATABASE_URL" MERQLOOM_C1_BINDING_PROOF=yes MERQLOOM_C1_CART_TRANSFER_PROOF=yes'
         echo 'export MERQLOOM_C1_BINDING_ISSUER=https://buyer.example.test/ MERQLOOM_C1_BINDING_SECRET="$C6_BINDING_SECRET"' ;;
      b) echo 'export DATABASE_URL="$DATABASE_SERVER/mq_c5b?sslmode=disable"'
         echo 'export MQ203A_PROOF_DATABASE_URL="$DATABASE_URL" MQ203A_PROOF_ORIGIN=http://127.0.0.1:19001'
         echo 'export MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF=yes MERQLOOM_C4_PAYMENT_PROOF=yes MERQLOOM_MQ203A_DISPOSABLE=yes'
         echo 'export MERQLOOM_SUPPLIER_ROUTING_PROOF=true MERQLOOM_SUPPLIER_DISPATCH_PROOF=true MERQLOOM_SUPPLIER_MERCHANT_RETRY_PROOF=true'
         echo 'export MERQLOOM_C4_SIM_KEY_FILE=/run/c6/sim.key MERQLOOM_C4_OWNER_FILE=/run/c6/owner.json'
         echo 'export MQ204_TEST_BINDING_DIR=/run/c6 MERQLOOM_SUPPLIER_OWNER_FILE=/run/c6/supplier-owner.json'
         echo 'export SUPPLIER_FRESHNESS_MS=86400000 MERQLOOM_C6_JOURNEY_PROOF=yes' ;;
      *) echo "unknown profile $1" >&2; exit 1 ;;
    esac
    shift
    local setting; for setting in "$@"; do printf 'export %q\n' "$setting"; done
  } >/tmp/c6-profile.sh
}
serve_backend() {
  (. /tmp/c6-profile.sh; launch backend apps/backend/.medusa/server env NODE_ENV=production \
    node ../../node_modules/@medusajs/cli/cli.js start --host 127.0.0.1 --port 19001)
  ready http://127.0.0.1:19001/health backend
}
serve_storefront() { # NAME=value settings for this profile
  launch storefront apps/storefront env NODE_ENV=production MEDUSA_BACKEND_URL=http://127.0.0.1:19001 \
    MERQLOOM_CHECKOUT_MODE=simulation MERQLOOM_TEST_DISPOSABLE=yes NODE_EXTRA_CA_CERTS=/tmp/issuer.pem "$@" \
    node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 8000
  ready http://127.0.0.1:8000/store storefront
}
fact() { node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync("/tmp/c6-fixture.json","utf8"))[process.argv[1]] ?? ""))' "$1"; }

case "$1" in
  build)
    printf '%s\n' "$MERQLOOM_CHECKOUT_SECRET" "$C6_BINDING_SECRET" "$AUTH0_CLIENT_SECRET" "$AUTH0_SECRET" >/run/c6/markers.txt
    if [ "$#" -gt 1 ]; then pnpm --dir apps/backend lint; pnpm --dir apps/backend typecheck; pnpm --dir apps/storefront lint; pnpm --dir apps/storefront typecheck; fi
    DATABASE_URL="$DATABASE_SERVER/build_only?sslmode=disable" NODE_OPTIONS=--max-old-space-size=3072 pnpm --dir apps/backend build
    NODE_OPTIONS=--max-old-space-size=2048 pnpm --dir apps/storefront build
    DATABASE_URL="$DATABASE_SERVER/postgres?sslmode=disable" node scripts/container/wait-dependencies.cjs
    node -e '
      const { randomBytes } = require("node:crypto"); const { writeFileSync, appendFileSync } = require("node:fs")
      const key = randomBytes(32)
      writeFileSync("/run/c6/sim.key", key.toString("hex"), { mode:0o600 })
      appendFileSync("/run/c6/markers.txt", key.toString("hex") + "\n" + key.toString("base64") + "\n")
    '
    ;;
  issuer)
    launch issuer /workspace node scripts/c1-buyer-ownership.test.mjs issuer /tmp/issuer.key /tmp/issuer.pem
    NODE_EXTRA_CA_CERTS=/tmp/issuer.pem ready https://buyer.example.test/.well-known/openid-configuration issuer
    ;;
  template) # one demo install; profiles B and C copy it. Database settings (the markers) are never copied.
    fresh c6_template
    migrate c6_template
    cp /tmp/c6-seed.ts apps/backend/src/scripts/c6-seed.ts
    ;;
  profile) # a | b | c [NAME=value ...]: a fresh database, redis and processes for that profile
    halt storefront; halt backend
    node -e 'const R = require("./apps/storefront/node_modules/ioredis"); const r = new R(process.env.REDIS_URL); r.flushall().then(() => r.disconnect())'
    rm -f /run/c6/owner.json /run/c6/supplier-owner.json /run/c6/operators.json /tmp/c6-fixture.json /tmp/c5b-fixture.json /tmp/c6-journey.json /tmp/c6-states.jsonl
    wanted=$2; shift; profile_env "$@"
    . /tmp/c6-profile.sh
    case "$wanted" in
      c)
        fresh c6_plain c6_template
        migrate c6_plain
        serve_backend
        node scripts/c6-fixtures.mjs public
        serve_storefront MEDUSA_PUBLISHABLE_KEY="$(fact defaultKey)"
        ;;
      a)
        fresh c1_buyer_binding_fresh
        sql c1_buyer_binding_fresh "alter database c1_buyer_binding_fresh set merqloom.c1_buyer_binding = 'enabled'"
        migrate c1_buyer_binding_fresh
        # The backend checks every binding call against the store and channel it was started with.
        MERQLOOM_C1_BINDING_STORE=$(sql c1_buyer_binding_fresh "select id from store")
        MERQLOOM_C1_BINDING_CHANNEL=$(sql c1_buyer_binding_fresh "select default_sales_channel_id from store")
        printf 'export MERQLOOM_C1_BINDING_STORE=%q MERQLOOM_C1_BINDING_CHANNEL=%q\n' \
          "$MERQLOOM_C1_BINDING_STORE" "$MERQLOOM_C1_BINDING_CHANNEL" >>/tmp/c6-profile.sh
        serve_backend
        node scripts/c6-fixtures.mjs public
        serve_storefront MEDUSA_PUBLISHABLE_KEY="$(fact defaultKey)" APP_BASE_URL=http://127.0.0.1:8000 \
          AUTH0_DOMAIN=buyer.example.test AUTH0_CLIENT_ID=synthetic-client \
          MERQLOOM_C1_CART_TRANSFER_PROOF=yes MERQLOOM_C1_BINDING_SECRET="$C6_BINDING_SECRET" \
          MERQLOOM_C1_BINDING_ISSUER=https://buyer.example.test/ \
          MERQLOOM_C1_BINDING_STORE="$(fact storeId)" MERQLOOM_C1_BINDING_CHANNEL="$(fact channelId)"
        ;;
      b)
        fresh mq_c5b c6_template
        sql mq_c5b "alter database mq_c5b set merqloom.c4_payment = enabled"
        sql mq_c5b "alter database mq_c5b set merqloom.c5b_dispatch = enabled"
        sql mq_c5b "alter database mq_c5b set merqloom.c6_journeys = enabled"
        migrate mq_c5b
        for action in init-operation link; do exec_script mq203a-routing-fixture.ts MQ203A_FIXTURE_ACTION=$action; done
        exec_script mq203a-routing-fixture.ts MQ203A_FIXTURE_ACTION=import MQ203A_IMPORT_KEY=routing-c6 MQ203A_IMPORT_QUANTITY=1000
        exec_script c6-seed.ts C6_SEED=yes
        [ -s /tmp/c5b-fixture.json ] || { echo "the supplier seed wrote no summary"; exit 1; }
        serve_backend
        node scripts/c6-fixtures.mjs operators
        serve_storefront MEDUSA_PUBLISHABLE_KEY="$(fact defaultKey)" MERQLOOM_MQ203A_DISPOSABLE=yes \
          MERQLOOM_SUPPLIER_BUYER_PROOF=true MERQLOOM_SUPPLIER_BUYER_KEY="$(fact publishableKey)" MERQLOOM_BOOTSTRAP_PROFILE=commercial \
          MERQLOOM_C6_JOURNEY_PROOF=yes
        ;;
    esac
    ;;
  act) # one action between browser phases, in the current profile
    . /tmp/c6-profile.sh
    node scripts/c6-fixtures.mjs "$2"
    ;;
  restart) # the backend alone, with the current profile's environment (F-c)
    halt backend
    serve_backend
    ;;
  suite) # file, group
    . /tmp/c6-profile.sh
    rm -f /tmp/suite.tap
    C6_GROUP=$3 timeout 1500 node --test --test-concurrency=1 --test-reporter=spec --test-reporter-destination=stdout \
      --test-reporter=tap --test-reporter-destination=/tmp/suite.tap "$2"
    ;;
  probe) # the catalog renders and the backend answers for this profile
    . /tmp/c6-profile.sh
    node --input-type=module -e '
      const page = await fetch("http://127.0.0.1:8000/store", { redirect:"manual" })
      const text = await page.text()
      const price = /(PHP|USD)(\s|&nbsp;|\u00a0)*[\d,]+\.\d\d/.exec(text)?.[0]
      console.log(process.env.C6_PROFILE, "store", page.status, "first price:", price ?? "none")
      if (page.status !== 200 || !price) process.exit(1)
    '
    ;;
  leak-check)
    [ -s /run/c6/markers.txt ] || { echo "no markers were recorded"; exit 1; }
    for log in /tmp/backend.log /tmp/migrate.log /tmp/fixture.log /tmp/storefront.log /tmp/issuer.log; do
      [ -f "$log" ] && grep -qF -f /run/c6/markers.txt -- "$log" && { echo "a synthetic marker reached $log"; exit 1; }
    done
    echo "leak check: $(wc -l < /run/c6/markers.txt) markers, none in any log"
    ;;
  logs)
    for name in backend storefront migrate fixture issuer; do
      [ -f /tmp/$name.log ] && { echo "== $name (last 60 lines)"; tail -60 /tmp/$name.log; }
    done
    true
    ;;
  *) echo "unknown step $1"; exit 1 ;;
esac
`

main().catch(error => { console.error(error.message); process.exitCode = 1 })
