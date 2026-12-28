#!/usr/bin/env node
// QA-01: the buyer journey on the committed HEAD, in the same disposable stack as scripts/dx-a-runner.mjs (internal network,
// no published ports, tmpfs database, synthetic issuer). The stack script and the issuer wiring are read from the DX-A files.
//   node scripts/qa-01-runner.mjs
// Screens, results and a gallery go to the handoff folder. A product finding is recorded, not a runner failure.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from './visual-progress.mjs'

const cwd = fileURLToPath(new URL('../', import.meta.url))
const source = name => readFileSync(join(cwd, 'scripts', name), 'utf8')
function between(name, start, end) {
  const text = source(name), from = text.indexOf(start), to = text.indexOf(end, from + start.length)
  if (from < 0 || to < 0) throw new Error(`${name} changed: cannot find ${start.trim()}`)
  return text.slice(from, to)
}

// ${OWNER} and ${PLAIN} stand for shell array expansions, which a template literal cannot hold.
const extraCases = String.raw`  qa-storefront) # account | ownership: account mode as accepted, with or without the proof-only cart ownership
    halt storefront
    owner=()
    if [ "$2" != account ]; then owner=(MERQLOOM_C1_CART_TRANSFER_PROOF=yes MERQLOOM_C1_BINDING_SECRET="$C6_BINDING_SECRET"
      MERQLOOM_C1_BINDING_ISSUER=https://buyer.example.test/ MERQLOOM_C1_BINDING_STORE="$(fact storeId)" MERQLOOM_C1_BINDING_CHANNEL="$(fact channelId)"); fi
    launch storefront apps/storefront env NODE_ENV=production MEDUSA_BACKEND_URL=http://127.0.0.1:19001 MEDUSA_PUBLISHABLE_KEY="$(fact defaultKey)" \
      MERQLOOM_CHECKOUT_MODE=account MERQLOOM_TEST_DISPOSABLE=yes NODE_EXTRA_CA_CERTS=/tmp/issuer.pem APP_BASE_URL=http://127.0.0.1:8000 \
      AUTH0_DOMAIN=buyer.example.test AUTH0_CLIENT_ID=synthetic-client "` + '${OWNER}' + String.raw`" \
      node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 8000
    ready http://127.0.0.1:8000/store storefront
    ;;
  qa-backend) # plain | proof: a default install has no cart transfer proof, and the proof changes what the backend allows
    . /tmp/dxa-env.sh
    halt backend
    plain=()
    if [ "$2" = plain ]; then plain=(-u MERQLOOM_C1_CART_TRANSFER_PROOF -u MERQLOOM_C1_BINDING_PROOF -u MERQLOOM_C1_BINDING_DATABASE_URL
      -u MERQLOOM_C1_BINDING_ISSUER -u MERQLOOM_C1_BINDING_SECRET -u MERQLOOM_C1_BINDING_STORE -u MERQLOOM_C1_BINDING_CHANNEL); fi
    launch backend apps/backend/.medusa/server env "` + '${PLAIN}' + String.raw`" NODE_ENV=production node ../../node_modules/@medusajs/cli/cli.js start --host 127.0.0.1 --port 19001
    ready http://127.0.0.1:19001/health backend
    ;;
  qa-loglines) # QA-03: lines in the backend log so far
    wc -l < /tmp/backend.log
    ;;
  qa-lookups) # QA-03: the buyer cart lookups from line $2 on
    tail -n +"$2" /tmp/backend.log | grep 'buyer cart lookup' || true
    ;;
  qa-sql) # QA-03: one query, the first column of its first row (the F4 rules fixture and digest)
    . /tmp/dxa-env.sh
    sql c1_buyer_binding_fresh "$2"
    ;;
  qa-counts) # orders, payment collections, payment sessions, payments, reservations
    . /tmp/dxa-env.sh
    sql c1_buyer_binding_fresh 'select concat_ws($$,$$, (select count(*) from "order"), (select count(*) from payment_collection),
      (select count(*) from payment_session), (select count(*) from payment), (select count(*) from reservation_item))'
    ;;
`
// QA-03 · F4 rules. The fixture makes the most recent guest cart with a line a foreign-owned pointer: it takes the owner of an
// owner cart that has a transfer intent (the same shape as the F4 record's drift fixture). It returns the cart id, or nothing.
export const foreignFixtureSql = 'with picked as (select e.id from "cart" e where e.customer_id is null and e.completed_at is null and not exists (select 1 from guest_transfer_intent g where g.cart_id = e.id) and exists (select 1 from cart_line_item li where li.cart_id = e.id and li.deleted_at is null) order by e.created_at desc limit 1), owner as (select o.customer_id from "cart" o join guest_transfer_intent g on g.cart_id = o.id where o.customer_id is not null limit 1) update "cart" set customer_id = (select customer_id from owner) where id = (select id from picked) and (select customer_id from owner) is not null returning id'
// The foreign cart, read-only check: the cart row (owner, completion, deletion, channel, currency) and every line, deleted ones
// included (quantity, variant, unit price, deletion). A change of owner or lifecycle changes this digest.
export const foreignDigestSql = id => `select md5(coalesce((select string_agg(c.id || ':' || coalesce(c.customer_id, '') || ':' || coalesce(c.completed_at::text, '') || ':' || coalesce(c.deleted_at::text, '') || ':' || coalesce(c.sales_channel_id, '') || ':' || coalesce(c.currency_code, ''), ',') from "cart" c where c.id = '${id}'), '') || '|' || coalesce((select string_agg(li.id || ':' || li.quantity::text || ':' || coalesce(li.variant_id, '') || ':' || coalesce(li.unit_price::text, '') || ':' || coalesce(li.deleted_at::text, ''), ',' order by li.id) from cart_line_item li where li.cart_id = '${id}'), ''))`

