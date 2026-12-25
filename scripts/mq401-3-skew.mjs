#!/usr/bin/env node
// MQ-401-3-T (docs/handoffs/MQ-401-3-RECOVERY.md, G-W6-4): an older backend image on a newer schema, on a disposable stack.
// Old is the parent of the newest migration-adding commit, new is origin/main (or the given commit); both are built from git archive.
// Each case migrates a fresh database with the new image, checks the new backend on it (control), then the old one on the same
// database with the same environment, then the new one again. A reference database migrated by the old image shows what the new schema adds.
//   node scripts/mq401-3-skew.mjs [new-commit]
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
const id = randomBytes(8).toString('hex')
const namespace = 'mq401-3-' + id
const label = 'merqloom.test=' + namespace
const network = namespace + '-net', postgres = namespace + '-postgres', redis = namespace + '-redis'
const image = side => `${namespace}:${side}`

const secret = () => randomBytes(32).toString('hex')
const secrets = { database:secret(), jwt:secret(), cookie:secret(), mfa:secret(), checkout:secret(), simKey:secret(), admin:secret() }
const redact = text => Object.values(secrets).reduce((out, value) => out.replaceAll(value, '[redacted]'), String(text))
const adminEmail = 'operator@mq401-3.example.test'

function call(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd, encoding:'utf8', timeout:120_000, maxBuffer:256 * 1024 ** 2, ...options })
  return { ok:result.status === 0, stdout:result.stdout, output:`${result.stdout ?? ''}${result.stderr ?? ''}${result.error ?? ''}` }
}
function run(command, args, options) {
  const result = call(command, args, options)
  if (!result.ok) throw new Error(`${command} ${args.slice(0, 3).join(' ')} failed: ${redact(result.output).trim().slice(-2000)}`)
  return result.stdout
}
const docker = (args, options) => run('docker', args, options)
const git = (...args) => run('git', args).trim()

const next = git('rev-parse', '--verify', (process.argv[2] ?? 'origin/main') + '^{commit}')
const migrationPaths = 'apps/backend/src/modules/*/migrations/Migration*.ts'
const adding = git('log', '-1', '--diff-filter=A', '--format=%H', next, '--', migrationPaths)
const old = git('rev-parse', adding + '^')
const commits = { old, new:next }

const handoffs = join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'merqloom-handoffs')
const lock = join(handoffs, 'c5-heavy.lock')
const results = join(handoffs, `mq401-3-skew-${id}`)

const cases = [
  { name:'default', database:'mq_skew', env:{}, adds:[] },
  // The only migration added by the newest migration commit belongs to this module, which loads on mq_c4 behind its flag.
  { name:'payment-proof', database:'mq_c4', marker:'merqloom.c4_payment = enabled',
    env:{ MERQLOOM_C4_PAYMENT_PROOF:'yes', MERQLOOM_C4_SIM_KEY_FILE:'/tmp/sim.key' }, adds:['payment_proof_event', 'payment_proof_refusal'] },
]

const sql = (database, query) => docker(['exec', postgres, 'psql', '-U', 'postgres', '-d', database, '-X', '-v', 'ON_ERROR_STOP=1', '-Atc', query]).trim()
const lines = (database, query) => sql(database, query).split('\n').filter(Boolean)
const columns = database => lines(database, "select table_name||'.'||column_name||' '||data_type from information_schema.columns where table_schema='public' order by 1")
const tables = database => lines(database, "select tablename from pg_tables where schemaname='public' order by 1")
const migrations = database => lines(database, 'select name from mikro_orm_migrations order by 1')
const providers = database => lines(database, "select id||' enabled='||is_enabled from payment_provider order by 1")
// pg_dump writes a random \restrict token on each call, so those lines are dropped before hashing.
const schemaHash = database => createHash('sha256').update(docker(['exec', postgres, 'pg_dump', '-U', 'postgres', '--schema-only', '-d', database])
  .replace(/^\\(un)?restrict .*$/gm, '')).digest('hex')
