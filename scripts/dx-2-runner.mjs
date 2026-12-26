#!/usr/bin/env node
// DX-2: the real backend, production storefront and Chromium inside one disposable container on an internal network with no
// published ports. tmpfs PostgreSQL and fictional test data only. Screenshots go to the handoff folder.
// Derived from scripts/dx-2-runner.mjs (same stack); this one runs the store: catalog, product, cart, checkout, confirmation, support.
//   node scripts/dx-2-runner.mjs                  build the committed HEAD and run the assertions
//   node scripts/dx-2-runner.mjs --before <ref>   build <ref> and only record what a shopper sees there
//   DX2_PHASES=access node scripts/dx-2-runner.mjs   only the named phases: store, checks, access (default all three)
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd, encoding:'utf8', timeout:60_000, maxBuffer:64 * 1024 ** 2, ...options })
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 2).join(' ')} failed: ${String(result.stderr ?? '').trim().slice(-400)}`)
  return Buffer.isBuffer(result.stdout) ? result.stdout : result.stdout?.trim()
}
const git = (...args) => run('git', args)
const docker = (args, options) => run('docker', args, options)
const id = randomBytes(6).toString('hex')
const label = 'merqloom.dx2=' + id
const namespace = 'dx2-' + id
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
const step = (...args) => stream(['exec', worker, 'bash', '/tmp/dx2.sh', ...args])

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

case "$1" in
  build)
    DATABASE_URL="$DATABASE_SERVER/build_only?sslmode=disable" NODE_OPTIONS=--max-old-space-size=3072 pnpm --dir apps/backend build
    NODE_OPTIONS=--max-old-space-size=2048 pnpm --dir apps/storefront build
    DATABASE_URL="$DATABASE_SERVER/postgres?sslmode=disable" node scripts/container/wait-dependencies.cjs
    ;;
  stack) # the plain guest profile of scripts/c6-runner.mjs (profile C): no buyer binding, no sign-in provider
    db=dx2_plain
    sql postgres "create database $db"
    export DATABASE_URL="$DATABASE_SERVER/$db?sslmode=disable"
    pnpm --dir apps/backend exec medusa db:migrate >>/tmp/migrate.log 2>&1 || { tail -20 /tmp/migrate.log; exit 1; }
    launch backend apps/backend/.medusa/server env NODE_ENV=production node ../../node_modules/@medusajs/cli/cli.js start --host 127.0.0.1 --port 19001
    ready http://127.0.0.1:19001/health backend
    node scripts/c6-fixtures.mjs public
    ;;
  restock) # the seed holds 12 trays; the matrix places 15 test orders, so the disposable level is raised once
    sql dx2_plain "update inventory_level set stocked_quantity = 500, raw_stocked_quantity = '{\"value\":\"500\",\"precision\":20}' where stocked_quantity > 0 and deleted_at is null"
    ;;
  storefront)
    halt storefront
    launch storefront apps/storefront env NODE_ENV=production MEDUSA_BACKEND_URL=http://127.0.0.1:19001 MEDUSA_PUBLISHABLE_KEY="$(fact defaultKey)" \
      MERQLOOM_CHECKOUT_MODE=simulation MERQLOOM_TEST_DISPOSABLE=yes APP_BASE_URL=http://127.0.0.1:8000 \
      node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 8000
    ready http://127.0.0.1:8000/store storefront
    ;;
esac
`

