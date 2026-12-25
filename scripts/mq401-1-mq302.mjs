#!/usr/bin/env node
// MQ-401-1: re-run the MQ-302 demo (scripts/mq302-demo-browser.js with its unchanged fixture) on its own disposable stack.
// The steps follow docs/verification/MQ-302-DEMO-OPERATOR.md and scripts/mq302-demo-run.sh, with three differences: the
// image is built from HEAD (no source mounts), Chromium and playwright-cli are baked into it, and the network is internal.
//   node scripts/mq401-1-mq302.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
const id = randomBytes(8).toString('hex')
const namespace = 'mq401-1-' + id
const label = 'merqloom.test=' + namespace
const [network, app, postgres, redis] = ['net', 'app', 'postgres', 'redis'].map(part => `${namespace}-${part}`)
const images = [namespace + ':build', namespace + ':demo']

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd, encoding:'utf8', timeout:120_000, maxBuffer:64 * 1024 ** 2, ...options })
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 3).join(' ')} failed: ${String(result.stderr || result.stdout || result.error).trim().slice(-1500)}`)
  return result.stdout
}
const docker = (args, options) => run('docker', args, options)
const git = (...args) => run('git', args).trim()

assert.equal(git('status', '--porcelain'), '', 'commit the inputs first: the image is built from HEAD')
const handoffs = join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'merqloom-handoffs')
const lock = join(handoffs, 'c5-heavy.lock')
const results = join(handoffs, `mq401-1-mq302-${id}`)

const secret = () => randomBytes(32).toString('hex')
const password = secret()
const url = `postgresql://merqloom:${password}@postgres:5432/mq203a_proof?sslmode=disable`
const storeOrigin = 'http://127.0.0.1:18000', adminOrigin = 'http://127.0.0.1:19001'
const proof = {
  DATABASE_URL:url, MQ203A_PROOF_DATABASE_URL:url, REDIS_URL:'redis://redis:6379', JWT_SECRET:secret(), COOKIE_SECRET:secret(),
  AUTH_MFA_ENCRYPTION_KEY:secret(), MERQLOOM_CHECKOUT_SECRET:secret(), MERQLOOM_LOOPBACK_HTTP:'true', MERQLOOM_CHECKOUT_MODE:'simulation',
  MEDUSA_DISABLE_TELEMETRY:'true', NEXT_TELEMETRY_DISABLED:'1', MEDUSA_WORKER_MODE:'server', STORE_CORS:storeOrigin, ADMIN_CORS:adminOrigin,
  AUTH_CORS:`${storeOrigin},${adminOrigin}`, MERQLOOM_MQ203A_DISPOSABLE:'yes', MQ203A_PROOF_ORIGIN:adminOrigin,
  MERQLOOM_SUPPLIER_ROUTING_PROOF:'true', MERQLOOM_SUPPLIER_DISPATCH_PROOF:'true', MERQLOOM_SUPPLIER_MERCHANT_RETRY_PROOF:'true',
  MERQLOOM_SUPPLIER_OWNER_FILE:'/run/mq302/owner.json',
}
const redact = text => [password, proof.JWT_SECRET, proof.COOKIE_SECRET, proof.AUTH_MFA_ENCRYPTION_KEY, proof.MERQLOOM_CHECKOUT_SECRET]
  .reduce((out, value) => out.replaceAll(value, '[redacted]'), text)

// env values reach a container through --env NAME, so none is on a command line.
const inApp = (script, { env = {}, detach = false, workdir = '/workspace', ...options } = {}) =>
  docker(['exec', ...(detach ? ['-d'] : ['-i']), '-w', workdir, ...Object.keys({ ...proof, ...env }).flatMap(name => ['--env', name]),
    app, 'sh', '-c', script], { env:{ ...process.env, ...proof, ...env }, ...options })
const write = (path, text) => inApp(`umask 077; cat > ${path}`, { input:text })
const read = path => JSON.parse(inApp(`cat ${path}`))
async function until(what, probe, seconds = 90) {
  for (let second = 0; second < seconds; second++) {
    try { probe(); return } catch { await new Promise(resolve => setTimeout(resolve, 1000)) }
  }
  throw new Error(what + ' did not become ready')
}
const answers = address => () => inApp(`node -e 'fetch("${address}").then(r=>{if(!r.ok)process.exitCode=1}).catch(()=>process.exitCode=1)'`)

const summary = []
const note = line => { summary.push(line); console.log(line) }
const fixture = stage => note(inApp(`node scripts/mq302-demo-fixture.mjs ${stage}`, { env:{ MQ302_DISPOSABLE:'yes' } }).trim())
const browser = (args, options) => inApp(`playwright-cli -s=mq302 ${args}`, { workdir:'/run/mq302', timeout:600_000, ...options })
function stage(name) {
  const input = { stage:name, actors:read('/run/mq302/actors.json'), order:name === 'orders' ? undefined : read('/run/mq302/order.json') }
  write(`/run/mq302/stage-${name}.js`, git('show', 'HEAD:scripts/mq302-demo-browser.js').replace('__DEMO_INPUT__', () => JSON.stringify(input)))
  const [header, result] = browser(`run-code --filename=stage-${name}.js`).split('\n')
  if (header !== '### Result') throw new Error(`browser stage ${name} failed: ${redact(browser(`console`)).slice(-800)} ${header} ${result}`)
  note(JSON.stringify(JSON.parse(result)))
}

