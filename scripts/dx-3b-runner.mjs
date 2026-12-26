#!/usr/bin/env node
// DX-3b: the merchant workspace and onboarding in a real browser, on a disposable Medusa production backend and Next production storefront
// (one internal network, no published ports, synthetic identities only). It reuses the C2-I preparation of scripts/c2-integration-runner.mjs
// (the same worker script) for the states the workspace shows: waiting, assigned and unnamed, named with its checklist, setup unavailable,
// malformed setup read, expired session, the setup panel off and access lost. Each state is photographed by scripts/dx-3b-browser.js at 5 widths
// x light, dark and system, with 200% text, contrast, targets, overflow and keyboard focus, and is also run through the existing C2-I spec
// (scripts/merchant-setup-integrated-browser.js), whose behaviour checks must still pass.
//   node scripts/dx-3b-runner.mjs                  HEAD: the app and the specs
//   node scripts/dx-3b-runner.mjs --before <ref>   the app at <ref> (observations only, the captures never fail); the specs stay at HEAD
// Every resource carries a unique label and is removed at the end. The shared atomic heavy lock (c5-heavy.lock) is taken and released.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'


const cwd = fileURLToPath(new URL('../', import.meta.url))
const legacySpec = 'scripts/merchant-setup-integrated-browser.js'
const captureSpec = 'scripts/dx-3b-browser.js'
const legacyPhases = ['register', 'onboard', 'setup-down', 'recovered', 'setup-malformed', 'expired', 'off', 'revoked']
// A state is photographed after its C2-I phase for register (the waiting page exists only afterwards) and before it for the others, because
// the C2-I phases go on to change that state: they name the shop, sign in again, or revoke the assignment.
const afterPhases = new Set(['register'])
// The enabled-profile stage: sign in and the workspace with every proof on, the presentation editor, the publish review and versions, the quote request.
const enabledPhases = ['enabled-workspace', 'enabled-presentation', 'enabled-publish', 'enabled-quote']
// The enabled stage is also a reusable harness: --plan <module> names a module whose default export is { name, spec, base, phases[, storefront] },
// where base is the prep steps of the fresh install and each phase is { name, steps:[[worker step, ...args]], signIn }. scripts/dx-3c-runner.mjs is one.
const defaultPlan = { name:'dx-3b', spec:captureSpec, base:['operator', 'applicant', 'other', 'assign', 'name', 'present', 'kit-pub-ready', 'kit-pub-policy-on'],
  phases:enabledPhases.map(name => ({ name })), storefront:'all-retail' }
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd, encoding:'utf8', timeout:60_000, maxBuffer:64 * 1024 ** 2, ...options })
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 2).join(' ')} failed: ${String(result.stderr ?? '').trim().slice(-400)}`)
  return Buffer.isBuffer(result.stdout) ? result.stdout : result.stdout?.trim()
}
const git = (...args) => run('git', args)
const docker = (args, options) => run('docker', args, options)
const id = randomBytes(8).toString('hex')
const label = 'merqloom.dx-3b=' + id
const namespace = 'dx3b-sonnet-' + id
const network = namespace + '-net'
const worker = namespace + '-worker'
const browser = namespace + '-browser'
const handoffs = join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'merqloom-handoffs')
const lock = join(handoffs, 'c5-heavy.lock')
// Long steps stream their output; the worker script is the only thing that runs inside the containers.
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
const step = (name, ...args) => {
  console.log(`\n== worker: ${[name, ...args].join(' ')}`)
  return stream(['exec', worker, 'bash', '/tmp/dx3b.sh', name, ...args])
}
const cli = (...args) => stream(['exec', '-w', '/work', browser, 'playwright-cli', ...args], { timeout:900_000, capture:true })


function parse(argv) {
  const usage = 'Usage: node scripts/dx-3b-runner.mjs [--before <commit>] [--only legacy|enabled] [--plan <module>]'
  let before = null, only = null, plan = null
  for (let at = 0; at < argv.length; at += 2) {
    if (argv[at] === '--before' && /^[0-9a-f]{7,40}$/.test(argv[at + 1] ?? '') && !before) before = git('rev-parse', argv[at + 1] + '^{commit}')
    else if (argv[at] === '--only' && ['legacy', 'enabled'].includes(argv[at + 1]) && !only) only = argv[at + 1]
    else if (argv[at] === '--plan' && /^scripts\/[a-z0-9-]+\.mjs$/.test(argv[at + 1] ?? '') && !plan) { plan = argv[at + 1]; only = 'enabled' }
    else throw new Error(usage)
  }
  return { before, only, plan }
}

async function main() {
  const { before, only, plan:planFile } = parse(process.argv.slice(2))
  const plan = planFile ? (await import(new URL('../' + planFile, import.meta.url))).default : defaultPlan
  if (git('status', '--porcelain')) throw new Error('Commit the proof inputs first. The runner uses only commits.')
  const head = git('rev-parse', 'HEAD')
  const appRef = before ?? head
  git('merge-base', '--is-ancestor', appRef, head)
  console.log(`Inputs: specs and harness at ${head}; app at ${appRef}${before ? ' (BEFORE: observations only)' : ''}`)
  mkdirSync(lock)
  let scratch
  const stop = () => { interrupted = true; child?.kill('SIGTERM') }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const results = []
  try {
    writeFileSync(join(lock, 'owner'), `${namespace} sonnet DX-3b ${new Date().toISOString()}\n`)
    scratch = mkdtempSync(join(tmpdir(), 'merqloom-dx3b-'))
    const archive = (ref, paths = []) => run('git', ['archive', ref, '--', ...paths], { encoding:'buffer', timeout:120_000 })
    const manifests = ['Dockerfile', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'apps/backend/package.json', 'apps/storefront/package.json']
    const dependencies = namespace + ':dependencies'
    docker(['build', '--target', 'dependencies', '--label', label, '-t', dependencies, '-'],
      { input:archive(head, manifests), timeout:900_000, stdio:['pipe', 'inherit', 'inherit'] })
    // Network is used only while building this image; at run time the browser shares the worker's internal namespace.
    const recipe = [
      `FROM ${dependencies}`,
      'RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-dejavu-core && rm -rf /var/lib/apt/lists/*',
      'RUN npm install --global @playwright/cli@0.1.24',
      'WORKDIR /work',
      `RUN mkdir -p .playwright scripts out && printf '%s' '{"browser":{"browserName":"chromium","launchOptions":{"executablePath":"/usr/bin/chromium"}}}' > .playwright/cli.config.json`,
    ].join('\n')
    docker(['build', '--label', label, '-t', namespace + ':browser', '-'], { input:recipe, timeout:900_000, stdio:['pipe', 'inherit', 'inherit'] })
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
      MERQLOOM_MERCHANT_ADMIN_ORIGIN:'http://127.0.0.1:19000',
      MEDUSA_BACKEND_URL:'http://127.0.0.1:19100',
      C2_I_WORKER:'yes',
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
    docker(['cp', '-', worker + ':/workspace'], { input:archive(appRef), timeout:120_000 })
    writeFileSync(join(scratch, 'dx3b.sh'), workerScript)
    docker(['cp', join(scratch, 'dx3b.sh'), worker + ':/tmp/dx3b.sh'])

    await step('prepare')
    if (only !== 'enabled') {
    await step('reset')
    await step('start-backend', 'setup')
    await step('start-proxy')
    await step('start-storefront', 'setup-only')
    await step('prep', 'operator')
    docker(['run', '--detach', '--label', label, '--name', browser, '--network', 'container:' + worker, '--memory', '2g',
      '--entrypoint', 'sleep', namespace + ':browser', 'infinity'])
    docker(['cp', '-', browser + ':/work'], { input:archive(head, [legacySpec, captureSpec]) })
    await cli('open')
    const legacyPrepare = {
      onboard:() => step('prep', 'assign'),
      'setup-down':() => step('prep', 'kit'),
      recovered:() => step('prep', 'restore'),
      'setup-malformed':() => step('proxy', 'version2'),
      expired:async () => { await step('proxy', 'pass'); await step('prep', 'expire') },
      off:() => step('start-storefront', 'both-off'),
      revoked:async () => { await step('start-storefront', 'setup-only'); await step('prep', 'revoke') },
    }
    const spec = async (file, phase, label) => {
      // The captures always start at /onboarding: after register the browser is signed in, and /sign-in would redirect and drop the phase.
      const path = phase === 'register' && file === legacySpec ? '/sign-in' : '/onboarding'
      await cli('goto', `http://127.0.0.1:8000${path}?phase=${phase}${before ? '&mode=before' : ''}`)
      const output = await cli('run-code', '--filename=' + file).catch(error => error.output ?? '')
      if (!output.includes('### Result') || output.includes('### Error')) throw new Error(`${label} for phase ${phase} failed:\n${output.split('\n').filter(line => /Error|findings|stopped/.test(line)).slice(0, 6).join('\n')}`)
      if (file === captureSpec) console.log(output.split('\n').filter(line => !line.startsWith('###') || /Result|Error/.test(line)).join('\n').slice(0, 6000))
      results.push(`${label} for phase ${phase} ${before ? 'recorded' : 'passed'}`)
    }
    try {
      for (const phase of legacyPhases) {
        await legacyPrepare[phase]?.()
        console.log(`\n== DX-3b phase: ${phase}`)
        if (!afterPhases.has(phase)) await spec(captureSpec, phase, 'captures')
        await spec(legacySpec, phase, 'C2-I behaviour')
        if (afterPhases.has(phase)) await spec(captureSpec, phase, 'captures')
      }
    } finally {
      await cli('close').catch(() => {})
      const shots = join(handoffs, `dx-3b-shots-${before ? 'before' : 'after'}-${id}`)
      mkdirSync(shots)
      const copied = spawnSync('docker', ['cp', browser + ':/work/out/.', shots], { cwd, encoding:'utf8', timeout:120_000 })
      console.log(copied.status === 0 ? `Screenshots copied to ${shots}` : 'No screenshots to copy')
    }
    }

    if (only !== 'legacy') {
      // The screens the legacy states do not reach: presentation editor, publish review, versions and quote request, each in its enabled
      // profile, on a fresh install with every proof, marker and migration applied. The spec signs in itself and changes only what a merchant
      // changes through the pages (save, publish, request a quote); every view is photographed in cloned contexts.
      spawnSync('docker', ['rm', '--force', browser], { cwd, timeout:60_000 })
      const prep = (...names) => names.reduce((done, name) => done.then(() => step('prep', name)), Promise.resolve())
      await step('reset')
      await step('mark-presentation')
      await step('migrate-presentation', 'applied')
      await step('mark-publication')
      await step('migrate-publication', 'applied')
      await step('mark-quote')
      await step('migrate-quote')
      await step('start-backend', 'all')
      await step('start-proxy')
      await prep(...plan.base)
      await step('start-storefront', plan.storefront)
      docker(['run', '--detach', '--label', label, '--name', browser, '--network', 'container:' + worker, '--memory', '2g',
        '--entrypoint', 'sleep', namespace + ':browser', 'infinity'])
      docker(['cp', '-', browser + ':/work'], { input:archive(head, [plan.spec]) })
      await cli('close').catch(() => {})
      await cli('open')
      try {
        for (const { name:phase, steps = [], signIn = false } of plan.phases) {
          await step('proxy', 'pass')
          for (const [name, ...args] of steps) await step(name, ...args)
          console.log(`\n== ${plan.name} enabled phase: ${phase}`)
          // The first phase signs in; a signed-out browser would be redirected from /onboarding and lose the query.
          await cli('goto', `http://127.0.0.1:8000${signIn || phase === plan.phases[0].name ? '/sign-in' : '/onboarding'}?phase=${phase}${before ? '&mode=before' : ''}`)
          const output = await cli('run-code', '--filename=' + plan.spec).catch(error => error.output ?? '')
          if (!output.includes('### Result') || output.includes('### Error')) throw new Error(`captures for phase ${phase} failed:\n${output.split('\n').filter(line => /Error|findings|stopped/.test(line)).slice(0, 6).join('\n')}`)
          console.log(output.split('\n').filter(line => !line.startsWith('###') || /Result|Error/.test(line)).join('\n').slice(0, 6000))
          results.push(`captures for phase ${phase} ${before ? 'recorded' : 'passed'}`)
        }
      } finally {
        await cli('close').catch(() => {})
        const shots = join(handoffs, `${plan.name === 'dx-3b' ? 'dx-3b-enabled' : plan.name}-shots-${before ? 'before' : 'after'}-${id}`)
        mkdirSync(shots)
        const copied = spawnSync('docker', ['cp', browser + ':/work/out/.', shots], { cwd, encoding:'utf8', timeout:120_000 })
        console.log(copied.status === 0 ? `Enabled-profile screenshots copied to ${shots}` : 'No enabled-profile screenshots to copy')
      }
    }
    console.log('\n' + results.map(line => 'PASS ' + line).join('\n'))
  } catch (error) {
    if (results.length) console.log('\n' + results.map(line => 'PASS ' + line).join('\n'))
    spawnSync('docker', ['exec', worker, 'bash', '/tmp/dx3b.sh', 'logs'], { cwd, stdio:'inherit', timeout:60_000 })
    throw error
  } finally {
    try {
      const containers = docker(['ps', '-aq', '--filter', 'label=' + label]).split(/\s+/).filter(Boolean)
      if (containers.length) docker(['rm', '-fv', ...containers], { timeout:120_000 })
      const networks = docker(['network', 'ls', '-q', '--filter', 'label=' + label]).split(/\s+/).filter(Boolean)
      if (networks.length) docker(['network', 'rm', ...networks])
      const images = docker(['image', 'ls', '-q', '--filter', 'label=' + label]).split(/\s+/).filter(Boolean)
      if (images.length) docker(['image', 'rm', '-f', ...new Set(images)], { timeout:120_000 })
      if (docker(['ps', '-aq', '--filter', 'label=' + label]) || docker(['network', 'ls', '-q', '--filter', 'label=' + label])) throw new Error('Proof resources remain')
      console.log('Disposable containers, network and images removed; cleanup verified.')
    } finally {
      if (scratch) rmSync(scratch, { recursive:true, force:true })
      rmSync(join(lock, 'owner'), { force:true })
      rmdirSync(lock)
    }
  }
}

