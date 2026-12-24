#!/usr/bin/env node
// C4-0 proof (docs/handoffs/C4-0-PAYMENT-STATES.md with A1 to A11): the real Medusa production backend on one disposable
// internal network with no published ports, tmpfs PostgreSQL, Redis and key material, synthetic data only.
//   node scripts/c4-runner.mjs            acceptance: gate stages, the C4-0-S api stage, then the sequence suite
//   node scripts/c4-runner.mjs --red      red baseline: the api stage must fail at this HEAD
// Iteration modes, never acceptance evidence (--iterate and --probe skip lint and typecheck):
//   node scripts/c4-runner.mjs --iterate  seed, mark, migrate, start gate-on, then the api stage if HEAD has one
//   node scripts/c4-runner.mjs --probe    mark, migrate, start gate-on, then C4_STAGE=probe (the A6 provider-access probe)
//   node scripts/c4-runner.mjs --gates    the gate stages this HEAD can run
// Every resource carries a unique label and is removed at the end, and the shared heavy lock is taken atomically and released.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
// main with the accepted C4-0 contract (#124); HEAD must descend from it.
const base = 'a34eea9'

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd, encoding:'utf8', timeout:60_000, maxBuffer:64 * 1024 ** 2, ...options })
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 2).join(' ')} failed: ${String(result.stderr ?? '').trim().slice(-400)}`)
  return Buffer.isBuffer(result.stdout) ? result.stdout : result.stdout?.trim()
}
const git = (...args) => run('git', args)
const docker = (args, options) => run('docker', args, options)
const id = randomBytes(8).toString('hex')
const label = 'merqloom.c4=' + id
const namespace = 'c4-coeng-' + id
const network = namespace + '-net'
const worker = namespace + '-worker'
const moduleDirectory = 'apps/backend/src/modules/payment-proof'
const apiTest = 'scripts/payment-proof-api.test.mjs'
const helper = 'scripts/payment-proof-sim.mjs'
const sequenceTest = 'scripts/payment-proof-sequences.test.mjs'
const handoffs = join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'merqloom-handoffs')
const lock = join(handoffs, 'c5-heavy.lock') // reused for C4-0 (START record)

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
  return stream(['exec', worker, 'bash', '/tmp/c4.sh', name, ...args])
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
  const mode = argv.length === 0 ? 'full' : argv.length === 1 && ['--red', '--iterate', '--probe', '--gates'].includes(argv[0]) ? argv[0].slice(2) : null
  if (!mode) throw new Error('Usage: node scripts/c4-runner.mjs [--red | --iterate | --probe | --gates]')
  if (git('status', '--porcelain')) throw new Error('Commit the proof inputs first. The runner uses only HEAD.')
  const head = git('rev-parse', 'HEAD')
  git('merge-base', '--is-ancestor', base, head)
  const tracked = path => spawnSync('git', ['cat-file', '-e', 'HEAD:' + path], { cwd }).status === 0
  if (mode === 'full') for (const path of [moduleDirectory, apiTest, helper, sequenceTest]) if (!tracked(path)) throw new Error(`${path} is required for acceptance`)
  if (mode === 'red' && !tracked(apiTest)) throw new Error(`${apiTest} is required for the red baseline`)
  if (mode === 'probe') for (const path of [moduleDirectory, apiTest]) if (!tracked(path)) throw new Error(`${path} is required for the probe`)
  const has = { module:tracked(moduleDirectory), api:tracked(apiTest), helper:tracked(helper) }
  console.log(`Inputs: HEAD ${head}; base ${git('rev-parse', base)}${mode === 'red' ? '; RED BASELINE (expects the api stage to fail)' : mode === 'full' ? '' : `; ${mode.toUpperCase()}, ITERATION ONLY, not acceptance evidence`}`)
  for (const path of [apiTest, helper, sequenceTest]) console.log(`  ${tracked(path) ? git('rev-parse', 'HEAD:' + path) : '(absent)'.padEnd(40)}  ${path}`)
  mkdirSync(lock)
  let scratch
  const stop = () => { interrupted = true; child?.kill('SIGTERM') }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const results = []
  const failed = []
  // In --gates a failed check is recorded and the later stages still run; the exit code is still non-zero.
  const check = (...args) => step('suite', ...args).catch(error => {
    if (mode !== 'gates' || interrupted) throw error
    failed.push(args.join(' '))
  })
  try {
    writeFileSync(join(lock, 'owner'), `${namespace} ${process.env.USER ?? 'user'} C4 runner from ${cwd} ${new Date().toISOString()}\n`)
    scratch = mkdtempSync(join(tmpdir(), 'merqloom-c4-'))
    const archive = (ref, paths = []) => run('git', ['archive', ref, '--', ...paths], { encoding:'buffer', timeout:120_000 })
    const manifests = ['Dockerfile', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'apps/backend/package.json', 'apps/storefront/package.json']
    const dependencies = namespace + ':dependencies'
    docker(['build', '--target', 'dependencies', '--label', label, '-t', dependencies, '-'],
      { input:archive('HEAD', manifests), timeout:900_000, stdio:['pipe', 'inherit', 'inherit'] })
    docker(['network', 'create', '--internal', '--label', label, network])
    const common = ['--detach', '--network', network, '--label', label]
    const password = randomBytes(24).toString('hex')
    const envFile = join(scratch, 'proof.env')
    // Only paths to the key and owner files are passed; their contents are written inside the worker.
    const env = {
      POSTGRES_PASSWORD:password,
      DATABASE_URL:`postgres://postgres:${password}@postgres:5432/mq_c4?sslmode=disable`,
      REDIS_URL:'redis://redis:6379',
      MERQLOOM_REDIS_URL:'redis://redis:6379',
      MERQLOOM_BOOTSTRAP_PROFILE:'commercial',
      MEDUSA_DISABLE_TELEMETRY:'true',
      MERQLOOM_LOOPBACK_HTTP:'true',
      MERQLOOM_C4_SIM_KEY_FILE:'/run/c4/sim.key',
      MERQLOOM_C4_OWNER_FILE:'/run/c4/owner.json',
      // The store's completion route on main asks for a signed proof; the secret is per run.
      MERQLOOM_CHECKOUT_SECRET:randomBytes(32).toString('hex'),
      C4_WORKER:'yes',
      JWT_SECRET:randomBytes(32).toString('hex'),
      COOKIE_SECRET:randomBytes(32).toString('hex'),
      STORE_CORS:'http://127.0.0.1:8000',
      ADMIN_CORS:'http://127.0.0.1:19000',
      AUTH_CORS:'http://127.0.0.1:19000',
    }
    writeFileSync(envFile, Object.entries(env).map(([key, value]) => `${key}=${value}\n`).join(''), { mode:0o600 })
    docker(['run', ...common, '--name', namespace + '-pg', '--network-alias', 'postgres', '--memory', '768m',
      '--tmpfs', '/var/lib/postgresql/data', '--env-file', envFile, '-e', 'POSTGRES_DB=mq_c4', 'postgres:16-alpine'])
    docker(['run', ...common, '--name', namespace + '-redis', '--network-alias', 'redis', '--memory', '128m', 'redis:7-alpine'])
    docker(['run', ...common, '--name', worker, '--memory', '6g', '--tmpfs', '/run/c4:mode=0700', '--env-file', envFile,
      '--entrypoint', 'sleep', dependencies, 'infinity'])
    docker(['cp', '-', worker + ':/workspace'], { input:archive('HEAD'), timeout:120_000 })
    for (const [name, content] of [['c4.sh', workerScript], ['c4-fixture.ts', fixtureScript], ['c4-operators.mjs', operatorScript], ['c4-checkpoint.cjs', checkpointScript]]) {
      writeFileSync(join(scratch, name), content)
      docker(['cp', join(scratch, name), worker + ':/tmp/' + name])
    }

    await step('prepare', mode === 'iterate' || mode === 'probe' ? 'quick' : 'checked')
    if (mode === 'red') {
      // The fixture and migration run first, so the api stage fails for missing behaviour, not missing data.
      await gateOn()
      let failed = false
      try { await step('api', 'api') } catch { failed = true }
      if (!failed) throw new Error('The api stage unexpectedly passed at this HEAD')
      results.push('RED BASELINE: the C4-0 api stage fails at this HEAD')
    } else if (mode === 'probe') {
      // The probe seeds what it needs itself: no fixture, operators or owner file.
      await step('mark-c4')
      await step('migrate-c4', 'applied')
      await step('checkpoint', 'after-migrate')
      await step('start-backend', 'on')
      await step('checkpoint', 'after-start')
      await step('loader-lines')
      try { await step('api', 'probe') } finally { await step('checkpoint', 'after-probe') }
      await step('leak-check')
      results.push('A6 probe ran (iteration only)')
    } else if (mode === 'iterate') {
      if (!has.module) throw new Error(`${moduleDirectory} is absent: nothing to start gate-on`)
      await gateOn()
      if (has.api) await step('api', 'api')
      await step('logs')
      await step('leak-check')
      results.push('gate-on stack started (iteration only)')
    } else {
      await step('fixture', 'seed')
      for (const profile of ['off', 'on']) {
        await step('start-backend', profile) // "on" is still unmarked here: registered but inert (A12)
        if (!has.module) continue
        if (profile === 'off') { await check('closed', 'off'); continue }
        await step('fixture', 'link')
        await check('closed', 'unmarked')
        await step('fixture', 'unlink')
      }
      await step('start-backend', 'off')
      await check('gate-off')
      if (!has.module) {
        console.log(`\n${moduleDirectory} is absent: gate-on stages skipped (iteration only)`)
        results.push('gate-off checkout on a fresh install')
      } else {
        await step('halt-backend')
        await step('migrate-c4', 'refused')
        await check('migration', 'absent')
        await step('mark-c4')
        await step('migrate-c4', 'applied')
        await check('migration', 'present')
        await step('start-backend', 'off')
        await check('closed', 'off')
        await check('gate-off')
        await step('start-backend', 'on')
        await step('fixture', 'link')
        await step('operators')
        if (mode === 'full') {
          await step('api', 'api')
          await step('api', 'api-concurrency')
          // The sequence suite starts from a fresh database so nothing the producer tests wrote can satisfy it.
          await step('reset')
          await gateOn()
          await step('suite', 'sequences')
        }
        results.push('gate stages: closed with the gate off and with the flag but no marker; migration refused without the marker; gate-off checkout unchanged after the migration')
        if (mode === 'full') results.push('C4-0-S api stages and the sequence suite')
      }
      await step('leak-check')
      results.push('no key material or recorded marker in any backend, fixture or migration log')
    }
    async function gateOn() {
      await step('fixture', 'seed')
      await step('mark-c4')
      await step('migrate-c4', 'applied')
      await step('start-backend', 'on')
      await step('fixture', 'link')
      await step('operators')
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
  if (failed.length) { console.error('FAILED stages: ' + failed.join('; ')); process.exitCode = 1 }
  if (!process.exitCode) for (const line of results) console.log('PASS ' + line)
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
  pnpm --dir apps/backend exec medusa db:migrate >>/tmp/migrate.log 2>&1 || { tail -20 /tmp/migrate.log; exit 1; }
  node scripts/container/bootstrap-preflight.cjs verify
}
new_key() { # A8: 32 random bytes as hex, 0600, on tmpfs; its forms are the first leak markers
  node -e '
    const { randomBytes } = require("node:crypto"); const { writeFileSync, appendFileSync } = require("node:fs")
    const key = randomBytes(32)
    writeFileSync("/run/c4/sim.key", key.toString("hex"), { mode:0o600 })
    appendFileSync("/run/c4/markers.txt", key.toString("hex") + "\n" + key.toString("base64") + "\n", { mode:0o600 })
  '
}
case "$1" in
  prepare)
    new_key
    printf '%s\n' "$MERQLOOM_CHECKOUT_SECRET" >>/run/c4/markers.txt
    install
    if [ "$2" = checked ]; then pnpm --dir apps/backend lint; pnpm --dir apps/backend typecheck; fi
    NODE_OPTIONS=--max-old-space-size=3072 pnpm --dir apps/backend build
    # The fixture runs from the source tree with medusa exec; it is copied in after the build so it never enters the build.
    cp /tmp/c4-fixture.ts apps/backend/src/scripts/c4-fixture.ts
    ;;
  start-backend) # off | on
    halt
    case "$2" in
      off) flags="-u MERQLOOM_C4_PAYMENT_PROOF" ;;
      on) flags="MERQLOOM_C4_PAYMENT_PROOF=yes" ;;
      *) echo "unknown backend profile"; exit 1 ;;
    esac
    # shellcheck disable=SC2086
    (cd apps/backend/.medusa/server && setsid bash -c 'echo $$ > /tmp/backend.pid; exec "$@"' _ env $flags NODE_ENV=production \
      node ../../node_modules/@medusajs/cli/cli.js start --host 127.0.0.1 --port 19000 >>/tmp/backend.log 2>&1 &)
    node --input-type=module -e '
      for (let i = 0; i < 240; i++) {
        if (await fetch("http://127.0.0.1:19000/health").then(r => r.ok, () => false)) process.exit(0)
        await new Promise(resolve => setTimeout(resolve, 1000))
      }
      process.exit(1)
    ' || { echo "backend did not become ready"; tail -30 /tmp/backend.log; exit 1; }
    ;;
  halt-backend) halt ;;
  reset)
    halt
    sql postgres "drop database mq_c4 with (force)"
    sql postgres "create database mq_c4"
    node -e 'const R = require("./apps/storefront/node_modules/ioredis"); const r = new R(process.env.REDIS_URL); r.flushall().then(() => r.disconnect())'
    rm -f /run/c4/owner.json /run/c4/operators.json /tmp/c4-fixture.json /tmp/c4-gate-off.json
    install
    ;;
  fixture) # seed | link | unlink (link adds the simulator to the region and needs the flag)
    flags=; [ "$2" = seed ] || flags="MERQLOOM_C4_PAYMENT_PROOF=yes"
    env $flags C4_FIXTURE_ACTION="$2" pnpm --dir apps/backend exec medusa exec ./src/scripts/c4-fixture.ts >>/tmp/fixture.log 2>&1 || { tail -30 /tmp/fixture.log; exit 1; }
    [ -s /tmp/c4-fixture.json ] || { echo "the fixture wrote no summary"; exit 1; }
    ;;
  # A CLI invite boots Medusa too: without the flag that boot disables the simulator's payment_provider row.
  operators) MERQLOOM_C4_PAYMENT_PROOF=yes node /tmp/c4-operators.mjs ;;
  mark-c4) sql mq_c4 "alter database mq_c4 set merqloom.c4_payment = enabled" ;;
  migrate-c4) # expected: refused | applied
    if env MERQLOOM_C4_PAYMENT_PROOF=yes pnpm --dir apps/backend exec medusa db:migrate >>/tmp/migrate-c4.log 2>&1; then
      [ "$2" = applied ] || { echo "the C4 migration ran without the database marker"; exit 1; }
    else
      [ "$2" = refused ] || { tail -20 /tmp/migrate-c4.log; exit 1; }
    fi
    ;;
  suite) # stage [expect]
    expect=; if [ $# -ge 3 ]; then expect=$3; fi
    C4_STAGE=$2 C4_EXPECT=$expect node --test --test-concurrency=1 --test-reporter=spec scripts/payment-proof-sequences.test.mjs
    ;;
  api) MERQLOOM_C4_PAYMENT_PROOF=yes C4_STAGE=$2 node --test --test-concurrency=1 --test-reporter=spec scripts/payment-proof-api.test.mjs ;;
  leak-check)
    [ -s /run/c4/markers.txt ] || { echo "no markers were recorded"; exit 1; }
    found=0
    for log in /tmp/backend.log /tmp/migrate.log /tmp/migrate-c4.log /tmp/fixture.log; do
      [ -f "$log" ] && grep -qF -f /run/c4/markers.txt -- "$log" && { echo "a synthetic marker reached $log"; found=1; }
    done
    [ "$found" = 0 ]
    echo "leak check: $(wc -l < /run/c4/markers.txt) markers, none in any log"
    ;;
  checkpoint) node /tmp/c4-checkpoint.cjs "$2" ;;
  loader-lines) # counts only, plus loader errors; a line holding any env value or marker is withheld
    node -e '
      const { readFileSync } = require("node:fs")
      const secrets = [...["POSTGRES_PASSWORD", "DATABASE_URL", "JWT_SECRET", "COOKIE_SECRET", "MERQLOOM_CHECKOUT_SECRET"].map(k => process.env[k]),
        ...readFileSync("/run/c4/markers.txt", "utf8").split("\n")].filter(Boolean)
      for (const name of ["backend", "migrate-c4"]) {
        const lines = readFileSync("/tmp/" + name + ".log", "utf8").split("\n").filter(Boolean)
        const count = pattern => lines.filter(line => pattern.test(line)).length
        console.log(name + ".log: " + lines.length + " lines; mq-sim " + count(/mq-sim/) + ", pp_ " + count(/pp_/) + ", error " + count(/error/i) +
          ", structured code-only " + count(/^\{"event":"medusa_internal","code":"[A-Z_]+"\}$/))
        for (const line of lines.filter(line => /(loader|provider|module)/i.test(line) && /(error|fail|could not|cannot)/i.test(line)).slice(0, 20))
          console.log(secrets.some(value => line.includes(value)) ? "(line withheld)" : "  " + line.slice(0, 300))
      }
    '
    ;;
  logs)
    for name in backend migrate-c4 fixture; do [ -f /tmp/$name.log ] && { echo "== $name (last 60 lines)"; tail -60 /tmp/$name.log; }; done
    true
    ;;
  *) echo "unknown step $1"; exit 1 ;;
