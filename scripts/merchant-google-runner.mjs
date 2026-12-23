#!/usr/bin/env node
// MG v1 guarded runner (docs/handoffs/MERCHANT-GOOGLE.md; START 20261223T0654Z-MG-START.md).
// Real Medusa production backend, PostgreSQL and Redis on one disposable internal network with no published ports.
//   node scripts/merchant-google-runner.mjs              the MG-S API stages at the committed HEAD
//   node scripts/merchant-google-runner.mjs --baseline   red baseline: the on stage must fail where the provider is absent
//   node scripts/merchant-google-runner.mjs --flow-baseline   red baseline: the flow on stage must fail at this HEAD
//   node scripts/merchant-google-runner.mjs --ui <sha>   MG-I combined run: HEAD (with MG-I) plus the MG-U candidate's
//       reserved files, the synthetic merchant issuer, the HTTP flow stages, Sonnet's browser phases and screenshots
// Every resource carries a unique label and is removed at the end. The shared MG heavy lock is taken atomically and
// released. Synthetic issuer and accounts only: no tenant, provider, real account or published endpoint is used.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
// Accepted main for MG Amendment 2: #108 and #109 merged by Xyrel, four green checks each.
const base = 'f83073c6b0ea355e2a41ed505912326606b70822'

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
const browser = namespace + '-browser'
// MG-U v1.1 reservation (Amendment 1 release record 20261223T0805Z-MG-AMENDMENT-1.md).
const uiPaths = ['access-form.tsx', 'merchant.module.css', 'sign-in/page.tsx', 'start/page.tsx', 'actions.ts', 'entry-switch.tsx']
  .map(path => 'apps/storefront/src/app/(merchant)/' + path).concat(['apps/storefront/src/app/page.tsx', 'apps/storefront/src/app/help/chapters.ts',
    'scripts/merchant-setup-integrated-browser.js', 'scripts/public-copy.test.mjs', 'scripts/merchant-google-panel.test.mjs',
    'scripts/merchant-google-browser.js', 'docs/verification/MERCHANT-GOOGLE-BROWSER.md'])
const googleConfig = 'apps/storefront/src/app/(merchant)/google-config.ts'
const retiredStart = 'apps/storefront/src/app/(merchant)/start/page.tsx'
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
function uiCandidate(sha) {
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) throw new Error('--ui needs a full 40-character commit SHA')
  git('cat-file', '-e', sha + '^{commit}')
  // The UI candidate is stacked on this branch (possibly on an earlier commit of it): compare it with the shared
  // commit, so only its own reserved paths count. The tested tree is HEAD plus exactly those changes.
  const fork = git('merge-base', 'HEAD', sha)
  git('merge-base', '--is-ancestor', base, fork)
  const changes = git('diff', '--name-status', '--no-renames', fork, sha).split('\n').filter(Boolean).map(line => line.split('\t'))
  for (const [status, path] of changes) {
    if (!uiPaths.includes(path)) throw new Error(`UI candidate ${sha.slice(0, 7)} changes ${path}, outside its reservation`)
    // Amendment 2 retires /start: only its page may be deleted.
    if (status === 'D' && path !== retiredStart) throw new Error(`UI candidate ${sha.slice(0, 7)} deletes ${path}`)
  }
  return { sha, files:changes.filter(([status]) => status !== 'D').map(([, path]) => path),
    deleted:changes.filter(([status]) => status === 'D').map(([, path]) => path) }
}
let captured = ''
function capture(args, { timeout = 900_000 } = {}) {
  return new Promise((resolve, reject) => {
    captured = ''
    child = spawn('docker', args, { cwd, stdio:['ignore', 'pipe', 'pipe'] })
    const timer = setTimeout(() => child.kill('SIGTERM'), timeout)
    const relay = target => chunk => { captured += chunk; target.write(chunk) }
    child.stdout.on('data', relay(process.stdout))
    child.stderr.on('data', relay(process.stderr))
    child.once('error', reject)
    child.once('close', code => {
      clearTimeout(timer)
      child = undefined
      if (code === 0 && !interrupted) resolve(captured)
      else reject(new Error(`${args.slice(-2).join(' ')} failed`))
    })
  })
}
const cli = (...args) => capture(['exec', '-w', '/work', browser, 'playwright-cli', ...args])
const step = (name, ...args) => {
  console.log(`\n== worker: ${[name, ...args].join(' ')}`)
  return stream(['exec', worker, 'bash', '/tmp/mg-runner.sh', name, ...args])
}

