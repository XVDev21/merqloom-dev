#!/usr/bin/env node
// DX-A: the real backend, production storefront and Chromium inside one disposable container on an internal network with no
// published ports. tmpfs PostgreSQL, synthetic buyer issuer and synthetic accounts only. Screenshots go to the handoff folder.
//   node scripts/dx-a-runner.mjs                  build the committed HEAD and run the assertions
//   node scripts/dx-a-runner.mjs --before <ref>   build <ref> and only record what a shopper and a merchant see there
//   node scripts/dx-a-runner.mjs --orders         DX-O: the order history at HEAD, its access rules and its journeys
//   node scripts/dx-a-runner.mjs --supplier       DX-P: supplier applications at HEAD, off and on, with the migration checks
//   node scripts/dx-a-runner.mjs --auth01 [--before <ref>]  AUTH-01: the store reached at its loopback alias (record only with --before)
//   node scripts/dx-a-runner.mjs --profile       ACCOUNT-1 (opt-in): the profile DB cases, then the enabled and disabled browser phases
//   node scripts/dx-a-runner.mjs --supplier-redirect  Milestone A (opt-in): the supplier entry's redirects on the MQ-203a topology
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildCommand, checkPhaseResult, resultOf } from './account-profile-db-runner.mjs'
import { sample, report } from './host-memory.mjs'
import { failureExcerpt, guestMemoryOk, hostMemoryOk, redactSecrets, excerptLimit, supplierInputsOk, supplierVerdict } from './supplier-redirect-guards.mjs'
import { redirectSeedSource, redirectStepSource } from './supplier-redirect-fixture.mjs'

const cwd = fileURLToPath(new URL('../', import.meta.url))
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd, encoding:'utf8', timeout:60_000, maxBuffer:64 * 1024 ** 2, ...options })
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 2).join(' ')} failed: ${String(result.stderr ?? '').trim().slice(-400)}`)
  return Buffer.isBuffer(result.stdout) ? result.stdout : result.stdout?.trim()
}
const git = (...args) => run('git', args)
const docker = (args, options) => run('docker', args, options)
const id = randomBytes(6).toString('hex')
const label = 'merqloom.dxa=' + id
const namespace = 'dxa-' + id
const worker = namespace + '-worker'
const handoffs = join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'merqloom-handoffs')
const lock = join(handoffs, 'c5-heavy.lock') // shared by every heavy proof run

let child
let interrupted = false
function stream(args, { timeout = 1_800_000, input } = {}) {
  return new Promise((resolve, reject) => {
    child = spawn('docker', args, { cwd, stdio:[input ? 'pipe' : 'ignore', 'pipe', 'pipe'] })
    let output = ''
    for (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) from.on('data', chunk => { output += chunk; to.write(chunk) })
    if (input) child.stdin.end(input)
    const timer = setTimeout(() => child.kill('SIGTERM'), timeout)
    child.once('error', reject)
    child.once('close', code => {
      clearTimeout(timer)
      child = undefined
      if (code === 0 && !interrupted) resolve(output)
      else reject(new Error(`${args.slice(-3).join(' ')} failed`))
    })
  })
}
// B1-Q2: extra docker exec env for the stack step only (set by the profile run, see below). Empty for every other mode.
let stepEnv = []
const step = (...args) => stream(['exec', ...stepEnv, worker, 'bash', '/tmp/dxa.sh', ...args])

function cleanup() {
  const listed = kind => {
    const result = spawnSync('docker', [kind, 'ls', ...(kind === 'container' ? ['-a'] : []), '-q', '--filter', 'label=' + label], { encoding:'utf8' })
    if (result.status !== 0) throw new Error(`docker ${kind} ls failed during cleanup`)
    return result.stdout.trim()
  }
  for (const [kind, remove] of [['container', ['rm', '-f']], ['network', ['network', 'rm']], ['image', ['image', 'rm', '-f']]]) {
    const list = listed(kind)
    if (list) spawnSync('docker', [...remove, ...list.split('\n')], { stdio:'ignore' })
  }
  if (['container', 'network', 'image'].some(kind => listed(kind))) throw new Error('Disposable resources remain for ' + label)
}

const workerScript = String.raw`
set -euo pipefail
cd /workspace
halt() {
  [ -s /tmp/"$1".pid ] || return 0
  local group; group=$(cat /tmp/"$1".pid)
  kill -TERM -- -"$group" 2>/dev/null || true
  for _ in $(seq 100); do kill -0 -- -"$group" 2>/dev/null || break; sleep 0.1; done
  kill -KILL -- -"$group" 2>/dev/null || true
  rm -f /tmp/"$1".pid
}
launch() {
  local name=$1 dir=$2; shift 2
  (cd "$dir" && setsid bash -c 'echo $$ > /tmp/'"$name"'.pid; exec "$@"' _ "$@" >>/tmp/"$name".log 2>&1 &)
}
ready() {
  URL=$1 node --input-type=module -e '
    for (let i = 0; i < 240; i++) {
      if (await fetch(process.env.URL, { redirect:"manual" }).then(r => r.status < 500, () => false)) process.exit(0)
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
    process.exit(1)
  ' || { echo "$2 did not become ready"; tail -30 /tmp/"$2".log; exit 1; }
}
sql() {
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
fact() { node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync("/tmp/c6-fixture.json","utf8"))[process.argv[1]] ?? ""))' "$1"; }
sfact() { node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync("/tmp/supplier-redirect-fixture.json","utf8"))[process.argv[1]] ?? ""))' "$1"; }