esac
`

// Runs in the worker with medusa exec (A8 seeding list, native workflows only). The commercial bootstrap already holds a PHP
// region with the Philippines, so the proof has its own USD region, channel, key, location, shipping option and variant.
const fixtureScript = String.raw`
import { readFileSync, writeFileSync } from 'node:fs'
import type { MedusaContainer } from '@medusajs/framework'
import type { IFulfillmentModuleService } from '@medusajs/framework/types'
import { ContainerRegistrationKeys, Modules } from '@medusajs/framework/utils'
import {
  createApiKeysWorkflow, createInventoryLevelsWorkflow, createProductsWorkflow, createRegionsWorkflow, createSalesChannelsWorkflow,
  createShippingOptionsWorkflow, createStockLocationsWorkflow, linkSalesChannelsToApiKeyWorkflow,
  linkSalesChannelsToStockLocationWorkflow, updateRegionsWorkflow,
} from '@medusajs/medusa/core-flows'

const summary = '/tmp/c4-fixture.json'

export default async function c4Fixture({ container }: { container:MedusaContainer }) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const action = process.env.C4_FIXTURE_ACTION
  if (action === 'link' || action === 'unlink') {
    const { regionId } = JSON.parse(readFileSync(summary, 'utf8'))
    await updateRegionsWorkflow(container).run({ input:{ selector:{ id:regionId },
      update:{ payment_providers:action === 'link' ? ['pp_system_default', 'pp_mq-sim_mq-sim'] : ['pp_system_default'] } } })
    return
  }
  const link = container.resolve(ContainerRegistrationKeys.LINK)
  const { result:[channel] } = await createSalesChannelsWorkflow(container).run({ input:{ salesChannelsData:[{ name:'C4 proof channel' }] } })
  const { result:[key] } = await createApiKeysWorkflow(container).run({ input:{ api_keys:[{ title:'C4 proof key', type:'publishable', created_by:'' }] } })
  await linkSalesChannelsToApiKeyWorkflow(container).run({ input:{ id:key.id, add:[channel.id] } })
  const { result:[region] } = await createRegionsWorkflow(container).run({ input:{ regions:[
    { name:'C4 proof USD', currency_code:'usd', countries:['us'], payment_providers:['pp_system_default'] } ] } })
  const { result:[location] } = await createStockLocationsWorkflow(container).run({ input:{ locations:[{ name:'C4 proof stock' }] } })
  await linkSalesChannelsToStockLocationWorkflow(container).run({ input:{ id:location.id, add:[channel.id] } })
  const fulfillment = container.resolve<IFulfillmentModuleService>(Modules.FULFILLMENT)
  const set = await fulfillment.createFulfillmentSets({ name:'C4 proof delivery', type:'shipping',
    service_zones:[{ name:'C4 proof zone', geo_zones:[{ country_code:'us', type:'country' }] }] })
  await link.create([
    { [Modules.STOCK_LOCATION]:{ stock_location_id:location.id }, [Modules.FULFILLMENT]:{ fulfillment_set_id:set.id } },
    { [Modules.STOCK_LOCATION]:{ stock_location_id:location.id }, [Modules.FULFILLMENT]:{ fulfillment_provider_id:'manual_manual' } },
  ])
  const { data:[profile] } = await query.graph({ entity:'shipping_profile', fields:['id'] })
  const { result:[option] } = await createShippingOptionsWorkflow(container).run({ input:[{
    name:'C4 proof shipping', price_type:'flat', provider_id:'manual_manual', service_zone_id:set.service_zones[0].id,
    shipping_profile_id:profile.id, type:{ label:'C4 proof', description:'Synthetic delivery.', code:'c4-proof' },
    prices:[{ currency_code:'usd', amount:5 }],
    rules:[{ attribute:'enabled_in_store', value:'true', operator:'eq' }, { attribute:'is_return', value:'false', operator:'eq' }],
  }] })
  const { result:[product] } = await createProductsWorkflow(container).run({ input:{ products:[{
    title:'C4 synthetic item', status:'published', metadata:{ synthetic:true }, shipping_profile_id:profile.id,
    options:[{ title:'Default', values:['Default'] }], sales_channels:[{ id:channel.id }],
    variants:[{ title:'Default', sku:'C4-ITEM', manage_inventory:true, options:{ Default:'Default' }, prices:[{ currency_code:'usd', amount:25 }] }],
  }] } })
  const { data:[variant] } = await query.graph({ entity:'product_variant', fields:['id', 'inventory_items.inventory_item_id'],
    filters:{ product_id:product.id } })
  await createInventoryLevelsWorkflow(container).run({ input:{ inventory_levels:[
    { inventory_item_id:variant.inventory_items[0].inventory_item_id, location_id:location.id, stocked_quantity:100000 } ] } })
  const { data:[store] } = await query.graph({ entity:'store', fields:['id'] })
  writeFileSync(summary, JSON.stringify({ storeId:store.id, channelId:channel.id, publishableKey:key.token, regionId:region.id,
    shippingOptionId:option.id, variantId:variant.id }), { mode:0o600 })
}
`

// Runs in the worker against the started backend: two native Admin users, one of them the C4 owner (A7, read per request).
const operatorScript = String.raw`
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const { createOperator } = await import('/workspace/scripts/native-admin-test-helper.mjs')
const { Client } = createRequire('/workspace/apps/storefront/package.json')('pg')
const fixture = JSON.parse(readFileSync('/tmp/c4-fixture.json', 'utf8'))
const db = new Client({ connectionString:process.env.DATABASE_URL })
await db.connect()
const operators = {}
try {
  for (const role of ['owner', 'other']) {
    const email = 'c4-' + role + '-' + randomBytes(6).toString('hex') + '@c4.example.test'
    const password = randomBytes(20).toString('hex')
    await createOperator(db, 'http://127.0.0.1:19000', email, password)
    const { rows:[user] } = await db.query('select id from "user" where email=$1 and deleted_at is null', [email])
    operators[role] = { id:user.id, email, password }
  }
} finally { await db.end() }
writeFileSync('/run/c4/operators.json', JSON.stringify(operators), { mode:0o600 })
writeFileSync('/run/c4/owner.json', JSON.stringify({ ownerId:operators.owner.id, storeId:fixture.storeId, adminOrigin:'http://127.0.0.1:19000',
  channelIds:[fixture.channelId], sources:[], permissions:['read'] }), { mode:0o600 })
