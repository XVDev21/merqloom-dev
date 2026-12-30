#!/usr/bin/env node
// DX-LIGHT · supervised paired before/after gallery runner (Addendum E). Not admitted: nothing here may be started without a
// written admission from Astra, and the guard below refuses while the Docker guest has under 5 GiB available. Stopping the
// preview storefront to make room needs Xyrel's own approval for that run; this runner never touches it.
//
// It reuses the established DX-A pattern (scripts/dx-a-runner.mjs, unchanged): one disposable worker on an internal network
// with no published ports, tmpfs PostgreSQL, Redis, the synthetic buyer issuer from scripts/c1-buyer-ownership.test.mjs,
// Chromium with playwright-cli, labelled resources and verified cleanup. From the C1-EDIT runner it takes the pid-owned shared
// heavy lock (c5-heavy.lock, which also refuses while a DX-A directory lock is held) and the host/VM guard, unchanged.
//
// Both sides are built from exact commits, read with git archive from the shared object store: no checkout is read or
// changed. Each side gets fresh PostgreSQL, Redis and worker containers, so no state crosses from the baseline to the
// candidate. The browser spec is read from its own pinned commit (scripts/dx-light-browser.js, Q's file).
//
//   node scripts/dx-light-runner.mjs --plan  --baseline <sha> --candidate <sha> --spec <sha> [--phases a,b] [--sides before,after]
//   node scripts/dx-light-runner.mjs --run   --baseline <sha> --candidate <sha> --spec <sha> [--phases a,b] [--sides before,after]
//
// --plan resolves and prints everything, takes no lock and starts nothing. --run is the supervised run.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
// The disposable-run journeys, Q's file: one DX-A-style function expression. (scripts/dx-light-gallery.js is Q's separate host-side passive capture.)
export const SPEC = 'scripts/dx-light-browser.js'
export const SIDES = ['before', 'after']
// Agreed with Q (Addendum E): every phase runs on both sides; on `before` the spec records and photographs only.
export const PHASES = ['guest', 'favorites', 'keyboard', 'no-js', 'zoom', 'desktop', 'signed-in', 'conflict']
// Memory caps per container, MiB. They are fixed here and change only by a reviewed commit.
export const CAPS = { postgres:512, redis:128, worker:3584, probe:64 }
export const HEAPS = { backendBuild:2560, storefrontBuild:2048 }
// The guard, unchanged from the C1-EDIT runner: host ≥ 2 GiB, guest ≥ 5 GiB, PSI some avg10 < 5, no swap-out; two samples a minute apart.
export const GUARD = { hostGiB:2, guestGiB:5, psi:5, swaps:0, gapMs:55_000 }
export const LIMITS = { defaultSeconds:5400, maxSeconds:7200, stepMs:1_800_000 }
export const PLAYWRIGHT_CLI = '@playwright/cli@0.1.24'
export const POSTGRES = 'postgres:16-alpine'
export const REDIS = 'redis:7-alpine'

const sha = /^[0-9a-f]{40}$/
export function options(argv) {
  const result = { mode:undefined, baseline:undefined, candidate:undefined, spec:undefined, phases:PHASES, sides:SIDES, seconds:LIMITS.defaultSeconds }
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index]
    const value = () => {
      if (index + 1 >= argv.length || argv[index + 1].startsWith('--')) throw new Error(`${flag} needs a value`)
      return argv[++index]
    }
    if (flag === '--plan' || flag === '--run') {
      if (result.mode) throw new Error('Give one of --plan or --run')
      result.mode = flag.slice(2)
    } else if (flag === '--baseline') result.baseline = value()
    else if (flag === '--candidate') result.candidate = value()
    else if (flag === '--spec') result.spec = value()
    else if (flag === '--phases') result.phases = value().split(',')
    else if (flag === '--sides') result.sides = value().split(',')
    else if (flag === '--timeout') result.seconds = Number(value())
    else throw new Error(`Unknown option ${flag}`)
  }
  if (!result.mode) throw new Error('Give one of --plan or --run')
  for (const name of ['baseline', 'candidate', 'spec']) {
    if (!sha.test(result[name] ?? '')) throw new Error(`--${name} must be a full 40-character commit id`)
  }
  const unique = list => new Set(list).size === list.length
  if (!result.phases.length || !unique(result.phases) || result.phases.some(phase => !PHASES.includes(phase))) {
    throw new Error(`--phases must be distinct names from ${PHASES.join(', ')}`)
  }
  if (!result.sides.length || !unique(result.sides) || result.sides.some(side => !SIDES.includes(side))) {
    throw new Error(`--sides must be distinct names from ${SIDES.join(', ')}`)
  }
  result.sides = SIDES.filter(side => result.sides.includes(side)) // the baseline always runs first
  if (!Number.isSafeInteger(result.seconds) || result.seconds < 600 || result.seconds > LIMITS.maxSeconds) {
    throw new Error(`--timeout must be 600-${LIMITS.maxSeconds} seconds`)
  }
  return result
}