// Runs inside the worker only. Each long-lived process is its own session leader, so it is stopped by process group.
const workerScript = String.raw`
set -euo pipefail
cd /workspace
suite=scripts/merchant-setup-integration.test.mjs
launch() { # name, directory, command...
  local name=$1 dir=$2; shift 2
  (cd "$dir" && setsid bash -c 'echo $$ > /tmp/'"$name"'.pid; exec "$@"' _ "$@" >/tmp/"$name".log 2>&1 &)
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
publishable_key() { # the single scoped disposable publishable key
  node -e '
          const { Client } = require("./apps/storefront/node_modules/pg");
          (async () => { const db = new Client({ connectionString:process.env.DATABASE_URL }); await db.connect();
            try { const { rows } = await db.query("select token from api_key where type = $1 and deleted_at is null and revoked_at is null", ["publishable"]);
              if (rows.length !== 1) process.exit(1); process.stdout.write(rows[0].token) } finally { await db.end() } })().catch(() => process.exit(1))'
}
install() {
  node scripts/container/wait-dependencies.cjs
  node scripts/container/bootstrap-preflight.cjs
  pnpm --dir apps/backend exec medusa db:migrate >/tmp/migrate.log 2>&1 || { tail -20 /tmp/migrate.log; exit 1; }
  node scripts/container/bootstrap-preflight.cjs verify
  sql mq_c2_setup "alter database mq_c2_setup set merqloom.c2_setup = enabled"
}
case "$1" in
  prepare)
    install
    pnpm --dir apps/storefront lint
    pnpm --dir apps/storefront typecheck
    pnpm --dir apps/backend lint
    pnpm --dir apps/backend typecheck
    node --test scripts/merchant-setup-panel.test.mjs
    [ ! -f scripts/merchant-setup-read.test.mjs ] || node --test scripts/merchant-setup-read.test.mjs
    NODE_OPTIONS=--max-old-space-size=3072 pnpm --dir apps/backend build
    [ -f apps/backend/.medusa/server/public/admin/index.html ] || { echo "Admin was not built"; exit 1; }
    [ -f apps/backend/.medusa/server/src/modules/merchant-presentation/presentation.js ] || { echo "Presentation module was not built"; exit 1; }
    node --test --test-reporter=spec scripts/merchant-presentation.test.mjs
    for file in scripts/merchant-presentation-panel.test.mjs scripts/merchant-presentation-read.test.mjs scripts/merchant-product-guide.test.mjs; do [ ! -f $file ] || node --test $file; done
    [ -f apps/backend/.medusa/server/src/modules/merchant-publication/publication.js ] || { echo "Publication module was not built"; exit 1; }
    node --test --test-reporter=spec scripts/merchant-publication.test.mjs
    for file in scripts/merchant-publish-panel.test.mjs scripts/merchant-publication-read.test.mjs; do [ ! -f $file ] || node --test $file; done
    node --test --test-reporter=spec scripts/merchant-product-boundary.test.mjs
    NODE_OPTIONS=--max-old-space-size=2048 pnpm --dir apps/storefront build
    ;;
  start-backend) # profile: setup (default) | both | presentation-only | none | publish
    halt backend
    profile=setup; [ $# -lt 2 ] || profile=$2
    case "$profile" in
      setup) flags="-u MERQLOOM_C2_PRESENTATION_PROOF MERQLOOM_C2_SETUP_PROOF=yes" ;;
      both) flags="MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes" ;;
      presentation-only) flags="-u MERQLOOM_C2_SETUP_PROOF MERQLOOM_C2_PRESENTATION_PROOF=yes" ;;
      none) flags="-u MERQLOOM_C2_SETUP_PROOF -u MERQLOOM_C2_PRESENTATION_PROOF" ;;
      publish) flags="MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_C2_PUBLICATION_PROOF=yes" ;;
      # DX-3b: every merchant proof, quote request included.
      all) flags="MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_C2_PUBLICATION_PROOF=yes MERQLOOM_C3_QUOTE_PROOF=yes" ;;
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
  mark-quote)
    sql mq_c2_setup "alter database mq_c2_setup set merqloom.c3_quote = enabled"
    ;;
  migrate-quote)
    env MERQLOOM_C3_QUOTE_PROOF=yes pnpm --dir apps/backend exec medusa db:migrate >/tmp/migrate-quote.log 2>&1 || { tail -20 /tmp/migrate-quote.log; exit 1; }
    ;;
  mark-presentation)
    sql mq_c2_setup "alter database mq_c2_setup set merqloom.c2_presentation = enabled"
    ;;
  migrate-presentation) # expected: refused | applied
    if env MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes pnpm --dir apps/backend exec medusa db:migrate >/tmp/migrate-presentation.log 2>&1; then
      [ "$2" = applied ] || { echo "the presentation migration ran without the database marker"; exit 1; }
    else
      # The safe logger withholds error text. The cause is proven by difference: the table stays absent, and the
      # identical command succeeds once only the database marker is added (the runner's next steps).
      [ "$2" = refused ] || { tail -20 /tmp/migrate-presentation.log; exit 1; }
    fi
    ;;
  mark-publication)
    sql mq_c2_setup "alter database mq_c2_setup set merqloom.c2_publication = enabled"
    ;;
  migrate-publication) # expected: refused | applied
    if env MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_C2_PUBLICATION_PROOF=yes pnpm --dir apps/backend exec medusa db:migrate >/tmp/migrate-publication.log 2>&1; then
      [ "$2" = applied ] || { echo "the publication migration ran without the database marker"; exit 1; }
    else
      # As for presentation: proven by difference (the tables stay absent; the same command succeeds once marked).
      [ "$2" = refused ] || { tail -20 /tmp/migrate-publication.log; exit 1; }
    fi
    ;;
  publication) # stage [stored snapshots expected]
    rows=; [ $# -lt 3 ] || rows=$3
    C2_PUB_STAGE=$2 C2_PUB_ROWS=$rows node --test --test-reporter=spec scripts/merchant-publication.test.mjs
    ;;
  presentation) # stage [stored drafts expected]
    rows=; [ $# -lt 3 ] || rows=$3
    C2_P_STAGE=$2 C2_P_ROWS=$rows node --test --test-reporter=spec scripts/merchant-presentation.test.mjs
    ;;
  start-proxy)
    halt proxy
    launch proxy /workspace env C2_I_ROLE=proxy node $suite
    ready http://127.0.0.1:19101/state proxy
    ;;
  start-storefront) # profile: on | setup-only | off | both-off | both | presentation-only | account-usd
    halt storefront
    case "$2" in
      on|setup-only) flag="-u MERQLOOM_C2_PRESENTATION_PROOF MERQLOOM_C2_SETUP_PROOF=yes" ;;
      off|both-off) flag="-u MERQLOOM_C2_SETUP_PROOF -u MERQLOOM_C2_PRESENTATION_PROOF" ;;
      both) flag="MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes" ;;
      # P1: a distinct sentinel Admin origin, and none at all; merchant output must not change.
      both-admin-sentinel) flag="MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_MERCHANT_ADMIN_ORIGIN=https://operator-console.c2.example.test" ;;
      both-admin-unset) flag="-u MERQLOOM_MERCHANT_ADMIN_ORIGIN MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes" ;;
      presentation-only) flag="-u MERQLOOM_C2_SETUP_PROOF MERQLOOM_C2_PRESENTATION_PROOF=yes" ;;
      account-usd)
        # Public retail parity: commercial disposable account mode with the scoped publishable key, no buyer issuer.
        key=$(publishable_key)
        flag="MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_CHECKOUT_MODE=account MERQLOOM_TEST_DISPOSABLE=yes MEDUSA_PUBLISHABLE_KEY=$key" ;;
      # P1 browser block: the same disposable USD retail as account-usd, so retail reads the native Store API in the
      # PH USD region: a draft or withdrawn product is a confirmed 404, a published one renders its details.
      both-retail) flag="MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_CHECKOUT_MODE=account MERQLOOM_TEST_DISPOSABLE=yes MEDUSA_PUBLISHABLE_KEY=$(publishable_key)" ;;
      # C2-PUB: all three proofs (publish), with disposable USD retail (publish-retail), and retail with publication off.
      publish) flag="MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_C2_PUBLICATION_PROOF=yes" ;;
      publish-retail) flag="MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_C2_PUBLICATION_PROOF=yes MERQLOOM_CHECKOUT_MODE=account MERQLOOM_TEST_DISPOSABLE=yes MEDUSA_PUBLISHABLE_KEY=$(publishable_key)" ;;
      all-retail) flag="MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_C2_PUBLICATION_PROOF=yes MERQLOOM_C3_QUOTE_PROOF=yes MERQLOOM_CHECKOUT_MODE=account MERQLOOM_TEST_DISPOSABLE=yes MEDUSA_PUBLISHABLE_KEY=$(publishable_key)" ;;
      publish-off) flag="-u MERQLOOM_C2_PUBLICATION_PROOF MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_CHECKOUT_MODE=account MERQLOOM_TEST_DISPOSABLE=yes MEDUSA_PUBLISHABLE_KEY=$(publishable_key)" ;;
      both-retail-admin-unset) flag="-u MERQLOOM_MERCHANT_ADMIN_ORIGIN MERQLOOM_C2_SETUP_PROOF=yes MERQLOOM_C2_PRESENTATION_PROOF=yes MERQLOOM_CHECKOUT_MODE=account MERQLOOM_TEST_DISPOSABLE=yes MEDUSA_PUBLISHABLE_KEY=$(publishable_key)" ;;
      *) echo "unknown storefront profile"; exit 1 ;;
    esac
    # shellcheck disable=SC2086
    launch storefront apps/storefront env $flag node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 8000
    ready http://127.0.0.1:8000/sign-in storefront
    ;;
  product) # stage [label]
    label=; [ $# -lt 3 ] || label=$3
    C2_P1_STAGE=$2 C2_P1_LABEL=$label node --test --test-reporter=spec scripts/merchant-product-boundary.test.mjs
    ;;
  suite)
    stage=; [ $# -lt 2 ] || stage=$2
    C2_I_STAGE=$stage node --test --test-reporter=spec $suite
    ;;
  prep)
    C2_I_ROLE=prep C2_I_STEP=$2 node $suite
    ;;
  proxy-reset)
    node -e 'fetch("http://127.0.0.1:19101/reset", { method:"POST" }).then(r => { if (!r.ok) process.exit(1) })'
    ;;
  proxy)
    node -e 'fetch("http://127.0.0.1:19101/mode?name=" + process.argv[1], { method:"POST" }).then(r => r.json()).then(s => { if (s.mode !== process.argv[1]) process.exit(1) })' "$2"
    ;;
  reset)
    halt storefront; halt proxy; halt backend
    sql postgres "drop database mq_c2_setup with (force)"
    sql postgres "create database mq_c2_setup"
    node -e 'const R = require("./apps/storefront/node_modules/ioredis"); const r = new R(process.env.REDIS_URL); r.flushall().then(() => r.disconnect())'
    rm -f /tmp/c2-pub-kit.json /tmp/c2-integration-state.json /tmp/c2-integration-kit /tmp/c2-p1-state.json /tmp/c2-p1-catalog.json /tmp/c2-p1-surfaces-*.json
    install
    ;;
  logs)
    for name in backend storefront proxy; do [ -f /tmp/$name.log ] && { echo "== $name (last 25 lines)"; tail -25 /tmp/$name.log; }; done
    ;;
  *) echo "unknown step $1"; exit 1 ;;
esac
`

main().catch(error => { console.error(error.message); process.exitCode = 1 })