case "$1" in
  build)
    DATABASE_URL="$DATABASE_SERVER/build_only?sslmode=disable" NODE_OPTIONS=--max-old-space-size=3072 pnpm --dir apps/backend build
    NODE_OPTIONS=--max-old-space-size=2048 pnpm --dir apps/storefront build
    DATABASE_URL="$DATABASE_SERVER/postgres?sslmode=disable" node scripts/container/wait-dependencies.cjs
    ;;
  stack)
    launch issuer /workspace node scripts/c1-buyer-ownership.test.mjs issuer /tmp/issuer.key /tmp/issuer.pem
    NODE_EXTRA_CA_CERTS=/tmp/issuer.pem ready https://buyer.example.test/.well-known/openid-configuration issuer
    db=c1_buyer_binding_fresh
    sql postgres "create database $db"
    sql $db "alter database $db set merqloom.c1_buyer_binding = 'enabled'"
    export DATABASE_URL="$DATABASE_SERVER/$db?sslmode=disable"
    # The binding module and its tables exist only when these are set, so they are set before the migration.
    export MERQLOOM_C1_BINDING_DATABASE_URL="$DATABASE_URL" MERQLOOM_C1_BINDING_PROOF=yes MERQLOOM_C1_CART_TRANSFER_PROOF=yes
    export MERQLOOM_C1_BINDING_ISSUER=https://buyer.example.test/ MERQLOOM_C1_BINDING_SECRET="$C6_BINDING_SECRET"
    pnpm --dir apps/backend exec medusa db:migrate >>/tmp/migrate.log 2>&1 || { tail -20 /tmp/migrate.log; exit 1; }
    export MERQLOOM_C1_BINDING_STORE=$(sql $db "select id from store")
    export MERQLOOM_C1_BINDING_CHANNEL=$(sql $db "select default_sales_channel_id from store")
    launch backend apps/backend/.medusa/server env NODE_ENV=production node ../../node_modules/@medusajs/cli/cli.js start --host 127.0.0.1 --port 19001
    ready http://127.0.0.1:19001/health backend
    node scripts/c6-fixtures.mjs public
    export -p >/tmp/dxa-env.sh
    ;;
  seed) # DX-O: orders for the browser's signed-in buyer, and one for somebody else
    . /tmp/dxa-env.sh
    node scripts/dx-o-orders.api.test.mjs seed "$2" "$3"
    ;;
  api) # DX-O: who may read which order, against the real backend and database
    . /tmp/dxa-env.sh
    node --test --test-reporter=spec scripts/dx-o-orders.api.test.mjs
    ;;
  assign) # the operator gives the first applicant this deployment's shop
    . /tmp/dxa-env.sh
    node --input-type=module -e '
      import { execFileSync } from "node:child_process"
      import { randomBytes } from "node:crypto"
      import { backend, connect } from "./scripts/c6-fixtures.mjs"
      import { createOperator } from "./scripts/native-admin-test-helper.mjs"
      const db = await connect()
      try {
        const email = "dxa-operator@example.test"
        await createOperator(db, backend, email, randomBytes(24).toString("hex"))
        const one = async (text, values) => (await db.query(text, values)).rows[0].id
        execFileSync("pnpm", ["--dir","apps/backend","exec","medusa","exec","./src/scripts/merchant-activation.ts"], { stdio:"inherit", env:{ ...process.env,
          MERQLOOM_ACTIVATION_ACTION:"assign",
          MERQLOOM_ACTIVATION_APPLICANT_ID:await one("select id from merchant_applicant order by created_at limit 1"),
          MERQLOOM_ACTIVATION_STORE_ID:await one("select id from store"),
          MERQLOOM_ACTIVATION_OWNER_ID:await one("select id from \"user\" where email=$1", [email]) } })
      } finally { await db.end() }
    '
    ;;
  supplier-db) # DX-P: every other database is refused; the table arrives on an existing install and on a fresh one
    db=mq_dxp
    table() { sql $db "select coalesce(to_regclass('public.supplier_application')::text, '')"; }
    mark() { sql $db "alter database $db set merqloom.dxp_supplier = 'enabled'"; }
    migrate() { # on | off, database
      local flag=; [ "$1" = on ] && flag=yes
      MERQLOOM_SUPPLIER_APPLICATION_PROOF=$flag DATABASE_URL="$DATABASE_SERVER/$2?sslmode=disable" pnpm --dir apps/backend exec medusa db:migrate >/tmp/migrate.log 2>&1
    }
    expect() { tail -20 /tmp/migrate.log; echo "$1"; exit 1; }
    sql postgres "create database dxp_other"
    ! migrate on dxp_other || expect "another database name was migrated"
    grep -q 'requires the disposable mq_dxp database' /tmp/migrate.log || expect "another database name failed for another reason"
    sql postgres "create database $db"
    migrate off $db || expect "the base migration failed"
    [ -z "$(table)" ] || expect "the table exists without the flag"
    ! migrate on $db || expect "an unmarked database was migrated"
    [ -z "$(table)" ] || expect "the refused migration left a table"
    # The safe logger hides the SQL error. The marker is the only change before the same command succeeds, and
    # scripts/dx-p-supplier.db.test.mjs checks the refusal's own message.
    mark
    migrate on $db || expect "the upgrade migration failed"
    [ "$(table)" = supplier_application ] || expect "the upgrade created no table"
    echo "PASS upgrade: absent without the flag, refused unmarked, created once marked"
    sql postgres "drop database $db with (force)"
    sql postgres "create database $db"
    mark
    migrate on $db || expect "the fresh migration failed"
    [ "$(table)" = supplier_application ] || expect "the fresh migration created no table"
    echo "PASS fresh"
    export DATABASE_URL="$DATABASE_SERVER/$db?sslmode=disable"
    launch backend apps/backend/.medusa/server env NODE_ENV=production node ../../node_modules/@medusajs/cli/cli.js start --host 127.0.0.1 --port 19001
    ready http://127.0.0.1:19001/health backend
    node scripts/c6-fixtures.mjs public
    export -p >/tmp/dxa-env.sh
    ;;
  supplier-backend-on)
    . /tmp/dxa-env.sh
    halt backend
    launch backend apps/backend/.medusa/server env NODE_ENV=production MERQLOOM_SUPPLIER_APPLICATION_PROOF=yes node ../../node_modules/@medusajs/cli/cli.js start --host 127.0.0.1 --port 19001
    ready http://127.0.0.1:19001/health backend
    ;;
  profile-off) # ACCOUNT-1 disabled phase: the storefront without the buyer-ownership settings (no cart-transfer proof, no binding secret or issuer)
    halt storefront
    launch storefront apps/storefront env NODE_ENV=production MEDUSA_BACKEND_URL=http://127.0.0.1:19001 MEDUSA_PUBLISHABLE_KEY="$(fact defaultKey)" \
      MERQLOOM_CHECKOUT_MODE=simulation MERQLOOM_TEST_DISPOSABLE=yes NODE_EXTRA_CA_CERTS=/tmp/issuer.pem APP_BASE_URL=http://127.0.0.1:8000 \
      AUTH0_DOMAIN=buyer.example.test AUTH0_CLIENT_ID=synthetic-client \
      node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 8000
    ready http://127.0.0.1:8000/store storefront
    ;;
  supplier-api) # off | on | after
    . /tmp/dxa-env.sh
    DXP_STATE=$2 node --test --test-reporter=spec --test-concurrency=1 scripts/dx-p-supplier.api.test.mjs
    ;;
  supplier-redirect-stack) # SUPPLIER-REDIRECT: the MQ-203a routing topology, the supplier seed and one synthetic supplier buyer, on mq203a_proof only
    launch issuer /workspace node scripts/c1-buyer-ownership.test.mjs issuer /tmp/issuer.key /tmp/issuer.pem
    NODE_EXTRA_CA_CERTS=/tmp/issuer.pem ready https://buyer.example.test/.well-known/openid-configuration issuer
    db=mq203a_proof
    sql postgres "drop database if exists $db with (force)"
    sql postgres "create database $db"
    export DATABASE_URL="$DATABASE_SERVER/$db?sslmode=disable" MQ203A_PROOF_DATABASE_URL="$DATABASE_SERVER/$db?sslmode=disable"
    export MQ203A_PROOF_ORIGIN=http://127.0.0.1:19001 MERQLOOM_MQ203A_DISPOSABLE=yes MERQLOOM_SUPPLIER_ROUTING_PROOF=true
    # Freshness is a day: the import made in this run must still count as fresh when the browser looks at it.
    export SUPPLIER_FRESHNESS_MS=86400000
    # Every step is named before it runs. A fixture step reports its own error through the wrapper's result line (never the safe logger).
    echo '== step: migrate'
    pnpm --dir apps/backend exec medusa db:migrate >/tmp/migrate.log 2>&1 || { echo '== step failed: migrate (its messages are safe-logged; see the codes above)'; tail -20 /tmp/migrate.log; exit 1; }
    run_exec() { local script=$1; shift; echo "== step: $*"; rm -f /tmp/fixture.log
      if env "$@" pnpm --dir apps/backend exec medusa exec "./src/scripts/$script" >/tmp/fixture.log 2>&1; then grep -a REDIRECT_STEP_RESULT /tmp/fixture.log || true
      else grep -a REDIRECT_STEP_RESULT /tmp/fixture.log || echo '== no result line: the step failed before the wrapper reported'; echo "== step failed: $*"; exit 1; fi; }
    run_exec redirect-step.ts REDIRECT_STEP=fixture MQ203A_FIXTURE_ACTION=init-operation
    run_exec redirect-step.ts REDIRECT_STEP=fixture MQ203A_FIXTURE_ACTION=link
    run_exec redirect-step.ts REDIRECT_STEP=fixture MQ203A_FIXTURE_ACTION=import MQ203A_IMPORT_KEY=routing-redirect MQ203A_IMPORT_QUANTITY=1000
    run_exec redirect-step.ts REDIRECT_STEP=seed REDIRECT_SEED=yes
    launch backend apps/backend/.medusa/server env NODE_ENV=production node ../../node_modules/@medusajs/cli/cli.js start --host 127.0.0.1 --port 19001
    ready http://127.0.0.1:19001/health backend
    node scripts/c6-fixtures.mjs public
    node scripts/supplier-redirect-fixture.mjs buyer
    export -p >/tmp/dxa-env.sh
    ;;
  supplier-redirect-storefront) # SUPPLIER-REDIRECT: the storefront with supplier buyer proof on; shoppers keep the default key, the supplier entry gets the supplier key
    halt storefront
    launch storefront apps/storefront env NODE_ENV=production MEDUSA_BACKEND_URL=http://127.0.0.1:19001 MEDUSA_PUBLISHABLE_KEY="$(fact defaultKey)" \
      MERQLOOM_CHECKOUT_MODE=simulation MERQLOOM_TEST_DISPOSABLE=yes NODE_EXTRA_CA_CERTS=/tmp/issuer.pem APP_BASE_URL=http://127.0.0.1:8000 \
      AUTH0_DOMAIN=buyer.example.test AUTH0_CLIENT_ID=synthetic-client \
      MERQLOOM_MQ203A_DISPOSABLE=yes MERQLOOM_SUPPLIER_BUYER_PROOF=true MERQLOOM_SUPPLIER_BUYER_KEY="$(sfact publishableKey)" \
      MERQLOOM_BOOTSTRAP_PROFILE=commercial MERQLOOM_C6_JOURNEY_PROOF=yes MERQLOOM_TEST_DISPOSABLE=yes \
      node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 8000
    ready http://127.0.0.1:8000/store storefront
    ;;
  storefront) # shop | merchant | supplier | reversed: the merchant flags switch the commercial profile, whose currency the demo catalog does not have
    halt storefront
    export MERQLOOM_C1_BINDING_STORE=$(fact storeId) MERQLOOM_C1_BINDING_CHANNEL=$(fact channelId)
    if [ "$2" = merchant ]; then export MERQLOOM_BOOTSTRAP_PROFILE=commercial MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_C2_PUBLICATION_PROOF=yes MERQLOOM_C3_QUOTE_PROOF=yes; fi
    if [ "$2" = supplier ]; then export MERQLOOM_SUPPLIER_APPLICATION_PROOF=yes; fi
    # AUTH-01: "reversed" names localhost as the configured address while the server still listens on 127.0.0.1.
    base=http://127.0.0.1:8000; if [ "$2" = reversed ]; then base=http://localhost:8000; fi
    launch storefront apps/storefront env NODE_ENV=production MEDUSA_BACKEND_URL=http://127.0.0.1:19001 MEDUSA_PUBLISHABLE_KEY="$(fact defaultKey)" \
      MERQLOOM_CHECKOUT_MODE=simulation MERQLOOM_TEST_DISPOSABLE=yes NODE_EXTRA_CA_CERTS=/tmp/issuer.pem APP_BASE_URL=$base \
      AUTH0_DOMAIN=buyer.example.test AUTH0_CLIENT_ID=synthetic-client MERQLOOM_C1_CART_TRANSFER_PROOF=yes \
      MERQLOOM_C1_BINDING_SECRET="$C6_BINDING_SECRET" MERQLOOM_C1_BINDING_ISSUER=https://buyer.example.test/ \
      node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 8000
    ready http://127.0.0.1:8000/store storefront
    ;;