export const totalCap = () => CAPS.postgres + CAPS.redis + CAPS.worker

// Addendum G: swap is capped at the memory cap, so a container can't push the Docker VM into swap; it is killed instead, and reported.
export function memoryArgs(name) {
  if (!Object.hasOwn(CAPS, name)) throw new Error('memoryArgs: unknown container ' + name)
  return ['--memory', CAPS[name] + 'm', '--memory-swap', CAPS[name] + 'm']
}

// Each container's cgroup v2 peak and whether the kernel killed it for memory. An unreadable value is unknown (null), never zero.
export function readMemory(containers, exec = args => spawnSync('docker', args, { encoding:'utf8', timeout:30_000 })) {
  return Object.entries(containers).map(([name, container]) => {
    const inspected = exec(['inspect', '-f', '{{.State.OOMKilled}}', container])
    const flag = inspected.status === 0 ? String(inspected.stdout).trim() : ''
    const peak = exec(['exec', container, 'cat', '/sys/fs/cgroup/memory.peak'])
    const bytes = peak.status === 0 ? Number(String(peak.stdout).trim()) : Number.NaN
    return { name, container, cap:CAPS[name], peakMiB:Number.isFinite(bytes) && bytes > 0 ? Math.round(bytes / 1048576) : null,
      oom:flag === 'true' ? true : flag === 'false' ? false : null }
  })
}