async function main() {
  const args = process.argv.slice(2)
  const before = args.length === 2 && args[0] === '--before'
  if (args.length && !before) throw new Error('Usage: node scripts/dx-2-runner.mjs [--before <ref>]')
  if (git('status', '--porcelain')) throw new Error('Commit the proof inputs first. The runner uses only commits.')
  const head = git('rev-parse', 'HEAD')
  const built = before ? git('rev-parse', '--verify', args[1] + '^{commit}') : head
  console.log(`Inputs: build ${built}; browser spec from ${head}${before ? '; BEFORE (observations only)' : ''}`)
  const spec = git('show', 'HEAD:scripts/dx-2-browser.js').split('\n').filter(line => !line.startsWith('//')).join('\n').trim()
  mkdirSync(lock)
  let scratch
  const stop = () => { interrupted = true; child?.kill('SIGTERM') }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    writeFileSync(join(lock, 'owner'), `${namespace} sonnet DX-2 from ${cwd} ${new Date().toISOString()}\n`)
    scratch = mkdtempSync(join(tmpdir(), 'merqloom-dx2-'))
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
      JWT_SECRET:randomBytes(32).toString('hex'),
      COOKIE_SECRET:randomBytes(32).toString('hex'), STORE_CORS:'http://127.0.0.1:8000',
      ADMIN_CORS:'http://127.0.0.1:19001', AUTH_CORS:'http://127.0.0.1:19001',
    }
    const envFile = join(scratch, 'proof.env')
    writeFileSync(envFile, Object.entries(env).map(([key, value]) => `${key}=${value}\n`).join(''), { mode:0o600 })
    docker(['run', ...common, '--name', namespace + '-pg', '--network-alias', 'postgres', '--memory', '768m',
      '--tmpfs', '/var/lib/postgresql/data', '--env-file', envFile, 'postgres:16-alpine'])
    docker(['run', ...common, '--name', namespace + '-redis', '--network-alias', 'redis', '--memory', '128m', 'redis:7-alpine'])
    docker(['run', ...common, '--name', worker, '--memory', '8g',
      '--tmpfs', '/run/c6:mode=0700', '--env-file', envFile, '--entrypoint', 'sleep', image, 'infinity'])
    docker(['cp', '-', worker + ':/workspace'], { input:archive([]), timeout:120_000 })
    writeFileSync(join(scratch, 'dx2.sh'), workerScript)
    for (const name of ['dx2.sh']) docker(['cp', join(scratch, name), worker + ':/tmp/' + name])

    await step('build')
    await step('stack')
    await step('restock')
    const cli = (...rest) => stream(['exec', '-w', '/work', worker, 'playwright-cli', ...rest], { timeout:900_000 })
    const phase = async name => {
      writeFileSync(join(scratch, 'phase.js'),
        `async page => {\n  globalThis.DX2 = ${JSON.stringify({ phase:name, before })}\n  return await (${spec})(page)\n}\n`)
      docker(['cp', join(scratch, 'phase.js'), worker + ':/work/phase.js'])
      console.log(`\n== browser: ${name}`)
      const output = await cli('run-code', '--filename=phase.js')
      if (!output.includes('### Result') || output.includes('### Error')) throw new Error(`browser phase ${name} failed`)
    }
    await step('storefront')
    await cli('open', 'http://127.0.0.1:8000/store')
    // DX2_PHASES=access runs only the named phases (a before run of one phase is enough to photograph the old pages).
    for (const name of (process.env.DX2_PHASES || 'store,checks,access,help,faq').split(',')) await phase(name)
    console.log(before ? '\nBEFORE observations recorded.' : '\nPASS DX-2 browser journeys.')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  } finally {
    if (scratch) {
      const shots = join(handoffs, `dx-2-shots-${before ? 'before' : 'after'}-${id}`)
      mkdirSync(shots)
      const copied = spawnSync('docker', ['cp', worker + ':/work/out/.', shots], { encoding:'utf8', timeout:120_000 })
      console.log(copied.status === 0 ? `Screenshots copied to ${shots}` : 'No screenshots to copy')
      rmSync(scratch, { recursive:true, force:true })
    }
    try { cleanup(); console.log('Disposable containers, network and images removed; cleanup verified.') }
    catch (error) { console.error(error.message); process.exitCode = 1 }
    rmSync(lock, { recursive:true, force:true })
  }
}
await main()
