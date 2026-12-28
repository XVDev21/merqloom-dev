#!/usr/bin/env node
// MQ-401-0 pre-staging evidence (docs/handoffs/MQ-401-0-PRESTAGING.md): limits (W2), headers (W3), performance (W4) and
// backup/restore (W5) against the production builds on one disposable internal network with no published ports, tmpfs
// PostgreSQL, Redis and key material, synthetic data only.
//   node scripts/mq401-runner.mjs                all four groups, the leak check and verified cleanup (evidence)
//   node scripts/mq401-runner.mjs --group NAME   iteration only: limits | headers | restore | perf
//   node scripts/mq401-runner.mjs --red          red control: limits and headers with every recorded gap ignored must fail
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { cpus, loadavg, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The runner exit rule. A row holds the rule and, for a known gap, the values seen today under `gap.seen`. Every observed
// row must equal the rule overlaid with the gap: a new gap fails, and so does a gap that has disappeared.
export function verdict(table, observed, { ignoreGaps = false } = {}) {
  const problems = []
  for (const [name, row] of Object.entries(table)) {
    const seen = observed[name]
    if (!seen) { problems.push(`${name}: not observed`); continue }
    const gap = ignoreGaps ? {} : row.gap?.seen ?? {}
    for (const [key, value] of Object.entries(row.gap?.seen ?? {})) {
      if (JSON.stringify(value) === JSON.stringify(row.rule[key])) problems.push(`${name}: gap ${row.gap.id} repeats the rule for ${key}`)
    }
    for (const [key, value] of Object.entries({ ...row.rule, ...gap })) {
      if (JSON.stringify(seen[key]) !== JSON.stringify(value)) {
        problems.push(`${name}: ${key} is ${JSON.stringify(seen[key])}, expected ${JSON.stringify(value)}`)
      }
    }
  }
  for (const name of Object.keys(observed)) if (!table[name]) problems.push(`${name}: observed but not in the table`)
  return problems
}

const cwd = fileURLToPath(new URL('../', import.meta.url))
const base = '959b072'
const groups = ['limits', 'headers', 'restore', 'perf']

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd, encoding:'utf8', timeout:60_000, maxBuffer:64 * 1024 ** 2, ...options })
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 2).join(' ')} failed: ${String(result.stderr ?? '').trim().slice(-400)}`)
  return Buffer.isBuffer(result.stdout) ? result.stdout : result.stdout?.trim()
}

async function main() {
  const argv = process.argv.slice(2)
  const mode = argv.length === 0 ? 'full' : argv.length === 1 && argv[0] === '--red' ? 'red'
    : argv.length === 2 && argv[0] === '--group' && groups.includes(argv[1]) ? 'group' : null
  if (!mode) throw new Error('Usage: node scripts/mq401-runner.mjs [--group limits|headers|restore|perf | --red]')
  const git = (...args) => run('git', args)
  const docker = (args, options) => run('docker', args, options)
  if (git('status', '--porcelain')) throw new Error('Commit the proof inputs first. The runner uses only HEAD.')
  const head = git('rev-parse', 'HEAD')
  git('merge-base', '--is-ancestor', base, head)
  console.log(`Inputs: HEAD ${head}; base ${git('rev-parse', base)}; ${mode === 'full' ? 'FULL RUN' : mode === 'red' ? 'RED CONTROL' : 'ONE GROUP, not acceptance evidence'}`)
  console.log(`Machine: ${cpus().length} threads, ${Math.round(totalmem() / 1024 ** 3)} GiB, load ${loadavg().map(value => value.toFixed(1)).join(' ')}; other containers: ${docker(['ps', '-q']).split('\n').filter(Boolean).length}`)

  const id = randomBytes(8).toString('hex')
  const label = 'merqloom.mq401=' + id
  const namespace = 'mq401-coeng-' + id
  const network = namespace + '-net'
  const worker = namespace + '-worker'
  const browser = namespace + '-browser'
  const postgres = namespace + '-pg'
  const handoffs = join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'merqloom-handoffs')
  const lock = join(handoffs, 'c5-heavy.lock') // shared by every heavy proof run
  const results = join(handoffs, `mq401-results-${id}`)

  let child
  let interrupted = false
  const stream = (args, { timeout = 1_800_000 } = {}) => new Promise((resolve, reject) => {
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
  const step = (name, ...args) => {
    console.log(`\n== worker: ${[name, ...args].join(' ')}`)
    return stream(['exec', worker, 'bash', '/tmp/mq401.sh', name, ...args])
  }
  const listed = kind => {
    const result = spawnSync('docker', [kind, 'ls', ...(kind === 'container' ? ['-a'] : []), '-q', '--filter', 'label=' + label], { encoding:'utf8' })
    if (result.status !== 0) throw new Error(`docker ${kind} ls failed during cleanup`)
    return result.stdout.trim()
  }
  const cleanup = () => {
    for (const kind of ['container', 'network', 'image']) {
      const list = listed(kind)
      if (!list) continue
      const remove = kind === 'container' ? ['rm', '-f', '-v'] : kind === 'network' ? ['network', 'rm'] : ['image', 'rm', '-f']
      spawnSync('docker', [...remove, ...list.split('\n')], { stdio:'ignore' })
    }
    if (['container', 'network', 'image'].map(listed).some(Boolean)) throw new Error('Disposable resources remain for ' + label)
  }

  const { supplierSeed } = await import('./c6-fixtures.mjs')
  const { d1Script } = await import('./mq401-restore.mjs')
  const chosen = mode === 'group' ? [argv[1]] : mode === 'red' ? ['limits', 'headers'] : groups
  const browsing = chosen.includes('perf')
  const failed = []
  mkdirSync(lock)
  let scratch
  const stop = () => { interrupted = true; child?.kill('SIGTERM') }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    writeFileSync(join(lock, 'owner'), `${namespace} ${process.env.USER ?? 'user'} MQ-401 runner from ${cwd} ${new Date().toISOString()}\n`)
    scratch = mkdtempSync(join(tmpdir(), 'merqloom-mq401-'))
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
        `RUN mkdir -p .playwright scripts && printf '%s' '{"browser":{"browserName":"chromium","launchOptions":{"executablePath":"/usr/bin/chromium"}}}' > .playwright/cli.config.json`,
      ].join('\n')
      docker(['build', '--label', label, '-t', namespace + ':browser', '-'], { input:recipe, timeout:900_000, stdio:['pipe', 'inherit', 'inherit'] })
    }
    docker(['network', 'create', '--internal', '--label', label, network])
    const common = ['--detach', '--network', network, '--label', label]
    const password = randomBytes(24).toString('hex')
    const envFile = join(scratch, 'proof.env')
    const secret = () => randomBytes(32).toString('hex')
    const env = {
      POSTGRES_PASSWORD:password,
      DATABASE_SERVER:`postgres://postgres:${password}@postgres:5432`,
      RESTORE_SERVER:`postgres://postgres:${password}@postgres-restore:5432`,
      REDIS_URL:'redis://redis:6379',
      MERQLOOM_REDIS_URL:'redis://redis:6379',
      MEDUSA_DISABLE_TELEMETRY:'true',
      NEXT_TELEMETRY_DISABLED:'1',
      MERQLOOM_LOOPBACK_HTTP:'true',
      MERQLOOM_CHECKOUT_SECRET:secret(),
      JWT_SECRET:secret(),
      MQ401_BINDING_SECRET:secret(),
      COOKIE_SECRET:secret(),
      STORE_CORS:'http://127.0.0.1:8000',
      ADMIN_CORS:'http://127.0.0.1:19001',
      AUTH_CORS:'http://127.0.0.1:19001',
    }
    writeFileSync(envFile, Object.entries(env).map(([key, value]) => `${key}=${value}\n`).join(''), { mode:0o600 })
    const database = (name, alias, ...settings) => docker(['run', ...common, '--name', name, '--network-alias', alias, '--memory', '768m',
      '--tmpfs', '/var/lib/postgresql/data', '--env-file', envFile, 'postgres:16-alpine', ...settings])
    database(postgres, 'postgres', '-c', 'shared_preload_libraries=pg_stat_statements')
    docker(['run', ...common, '--name', namespace + '-redis', '--network-alias', 'redis', '--memory', '128m', 'redis:7-alpine'])
    docker(['run', ...common, '--name', worker, '--memory', '6g', '--tmpfs', '/run/c6:mode=0700', '--tmpfs', '/run/mq301:mode=0700',
      '--env-file', envFile, '--entrypoint', 'sleep', dependencies, 'infinity'])
    docker(['cp', '-', worker + ':/workspace'], { input:archive('HEAD'), timeout:120_000 })
    for (const [name, content] of [['mq401.sh', workerScript], ['c6-seed.ts', supplierSeed], ['mq401-d1.ts', d1Script]]) {
      writeFileSync(join(scratch, name), content)
      docker(['cp', join(scratch, name), worker + ':/tmp/' + name])
    }
    await step('build')
    await step('template')

    // A group that fails is recorded and the later ones still run.
    const group = async (name, body) => {
      if (!chosen.includes(name)) return
      try { await body() } catch (error) {
        if (interrupted) throw error
        console.log(error.message)
        failed.push(name)
      }
    }
    await group('limits', async () => {
      await step('profile', 'main')
      if (mode === 'red') return step('suite', 'scripts/mq401-limits.test.mjs', 'yes')
      // Every profile runs even when one fails, so one run shows every row. "main origin" (F4) is main with the storefront
      // address configured, for the saved-cart retry.
      let failure
      await step('suite', 'scripts/mq401-limits.test.mjs', 'no').catch(error => { failure ??= error })
      for (const profile of [['main', 'origin'], ['binding']]) {
        await step('profile', ...profile)
        await step('suite', 'scripts/mq401-limits.test.mjs', 'no').catch(error => { failure ??= error })
      }
      if (failure) throw failure
    })
    await group('headers', async () => {
      // Both profiles run even when the first fails, so one red run shows every row.
      let failure
      // F4: "main origin" is main with the storefront address configured, which only the saved-cart retry (B5) needs.
      for (const profile of [['main'], ['main', 'origin'], ['plain', 'small']]) {
        await step('profile', ...profile)
        await step('suite', 'scripts/mq401-headers.test.mjs', mode === 'red' ? 'yes' : 'no').catch(error => { failure ??= error })
      }
      if (failure) throw failure
    })

    await group('restore', async () => {
      await step('profile', 'main')
      await step('populate')
      await step('source')
      const dumped = Date.now()
      docker(['exec', postgres, 'pg_dump', '-U', 'postgres', '--create', '-Fc', '-f', '/tmp/mq401.dump', 'mq_c5b'], { timeout:600_000 })
      docker(['cp', postgres + ':/tmp/mq401.dump', join(scratch, 'mq401.dump')], { timeout:120_000 })
      const restore = namespace + '-restore'
      database(restore, 'postgres-restore')
      // The image starts a temporary server first; a query over TCP answers only once the real one is up.
      for (let attempt = 0; ; attempt++) {
        if (spawnSync('docker', ['exec', restore, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-c', 'select 1'], { stdio:'ignore' }).status === 0) break
        if (attempt > 120) throw new Error('the restore database did not start')
        await new Promise(resolve => setTimeout(resolve, 500))
      }
      docker(['cp', join(scratch, 'mq401.dump'), restore + ':/tmp/mq401.dump'], { timeout:120_000 })
      const started = Date.now()
      docker(['exec', restore, 'pg_restore', '-U', 'postgres', '--create', '--exit-on-error', '-d', 'postgres', '/tmp/mq401.dump'], { timeout:600_000 })
      const restored = Date.now()
      // The control: the same dump without --create loses the database settings, and the comparison must say so.
      docker(['exec', restore, 'createdb', '-U', 'postgres', 'mq_c5b_plain'])
      docker(['exec', restore, 'pg_restore', '-U', 'postgres', '--exit-on-error', '-d', 'mq_c5b_plain', '/tmp/mq401.dump'], { timeout:600_000 })
      const size = docker(['exec', restore, 'stat', '-c', '%s', '/tmp/mq401.dump'])
      await step('restored', String(restored - started), String(restored - dumped), size)
    })

    await group('perf', async () => {
      const read = () => JSON.parse(docker(['exec', worker, 'cat', '/tmp/c6-fixture.json']))
      docker(['run', '--detach', '--label', label, '--name', browser, '--network', 'container:' + worker, '--memory', '2g',
        '--entrypoint', 'sleep', namespace + ':browser', 'infinity'])
      const cli = (...args) => new Promise((resolve, reject) => {
        child = spawn('docker', ['exec', '-w', '/work', browser, 'playwright-cli', ...args], { cwd, stdio:['ignore', 'pipe', 'inherit'] })
        let output = ''
        child.stdout.on('data', data => { output += data })
        const timer = setTimeout(() => child.kill('SIGTERM'), 900_000)
        child.once('error', reject)
        child.once('close', code => {
          clearTimeout(timer)
          child = undefined
          if (code === 0 && !interrupted) resolve(output)
          else reject(new Error(`playwright-cli ${args[0]} failed (${code}): ${output.slice(-1500)}`))
        })
      })
      const spec = readFileSync(join(cwd, 'scripts/mq401-lab.js'), 'utf8').split('\n').filter(line => !line.startsWith('//')).join('\n').trim()
      const lab = async (name, input) => {
        writeFileSync(join(scratch, 'lab.js'), `async page => {\n  globalThis.MQ401 = ${JSON.stringify(input)}\n  return await (${spec})(page)\n}\n`)
        docker(['cp', join(scratch, 'lab.js'), browser + ':/work/scripts/lab.js'])
        const output = await cli('run-code', '--filename=scripts/lab.js')
        const found = output.split('### Result')[1]?.split('\n').find(line => line.trim().startsWith('{'))
        if (!found) throw new Error(`lab ${name} gave no result: ${output.slice(-1500)}`)
        writeFileSync(join(scratch, name + '.json'), found)
        docker(['cp', join(scratch, name + '.json'), worker + ':/tmp/results/' + name + '.json'])
        console.log(`lab ${name}: ${found}`)
      }
      await cli('open')
      // The order status page needs the supplier profile and its signed-in buyer.
      await step('profile', 'main')
      await step('order')
      const facts = read()
      const order = JSON.parse(docker(['exec', worker, 'cat', '/tmp/c6-journey.json']))
      await lab('lab-order', { buyer:facts.buyer, routes:[{ name:'order status', path:`/store/account/orders/${order.orderId}`, prepare:'buyer' }] })
      for (const catalog of ['small', 'large']) {
        await step('profile', 'plain', catalog)
        await lab('lab-' + catalog, { routes:['/store', '/store/desk-tray', '/store/cart', '/store/support']
          .map(path => ({ name:path, path, prepare:path === '/store/cart' ? 'cart' : 'none' })) })
        await step('counts', catalog) // last: it places two orders, and it requires an unused database
      }
      await cli('close').catch(() => {})
    })

    await step('leak-check')
  } catch (error) {
    console.error(error.message)
    await step('logs').catch(() => {})
    process.exitCode = 1
  } finally {
    mkdirSync(results, { recursive:true })
    const copied = spawnSync('docker', ['cp', worker + ':/tmp/results/.', results], { encoding:'utf8', timeout:120_000 })
    console.log(copied.status === 0 ? `Results copied to ${results}` : 'No results to copy')
    try { cleanup(); console.log('Disposable containers, network and images removed; cleanup verified.') }
    catch (error) { console.error(error.message); process.exitCode = 1 }
    if (scratch) rmSync(scratch, { recursive:true, force:true })
    rmSync(lock, { recursive:true, force:true })
    if (mode === 'red') {
      const valid = !process.exitCode && chosen.every(name => failed.includes(name))
      console.log(valid ? 'PASS RED CONTROL: limits and headers fail when the recorded gaps are ignored' : `RED INVALID: failed groups were ${failed.join(', ') || 'none'}`)
      if (!valid) process.exitCode = 1
    } else {
      if (failed.length) { console.error('FAILED groups: ' + failed.join(', ')); process.exitCode = 1 }
      if (!process.exitCode) console.log(mode === 'full' ? 'PASS limits, headers, restore, performance and leak check' : `PASS ${chosen.join()} (iteration only)`)
    }
  }
}

const workerScript = String.raw`
set -euo pipefail
cd /workspace
mkdir -p /tmp/results
halt() { # name
  [ -s /tmp/"$1".pid ] || return 0
  local group; group=$(cat /tmp/"$1".pid)
  kill -TERM -- -"$group" 2>/dev/null || true
  for _ in $(seq 100); do kill -0 -- -"$group" 2>/dev/null || break; sleep 0.1; done
  kill -KILL -- -"$group" 2>/dev/null || true
  rm -f /tmp/"$1".pid
}
launch() { # name, directory, log, command...
  local name=$1 dir=$2 log=$3; shift 3
  (cd "$dir" && setsid bash -c 'echo $$ > /tmp/'"$name"'.pid; exec "$@"' _ "$@" >>"$log" 2>&1 &)
}
ready() { # url, log
  URL=$1 node --input-type=module -e '
    for (let i = 0; i < 240; i++) {
      if (await fetch(process.env.URL, { redirect:"manual" }).then(r => r.status < 500, () => false)) process.exit(0)
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
    process.exit(1)
  ' || { echo "$1 did not become ready"; tail -30 "$2"; exit 1; }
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
main_env() {
  {
    echo 'export C6_PROFILE=b DATABASE_URL="$DATABASE_SERVER/mq_c5b?sslmode=disable"'
    echo 'export MQ203A_PROOF_DATABASE_URL="$DATABASE_URL" MQ203A_PROOF_ORIGIN=http://127.0.0.1:19001'
    echo 'export MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF=yes MERQLOOM_C4_PAYMENT_PROOF=yes MERQLOOM_MQ203A_DISPOSABLE=yes'
    echo 'export MERQLOOM_SUPPLIER_ROUTING_PROOF=true MERQLOOM_SUPPLIER_DISPATCH_PROOF=true MERQLOOM_SUPPLIER_MERCHANT_RETRY_PROOF=true'
    echo 'export MERQLOOM_C4_SIM_KEY_FILE=/run/c6/sim.key MERQLOOM_C4_OWNER_FILE=/run/c6/owner.json'
    echo 'export MQ204_TEST_BINDING_DIR=/run/c6 MERQLOOM_SUPPLIER_OWNER_FILE=/run/c6/supplier-owner.json'
    echo 'export SUPPLIER_FRESHNESS_MS=86400000 MERQLOOM_C6_JOURNEY_PROOF=yes'
  } >/tmp/c6-profile.sh
}
serve_backend() { # log
  (. /tmp/c6-profile.sh; launch backend apps/backend/.medusa/server "$1" env NODE_ENV=production \
    node ../../node_modules/@medusajs/cli/cli.js start --host 127.0.0.1 --port 19001)
  ready http://127.0.0.1:19001/health "$1"
}
serve_storefront() { # port, then NAME=value settings
  local port=$1; shift
  launch storefront apps/storefront /tmp/storefront.log env NODE_ENV=production MEDUSA_BACKEND_URL=http://127.0.0.1:19001 \
    MERQLOOM_CHECKOUT_MODE=simulation MERQLOOM_TEST_DISPOSABLE=yes "$@" node node_modules/next/dist/bin/next start -H 127.0.0.1 -p "$port"
  ready "http://127.0.0.1:$port/store" /tmp/storefront.log
}
fact() { node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync("/tmp/c6-fixture.json","utf8"))[process.argv[1]] ?? ""))' "$1"; }
flush() { node -e 'const R = require("./apps/storefront/node_modules/ioredis"); const r = new R(process.env.REDIS_URL); r.flushall().then(() => r.disconnect())'; }
d1() { # database url, out file: the order states, late off, with no server, job or subscriber of its own
  . /tmp/c6-profile.sh
  env -u MERQLOOM_C6_JOURNEY_PROOF DATABASE_URL="$1" MQ203A_PROOF_DATABASE_URL="$1" MQ401_D1_OUT="$2" \
    pnpm --dir apps/backend exec medusa exec ./src/scripts/mq401-d1.ts >>/tmp/fixture.log 2>&1 || { tail -30 /tmp/fixture.log; exit 1; }
}

case "$1" in
  build)
    printf '%s\n' "$MERQLOOM_CHECKOUT_SECRET" "$JWT_SECRET" "$COOKIE_SECRET" "$MQ401_BINDING_SECRET" >/run/c6/markers.txt
    DATABASE_URL="$DATABASE_SERVER/build_only?sslmode=disable" NODE_OPTIONS=--max-old-space-size=3072 pnpm --dir apps/backend build
    NODE_OPTIONS=--max-old-space-size=2048 pnpm --dir apps/storefront build
    DATABASE_URL="$DATABASE_SERVER/postgres?sslmode=disable" node scripts/container/wait-dependencies.cjs
    node -e '
      const { randomBytes } = require("node:crypto"); const { writeFileSync, appendFileSync } = require("node:fs")
      const key = randomBytes(32)
      writeFileSync("/run/c6/sim.key", key.toString("hex"), { mode:0o600 })
      appendFileSync("/run/c6/markers.txt", key.toString("hex") + "\n" + key.toString("base64") + "\n")
    '
    cp /tmp/c6-seed.ts apps/backend/src/scripts/c6-seed.ts
    cp /tmp/mq401-d1.ts apps/backend/src/scripts/mq401-d1.ts
    ;;
  template)
    fresh c6_template
    migrate c6_template
    ;;
  profile) # main | binding | plain small|large: a fresh database, redis and processes
    halt forward; halt storefront; halt backend; flush
    rm -f /run/c6/owner.json /run/c6/supplier-owner.json /run/c6/operators.json /tmp/c6-fixture.json /tmp/c5b-fixture.json /tmp/c6-journey.json /tmp/c6-states.jsonl
    case "$2" in
      main) # main | main origin: origin also configures the storefront address (APP_BASE_URL) for the F4 saved-cart retry
        variant=; if [ $# -ge 3 ]; then variant=$3; fi
        case "$variant" in ''|origin) ;; *) echo "unknown main variant $variant" >&2; exit 1 ;; esac
        main_env; . /tmp/c6-profile.sh
        origin_env= # word-split on purpose: NAME=value settings without spaces, or nothing
        if [ "$variant" = origin ]; then
          origin_env='APP_BASE_URL=http://127.0.0.1:8000 MERQLOOM_LOOPBACK_HTTP=true'
          echo 'export MQ401_PART=origin' >>/tmp/c6-profile.sh
        fi
        fresh mq_c5b c6_template
        sql mq_c5b "alter database mq_c5b set merqloom.c4_payment = enabled"
        sql mq_c5b "alter database mq_c5b set merqloom.c5b_dispatch = enabled"
        sql mq_c5b "alter database mq_c5b set merqloom.c6_journeys = enabled"
        migrate mq_c5b
        for action in init-operation link; do exec_script mq203a-routing-fixture.ts MQ203A_FIXTURE_ACTION=$action; done
        exec_script mq203a-routing-fixture.ts MQ203A_FIXTURE_ACTION=import MQ203A_IMPORT_KEY=routing-mq401 MQ203A_IMPORT_QUANTITY=1000
        exec_script c6-seed.ts C6_SEED=yes
        serve_backend /tmp/backend.log
        node scripts/c6-fixtures.mjs operators
        serve_storefront 8000 MEDUSA_PUBLISHABLE_KEY="$(fact defaultKey)" MERQLOOM_MQ203A_DISPOSABLE=yes \
          MERQLOOM_SUPPLIER_BUYER_PROOF=true MERQLOOM_SUPPLIER_BUYER_KEY="$(fact publishableKey)" MERQLOOM_BOOTSTRAP_PROFILE=commercial \
          MERQLOOM_C6_JOURNEY_PROOF=yes $origin_env
        ;;
      binding) # the C1 buyer binding proof, backend only
        printf 'export C6_PROFILE=a MQ401_PART=binding DATABASE_URL="$DATABASE_SERVER/c1_buyer_binding_fresh?sslmode=disable"\n' >/tmp/c6-profile.sh
        . /tmp/c6-profile.sh
        fresh c1_buyer_binding_fresh
        sql c1_buyer_binding_fresh "alter database c1_buyer_binding_fresh set merqloom.c1_buyer_binding = 'enabled'"
        MERQLOOM_C1_BINDING_PROOF=yes MERQLOOM_C1_BINDING_DATABASE_URL="$DATABASE_URL" migrate c1_buyer_binding_fresh
        {
          echo 'export MERQLOOM_C1_BINDING_DATABASE_URL="$DATABASE_URL" MERQLOOM_C1_BINDING_PROOF=yes MERQLOOM_C1_CART_TRANSFER_PROOF=yes'
          echo 'export MERQLOOM_C1_BINDING_ISSUER=https://buyer.example.test/ MERQLOOM_C1_BINDING_SECRET="$MQ401_BINDING_SECRET"'
          printf 'export MERQLOOM_C1_BINDING_STORE=%q MERQLOOM_C1_BINDING_CHANNEL=%q\n' \
            "$(sql c1_buyer_binding_fresh "select id from store")" "$(sql c1_buyer_binding_fresh "select default_sales_channel_id from store")"
        } >>/tmp/c6-profile.sh
        serve_backend /tmp/backend.log
        ;;
      plain) # MQ-301's fixture: the demo seed plus the four workspace products; large adds 494 generated products
        printf 'export C6_PROFILE=c MQ401_PART=plain DATABASE_URL="$DATABASE_SERVER/merqloom_mq301?sslmode=disable"\n' >/tmp/c6-profile.sh
        . /tmp/c6-profile.sh
        fresh merqloom_mq301
        sql merqloom_mq301 "create extension pg_stat_statements"
        migrate merqloom_mq301
        exec_script ux003-demo-catalog.ts UX003_DEMO_STORE_ID="$(sql merqloom_mq301 "select id from store")" UX003_CONFIRM=workspace-essentials
        rm -f /run/mq301/backend.log
        serve_backend /run/mq301/backend.log
        node scripts/c6-fixtures.mjs public
        if [ "$3" = large ]; then node scripts/mq401-perf.mjs catalog 500; fi
        serve_storefront 18000 MEDUSA_PUBLISHABLE_KEY="$(fact defaultKey)"
        # The lab script uses one origin for every profile.
        launch forward /workspace /tmp/forward.log node scripts/mq401-perf.mjs forward 8000 18000
        ready http://127.0.0.1:8000/store /tmp/forward.log
        ;;
      *) echo "unknown profile $2"; exit 1 ;;
    esac
    ;;
  suite) # file, strict
    . /tmp/c6-profile.sh
    MQ401_IGNORE_GAPS=$3 timeout 1500 node --test --test-concurrency=1 --test-reporter=spec "$2"
    ;;
  populate) # the C6 journeys and state sequences, in the one source database
    . /tmp/c6-profile.sh
    C6_GROUP=journeys timeout 900 node --test --test-concurrency=1 scripts/c6-journeys.test.mjs
    C6_GROUP=states timeout 900 node --test --test-concurrency=1 scripts/c6-faults.test.mjs
    ;;
  order) # one captured order for the order status page
    . /tmp/c6-profile.sh
    node scripts/c6-fixtures.mjs order
    ;;
  source) # everything stops; then the source is measured before the dump
    halt forward; halt storefront; halt backend; flush
    . /tmp/c6-profile.sh
    d1 "$DATABASE_URL" /tmp/d1-source.json
    node scripts/mq401-restore.mjs snapshot "$DATABASE_URL" /tmp/source.json
    ;;
  restored) # restore ms, backup age ms, dump bytes
    . /tmp/c6-profile.sh
    copy="$RESTORE_SERVER/mq_c5b?sslmode=disable"
    node scripts/mq401-restore.mjs snapshot "$copy" /tmp/restored.json
    node scripts/mq401-restore.mjs snapshot "$RESTORE_SERVER/mq_c5b_plain?sslmode=disable" /tmp/plain.json
    flush
    d1 "$copy" /tmp/d1-restored.json
    node scripts/mq401-restore.mjs snapshot "$copy" /tmp/after-read.json
    node scripts/mq401-restore.mjs compare "$2" "$3" "$4"
    ;;
  counts) # small | large
    . /tmp/c6-profile.sh
    MQ301_DISPOSABLE=yes MQ301_BACKEND_LOG=/run/mq301/backend.log node scripts/mq301-checkout-baseline.mjs >/tmp/results/counts-"$2".json
    node scripts/mq401-perf.mjs summary "$2"
    ;;
  leak-check)
    [ -s /run/c6/markers.txt ] || { echo "no markers were recorded"; exit 1; }
    for log in /tmp/backend.log /run/mq301/backend.log /tmp/migrate.log /tmp/fixture.log /tmp/storefront.log /tmp/forward.log; do
      [ -f "$log" ] && grep -qF -f /run/c6/markers.txt -- "$log" && { echo "a synthetic marker reached $log"; exit 1; }
    done
    grep -rqF -f /run/c6/markers.txt /tmp/results && { echo "a synthetic marker reached the results"; exit 1; }
    echo "leak check: $(wc -l < /run/c6/markers.txt) markers, none in any log or result"
    ;;
  logs)
    for log in /tmp/backend.log /run/mq301/backend.log /tmp/storefront.log /tmp/migrate.log /tmp/fixture.log; do
      [ -f "$log" ] && { echo "== $log (last 40 lines)"; tail -40 "$log"; }
    done
    true
    ;;
  *) echo "unknown step $1"; exit 1 ;;
esac
`

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1 })
}