const extra = (newer, older) => newer.filter(row => !older.includes(row))

const probe = `
const call = async (path, options = {}) => {
  const response = await fetch('http://127.0.0.1:9000' + path, { ...options, signal:AbortSignal.timeout(30_000) })
  const text = await response.text()
  let body; try { body = JSON.parse(text) } catch {}
  return { status:response.status, body, text:text.slice(0, 300) }
}
const signIn = password => call('/auth/user/emailpass', { method:'POST', headers:{ 'content-type':'application/json' },
  body:JSON.stringify({ email:process.env.MQ_ADMIN_EMAIL, password }) })
const result = (pass, fields, text) => ({ pass, ...fields, ...(pass ? {} : { detail:text }) })
const health = await call('/health')
const catalog = await call('/store/products?limit=1', { headers:{ 'x-publishable-api-key':process.env.MQ_KEY } })
const login = await signIn(process.env.MQ_ADMIN_PASSWORD)
const me = login.body?.token ? await call('/admin/users/me', { headers:{ authorization:'Bearer ' + login.body.token } }) : undefined
const wrong = await signIn('wrong-' + process.env.MQ_ADMIN_PASSWORD)
console.log(JSON.stringify({
  health:result(health.status === 200, { status:health.status }, health.text),
  catalog:result(catalog.status === 200 && catalog.body?.count > 0, { status:catalog.status, products:catalog.body?.count }, catalog.text),
  adminSignIn:result(login.status === 200 && me?.status === 200 && me.body?.user?.email === process.env.MQ_ADMIN_EMAIL,
    { status:login.status, me:me?.status }, me?.text ?? login.text),
  wrongPasswordRefused:result(wrong.status === 401, { status:wrong.status }, wrong.text),
}))
`

const summary = { commits, migrationCommit:adding, cases:{} }
const saved = []
function save(name, text) {
  const clean = redact(text)
  // The leak check reads what would have been written without redaction.
  saved.push({ name, raw:String(text) })
  writeFileSync(join(results, name), clean)
}