// The spec is one function expression, like scripts/dx-a-browser.js. Comment lines are dropped and the rest must be the function.
export function loadSpec(source) {
  const body = String(source).split('\n').filter(line => !line.trimStart().startsWith('//')).join('\n').trim()
  if (!/^async\s+page\s*=>\s*\{/.test(body) || !body.endsWith('}')) throw new Error(`${SPEC} must be one "async page => { ... }" expression`)
  return body
}

// One phase file for playwright-cli run-code. The spec reads globalThis.DXL; on `before` it must only record.
export function phaseScript(spec, { phase, side, ref }) {
  if (!PHASES.includes(phase) || !SIDES.includes(side) || !sha.test(ref)) throw new Error('phaseScript: bad phase, side or ref')
  const context = { phase, side, before:side === 'before', ref, store:'http://127.0.0.1:8000', out:`/work/out/${side}` }
  return `async page => {\n  globalThis.DXL = ${JSON.stringify(context)}\n  return await (${spec})(page)\n}\n`
}

// The phase's own answer, parsed from the playwright-cli output (addendum I). Exactly one "### Result" block and no "### Error";
// the block is the spec's JSON for this phase and side, with findings an array of text. The candidate passes only with no
// findings; the baseline's findings are observations, returned for the log. Anything malformed or misleading fails either side.
export function phaseResult(output, { phase, side }) {
  const text = String(output)
  const fail = reason => ({ ok:false, reason })
  if (text.includes('### Error')) return fail('the CLI reported an error: ' + text.slice(text.indexOf('### Error')).split('\n').slice(0, 2).join(' ').slice(0, 300))
  const blocks = text.split('### Result\n').length - 1
  if (blocks !== 1) return fail(`expected one Result block, found ${blocks}`)
  const raw = text.slice(text.indexOf('### Result\n') + '### Result\n'.length).split(/\n### /)[0].trim()
  let result
  try { result = JSON.parse(raw) } catch { return fail('the Result is not JSON: ' + raw.slice(0, 200)) }
  if (!result || typeof result !== 'object' || Array.isArray(result)) return fail('the Result is not an object')
  if (result.phase !== phase || result.side !== side) return fail(`the Result is for ${result.phase}/${result.side}, not ${phase}/${side}`)
  const { findings, seen = {} } = result
  if (!Array.isArray(findings) || !findings.every(item => typeof item === 'string')) return fail('the Result has no findings array of text')
  if (side === 'after' && findings.length) return fail(`${findings.length} candidate finding(s): ${findings.join('; ').slice(0, 500)}`)
  return { ok:true, findings, seen }
}

export function names(id) {
  if (!/^[0-9a-f]{12}$/.test(id)) throw new Error('names: bad run id')
  const namespace = 'dxl-' + id
  const side = which => ({ postgres:`${namespace}-${which}-pg`, redis:`${namespace}-${which}-redis`, worker:`${namespace}-${which}-worker` })
  return { label:'merqloom.dxl=' + id, namespace, network:namespace + '-net', dependencies:namespace + ':dependencies',
    browser:namespace + ':browser', before:side('before'), after:side('after') }
}

const kib = (text, key) => {
  const match = new RegExp(`^${key}:\\s+(\\d+) kB`, 'm').exec(String(text))
  return match ? Number(match[1]) : Number.NaN
}
export const guardPasses = s => s.host >= GUARD.hostGiB && s.guest >= GUARD.guestGiB && s.psi < GUARD.psi && s.swaps === GUARD.swaps
export const describeSample = s => `host ${s.host.toFixed(2)} GiB, guest ${s.guest.toFixed(2)} GiB, PSI ${s.psi}, swap-out ${s.swaps}`

// The shared heavy lock: a file created exclusively. A DX-A run holds the same path as a directory, which also refuses here.
export function acquireLock(lock, owner) {
  let fd
  try { fd = fs.openSync(lock, 'wx') } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`the shared heavy lock is held (${lock}); no heavy run starts`)
    throw error
  }
  fs.writeSync(fd, JSON.stringify({ pid:process.pid, owner, started:new Date().toISOString() }) + '\n')
  fs.closeSync(fd)
  return () => {
    try { if (JSON.parse(fs.readFileSync(lock, 'utf8')).pid === process.pid) fs.unlinkSync(lock) } catch { /* gone or not ours */ }
  }
}