// The database checks of the rules. A check that was not computed throws: the run then cannot say the rules passed.
export function databaseChecks({ before, after, noneLookups }) {
  if (!before || !after || !Number.isInteger(noneLookups)) throw new Error('a database check was not computed: the rules cannot be said to pass')
  const short = value => String(value).slice(0, 12)
  return [
    { title:'F4 · Try again is read-only (database): the foreign cart row and every line, deleted ones included, are the same before and after the rules',
      pass:before !== 'none' && after === before, before:short(before), after:short(after), detail:`digest before ${short(before)}; after ${short(after)}` },
    { title:'F4 · Try again answered none (database): exactly one none lookup in the rules phase',
      pass:noneLookups === 1, before:'1', after:String(noneLookups), detail:`none lookups ${noneLookups}` },
  ]
}

// The walkthrough, in order. QA_MODES may name a subset (QA-02 runs account and ownership only, as before).
const walkthrough = ['account', 'ownership', 'saved-cart-setup', 'saved-cart']
export const modes = (process.env.QA_MODES ?? walkthrough.join(',')).split(',')
if (modes.some(mode => !walkthrough.includes(mode))) throw new Error('QA_MODES names a phase that is not in the walkthrough')

export function stackScript() {
  const script = between('dx-a-runner.mjs', 'const workerScript = String.raw`\n', '\n`\n').slice('const workerScript = String.raw`\n'.length)
  const at = script.lastIndexOf('\nesac')
  if (at < 0) throw new Error('dx-a-runner.mjs changed: its stack script has no case statement')
  return script.slice(0, at + 1) + extraCases.replace('"${OWNER}"', () => '"${owner[@]}"').replace('"${PLAIN}"', () => '"${plain[@]}"') + script.slice(at + 1) + '\n'
}

export function browserSpec(phase) {
  const wire = between('dx-a-browser.js', '  const wire = async (context, configured) => {', '  const open = async (')
  const spec = source('qa-01-browser.js').split('\n').filter(line => !line.startsWith('//')).join('\n').trim()
  return `async page => {\n  globalThis.QA = ${JSON.stringify({ phase })}\n  return await (${spec.replace('/* @wire */', () => wire)})(page)\n}`
}