async function main() {
  const args = process.argv.slice(2)
  const baseline = args.length === 1 && args[0] === '--baseline'
  const flowBaseline = args.length === 1 && args[0] === '--flow-baseline'
  const ui = args.length === 2 && args[0] === '--ui' ? uiCandidate(args[1]) : null
  if (args.length && !baseline && !flowBaseline && !ui) {
    throw new Error('Usage: node scripts/merchant-google-runner.mjs [--baseline | --flow-baseline | --ui <sha>]')
  }
  if (ui && !git('ls-tree', '--name-only', 'HEAD', '--', googleConfig)) throw new Error('--ui needs MG-I (google-config.ts) in HEAD')
  const issuerNeeded = Boolean(ui || flowBaseline)
  if (git('status', '--porcelain')) throw new Error('Commit the proof inputs first. The runner uses only HEAD.')
  const head = git('rev-parse', 'HEAD')
  git('merge-base', '--is-ancestor', base, head)
  console.log(`Inputs: HEAD ${head}; base ${base}${baseline ? '; RED BASELINE (expects the on stage to fail)' : ''}` +
    (flowBaseline ? '; MG-I RED BASELINE (expects the flow on stage to fail)' : '') +
    (ui ? `; UI candidate ${ui.sha} (${ui.files.length} files, ${ui.deleted.length} deleted); MG-I google-config.ts from HEAD, no overlay` : ''))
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
    if (ui) {
      // Network is used only while building this image; at run time the browser shares the worker's internal namespace.
      const recipe = [
        `FROM ${dependencies}`,
        'RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-dejavu-core && rm -rf /var/lib/apt/lists/*',
        'RUN npm install --global @playwright/cli@0.1.24',
        'WORKDIR /work',
        // The synthetic issuer's certificate is disposable; the host rule keeps merchant-issuer.test inside the worker.
        `RUN mkdir -p .playwright scripts out/shots && printf '%s' '{"browser":{"browserName":"chromium","launchOptions":{"executablePath":"/usr/bin/chromium","args":["--ignore-certificate-errors","--host-resolver-rules=MAP merchant-issuer.test 127.0.0.1"]}}}' > .playwright/cli.config.json`,
      ].join('\n')
      docker(['build', '--label', label, '-t', namespace + ':browser', '-'], { input:recipe, timeout:900_000, stdio:['pipe', 'inherit', 'inherit'] })
    }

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
      // Storefront (UI render only): synthetic merchant client values, random per run; nothing calls an issuer.
      MERQLOOM_REDIS_URL:'redis://redis:6379',
      MERQLOOM_BOOTSTRAP_PROFILE:'commercial',
      NEXT_TELEMETRY_DISABLED:'1',
      MERQLOOM_MERCHANT_ADMIN_ORIGIN:'http://127.0.0.1:19000',
      MEDUSA_BACKEND_URL:'http://127.0.0.1:19000',
      MERQLOOM_MERCHANT_AUTH0_CLIENT_ID:'merqloom-merchant-disposable',
      MERQLOOM_MERCHANT_AUTH0_CLIENT_SECRET:randomBytes(32).toString('hex'),
      MERQLOOM_MERCHANT_AUTH0_SECRET:randomBytes(32).toString('hex'),
      // MG-I: the canonical loopback origin and the synthetic issuer, inside the worker only.
      APP_BASE_URL:'http://localhost:8000',
      MERQLOOM_TEST_DISPOSABLE:'yes',
      MG_FIXTURE_APP_ORIGIN:'http://localhost:8000',
      MG_FIXTURE_TLS_KEY:'/tmp/mg-tls/key.pem',
      MG_FIXTURE_TLS_CERT:'/tmp/mg-tls/cert.pem',
      ...(issuerNeeded && { NODE_EXTRA_CA_CERTS:'/tmp/mg-tls/cert.pem' }),
    }
    writeFileSync(envFile, Object.entries(env).map(([key, value]) => `${key}=${value}\n`).join(''), { mode:0o600 })
    docker(['run', ...common, '--name', namespace + '-pg', '--network-alias', 'postgres', '--memory', '768m',
      '--tmpfs', '/var/lib/postgresql/data', '--env-file', envFile, '-e', 'POSTGRES_DB=mq_mg_api', 'postgres:16-alpine'])
    docker(['run', ...common, '--name', redis, '--network-alias', 'redis', '--memory', '128m', 'redis:7-alpine'])
    docker(['run', ...common, '--name', worker, '--memory', '6g', '--env-file', envFile, '--add-host', 'merchant-issuer.test:127.0.0.1',
      '--entrypoint', 'sleep', dependencies, 'infinity'])
    docker(['cp', '-', worker + ':/workspace'], { input:archive('HEAD'), timeout:120_000 })
    if (issuerNeeded) {
      // A one-day self-signed certificate for the synthetic issuer, trusted only by this worker's Node processes.
      const tls = join(scratch, 'mg-tls')
      mkdirSync(tls)
      run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=merchant-issuer.test',
        '-addext', 'subjectAltName=DNS:merchant-issuer.test', '-keyout', join(tls, 'key.pem'), '-out', join(tls, 'cert.pem')])
      docker(['cp', tls, worker + ':/tmp/mg-tls'])
    }
    if (ui) {
      if (ui.files.length) docker(['cp', '-', worker + ':/workspace'], { input:archive(ui.sha, ui.files), timeout:120_000 })
      // Like a Git checkout: remove the deleted file and any folder it leaves empty.
      for (const path of ui.deleted) {
        docker(['exec', worker, 'rm', '-f', '/workspace/' + path])
        docker(['exec', '-w', '/workspace', worker, 'sh', '-c', 'rmdir -p --ignore-fail-on-non-empty "$(dirname "$1")"', 'sh', path])
      }
    }
    writeFileSync(join(scratch, 'mg-runner.sh'), workerScript)
    docker(['cp', join(scratch, 'mg-runner.sh'), worker + ':/tmp/mg-runner.sh'])

    if (ui) {
      await renderUi(ui, results, scratch)
      console.log('\n' + results.map(line => 'PASS ' + line).join('\n'))
      return
    }
    if (flowBaseline) {
      await step('prepare-flow')
      await step('start-backend', 'on')
      await step('fixture')
      await step('start-storefront', 'mg-on')
      const failed = await step('flow', 'on').then(() => false, () => true)
      if (!failed) throw new Error('Flow baseline unexpectedly passed at this HEAD')
      results.push('RED BASELINE: the flow on stage fails at this HEAD')
      console.log('\n' + results.map(line => 'PASS ' + line).join('\n'))
      return
    }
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