// Runs inside each side's worker. Taken from the DX-A worker's build, stack and plain-shop storefront cases, with this run's
// heaps; the merchant, supplier and order cases are not used here.
export const workerScript = String.raw`
set -euo pipefail
cd /workspace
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
    DATABASE_URL="$DATABASE_SERVER/build_only?sslmode=disable" NODE_OPTIONS=--max-old-space-size=${HEAPS.backendBuild} pnpm --dir apps/backend build
    NODE_OPTIONS=--max-old-space-size=${HEAPS.storefrontBuild} pnpm --dir apps/storefront build
    DATABASE_URL="$DATABASE_SERVER/postgres?sslmode=disable" node scripts/container/wait-dependencies.cjs
    ;;
  stack)
    launch issuer /workspace node scripts/c1-buyer-ownership.test.mjs issuer /tmp/issuer.key /tmp/issuer.pem
    NODE_EXTRA_CA_CERTS=/tmp/issuer.pem ready https://buyer.example.test/.well-known/openid-configuration issuer
    db=c1_buyer_binding_fresh
    sql postgres "create database $db"
    sql $db "alter database $db set merqloom.c1_buyer_binding = 'enabled'"
    export DATABASE_URL="$DATABASE_SERVER/$db?sslmode=disable"
    export MERQLOOM_C1_BINDING_DATABASE_URL="$DATABASE_URL" MERQLOOM_C1_BINDING_PROOF=yes MERQLOOM_C1_CART_TRANSFER_PROOF=yes
    export MERQLOOM_C1_BINDING_ISSUER=https://buyer.example.test/ MERQLOOM_C1_BINDING_SECRET="$C6_BINDING_SECRET"
    pnpm --dir apps/backend exec medusa db:migrate >>/tmp/migrate.log 2>&1 || { tail -20 /tmp/migrate.log; exit 1; }
    export MERQLOOM_C1_BINDING_STORE=$(sql $db "select id from store")
    export MERQLOOM_C1_BINDING_CHANNEL=$(sql $db "select default_sales_channel_id from store")
    # Addendum I: the existing UX-003 workspace products (direct, one variant, stocked, PHP), as scripts/mq401-runner.mjs does,
    # so a card can offer quick add. Same seed on both sides; a failed or unfinished seed stops the side.
    UX003_DEMO_STORE_ID="$MERQLOOM_C1_BINDING_STORE" UX003_CONFIRM=workspace-essentials pnpm --dir apps/backend exec medusa exec ./src/scripts/ux003-demo-catalog.ts >>/tmp/fixture.log 2>&1 || { tail -30 /tmp/fixture.log; exit 1; }
    grep -q UX003_DEMO_CATALOG_COMPLETE /tmp/fixture.log || { echo "UX-003 seed did not complete"; tail -30 /tmp/fixture.log; exit 1; }
    launch backend apps/backend/.medusa/server env NODE_ENV=production node ../../node_modules/@medusajs/cli/cli.js start --host 127.0.0.1 --port 19001
    ready http://127.0.0.1:19001/health backend
    node scripts/c6-fixtures.mjs public
    ;;
  storefront)
    export MERQLOOM_C1_BINDING_STORE=$(fact storeId) MERQLOOM_C1_BINDING_CHANNEL=$(fact channelId)
    launch storefront apps/storefront env NODE_ENV=production MEDUSA_BACKEND_URL=http://127.0.0.1:19001 MEDUSA_PUBLISHABLE_KEY="$(fact defaultKey)" \
      MERQLOOM_CHECKOUT_MODE=simulation MERQLOOM_TEST_DISPOSABLE=yes NODE_EXTRA_CA_CERTS=/tmp/issuer.pem APP_BASE_URL=http://127.0.0.1:8000 \
      AUTH0_DOMAIN=buyer.example.test AUTH0_CLIENT_ID=synthetic-client MERQLOOM_C1_CART_TRANSFER_PROOF=yes \
      MERQLOOM_C1_BINDING_SECRET="$C6_BINDING_SECRET" MERQLOOM_C1_BINDING_ISSUER=https://buyer.example.test/ \
      node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 8000
    ready http://127.0.0.1:8000/store storefront
    ;;
  *) echo "unknown step $1"; exit 2 ;;
esac
`

// Per-run disposable secrets, written only to a 0600 file in a private temporary directory and passed with --env-file.
export function environment() {
  const hex = () => randomBytes(32).toString('hex')
  const password = randomBytes(24).toString('hex')
  return {
    POSTGRES_PASSWORD:password, DATABASE_SERVER:`postgres://postgres:${password}@postgres:5432`,
    REDIS_URL:'redis://redis:6379', MERQLOOM_REDIS_URL:'redis://redis:6379', MEDUSA_DISABLE_TELEMETRY:'true',
    NEXT_TELEMETRY_DISABLED:'1', MERQLOOM_LOOPBACK_HTTP:'true', MERQLOOM_CHECKOUT_SECRET:hex(),
    C6_BINDING_SECRET:hex(), AUTH0_CLIENT_SECRET:hex(), AUTH0_SECRET:hex(), JWT_SECRET:hex(), COOKIE_SECRET:hex(),
    STORE_CORS:'http://127.0.0.1:8000', ADMIN_CORS:'http://127.0.0.1:19001', AUTH_CORS:'http://127.0.0.1:19001',
  }
}

// Copies a side's screenshots before its containers are removed, on success or failure. A failed side's folder is named
// <side>-incomplete and carries INCOMPLETE.txt with the stage it stopped at. It never throws: the run's first failure stays the reported one.
export function collectShots({ worker, dest, side, failure, exec = args => spawnSync('docker', args, { encoding:'utf8', timeout:120_000 }) }) {
  const dir = path.join(dest, failure ? `${side}-incomplete` : side)
  let copied = false
  try {
    fs.mkdirSync(dir, { recursive:true })
    if (failure) {
      const reason = String(failure.message ?? '').split('\n')[0].slice(0, 200)
      fs.writeFileSync(path.join(dir, 'INCOMPLETE.txt'), `INCOMPLETE: ${side} stopped at ${failure.stage}. ${reason}\n` +
        'This folder holds only the screenshots taken before the stop; the remaining phases did not run.\n')
    }
    copied = exec(['cp', worker + ':/work/out/.', dir]).status === 0
  } catch { copied = false }
  return { dir, copied, complete:!failure }
}