const private_ = text => String(text).replace(/[\w.+-]+@[\w.-]+/g, '(synthetic address)').replace(/\s+/g, ' ').trim()
export function manifest({ id, tested, base, passed, steps, counts, problems, dbChecks = [] }) {
  const findings = steps.length - passed, dbFails = dbChecks.filter(check => !check.pass).length, clip = (text, size) => text.length > size ? text.slice(0, size - 1) + '…' : text
  const before = counts.before.split(','), after = counts.after.split(',')
  return {
    id:'qa-01', title:'Buyer journey, end to end', base, tested, status:'captured',
    environment:'Disposable stack on an internal network, account mode, Chromium', data:'Synthetic catalog, shoppers and sign-in',
    outcome:`${steps.length} steps with their input, expected and observed outcome; ${passed} pass.`,
    limits:['Synthetic sign-in: no real provider was contacted.', 'PHP demo catalog only; commercial USD account mode is not covered.',
      'Ownership steps run a proof-only feature that a default install does not have.',
      ...(problems.length ? [clip(private_(`Browser console or network: ${problems.join(' | ')}`), 600)] : ['No browser console errors or failed requests were seen.'])],
    decision:(findings ? `${findings} finding(s) for the lead: see the steps marked FINDING.` : 'None. No browser finding.') + (dbChecks.length ? ` Database checks ${dbChecks.length - dbFails}/${dbChecks.length} pass${dbFails ? `; ${dbFails} FINDING.` : '.'}` : ''),
    states:steps.map((step, index) => ({ after:`qa-01-shots-${id}/${step.shot}.png`,
      label:clip(private_(`${String(index + 1).padStart(2, '0')} · ${step.mode} · ${step.pass ? 'PASS' : 'FINDING'} · ${step.title}. Input: ${step.input}. Expected: ${step.expected}. Saw: ${step.actual}`), 600) })),
    measures:[...['Orders', 'Payment collections', 'Payment sessions', 'Payments', 'Reservations'].map((label, index) =>
      ({ label:`${label} in the database, before and after all journeys`, before:before[index], after:after[index], source:'qa-counts' })),
      ...dbChecks.map(check => ({ label:check.title, before:check.before, after:check.after, source:'qa-sql' }))],
  }
}