mkdirSync(lock)
try {
  writeFileSync(join(lock, 'owner'), `${namespace} MQ-401-1 MQ-302 demo from ${cwd} ${new Date().toISOString()}\n`)
  console.log(`Inputs: HEAD ${git('rev-parse', 'HEAD')}`)
  docker(['build', '--target', 'build', '--label', label, '-t', images[0], '-'],
    { input:spawnSync('git', ['archive', 'HEAD'], { cwd, maxBuffer:256 * 1024 ** 2 }).stdout, timeout:1_800_000, stdio:['pipe', 'inherit', 'inherit'] })
  // Network is used only while building; nothing is installed once the containers run.
  docker(['build', '--label', label, '-t', images[1], '-'], { timeout:900_000, stdio:['pipe', 'inherit', 'inherit'], input:[
    'FROM ' + images[0],
    'RUN apt-get -o Acquire::Retries=8 update && apt-get -o Acquire::Retries=8 install -y --no-install-recommends chromium fonts-dejavu-core && rm -rf /var/lib/apt/lists/*',
    'RUN npm install --global @playwright/cli@0.1.24 && mkdir -p /run/mq302',
  ].join('\n') })

  docker(['network', 'create', '--internal', '--label', label, network])
  const common = ['run', '--detach', '--label', label, '--network', network]
  docker([...common, '--name', postgres, '--network-alias', 'postgres', '--memory', '900m', '--tmpfs', '/var/lib/postgresql/data',
    '--env', 'POSTGRES_USER=merqloom', '--env', 'POSTGRES_PASSWORD', '--env', 'POSTGRES_DB=mq203a_proof', 'postgres:16-alpine'],
  { env:{ ...process.env, POSTGRES_PASSWORD:password } })
  docker([...common, '--name', redis, '--network-alias', 'redis', '--memory', '128m', 'redis:7-alpine', 'redis-server', '--save', '', '--appendonly', 'no'])
  docker([...common, '--name', app, '--memory', '2800m', '--cpus', '3', '--shm-size', '128m',
    '--env', 'NODE_OPTIONS=--max-old-space-size=1350', '--entrypoint', 'sleep', images[1], 'infinity'])
  await until('postgres', () => docker(['exec', postgres, 'pg_isready', '-h', '127.0.0.1', '-U', 'merqloom', '-d', 'mq203a_proof']))

  const off = { MERQLOOM_SUPPLIER_ROUTING_PROOF:'false', MERQLOOM_SUPPLIER_DISPATCH_PROOF:'false', MERQLOOM_SUPPLIER_MERCHANT_RETRY_PROOF:'false' }
  inApp('cd apps/backend && pnpm exec medusa db:migrate', { env:off, timeout:900_000 })
  for (const action of ['init-operation', 'link']) {
    inApp('cd apps/backend && pnpm exec medusa exec ./src/scripts/mq203a-routing-fixture.ts', { env:{ MQ203A_FIXTURE_ACTION:action }, timeout:600_000 })
  }
  inApp('cd apps/backend/.medusa/server && NODE_ENV=production exec node ../../node_modules/@medusajs/cli/cli.js start --host 127.0.0.1 --port 19001 >/run/mq302/backend.log 2>&1', { detach:true })
  await until('backend', answers(adminOrigin + '/health'))
  write('/run/mq302/playwright.json', JSON.stringify({ browser:{ browserName:'chromium',
    launchOptions:{ executablePath:'/usr/bin/chromium', args:['--no-sandbox', '--disable-dev-shm-usage'] } } }))

  fixture('prepare')
  inApp('cd apps/storefront && exec node --env-file=/run/mq302/storefront.env node_modules/next/dist/bin/next start -H 127.0.0.1 -p 18000 >/run/mq302/storefront.log 2>&1', { detach:true })
  await until('storefront', answers(storeOrigin + '/store'))
  browser('open --config=playwright.json')
  stage('orders')
  fixture('before-dispatch')
  for (let attempt = 0; attempt < 2; attempt++) {
    inApp('cd apps/backend && pnpm exec medusa exec ./src/scripts/mq203a-routing-fixture.ts', { env:{ MQ203A_FIXTURE_ACTION:'dispatch-scan' }, timeout:600_000 })
  }
  fixture('after-dispatch')
  stage('accepted')
  fixture('ship')
  stage('shipped')
  note('PASS MQ-302 demo')
} catch (error) {
  console.error(redact(error.message))
  for (const log of ['backend', 'storefront']) {
    const tail = spawnSync('docker', ['exec', app, 'tail', '-n', '30', `/run/mq302/${log}.log`], { encoding:'utf8' })
    if (tail.status === 0) console.error(`--- ${log}\n${redact(tail.stdout)}`)
  }
  process.exitCode = 1
} finally {
  mkdirSync(results, { recursive:true })
  writeFileSync(join(results, 'summary.jsonl'), summary.join('\n') + '\n')
  // Only the captures leave the container: the other files hold synthetic credentials.
  const captures = spawnSync('docker', ['exec', app, 'sh', '-c', 'cd /run/mq302 && tar -cf - *.jpg'], { maxBuffer:64 * 1024 ** 2 })
  if (captures.status === 0) spawnSync('tar', ['-xf', '-', '-C', results], { input:captures.stdout })
  console.log(`Results in ${results}`)
  for (const name of [app, redis, postgres]) spawnSync('docker', ['rm', '--force', '--volumes', name], { encoding:'utf8' })
  spawnSync('docker', ['network', 'rm', network], { encoding:'utf8' })
  spawnSync('docker', ['image', 'rm', '--force', ...images.toReversed()], { encoding:'utf8' })
  const left = [['ps', '-aq'], ['network', 'ls', '-q'], ['image', 'ls', '-q']].filter(args => docker([...args, '--filter', 'label=' + label]).trim())
  if (left.length) { console.error('Disposable resources remain for ' + label); process.exitCode = 1 }
  else console.log('Disposable containers, network and images removed; cleanup verified.')
  rmSync(lock, { recursive:true, force:true })
}