export function planText(o, pins) {
  return [
    'DX-LIGHT paired gallery run plan (nothing started)',
    `  baseline  ${o.baseline} (side before: record only)`,
    `  candidate ${o.candidate} (side after)`,
    `  spec      ${o.spec}:${SPEC} blob ${pins.specBlob}`,
    `  runner    ${pins.runner} blob ${pins.runnerBlob}`,
    `  sides     ${o.sides.join(', ')}; phases ${o.phases.join(', ')}`,
    `  caps MiB  postgres ${CAPS.postgres}, redis ${CAPS.redis}, worker ${CAPS.worker} (total ${totalCap()}); guard probe ${CAPS.probe}`,
    `  heaps MiB backend build ${HEAPS.backendBuild}, storefront build ${HEAPS.storefrontBuild}`,
    `  guard     host >= ${GUARD.hostGiB} GiB, guest >= ${GUARD.guestGiB} GiB, PSI < ${GUARD.psi}, swap-out ${GUARD.swaps}; two samples a minute apart`,
    `  deadline  ${o.seconds} s; images ${POSTGRES}, ${REDIS}, ${PLAYWRIGHT_CLI} with Debian chromium`,
    '  network   one --internal network, no published ports; the network is used only while building the two images',
    '  lock      merqloom-handoffs/c5-heavy.lock, pid-owned, released on every exit',
  ].join('\n')
}