async function main() {
  const run = (command, args, options = {}) => {
    const result = spawnSync(command, args, { cwd, encoding:'utf8', timeout:120_000, maxBuffer:64 * 1024 ** 2, ...options })
    if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 2).join(' ')} failed: ${String(result.stderr ?? '').trim().slice(-400)}`)
    return Buffer.isBuffer(result.stdout) ? result.stdout : result.stdout?.trim()
  }
  const git = (...args) => run('git', args), docker = (args, options) => run('docker', args, options)
  if (git('status', '--porcelain')) throw new Error('Commit the proof inputs first. The runner uses only commits.')
  const tested = git('rev-parse', '--short', 'HEAD'), base = git('rev-parse', '--short', 'origin/main')
  const id = randomBytes(6).toString('hex'), label = 'merqloom.qa01=' + id, namespace = 'qa01-' + id, worker = namespace + '-worker'
  const handoffs = join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'merqloom-handoffs')
  const lock = join(handoffs, 'c5-heavy.lock')
  let child, interrupted = false, scratch
  const stop = () => { interrupted = true; child?.kill('SIGTERM') }
  const stream = args => new Promise((resolve, reject) => {
    child = spawn('docker', args, { cwd, stdio:['ignore', 'pipe', 'pipe'] })
    let output = ''
    for (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) from.on('data', chunk => { output += chunk; to.write(chunk) })
    const timer = setTimeout(() => child.kill('SIGTERM'), 1_800_000)
    child.once('error', reject)
    child.once('close', code => { clearTimeout(timer); child = undefined; code === 0 && !interrupted ? resolve(output) : reject(new Error(`${args.slice(-3).join(' ')} failed`)) })
  })
  const step = (...args) => stream(['exec', worker, 'bash', '/tmp/qa.sh', ...args])
  const listed = kind => docker([kind, 'ls', ...(kind === 'container' ? ['-a'] : []), '-q', '--filter', 'label=' + label])

  mkdirSync(lock)
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    writeFileSync(join(lock, 'owner'), `${namespace} co-engineer QA-01 from ${cwd} ${new Date().toISOString()}\n`)
    scratch = mkdtempSync(join(tmpdir(), 'merqloom-qa01-'))
    const archive = paths => run('git', ['archive', 'HEAD', '--', ...paths], { encoding:'buffer' })
    const manifests = ['Dockerfile', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'apps/backend/package.json', 'apps/storefront/package.json']
    const dependencies = namespace + ':dependencies', image = namespace + ':browser', quiet = { timeout:900_000, stdio:['pipe', 'inherit', 'inherit'] }
    docker(['build', '--target', 'dependencies', '--label', label, '-t', dependencies, '-'], { ...quiet, input:archive(manifests) })
    // Network is used only while building this image.
    docker(['build', '--label', label, '-t', image, '-'], { ...quiet, input:[
      `FROM ${dependencies}`,
      'RUN apt-get -o Acquire::Retries=8 update && apt-get -o Acquire::Retries=8 install -y --no-install-recommends chromium fonts-dejavu-core && rm -rf /var/lib/apt/lists/*',
      'RUN npm install --global @playwright/cli@0.1.24',
      `RUN mkdir -p /work/.playwright /work/out && printf '%s' '{"browser":{"browserName":"chromium","launchOptions":{"executablePath":"/usr/bin/chromium"}}}' > /work/.playwright/cli.config.json`,
    ].join('\n') })
    const network = namespace + '-net'
    docker(['network', 'create', '--internal', '--label', label, network])
    const common = ['--detach', '--network', network, '--label', label], secret = () => randomBytes(32).toString('hex')
    const password = randomBytes(24).toString('hex'), envFile = join(scratch, 'proof.env')
    writeFileSync(envFile, Object.entries({
      POSTGRES_PASSWORD:password, DATABASE_SERVER:`postgres://postgres:${password}@postgres:5432`,
      REDIS_URL:'redis://redis:6379', MERQLOOM_REDIS_URL:'redis://redis:6379', MEDUSA_DISABLE_TELEMETRY:'true',
      NEXT_TELEMETRY_DISABLED:'1', MERQLOOM_LOOPBACK_HTTP:'true', MERQLOOM_CHECKOUT_SECRET:secret(), C6_BINDING_SECRET:secret(),
      AUTH0_CLIENT_SECRET:secret(), AUTH0_SECRET:secret(), JWT_SECRET:secret(), COOKIE_SECRET:secret(),
      STORE_CORS:'http://127.0.0.1:8000', ADMIN_CORS:'http://127.0.0.1:19001', AUTH_CORS:'http://127.0.0.1:19001',
    }).map(([key, value]) => `${key}=${value}\n`).join(''), { mode:0o600 })
    docker(['run', ...common, '--name', namespace + '-pg', '--network-alias', 'postgres', '--memory', '768m', '--tmpfs', '/var/lib/postgresql/data', '--env-file', envFile, 'postgres:16-alpine'])
    docker(['run', ...common, '--name', namespace + '-redis', '--network-alias', 'redis', '--memory', '128m', 'redis:7-alpine'])
    docker(['run', ...common, '--name', worker, '--memory', '8g', '--add-host', 'buyer.example.test:127.0.0.1',
      '--tmpfs', '/run/c6:mode=0700', '--env-file', envFile, '--entrypoint', 'sleep', image, 'infinity'])
    docker(['cp', '-', worker + ':/workspace'], { input:archive([]) })
    run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-keyout', join(scratch, 'issuer.key'),
      '-out', join(scratch, 'issuer.pem'), '-subj', '/CN=buyer.example.test', '-addext', 'subjectAltName=DNS:buyer.example.test'])
    writeFileSync(join(scratch, 'qa.sh'), stackScript())
    for (const name of ['issuer.key', 'issuer.pem', 'qa.sh']) docker(['cp', join(scratch, name), worker + ':/tmp/' + name])

    await step('build')
    await step('stack')
    const counts = { before:(await step('qa-counts')).trim() }
    const cli = (...rest) => stream(['exec', '-w', '/work', worker, 'playwright-cli', ...rest])
    const steps = [], problems = []
    let foreign = '', foreignBefore = '', lookupFrom = 0
    for (const mode of modes) {
      await step('qa-backend', mode === 'account' ? 'plain' : 'proof')
      if (mode === 'saved-cart') {
        foreign = (await step('qa-sql', foreignFixtureSql)).trim()
        if (!/^[A-Za-z_0-9]+$/.test(foreign)) throw new Error('no foreign pointer: the owner cart with a transfer intent or the guest cart is missing')
        foreignBefore = (await step('qa-sql', foreignDigestSql(foreign))).trim()
      }
      await step('qa-storefront', mode)
      if (mode === 'saved-cart') lookupFrom = Number((await step('qa-loglines')).trim()) + 1
      if (mode === 'account') await cli('open', 'http://127.0.0.1:8000/store')
      writeFileSync(join(scratch, 'phase.js'), browserSpec(mode))
      docker(['cp', join(scratch, 'phase.js'), worker + ':/work/phase.js'])
      console.log(`\n== browser: ${mode}`)
      const output = await cli('run-code', '--filename=phase.js')
      const result = /### Result\n([\s\S]*?)\n### /.exec(output)
      if (!result || output.includes('### Error')) throw new Error(`browser phase ${mode} failed`)
      const value = JSON.parse(result[1])
      steps.push(...value.steps)
      problems.push(...value.problems)
    }
    const dbChecks = []
    if (foreign) {
      const after = (await step('qa-sql', foreignDigestSql(foreign))).trim()
      const lookupLines = (await step('qa-lookups', String(lookupFrom))).split('\n').filter(Boolean)
      dbChecks.push(...databaseChecks({ before:foreignBefore, after, noneLookups:lookupLines.filter(line => /buyer cart lookup: none\b/.test(line)).length }))
    }
    counts.after = (await step('qa-counts')).trim()
    const shots = join(handoffs, `qa-01-shots-${id}`)
    mkdirSync(shots)
    docker(['cp', worker + ':/work/out/.', shots])
    const passed = steps.filter(item => item.pass).length
    const dbPassed = dbChecks.filter(check => check.pass).length
    const results = { id, tested, base, passed, steps, counts, problems, dbChecks }
    writeFileSync(join(shots, 'results.json'), JSON.stringify(results, null, 2))
    writeFileSync(join(shots, 'manifest.json'), JSON.stringify(manifest(results), null, 2))
    build({ manifests:[join(shots, 'manifest.json')], captures:handoffs, out:join(handoffs, `qa-01-gallery-${id}`) })
    for (const item of steps) console.log(`${item.pass ? 'PASS   ' : 'FINDING'} ${item.mode} · ${item.title} · ${private_(item.actual).slice(0, 160)}`)
    for (const check of dbChecks) console.log(`${check.pass ? 'PASS   ' : 'FINDING'} database · ${check.title} · ${check.detail}`)
    console.log(`\nJourney complete: ${passed}/${steps.length} steps pass. Database checks ${dbPassed}/${dbChecks.length} pass. Database counts ${counts.before} -> ${counts.after}.`)
    if (dbPassed !== dbChecks.length) process.exitCode = 1
    console.log(`Gallery: ${join(handoffs, `qa-01-gallery-${id}`, 'index.html')}`)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  } finally {
    if (scratch) rmSync(scratch, { recursive:true, force:true })
    try {
      for (const [kind, remove] of [['container', ['rm', '-f']], ['network', ['network', 'rm']], ['image', ['image', 'rm', '-f']]]) {
        const list = listed(kind)
        if (list) docker([...remove, ...list.split('\n')])
      }
      if (['container', 'network', 'image'].some(listed)) throw new Error('Disposable resources remain for ' + label)
      console.log('Disposable containers, network and images removed; cleanup verified.')
    } catch (error) { console.error(error.message); process.exitCode = 1 }
    rmSync(lock, { recursive:true, force:true })
  }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main()