// MG-I combined run: the HTTP flow stages, Sonnet's browser phases against the synthetic issuer, and screenshots.
// Only synthetic local accounts and the disposable issuer; no tenant, provider or published endpoint is involved.
async function renderUi(ui, results, scratch) {
  await step('prepare-ui')
  results.push('prepare-ui: migrations, storefront lint and typecheck, MG-U panel test, backend and storefront builds')
  await step('start-backend', 'on')
  await step('seed-ui')
  await step('fixture')
  await step('start-storefront', 'mg-off')
  await step('flow', 'off')
  results.push('flow off: both routes refuse before any provider call, no cookie, no active Google control')
  await step('start-storefront', 'mg-partial')
  await step('flow', 'partial')
  results.push('flow partial: an incomplete merchant configuration stays off')
  await step('start-storefront', 'mg-on')
  await step('public-copy')
  results.push('public copy entry-link cases against the built storefront (merchant Google on)')
  await step('flow', 'on')
  results.push('flow on: routes, alias and hosts, interactive start, new and returning merchants, refusals, cancel, replay, ' +
    'state and browser binding, concurrency, cookie isolation, password independence, no global logout')
  docker(['run', '--detach', '--label', label, '--name', browser, '--network', 'container:' + worker, '--memory', '2g',
    '--entrypoint', 'sleep', namespace + ':browser', 'infinity'])
  docker(['cp', '-', browser + ':/work'], { input:run('git', ['archive', ui.sha, '--', 'scripts/merchant-google-browser.js'], { encoding:'buffer' }) })
  writeFileSync(join(scratch, 'mg-capture.js'), captureSpec)
  docker(['cp', join(scratch, 'mg-capture.js'), browser + ':/work/scripts/mg-capture.js'])
  const shots = join(handoffs, `mg-ui-captures-${id}`)
  const canonical = 'http://localhost:8000'
  const aliasOrigin = 'http://127.0.0.1:8000'
  try {
    await cli('open')
    const phase = async (name, profile, origin = canonical) => {
      if (profile) await step('start-storefront', profile)
      docker(['exec', browser, 'mkdir', '-p', '/work/out/' + name])
      if (name !== 'mg-switch-b') await cli('cookie-clear')
      console.log(`\n== MG browser phase: ${name}`)
      await cli('goto', `${origin}/sign-in?phase=${name}`)
      const output = await cli('run-code', '--filename=scripts/merchant-google-browser.js').catch(() => captured)
      if (!output.includes('### Result') || output.includes('### Error')) throw new Error(`MG browser phase ${name} failed`)
      results.push(`MG browser phase ${name} passed`)
    }
    const screenshots = async set => {
      await cli('cookie-clear')
      await cli('goto', `${canonical}/sign-in?set=${set}`)
      const output = await cli('run-code', '--filename=scripts/mg-capture.js').catch(() => captured)
      if (!output.includes('### Result') || output.includes('### Error')) throw new Error(`Screenshot set ${set} failed`)
      results.push(`screenshots: ${set}`)
    }
    // Screenshots first, so a failing phase still leaves the renders for review.
    await screenshots('on')
    for (const name of ['mg-on', 'mg-start', 'mg-returning', 'mg-new', 'mg-refused', 'mg-cancel', 'mg-back']) await phase(name)
    await phase('mg-host', undefined, aliasOrigin)
    await phase('mg-switch-a')
    await step('start-backend', 'off')
    await step('start-storefront', 'mg-off')
    await phase('mg-switch-b')
    // The HTTP flow's Google session from the on stage is still open: it must end the same way.
    await step('flow', 'switch-off')
    results.push('flow switch-off: an existing Google session ends with the fixed message, the backend refuses it, passwords continue')
    await screenshots('off')
    await phase('mg-off')
    await phase('mg-partial', 'mg-partial')
  } finally {
    await cli('close').catch(() => {})
    mkdirSync(shots)
    const copied = spawnSync('docker', ['cp', browser + ':/work/out/.', shots], { cwd, encoding:'utf8', timeout:120_000 })
    console.log(copied.status === 0 ? `MG captures copied to ${shots}` : 'No MG captures to copy')
  }
  await step('leak-check-flow')
  results.push('storefront and backend logs contain no assertion, Google subject or synthetic merchant email')
}