function run(command, args, extra = {}) {
  const result = spawnSync(command, args, { cwd, encoding:'utf8', timeout:60_000, maxBuffer:64 * 1024 ** 2, ...extra })
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 2).join(' ')} failed: ${String(result.stderr ?? '').trim().slice(-400)}`)
  return Buffer.isBuffer(result.stdout) ? result.stdout : result.stdout?.trim()
}
const git = (...args) => run('git', args)
const docker = (args, extra) => run('docker', args, extra)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function main() {
  const o = options(process.argv.slice(2))
  for (const name of ['baseline', 'candidate', 'spec']) {
    if (git('rev-parse', '--verify', o[name] + '^{commit}') !== o[name]) throw new Error(`--${name} ${o[name]} is not a commit here`)
  }
  const spec = loadSpec(git('show', `${o.spec}:${SPEC}`))
  const self = path.relative(cwd, fileURLToPath(import.meta.url))
  if (git('status', '--porcelain', '--', self)) throw new Error(`Commit ${self} first: the plan pins the runner's own blob`)
  const pins = { specBlob:git('rev-parse', `${o.spec}:${SPEC}`), runner:git('rev-parse', 'HEAD'), runnerBlob:git('rev-parse', `HEAD:${self}`) }
  console.log(planText(o, pins))
  if (o.mode === 'plan') return

  const id = randomBytes(6).toString('hex')
  const n = names(id)
  const handoffs = path.join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'merqloom-handoffs')
  const release = acquireLock(path.join(handoffs, 'c5-heavy.lock'), `${n.namespace} S DX-LIGHT from ${cwd}`)
  let child, interrupted = false, scratch, shots
  const oomed = []
  const stop = () => { interrupted = true; child?.kill('SIGTERM') }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const deadline = setTimeout(() => { console.error(`deadline of ${o.seconds} s reached`); stop() }, o.seconds * 1000)
  const stream = (args, { timeout = LIMITS.stepMs } = {}) => new Promise((resolve, reject) => {
    if (interrupted) return reject(new Error('interrupted'))
    child = spawn('docker', args, { cwd, stdio:['ignore', 'pipe', 'pipe'] })
    let output = ''
    for (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) from.on('data', chunk => { output += chunk; to.write(chunk) })
    const timer = setTimeout(() => child.kill('SIGTERM'), timeout)
    child.once('error', reject)
    child.once('close', code => {
      clearTimeout(timer)
      child = undefined
      if (code === 0 && !interrupted) resolve(output)
      else reject(new Error(`${args.slice(-3).join(' ')} failed`))
    })
  })
  const listed = kind => {
    const result = spawnSync('docker', [kind, 'ls', ...(kind === 'container' ? ['-a'] : []), '-q', '--filter', 'label=' + n.label], { encoding:'utf8' })
    if (result.status !== 0) throw new Error(`docker ${kind} ls failed during cleanup`)
    return result.stdout.trim()
  }
  const removeSide = side => spawnSync('docker', ['rm', '-f', ...Object.values(n[side])], { stdio:'ignore' })
  try {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'merqloom-dxl-'))
    shots = path.join(handoffs, `dx-light-shots-${id}`)
    const archive = (ref, paths) => run('git', ['archive', ref, '--', ...paths], { encoding:'buffer', timeout:120_000 })
    const manifests = ['Dockerfile', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'apps/backend/package.json', 'apps/storefront/package.json']
    for (const file of manifests) {
      if (git('rev-parse', `${o.baseline}:${file}`) !== git('rev-parse', `${o.candidate}:${file}`)) throw new Error(`${file} differs between the sides; one dependency image would not fit both`)
    }
    docker(['build', '--target', 'dependencies', '--label', n.label, '-t', n.dependencies, '-'],
      { input:archive(o.candidate, manifests), timeout:900_000, stdio:['pipe', 'inherit', 'inherit'] })
    docker(['build', '--label', n.label, '-t', n.browser, '-'], { timeout:900_000, stdio:['pipe', 'inherit', 'inherit'], input:[
      `FROM ${n.dependencies}`,
      'RUN apt-get -o Acquire::Retries=8 update && apt-get -o Acquire::Retries=8 install -y --no-install-recommends chromium fonts-dejavu-core && rm -rf /var/lib/apt/lists/*',
      `RUN npm install --global ${PLAYWRIGHT_CLI}`,
      `RUN mkdir -p /work/.playwright /work/out && printf '%s' '{"browser":{"browserName":"chromium","launchOptions":{"executablePath":"/usr/bin/chromium"}}}' > /work/.playwright/cli.config.json`,
    ].join('\n') })

    // The guard runs after the image builds and before any service: two samples a minute apart, both must pass.
    const sample = async () => {
      const host = kib(fs.readFileSync('/proc/meminfo', 'utf8'), 'MemAvailable') / 1048576
      const guestText = spawnSync('docker', ['run', '--rm', '--label', n.label, ...memoryArgs('probe'), '--network', 'none',
        n.browser, 'grep', 'MemAvailable', '/proc/meminfo'], { encoding:'utf8', timeout:60_000 }).stdout
      const guest = kib(guestText, 'MemAvailable') / 1048576
      const psi = Number(/^some avg10=([\d.]+)/m.exec(fs.readFileSync('/proc/pressure/memory', 'utf8'))?.[1] ?? Number.NaN)
      const swapped = () => Number(/^pswpout (\d+)/m.exec(fs.readFileSync('/proc/vmstat', 'utf8'))?.[1] ?? Number.NaN)
      const before = swapped()
      await sleep(5000)
      return { host, guest, psi, swaps:swapped() - before }
    }
    console.log("Waiting 90 seconds for image-build memory pressure to settle before sampling")
    await sleep(90000)
    const first = await sample()
    if (!guardPasses(first)) throw new Error(`guard failed (first sample): ${describeSample(first)}`)
    await sleep(GUARD.gapMs)
    const second = await sample()
    if (!guardPasses(second)) throw new Error(`guard failed (second sample): ${describeSample(second)}`)
    console.log(`guard passed twice, a minute apart: ${describeSample(second)}`)

    docker(['network', 'create', '--internal', '--label', n.label, n.network])
    const envFile = path.join(scratch, 'proof.env')
    run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-keyout', path.join(scratch, 'issuer.key'),
      '-out', path.join(scratch, 'issuer.pem'), '-subj', '/CN=buyer.example.test', '-addext', 'subjectAltName=DNS:buyer.example.test'])
    fs.writeFileSync(path.join(scratch, 'dxl.sh'), workerScript)
    fs.mkdirSync(shots)

    for (const side of o.sides) {
      const ref = side === 'before' ? o.baseline : o.candidate
      const c = n[side]
      // Fresh secrets, database, cache and browser profile per side.
      fs.writeFileSync(envFile, Object.entries(environment()).map(([key, value]) => `${key}=${value}\n`).join(''), { mode:0o600 })
      const common = ['--detach', '--network', n.network, '--label', n.label]
      let stage = 'containers', failure = null
      try {
      docker(['run', ...common, '--name', c.postgres, '--network-alias', 'postgres', ...memoryArgs('postgres'),
        '--tmpfs', '/var/lib/postgresql/data', '--env-file', envFile, POSTGRES])
      docker(['run', ...common, '--name', c.redis, '--network-alias', 'redis', ...memoryArgs('redis'), REDIS])
      docker(['run', ...common, '--name', c.worker, ...memoryArgs('worker'), '--add-host', 'buyer.example.test:127.0.0.1',
        '--env-file', envFile, '--entrypoint', 'sleep', n.browser, 'infinity'])
      docker(['cp', '-', c.worker + ':/workspace'], { input:archive(ref, []), timeout:120_000 })
      for (const name of ['issuer.key', 'issuer.pem', 'dxl.sh']) docker(['cp', path.join(scratch, name), c.worker + ':/tmp/' + name])
      const step = name => stream(['exec', c.worker, 'bash', '/tmp/dxl.sh', name])
      console.log(`\n== ${side}: ${ref}`)
      stage = 'build'
      await step('build')
      stage = 'stack'
      await step('stack')
      stage = 'storefront'
      await step('storefront')
      const cli = (...rest) => stream(['exec', '-w', '/work', c.worker, 'playwright-cli', ...rest], { timeout:900_000 })
      stage = 'open'
      await cli('open', 'http://127.0.0.1:8000/store')
      for (const phase of o.phases) {
        stage = `phase ${phase}`
        fs.writeFileSync(path.join(scratch, 'phase.js'), phaseScript(spec, { phase, side, ref }))
        docker(['cp', path.join(scratch, 'phase.js'), c.worker + ':/work/phase.js'])
        console.log(`\n== ${side} browser: ${phase}`)
        const result = phaseResult(await cli('run-code', '--filename=phase.js'), { phase, side })
        if (!result.ok) throw new Error(`${side} phase ${phase} failed: ${result.reason}`)
        if (result.findings.length) console.log(`${side} observations (${phase}): ${JSON.stringify(result.findings)}`)
      }
      } catch (error) {
        failure = { stage, message:String(error?.message ?? error) }
        throw error
      } finally {
        const kept = collectShots({ worker:c.worker, dest:shots, side, failure })
        console.log(kept.copied ? `${side} screenshots${kept.complete ? '' : ' (INCOMPLETE, stopped at ' + failure.stage + ')'} copied to ${kept.dir}` : `${side}: no screenshots to copy`)
        const memory = readMemory(c)
        for (const item of memory) console.log(`${side} memory ${item.name}: peak ${item.peakMiB ?? 'unknown'} MiB of ${item.cap}; OOM ${item.oom ?? 'unknown'}`)
        const killed = memory.filter(item => item.oom === true).map(item => item.name)
        if (killed.length) { oomed.push(`${side}: ${killed.join(', ')}`); console.error(`${side}: oom killed ${killed.join(', ')}`); process.exitCode = 1 }
        removeSide(side)
      }
    }
    if (oomed.length) throw new Error(`a container was oom killed (${oomed.join('; ')}); the run does not pass`)
    console.log(`\nPASS DX-LIGHT paired gallery: ${o.sides.join(' and ')}, phases ${o.phases.join(', ')}.`)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  } finally {
    clearTimeout(deadline)
    if (scratch) fs.rmSync(scratch, { recursive:true, force:true })
    try {
      for (const [kind, remove] of [['container', ['rm', '-f']], ['network', ['network', 'rm']], ['image', ['image', 'rm', '-f']]]) {
        const list = listed(kind)
        if (list) spawnSync('docker', [...remove, ...list.split('\n')], { stdio:'ignore' })
      }
      if (['container', 'network', 'image'].some(kind => listed(kind))) throw new Error('Disposable resources remain for ' + n.label)
      console.log('Disposable containers, network and images removed; cleanup verified.')
    } catch (error) { console.error(error.message); process.exitCode = 1 }
    release()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main().catch(error => { console.error(error.message); process.exitCode = 1 })
}