async function main() {
  mkdirSync(lock)
  let scratch
  try {
    writeFileSync(join(lock, 'owner'), `${namespace} MQ-401-3 skew from ${cwd} ${new Date().toISOString()}\n`)
    mkdirSync(results, { recursive:true })
    scratch = mkdtempSync(join(tmpdir(), 'merqloom-mq401-3-'))
    const keyFile = join(scratch, 'sim.key')
    writeFileSync(keyFile, secrets.simKey + '\n', { mode:0o644 })
    console.log(`Inputs: old ${old}; new ${next}; newest migration commit ${adding}`)
    summary.changedSchemaSources = git('diff', '--name-only', old, next, '--', migrationPaths, 'apps/backend/src/links', 'apps/backend/src/migration-scripts').split('\n').filter(Boolean)

    for (const [side, commit] of Object.entries(commits)) {
      const archive = run('git', ['archive', commit], { encoding:'buffer' })
      console.log(`building ${side} backend-runtime from ${commit.slice(0, 7)}`)
      docker(['build', '--target', 'backend-runtime', '--label', label, '-t', image(side), '-'], { input:archive, timeout:1_800_000 })
    }
    docker(['network', 'create', '--internal', '--label', label, network])
    const envFile = (name, values) => {
      const path = join(scratch, name + '.env')
      writeFileSync(path, Object.entries(values).map(([key, value]) => `${key}=${value}\n`).join(''), { mode:0o600 })
      return path
    }
    docker(['run', '--detach', '--name', postgres, '--network', network, '--network-alias', 'postgres', '--label', label, '--memory', '768m',
      '--tmpfs', '/var/lib/postgresql/data', '--env-file', envFile('postgres', { POSTGRES_PASSWORD:secrets.database }), 'postgres:16-alpine'])
    docker(['run', '--detach', '--name', redis, '--network', network, '--network-alias', 'redis', '--label', label, '--memory', '128m', 'redis:7-alpine'])
    // The entrypoint listens on TCP only after initialisation, so a TCP query is the readiness signal.
    await until('postgres', () => call('docker', ['exec', postgres, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']).ok)

    const create = (name, side, env, command = []) => {
      docker(['create', '--name', name, '--network', network, '--label', label, '--memory', '2g', '--env-file', env, image(side), ...command])
      docker(['cp', keyFile, name + ':/tmp/sim.key'])
    }
    // One medusa CLI command in its own container of the given image, from the built server directory.
    const medusa = (step, side, env, args) => {
      const name = `${namespace}-${step}`
      create(name, side, env, ['sh', '-c', `exec node ../../node_modules/@medusajs/cli/cli.js ${args}`])
      const done = call('docker', ['start', '--attach', name], { timeout:900_000 })
      save(step + '.log', done.output)
      docker(['rm', '-f', name])
      if (!done.ok) throw new Error(`${step} failed: ${redact(done.output).slice(-2000)}`)
    }
    const serve = async (step, side, env, extraEnv) => {
      const name = `${namespace}-${step}`
      create(name, side, env)
      docker(['start', name])
      let checks
      try {
        await until(step, () => {
          if (docker(['inspect', '--format', '{{.State.Running}}', name]).trim() !== 'true') throw new Stopped()
          return call('docker', ['exec', name, 'node', '-e', "fetch('http://127.0.0.1:9000/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]).ok
        }, 180)
        const values = { MQ_ADMIN_EMAIL:adminEmail, MQ_ADMIN_PASSWORD:secrets.admin, ...extraEnv }
        checks = JSON.parse(docker(['exec', '-i', ...Object.keys(values).flatMap(key => ['--env', key]), name, 'node', '--input-type=module', '-'],
          { input:probe, env:{ ...process.env, ...values } }))
      } catch (error) {
        checks = { health:{ pass:false, detail:redact(error.message) } }
      }
      const logs = call('docker', ['logs', name]).output
      save(step + '.log', logs)
      docker(['rm', '-f', name])
      return { checks, errorLines:logs.split('\n').filter(line => /\berror\b|"level":"error"|unhandled/i.test(line)).length }
    }

    for (const item of cases) {
      console.log(`case ${item.name}`)
      docker(['exec', redis, 'redis-cli', 'flushall'])
      const settings = database => ({
        DATABASE_URL:`postgres://postgres:${secrets.database}@postgres:5432/${database}?sslmode=disable`, REDIS_URL:'redis://redis:6379',
        JWT_SECRET:secrets.jwt, COOKIE_SECRET:secrets.cookie, AUTH_MFA_ENCRYPTION_KEY:secrets.mfa, MERQLOOM_CHECKOUT_SECRET:secrets.checkout,
        STORE_CORS:'http://127.0.0.1:8000', ADMIN_CORS:'http://127.0.0.1:9000', AUTH_CORS:'http://127.0.0.1:9000',
        MEDUSA_DISABLE_TELEMETRY:'true', MQ_ADMIN_EMAIL:adminEmail, MQ_ADMIN_PASSWORD:secrets.admin, ...item.env,
      })
      const reference = item.database + '_oldref'
      for (const database of [item.database, reference]) sql('postgres', `create database ${database}`)
      if (item.marker) sql('postgres', `alter database ${item.database} set ${item.marker}`)
      const env = envFile(item.name, settings(item.database))
      medusa(`${item.name}-migrate-new`, 'new', env, 'db:migrate')
      medusa(`${item.name}-migrate-old-reference`, 'old', envFile(item.name + '-reference', settings(reference)), 'db:migrate')
      const adds = {
        tables:extra(tables(item.database), tables(reference)), columns:extra(columns(item.database), columns(reference)).length,
        migrations:extra(migrations(item.database), migrations(reference)),
        missingFromNew:extra(columns(reference), columns(item.database)),
      }
      medusa(`${item.name}-user`, 'new', env, 'user -e "$MQ_ADMIN_EMAIL" -p "$MQ_ADMIN_PASSWORD"')
      const key = sql(item.database, "select token from api_key where type='publishable' and deleted_at is null limit 1")
      const control = await serve(`${item.name}-new-backend`, 'new', env, { MQ_KEY:key })
      const before = { schema:schemaHash(item.database), providers:providers(item.database) }
      const rolledBack = await serve(`${item.name}-old-backend`, 'old', env, { MQ_KEY:key })
      const after = { schema:schemaHash(item.database), providers:providers(item.database) }
      // The old release can write to the newer database at startup, so the new one is started once more to see what comes back.
      const forward = await serve(`${item.name}-new-again`, 'new', env, { MQ_KEY:key })
      summary.cases[item.name] = {
        newSchemaAdds:adds, control, old:rolledBack, forward,
        schemaUnchangedByOld:before.schema === after.schema, providersBefore:before.providers, providersAfter:after.providers,
        providersAfterRollForward:providers(item.database),
      }
      console.log(JSON.stringify(summary.cases[item.name], null, 2))
    }
  } finally {
    try { cleanup(); console.log('Disposable containers, network and images removed; cleanup verified.') }
    catch (error) { console.error(error.message); process.exitCode = 1 }
    if (scratch) rmSync(scratch, { recursive:true, force:true })
    rmSync(lock, { recursive:true, force:true })
  }
}

class Stopped extends Error { message = 'the container stopped before it was ready' }
async function until(what, probeOnce, seconds = 90) {
  for (let second = 0; second < seconds; second++) {
    if (probeOnce()) return
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
  throw new Error(what + ' did not become ready')
}

function cleanup() {
  const listed = {
    container:() => docker(['ps', '-aq', '--filter', 'label=' + label]),
    network:() => docker(['network', 'ls', '-q', '--filter', 'label=' + label]),
    image:() => docker(['images', '-q', '--filter', 'label=' + label]),
  }
  const remove = { container:['rm', '-f'], network:['network', 'rm'], image:['rmi'] }
  for (const [kind, list] of Object.entries(listed)) {
    const found = kind === 'image' ? Object.keys(commits).map(image).filter(tag => call('docker', ['image', 'inspect', tag]).ok) : list().split('\n').filter(Boolean)
    if (found.length) call('docker', [...remove[kind], ...found])
  }
  if (Object.values(listed).some(list => list().trim())) throw new Error('Disposable resources remain for ' + label)
}

await main()
const leaked = saved.filter(({ raw }) => Object.values(secrets).some(value => raw.includes(value))).map(entry => entry.name)
summary.leak = { markers:Object.keys(secrets).length, logs:saved.length, found:leaked }
writeFileSync(join(results, 'summary.json'), redact(JSON.stringify(summary, null, 2)) + '\n')
console.log(`leak check: ${summary.leak.markers} markers in ${saved.length} logs, ${leaked.length ? 'found in ' + leaked.join(', ') : 'none found'}`)
console.log('Results in ' + results)

const failures = []
for (const item of cases) {
  const found = summary.cases[item.name]
  if (!found) { failures.push(item.name + ': did not finish'); continue }
  for (const table of item.adds) if (!found.newSchemaAdds.tables.includes(table)) failures.push(`${item.name}: the new schema lacks ${table}, so there is no skew`)
  for (const [side, served] of [['new (control)', found.control], ['old', found.old], ['new again', found.forward]]) {
    for (const [check, value] of Object.entries(served.checks)) if (!value.pass) failures.push(`${item.name}: ${side} ${check} failed`)
  }
}
if (leaked.length) failures.push('secret found in a log')
if (failures.length) { console.error('FAIL\n  ' + failures.join('\n  ')); process.exitCode = 1 }
else if (!process.exitCode) console.log('PASS the older image starts and serves on the newer schema in both cases')