// Screenshots only (assertions live in Sonnet's spec). Reduced motion keeps every frame settled.
const captureSpec = String.raw`async page => {
  const base = new URL(page.url()).origin
  const set = new URL(page.url()).searchParams.get('set')
  let count = 0
  const shot = async (path, name, width, height, scheme) => {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ colorScheme:scheme, reducedMotion:'reduce' })
    await page.goto(base + path)
    await page.locator('h1').first().waitFor()
    await page.screenshot({ path:'/work/out/shots/' + set + '-' + name + '-' + width + '-' + scheme + '.png', fullPage:true })
    count++
  }
  const pages = [['/sign-in', 'sign-in'], ['/sign-in?mode=create', 'create']]
  const sizes = set === 'on' ? [[320, 700], [390, 844], [768, 1000], [1280, 800], [1440, 900]] : [[390, 844], [1280, 800]]
  for (const [path, name] of pages) for (const [width, height] of sizes) for (const scheme of ['light', 'dark']) await shot(path, name, width, height, scheme)
  if (set === 'on') {
    for (const scheme of ['light', 'dark']) {
      await shot('/sign-in?error=google', 'error-google', 390, 844, scheme)
      await shot('/sign-in?mode=create&error=credentials', 'create-error', 390, 844, scheme)
    }
  }
  return count + ' screenshots for set ' + set
}
`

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
ready() { # url, name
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
      partial) flags="-u MERQLOOM_MERCHANT_ASSERTION_SECRET MERQLOOM_MERCHANT_GOOGLE=yes" ;;
      on) flags="MERQLOOM_MERCHANT_GOOGLE=yes" ;;
      *) echo "unknown backend profile"; exit 1 ;;
    esac
    echo "== backend profile $2 $(date -u +%FT%TZ)" >> /tmp/backend.log
    # shellcheck disable=SC2086
    launch backend apps/backend/.medusa/server env $flags NODE_ENV=production node ../../node_modules/@medusajs/cli/cli.js start --host 127.0.0.1 --port 19000
    ready http://127.0.0.1:19000/health backend
    ;;
  prepare-ui)
    node scripts/container/wait-dependencies.cjs
    node scripts/container/bootstrap-preflight.cjs
    pnpm --dir apps/backend exec medusa db:migrate >/tmp/migrate.log 2>&1 || { tail -20 /tmp/migrate.log; exit 1; }
    node scripts/container/bootstrap-preflight.cjs verify
    sql mq_mg_api "alter database mq_mg_api set merqloom.mg_api = enabled"
    pnpm --dir apps/storefront lint
    pnpm --dir apps/storefront typecheck
    node --test --test-reporter=spec scripts/merchant-google-panel.test.mjs
    NODE_OPTIONS=--max-old-space-size=3072 pnpm --dir apps/backend build
    NODE_OPTIONS=--max-old-space-size=2048 pnpm --dir apps/storefront build
    ;;
  prepare-flow) # MG-I red baseline: build the current storefront and backend without any UI candidate
    node scripts/container/wait-dependencies.cjs
    node scripts/container/bootstrap-preflight.cjs
    pnpm --dir apps/backend exec medusa db:migrate >/tmp/migrate.log 2>&1 || { tail -20 /tmp/migrate.log; exit 1; }
    node scripts/container/bootstrap-preflight.cjs verify
    sql mq_mg_api "alter database mq_mg_api set merqloom.mg_api = enabled"
    NODE_OPTIONS=--max-old-space-size=3072 pnpm --dir apps/backend build
    NODE_OPTIONS=--max-old-space-size=2048 pnpm --dir apps/storefront build
    ;;
  fixture) # the synthetic merchant issuer on https://merchant-issuer.test inside this worker only
    halt fixture
    launch fixture /workspace node scripts/test-fixtures/merchant-oidc.mjs
    ready https://merchant-issuer.test/.well-known/openid-configuration fixture
    ;;
  flow) # stage
    MG_FLOW_STAGE=$2 node --test --test-reporter=spec --test-concurrency=1 scripts/merchant-google-flow.test.mjs
    ;;
  leak-check-flow)
    [ -s /tmp/mg-flow-markers.txt ] || { echo "no synthetic markers were recorded"; exit 1; }
    for log in /tmp/backend.log /tmp/storefront.log; do
      if grep -F -f /tmp/mg-flow-markers.txt "$log" >/dev/null; then echo "$log contains a synthetic subject or email"; exit 1; fi
      if grep -E 'v1\.[A-Za-z0-9_-]{20,}\.[a-f0-9]{64}' "$log" >/dev/null; then echo "$log contains an assertion"; exit 1; fi
      if grep -E '[?&](code|state)=' "$log" >/dev/null; then echo "$log contains a callback query"; exit 1; fi
    done
    echo "no synthetic identifiers, assertions or callback queries in $(cat /tmp/backend.log /tmp/storefront.log | wc -l) log lines"
    ;;
  start-storefront) # profile: mg-on | mg-off | mg-partial
    halt storefront
    case "$2" in
      mg-on) flags="MERQLOOM_MERCHANT_GOOGLE=yes" ;;
      mg-off) flags="-u MERQLOOM_MERCHANT_GOOGLE" ;;
      mg-partial) flags="-u MERQLOOM_MERCHANT_AUTH0_CLIENT_SECRET MERQLOOM_MERCHANT_GOOGLE=yes" ;;
      *) echo "unknown storefront profile"; exit 1 ;;
    esac
    echo "== storefront profile $2 $(date -u +%FT%TZ)" >> /tmp/storefront.log
    # shellcheck disable=SC2086
    # Like Compose (published 18000 -> container 8000), browsers use port 8000 while Next listens on 8100. Next builds
    # its proxy request URL from its own host and port, so equal ports would hide cross-origin redirect behaviour.
    launch storefront apps/storefront env $flags node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 8100
    if [ ! -s /tmp/forward.pid ]; then
      launch forward /workspace node -e '
        const net = require("node:net")
        for (const host of ["127.0.0.1", "::1"]) net.createServer(client => {
          const upstream = net.connect(8100, "127.0.0.1")
          client.pipe(upstream).pipe(client)
          client.on("error", () => upstream.destroy())
          upstream.on("error", () => client.destroy())
        }).on("error", () => {}).listen(8000, host)'
    fi
    ready http://127.0.0.1:8000/sign-in storefront
    ;;
  seed-ui) # the synthetic password applicant Sonnet's spec signs in with
    node --input-type=module -e '
      const origin = "http://127.0.0.1:19000"
      const json = { "content-type":"application/json" }
      const account = await fetch(origin + "/auth/merchant_applicant/merchant-emailpass/register", { method:"POST", headers:json,
        body:JSON.stringify({ email:"merchant@c2.example.test", password:"c2-synthetic-merchant-pass" }) })
      if (account.status !== 200) throw new Error("seed register " + account.status)
      const { token } = await account.json()
      const applicant = await fetch(origin + "/merchant/applicant", { method:"POST", headers:{ ...json, authorization:"Bearer " + token }, body:"{}" })
      if (applicant.status !== 200) throw new Error("seed applicant " + applicant.status)
      console.log("seeded the synthetic password applicant")'
    ;;
  public-copy)
    # Only the cases that cover the entry links; the catalog cases need a seeded retail catalog this database lacks.
    MERQLOOM_TEST_ORIGIN=http://127.0.0.1:8000 node --test --test-reporter=spec \
      --test-name-pattern='^(Studio links to the store and the paired order record|Public help entry links to the merchant and buyer guide)$' \
      scripts/public-copy.test.mjs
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
    [ ! -f /tmp/backend.log ] || { echo "== backend (last 40 lines)"; tail -40 /tmp/backend.log; }
    [ ! -f /tmp/storefront.log ] || { echo "== storefront (last 40 lines)"; tail -40 /tmp/storefront.log; }
    ;;
  *) echo "unknown step $1"; exit 1 ;;
esac
`

main().catch(error => { console.error(error.message); process.exitCode = 1 })