`

// Diagnostics only: provider rows, and which processes serve the backend. Prints ids, booleans and counts, never a value.
const checkpointScript = String.raw`
const { readdirSync, readFileSync, readlinkSync } = require('node:fs')
const { Client } = require('/workspace/apps/storefront/node_modules/pg')
const read = path => { try { return readFileSync(path, 'utf8') } catch { return '' } }
function processes() {
  const listening = new Set()
  for (const table of ['/proc/net/tcp', '/proc/net/tcp6']) for (const line of read(table).split('\n').slice(1)) {
    const field = line.trim().split(/\s+/)
    if (field[3] === '0A' && parseInt(field[1].split(':')[1], 16) === 19000) listening.add('socket:[' + field[9] + ']')
  }
  return readdirSync('/proc').filter(name => /^\d+$/.test(name) && Number(name) !== process.pid).map(pid => {
    const argv = read('/proc/' + pid + '/cmdline').split('\0')
    let listens = false
    try { listens = readdirSync('/proc/' + pid + '/fd').some(fd => { try { return listening.has(readlinkSync('/proc/' + pid + '/fd/' + fd)) } catch { return false } }) } catch {}
    const starts = argv.some(item => /medusa|cli\.js$/.test(item)) && argv.includes('start')
    if (!starts && !listens) return null
    return { pid:Number(pid), starts, listens19000:listens,
      flag:read('/proc/' + pid + '/environ').split('\0').some(item => item.startsWith('MERQLOOM_C4_PAYMENT_PROOF=')) ? 'yes' : 'no' }
  }).filter(Boolean)
}
;(async () => {
  const db = new Client({ connectionString:process.env.DATABASE_URL })
  await db.connect()
  let rows
  try { rows = (await db.query('select id, is_enabled from payment_provider order by id')).rows } finally { await db.end() }
  const found = processes()
  console.log('CHECKPOINT ' + process.argv[2] + ' ' + JSON.stringify({ providers:rows.map(row => [row.id, row.is_enabled]),
    backendPidFile:read('/tmp/backend.pid').trim() || null, listeners:found.filter(item => item.listens19000).length,
    starters:found.filter(item => item.starts).length, processes:found }))
})().catch(error => { console.error('checkpoint failed: ' + error.code); process.exit(1) })
`

main().catch(error => { console.error(error.message); process.exitCode = 1 })