esac
`

async function main() {
  const args = process.argv.slice(2)
  const auth01 = args[0] === '--auth01' && (args.length === 1 || (args.length === 3 && args[1] === '--before'))
  const before = (args.length === 2 && args[0] === '--before') || (auth01 && args.length === 3)
  const orders = args.length === 1 && args[0] === '--orders'
  const supplier = args.length === 1 && args[0] === '--supplier'
  const profile = args.length === 1 && args[0] === '--profile'
  const prices = args.length === 1 && args[0] === '--prices'
  const redirect = args.length === 1 && args[0] === '--supplier-redirect'
  if (args.length && !before && !orders && !supplier && !auth01 && !profile && !prices && !redirect) {
    throw new Error('Usage: node scripts/dx-a-runner.mjs [--before <ref> | --orders | --supplier | --auth01 [--before <ref>] | --profile | --prices | --supplier-redirect]')
  }
  if (git('status', '--porcelain')) throw new Error('Commit the proof inputs first. The runner uses only commits.')
  const head = git('rev-parse', 'HEAD')
  const built = before ? git('rev-parse', '--verify', args.at(-1) + '^{commit}') : head
  console.log(`Inputs: build ${built}; browser spec from ${head}${before ? '; BEFORE (observations only)' : ''}`)
  const spec = git('show', `HEAD:scripts/${redirect ? 'supplier-redirect' : supplier ? 'dx-p' : 'dx-a'}-browser.js`).split('\n').filter(line => !line.startsWith('//')).join('\n').trim()
  // Milestone A: the profile run reports host memory and swap-out around itself (host-memory.mjs).
  const memoryBefore = profile || prices || redirect ? sample() : null
  // SUPPLIER-REDIRECT: refuse before anything is started when the host is short of memory (2 GiB free).
  if (redirect && !hostMemoryOk(memoryBefore.availableKiB)) throw new Error('supplier-redirect needs at least 2 GiB free on the host; nothing was started')
  mkdirSync(lock)
  let scratch
  const stop = () => { interrupted = true; child?.kill('SIGTERM') }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    writeFileSync(join(lock, 'owner'), `${namespace} co-engineer DX-${supplier ? 'P' : 'A'} from ${cwd} ${new Date().toISOString()}\n`)
    scratch = mkdtempSync(join(tmpdir(), 'merqloom-dxa-'))
    const archive = paths => run('git', ['archive', built, '--', ...paths], { encoding:'buffer', timeout:120_000 })
    const manifests = ['Dockerfile', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'apps/backend/package.json', 'apps/storefront/package.json']
    const dependencies = namespace + ':dependencies'
    docker(['build', '--target', 'dependencies', '--label', label, '-t', dependencies, '-'],
      { input:archive(manifests), timeout:900_000, stdio:['pipe', 'inherit', 'inherit'] })
    // Network is used only while building this image.
    const image = namespace + ':browser'
    docker(['build', '--label', label, '-t', image, '-'], { timeout:900_000, stdio:['pipe', 'inherit', 'inherit'], input:[
      `FROM ${dependencies}`,
      'RUN apt-get -o Acquire::Retries=8 update && apt-get -o Acquire::Retries=8 install -y --no-install-recommends chromium fonts-dejavu-core && rm -rf /var/lib/apt/lists/*',
      'RUN npm install --global @playwright/cli@0.1.24',
      `RUN mkdir -p /work/.playwright /work/out && printf '%s' '{"browser":{"browserName":"chromium","launchOptions":{"executablePath":"/usr/bin/chromium"}}}' > /work/.playwright/cli.config.json`,
    ].join('\n') })
    const network = namespace + '-net'
    docker(['network', 'create', '--internal', '--label', label, network])
    const common = ['--detach', '--network', network, '--label', label]
    const password = randomBytes(24).toString('hex')
    const env = {
      POSTGRES_PASSWORD:password, DATABASE_SERVER:`postgres://postgres:${password}@postgres:5432`,
      REDIS_URL:'redis://redis:6379', MERQLOOM_REDIS_URL:'redis://redis:6379', MEDUSA_DISABLE_TELEMETRY:'true',
      NEXT_TELEMETRY_DISABLED:'1', MERQLOOM_LOOPBACK_HTTP:'true', MERQLOOM_CHECKOUT_SECRET:randomBytes(32).toString('hex'),
      C6_BINDING_SECRET:randomBytes(32).toString('hex'), AUTH0_CLIENT_SECRET:randomBytes(32).toString('hex'),
      AUTH0_SECRET:randomBytes(32).toString('hex'), JWT_SECRET:randomBytes(32).toString('hex'),
      COOKIE_SECRET:randomBytes(32).toString('hex'), STORE_CORS:'http://127.0.0.1:8000',
      ADMIN_CORS:'http://127.0.0.1:19001', AUTH_CORS:'http://127.0.0.1:19001',
    }
    const envFile = join(scratch, 'proof.env')
    writeFileSync(envFile, Object.entries(env).map(([key, value]) => `${key}=${value}\n`).join(''), { mode:0o600 })
    docker(['run', ...common, '--name', namespace + '-pg', '--network-alias', 'postgres', '--memory', '768m',
      '--tmpfs', '/var/lib/postgresql/data', '--env-file', envFile, 'postgres:16-alpine'])
    docker(['run', ...common, '--name', namespace + '-redis', '--network-alias', 'redis', '--memory', '128m', 'redis:7-alpine'])
    // The synthetic issuer listens inside the worker, so its name resolves to loopback there.
    docker(['run', ...common, '--name', worker, '--memory', '8g', '--add-host', 'buyer.example.test:127.0.0.1',
      '--tmpfs', '/run/c6:mode=0700', '--env-file', envFile, '--entrypoint', 'sleep', image, 'infinity'])
    docker(['cp', '-', worker + ':/workspace'], { input:archive([]), timeout:120_000 })
    run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-keyout', join(scratch, 'issuer.key'),
      '-out', join(scratch, 'issuer.pem'), '-subj', '/CN=buyer.example.test', '-addext', 'subjectAltName=DNS:buyer.example.test'])
    writeFileSync(join(scratch, 'dxa.sh'), workerScript)
    for (const name of ['issuer.key', 'issuer.pem', 'dxa.sh']) docker(['cp', join(scratch, name), worker + ':/tmp/' + name])

    await step('build')
    // B1-Q2: the address book and saved items proofs reach the disposable backend only, and only in the profile run.
    stepEnv = profile ? ['-e', 'MERQLOOM_ADDRESS_BOOK_PROOF=yes', '-e', 'MERQLOOM_SAVED_ITEMS_PROOF=yes'] : []
    if (redirect) {
      // The redirect seed and the step wrapper are copied in after the build, so the build never compiles them.
      for (const [name, source] of [['redirect-seed.ts', redirectSeedSource], ['redirect-step.ts', redirectStepSource]]) {
        writeFileSync(join(scratch, name), source)
        docker(['cp', join(scratch, name), worker + ':/workspace/apps/backend/src/scripts/' + name])
      }
      // The guest is the disposable worker: its own MemAvailable must hold 5 GiB before the stack starts.
      const guest = spawnSync('docker', ['exec', worker, 'cat', '/proc/meminfo'], { encoding:'utf8', timeout:60_000 })
      if (guest.status !== 0 || !guestMemoryOk(guest.stdout)) throw new Error('supplier-redirect needs at least 5 GiB in the guest; nothing was started')
    }
    await step(supplier ? 'supplier-db' : redirect ? 'supplier-redirect-stack' : 'stack')
    const cli = (...rest) => stream(['exec', '-w', '/work', worker, 'playwright-cli', ...rest], { timeout:900_000 })
    const phase = async (name, more = {}) => {
      writeFileSync(join(scratch, 'phase.js'),
        `async page => {\n  globalThis.DXA = ${JSON.stringify({ phase:name, before, ...more })}\n  return await (${spec})(page)\n}\n`)
      docker(['cp', join(scratch, 'phase.js'), worker + ':/work/phase.js'])
      console.log(`\n== browser: ${name}`)
      const output = await cli('run-code', '--filename=phase.js')
      if (!output.includes('### Result') || output.includes('### Error')) throw new Error(`browser phase ${name} failed`)
    }
    await step(...(redirect ? ['supplier-redirect-storefront'] : ['storefront', 'shop']))
    await cli('open', 'http://127.0.0.1:8000/store')
    if (profile) { // ACCOUNT-1 opt-in: the DB cases, then the enabled and disabled browser phases, all inside this run's one lock
      // The DB step runs on this run's own worker through the shared guard (account-profile-db-runner.mjs), never an arbitrary worker.
      await stream(buildCommand({ worker }).argv, { timeout:900_000 })
      const profileSpec = git('show', 'HEAD:scripts/profile-browser.js').split('\n').filter(line => !line.startsWith('//')).join('\n').trim()
      const profilePhase = async (name, more) => {
        writeFileSync(join(scratch, 'phase.js'),
          `async page => {\n  globalThis.DXL = ${JSON.stringify({ phase:name, side:'after', before:false, store:'http://127.0.0.1:8000', out:'/work/out', ...more })}\n  return await (${profileSpec})(page)\n}\n`)
        docker(['cp', join(scratch, 'phase.js'), worker + ':/work/phase.js'])
        console.log(`\n== browser: ${name}`)
        checkPhaseResult(resultOf(await cli('run-code', '--filename=phase.js')), name)
      }
      await profilePhase('enabled', { profileOff:false, readFailure:false })
      await step('profile-off')
      await profilePhase('disabled', { profileOff:true, readFailure:false })
      console.log('\nPASS ACCOUNT-1 profile: database cases, enabled and disabled browser phases.')
    } else if (prices) { // B2-Q opt-in: the cart-prices steps in the agreed order, each journey reported on its own, one lock
      // Steps run in the worker through the CLI entry (cart-prices-step.mjs), which prints one JSON line. The browser steps run in
      // the spec (cart-prices-browser.js) at HEAD, and the verdict is runPlan's: a failed database step skips what depends on it.
      const { runPlan } = await import('./cart-prices-runner.mjs')
      const lastJson = output => JSON.parse(output.split('\n').filter(line => line.startsWith('{')).at(-1))
      // A failing step exits non-zero, which stream() reports as a rejection; that becomes a failed step here, not a thrown run.
      const dbStep = async name => {
        let output
        try { output = await stream(['exec', '-w', '/workspace', worker, 'bash', '-c', `. /tmp/dxa-env.sh && node scripts/cart-prices-step.mjs ${name}`], { timeout:900_000 }) }
        catch { return { ok:false, error:`step ${name} exited non-zero` } }
        try { return lastJson(output) } catch { return { ok:false, error:`step ${name} printed no result` } }
      }
      const readState = async () => { try { return JSON.parse(await stream(['exec', worker, 'cat', '/tmp/cart-prices-state.json'], { timeout:60_000 })) } catch { return {} } }
      const specText = git('show', 'HEAD:scripts/cart-prices-browser.js').split('\n').filter(line => !line.startsWith('//')).join('\n').trim()
      const pricesPhase = async (name, more = {}) => {
        writeFileSync(join(scratch, 'phase.js'),
          `async page => {\n  globalThis.DXL = ${JSON.stringify({ phase:name, side:'after', before:false, store:'http://127.0.0.1:8000', out:'/work/out', ...more })}\n  return await (${specText})(page)\n}\n`)
        docker(['cp', join(scratch, 'phase.js'), worker + ':/work/phase.js'])
        console.log(`\n== browser: ${name}`)
        return resultOf(await cli('run-code', '--filename=phase.js'))
      }
      const journeysOf = result => Object.fromEntries(Object.entries(result.seen?.journeys ?? {}))
      const verdict = await runPlan({ memory: () => sample(), cleanup: async () => dbStep('cleanup'), steps: {
        'db-0': async () => dbStep('db-0'),
        'browser-1': async () => { const state = await readState(); const result = await pricesPhase('browser-1', { handle:state.handle, variantId:state.variantId }); return { ok: result.findings.length === 0, journeys: journeysOf(result) } },
        'db-1': async () => dbStep('db-1'),
        'browser-2a': async () => { const state = await readState(); const buyer = { from:state.from, to:state.to }; const result = await pricesPhase('browser-2a', { handle:state.handle, title:state.title, currency:state.currency, buyer }); return { ok: result.findings.length === 0, journeys: journeysOf(result) } },
        'db-1b': async () => dbStep('db-1b'),
        'browser-2b': async () => { const state = await readState(); const result = await pricesPhase('browser-2b', { handle:state.handle, currency:state.currency, buyer:{ from:state.from, to:state.to } }); return { ok: result.findings.length === 0, journeys: journeysOf(result) } },
        'db-2': async () => dbStep('db-2'),
        'tax-1': async () => dbStep('tax-1'),
        'tax-2': async () => dbStep('tax-2'),
      } })
      for (const step of verdict.steps) console.log(`step ${step.step}: ${step.status}${step.error ? ` (${step.error})` : ''}`)
      for (const [name, value] of Object.entries(verdict.journeys)) console.log(`journey ${name}: ${value.ok ? 'ok' : 'FAILED ' + value.findings.join('; ')}`)
      if (!verdict.ok) throw new Error('cart-prices phase did not pass; see the steps and journeys above')
      console.log('\nPASS B2-Q cart prices: database read-backs, browser journeys A, B, C and D, tax passes, verified cleanup.')
    } else if (supplier) {
      await step('supplier-api', 'off')
      await phase('off')
      await step('supplier-backend-on')
      await step('storefront', 'supplier')
      await step('supplier-api', 'on')
      await phase('on')
      await step('supplier-api', 'after')
      console.log('\nPASS DX-P supplier applications: migration, gate, route, operator command and browser journeys.')
    } else if (redirect) { // SUPPLIER-REDIRECT (Milestone A) opt-in: the supplier entry's redirects, one browser phase, one lock
      // The state file holds the synthetic password, so it is read and checked here and never echoed or logged.
      const state = JSON.parse(spawnSync('docker', ['exec', worker, 'cat', '/tmp/supplier-redirect-fixture.json'], { encoding:'utf8' }).stdout)
      if (!supplierInputsOk(state)) throw new Error('supplier-redirect state file is missing its buyer or product page')
      const secrets = [state.supplierBuyer.password]
      writeFileSync(join(scratch, 'phase.js'),
        `async page => {\n  globalThis.DXL = ${JSON.stringify({ phase:'supplier', side:'after', before:false, store:'http://127.0.0.1:8000', out:'/work/out', supplierBuyer:state.supplierBuyer, supplierPdp:state.productPage })}\n  return await (${spec})(page)\n}\n`)
      docker(['cp', join(scratch, 'phase.js'), worker + ':/work/phase.js'])
      console.log('\n== browser: supplier redirects')
      // Captured, not streamed: the phase file carries the synthetic password, and the run-code output must not echo it.
      const ran = spawnSync('docker', ['exec', '-w', '/work', worker, 'playwright-cli', 'run-code', '--filename=phase.js'],
        { encoding:'utf8', timeout:900_000, maxBuffer:64 * 1024 ** 2 })
      const output = ran.stdout ?? ''
      let value
      try { value = resultOf(output) } catch (error) {
        // The browser's own failure text, with the synthetic password and its URL-encoded form redacted, capped at excerptLimit.
        console.log(`browser output, redacted and capped at ${excerptLimit} characters:\n${failureExcerpt(output, secrets)}`)
        if (ran.stderr) console.log(`browser stderr, redacted and capped:\n${redactSecrets(ran.stderr, secrets).slice(0, excerptLimit)}`)
        throw error
      }
      const verdict = supplierVerdict(value)
      console.log(`journeys seen: ${JSON.stringify(value.seen ?? {})}`)
      if (!verdict.ok) throw new Error(`supplier redirects did not pass: ${verdict.reason}`)
      console.log('\nPASS Milestone A supplier redirects: guest entry, sign-in, supplier add to /store/cart, shopper login without the hosted sign-in.')
    } else if (auth01) {
      await phase('auth01')
      if (!before) {
        await step('storefront', 'reversed')
        await phase('auth01-reversed')
      }
      console.log(before ? '\nBEFORE observations recorded (AUTH-01).' : '\nPASS AUTH-01 loopback alias: fresh entry, sign-in, existing cart and pages unchanged.')
    } else if (orders) {
      await phase('orders-empty')
      const seeded = JSON.parse(/^SEEDED (.*)$/m.exec(await step('seed', 'dxa-history@example.test', '11'))[1])
      await step('api')
      await phase('orders', { seeded })
      console.log('\nPASS DX-O order history: access rules and browser journeys.')
    } else {
      await phase('shopper')
      await phase('matrix')
      await step('storefront', 'merchant')
      await phase('merchant')
      await step('assign')
      // The assigned workspace is read on the plain stack: the setup proofs need a backend this run does not start.
      await step('storefront', 'shop')
      await phase('assigned')
      console.log(before ? '\nBEFORE observations recorded.' : '\nPASS DX-A browser journeys.')
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  } finally {
    if (scratch) {
      const shots = join(handoffs, supplier ? `dx-p-shots-${id}` : auth01 ? `auth-01-shots-${before ? 'before' : 'after'}-${id}` : profile ? `profile-shots-${id}` : orders ? `dx-o-shots-${id}` : `dx-a-shots-${before ? 'before' : 'after'}-${id}`)
      mkdirSync(shots)
      const copied = spawnSync('docker', ['cp', worker + ':/work/out/.', shots], { encoding:'utf8', timeout:120_000 })
      console.log(copied.status === 0 ? `Screenshots copied to ${shots}` : 'No screenshots to copy')
      rmSync(scratch, { recursive:true, force:true })
    }
    try { cleanup(); console.log('Disposable containers, network and images removed; cleanup verified.') }
    catch (error) { console.error(error.message); process.exitCode = 1 }
    if (memoryBefore) console.log(report(memoryBefore, sample()))
    rmSync(lock, { recursive:true, force:true })
  }
}
await main()
