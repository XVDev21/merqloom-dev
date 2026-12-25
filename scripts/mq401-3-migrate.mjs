#!/usr/bin/env node
// MQ-401-3-S (G-W6-1): proof of the one-shot `backend-migrate` Dockerfile target (docs/handoffs/MQ-401-3-RECOVERY.md).
//   node scripts/mq401-3-migrate.mjs --static   the Dockerfile checks only: no Docker, no network, no lock
//   node scripts/mq401-3-migrate.mjs             the full proof on a disposable internal network, then verified cleanup
// The full proof builds both images from `git archive HEAD` (never from the preview checkout), takes the shared
// c5-heavy.lock, uses only unique `mq401-3-` names and one label, publishes no port and keeps nothing.
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { cpus, loadavg, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deepStrictEqual } from 'node:assert'

const cwd = fileURLToPath(new URL('../', import.meta.url))
const base = 'c27c068' // main when the contract was written: the Dockerfile every existing target must still equal

// ---- The Dockerfile contract (pure, offline) ---------------------------------------------------------------------------
export function stages(dockerfile) {
  const found = []
  for (const line of dockerfile.split('\n')) {
    const from = /^FROM\s+\S+(?:\s+AS\s+(\S+))?\s*$/i.exec(line)
    if (from) found.push({ name:from[1], from:line.trim().split(/\s+/)[1], lines:[line] })
    else found.at(-1)?.lines.push(line)
  }
  return found.map(stage => ({ ...stage, text:stage.lines.join('\n').trim() }))
}

// Returns the list of broken rules; empty means the Dockerfile meets the contract.
export function dockerfileProblems(baseText, currentText) {
  const problems = []
  const old = stages(baseText), now = stages(currentText)
  const target = now.find(stage => stage.name === 'backend-migrate')
  if (!target) return ['no backend-migrate target']
  if (now.filter(stage => stage.name === 'backend-migrate').length !== 1) problems.push('backend-migrate is defined more than once')
  // Existing targets: byte-for-byte equal, in the same order, and the last stage (the default target) is unchanged.
  try { deepStrictEqual(now.filter(stage => stage !== target).map(stage => stage.text), old.map(stage => stage.text)) }
  catch { problems.push('an existing target changed, moved or was removed') }
  if (now.at(-1).name !== old.at(-1).name) problems.push(`the last stage is ${now.at(-1).name}, it was ${old.at(-1).name}`)
  // Built from the runtime target, so the build stage and every layer are the ones backend-runtime runs.
  if (target.from !== 'backend-runtime') problems.push(`backend-migrate starts FROM ${target.from}, not backend-runtime`)
  const instructions = target.lines.map(line => line.trim()).filter(line => line && !line.startsWith('#')).slice(1)
  const verbs = instructions.map(line => line.split(/\s+/)[0].toUpperCase())
  if (verbs.length !== 1 || verbs[0] !== 'CMD') problems.push(`backend-migrate must hold exactly one CMD, it holds ${verbs.join(' ') || 'nothing'}`)
  const command = instructions.find(line => /^CMD\s/i.test(line)) ?? ''
  let parsed
  try { parsed = JSON.parse(command.replace(/^CMD\s+/i, '')) } catch { parsed = null }
  if (!Array.isArray(parsed) || parsed.join(' ') !== 'node ../../node_modules/@medusajs/cli/cli.js db:migrate') {
    problems.push(`backend-migrate CMD is not the exec-form "node ../../node_modules/@medusajs/cli/cli.js db:migrate": ${command}`)
  }
  // Nothing else may migrate: no stage other than the target mentions db:migrate, and no ENTRYPOINT exists anywhere.
  for (const stage of now) {
    if (stage !== target && /db:migrate|db:sync-links|db:setup/.test(stage.text)) problems.push(`${stage.name} runs a database command`)
    if (/^\s*ENTRYPOINT\b/m.test(stage.text)) problems.push(`${stage.name} has an ENTRYPOINT`)
  }
  return problems
}

// ---- Snapshot comparison (pure) ----------------------------------------------------------------------------------------
export function sameDatabase(before, after) {
  const problems = []
  for (const part of ['schema', 'objects', 'tables', 'migrations']) {
    try { deepStrictEqual(after[part], before[part]) } catch { problems.push(`${part} differ`) }
  }
  return problems
}

// ---- The full proof ----------------------------------------------------------------------------------------------------
function run(command, args, { input, timeout = 120_000, allowFail = false, onChild, keepBytes = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio:[input ? 'pipe' : 'ignore', 'pipe', 'pipe'] })
    onChild?.(child)
    let stdout = '', stderr = ''
    const keep = (text, add) => (text + add).slice(-keepBytes) // the tail of a long build log is enough; a dump must come whole
    child.stdout.on('data', data => { stdout = keep(stdout, data) })
    child.stderr.on('data', data => { stderr = keep(stderr, data) })
    if (input) { child.stdin.on('error', () => {}); child.stdin.end(input) }
    let expired = false
    const timer = setTimeout(() => { expired = true; child.kill('SIGTERM') }, timeout)
    child.once('error', reject)
    child.once('close', status => {
      clearTimeout(timer)
      const result = { status, stdout:stdout.trim(), stderr:stderr.trim(), expired }
      if ((status !== 0 || expired) && !allowFail) reject(new Error(`${command} ${args.slice(0, 3).join(' ')} failed (${expired ? 'timed out' : status}): ${(stderr || stdout).trim().slice(-600)}`))
      else resolve(result)
    })
  })
}

async function proof() {
  const git = async (...args) => (await run('git', args)).stdout
  if (await git('status', '--porcelain')) throw new Error('Commit the proof inputs first. The proof builds only HEAD.')
  const head = await git('rev-parse', 'HEAD')
  await git('merge-base', '--is-ancestor', base, head)
  const dockerfile = await git('show', 'HEAD:Dockerfile')
  const contract = dockerfileProblems(await git('show', `${base}:Dockerfile`), dockerfile)
  if (contract.length) throw new Error('Dockerfile contract broken: ' + contract.join('; '))
  console.log(`Inputs: HEAD ${head}; base ${await git('rev-parse', base)}; Dockerfile contract: ok`)
  const others = (await run('docker', ['ps', '-q'])).stdout.split('\n').filter(Boolean).length
  console.log(`Machine: ${cpus().length} threads, ${Math.round(totalmem() / 1024 ** 3)} GiB, load ${loadavg().map(value => value.toFixed(1)).join(' ')}; other containers: ${others}`)

  const id = randomBytes(8).toString('hex')
  const label = 'merqloom.mq401-3=' + id
  const namespace = 'mq401-3-' + id
  const network = namespace + '-net'
  const [migrateImage, runtimeImage] = [namespace + ':migrate', namespace + ':runtime']
  const postgres = namespace + '-pg'
  const handoffs = join(await git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'merqloom-handoffs')
  const lock = join(handoffs, 'c5-heavy.lock') // shared by every heavy proof run
  const results = join(handoffs, `mq401-3-results-${id}`)
  const report = { head, base:await git('rev-parse', base), id, steps:{} }

  let child, scratch, locked = false, interrupted = false
  const kept = {} // schema dumps, written next to the results when a comparison fails
  const docker = (args, options = {}) => run('docker', args, { ...options, onChild:started => { child = started } })
  const stop = () => { interrupted = true; child?.kill('SIGTERM') }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const common = ['--detach', '--network', network, '--label', label]
  const secrets = []
  const secret = () => { const value = randomBytes(24).toString('hex'); secrets.push(value); return value }
  const listed = async kind => (await docker([kind, 'ls', ...(kind === 'container' ? ['-a'] : []), '-q', '--filter', 'label=' + label])).stdout
  const cleanup = async () => {
    for (const kind of ['container', 'network', 'image']) {
      const list = await listed(kind)
      if (!list) continue
      const remove = kind === 'container' ? ['rm', '-f', '-v'] : kind === 'network' ? ['network', 'rm'] : ['image', 'rm', '-f']
      await docker([...remove, ...list.split('\n')], { allowFail:true })
    }
    const left = (await Promise.all(['container', 'network', 'image'].map(listed))).filter(Boolean)
    if (left.length) throw new Error('Disposable resources remain for ' + label)
  }

  // Everything in the databases is read through psql inside the postgres container.
  const psql = (database, sql) => docker(['exec', postgres, 'psql', '-U', 'postgres', '-d', database, '-At', '-F', '|', '-v', 'ON_ERROR_STOP=1', '-c', sql]).then(r => r.stdout)
  const snapshot = async database => {
    // Newer pg_dump writes a random \restrict / \unrestrict token into every dump; it is not schema, so it is dropped.
    const dump = (await docker(['exec', postgres, 'pg_dump', '-U', 'postgres', '--schema-only', '--no-owner', database], { keepBytes:256 * 1024 ** 2 })).stdout
      .split('\n').filter(line => !/^\\(un)?restrict /.test(line)).join('\n')
    must(/^-- PostgreSQL database dump/m.test(dump) && /-- PostgreSQL database dump complete/.test(dump), 'the schema dump is not whole')
    const schema = createHash('sha256').update(dump).digest('hex')
    const tables = {}
    const rows = await psql(database, `select table_schema || '.' || table_name,
      (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I', table_schema, table_name), false, true, '')))[1]::text,
      (xpath('/row/h/text()', query_to_xml(format('select md5(coalesce(string_agg(md5(r::text), '''' order by md5(r::text)), '''')) as h from %I.%I r', table_schema, table_name), false, true, '')))[1]::text
      from information_schema.tables where table_schema not in ('pg_catalog', 'information_schema') and table_type = 'BASE TABLE' order by 1`)
    for (const line of rows.split('\n').filter(Boolean)) { const [name, n, h] = line.split('|'); tables[name] = { rows:Number(n), checksum:h } }
    // The migration tables, held apart so a failure names them: Medusa's own records of what has run.
    const migrations = Object.fromEntries(Object.entries(tables).filter(([name]) => /migration/i.test(name)))
    // Identity of every relation, constraint and trigger: an object that was dropped and created again has a new oid.
    const objects = await psql(database, `select 'r', n.nspname, c.relname, c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast') union all
      select 'c', conrelid::regclass::text, conname, oid from pg_constraint where connamespace not in (select oid from pg_namespace where nspname in ('pg_catalog', 'information_schema')) union all
      select 't', tgrelid::regclass::text, tgname, oid from pg_trigger where not tgisinternal order by 1, 2, 3`)
    return { schema, objects, tables, migrations, dump }
  }
  const lines = text => text.split('\n')
  const only = (left, right) => { const rest = new Map(); for (const line of lines(right)) rest.set(line, (rest.get(line) ?? 0) + 1); return lines(left).filter(line => { const n = rest.get(line) ?? 0; if (n) rest.set(line, n - 1); return !n }) }
  const total = snapshot => Object.keys(snapshot.tables).length
  const migrationRows = snapshot => Object.values(snapshot.migrations).reduce((sum, table) => sum + table.rows, 0)
  const attempt = async (image, database, name) => {
    const started = Date.now()
    const result = await docker(['run', '--name', `${namespace}-${name}`, '--network', network, '--label', label, '--env-file', envFile,
      '-e', `DATABASE_URL=postgres://postgres:${password}@postgres:5432/${database}?sslmode=disable`, '--memory', '1g', image], { allowFail:true, timeout:600_000 })
    return { exit:result.status, ms:Date.now() - started, log:(result.stdout + '\n' + result.stderr).trim() }
  }
  const health = async (container, seconds) => {
    const probe = "fetch('http://127.0.0.1:9000/health').then(r => { console.log(r.status); process.exit(0) }, () => process.exit(1))"
    for (let wait = 0; wait < seconds; wait++) {
      const running = (await docker(['inspect', '-f', '{{.State.Running}}', container])).stdout === 'true'
      if (!running) return { status:null, running:false }
      const result = await docker(['exec', container, 'node', '-e', probe], { allowFail:true })
      if (result.status === 0) return { status:Number(result.stdout), running:true }
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
    return { status:null, running:true }
  }
  const must = (condition, message) => { if (!condition) throw new Error(message) }

  let envFile, password
  try {
    mkdirSync(lock)
    locked = true
    writeFileSync(join(lock, 'owner'), `${namespace} ${process.env.USER ?? 'user'} MQ-401-3 migrate proof from ${cwd} ${new Date().toISOString()}\n`)
    scratch = mkdtempSync(join(tmpdir(), 'merqloom-mq401-3-'))

    // Both images come from one archive of HEAD. Network is used only here, while the build installs from the lockfile.
    const context = await new Promise((resolve, reject) => {
      const tar = spawn('git', ['archive', 'HEAD'], { cwd, stdio:['ignore', 'pipe', 'pipe'] })
      const chunks = []
      tar.stdout.on('data', data => chunks.push(data))
      tar.once('error', reject)
      tar.once('close', status => status === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error('git archive failed')))
    })
    report.context_sha256 = createHash('sha256').update(context).digest('hex')
    for (const [target, image] of [['backend-migrate', migrateImage], ['backend-runtime', runtimeImage]]) {
      const started = Date.now()
      console.log(`\n== build ${target} from the HEAD archive`)
      await docker(['build', '--target', target, '--label', label, '-t', image, '-'], { input:context, timeout:1_800_000 })
      report.steps['build ' + target] = { seconds:Math.round((Date.now() - started) / 1000) }
    }

    // The images say what they run.
    const config = async image => JSON.parse((await docker(['image', 'inspect', image, '--format', '{{json .Config}}'])).stdout)
    const [migrateConfig, runtimeConfig] = [await config(migrateImage), await config(runtimeImage)]
    report.images = { migrate:{ cmd:migrateConfig.Cmd, entrypoint:migrateConfig.Entrypoint, user:migrateConfig.User, workdir:migrateConfig.WorkingDir },
      runtime:{ cmd:runtimeConfig.Cmd, entrypoint:runtimeConfig.Entrypoint, user:runtimeConfig.User, workdir:runtimeConfig.WorkingDir } }
    must(migrateConfig.User === 'node' && migrateConfig.WorkingDir === runtimeConfig.WorkingDir, 'the migrate image does not run as node in the runtime directory')
    must(JSON.stringify(migrateConfig.Entrypoint) === JSON.stringify(runtimeConfig.Entrypoint), 'the entrypoint differs between the images')
    must(!JSON.stringify(runtimeConfig.Cmd).includes('db:migrate'), 'backend-runtime runs db:migrate')
    const layers = async image => (await docker(['image', 'inspect', image, '--format', '{{json .RootFS.Layers}}'])).stdout
    must(await layers(migrateImage) === await layers(runtimeImage), 'the two images do not share every layer')
    report.images.same_layers = true

    await docker(['network', 'create', '--internal', '--label', label, network])
    password = secret()
    envFile = join(scratch, 'proof.env')
    const env = { POSTGRES_PASSWORD:password, POSTGRES_DB:'mq401_3', REDIS_URL:'redis://redis:6379', JWT_SECRET:secret(), COOKIE_SECRET:secret(),
      STORE_CORS:'http://127.0.0.1:8000', ADMIN_CORS:'http://127.0.0.1:9000', AUTH_CORS:'http://127.0.0.1:9000' }
    writeFileSync(envFile, Object.entries(env).map(([key, value]) => `${key}=${value}\n`).join(''), { mode:0o600 })
    await docker(['run', ...common, '--name', postgres, '--network-alias', 'postgres', '--memory', '768m', '--tmpfs', '/var/lib/postgresql/data',
      '--env-file', envFile, '--pull', 'never', 'postgres:16-alpine'])
    await docker(['run', ...common, '--name', namespace + '-redis', '--network-alias', 'redis', '--memory', '128m', '--pull', 'never', 'redis:7-alpine'])
    // The image starts a temporary server first; a query over TCP answers only once the real one is up.
    for (let tries = 0; ; tries++) {
      if ((await docker(['exec', postgres, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'mq401_3', '-c', 'select 1'], { allowFail:true })).status === 0) break
      must(tries < 120, 'postgres did not start')
      await new Promise(resolve => setTimeout(resolve, 500))
    }
    await docker(['exec', postgres, 'createdb', '-U', 'postgres', 'mq401_3_empty'])

    // 1. A fresh database holds nothing, so the first migrate has everything to do.
    const fresh = await snapshot('mq401_3')
    must(total(fresh) === 0, `the fresh database already holds ${total(fresh)} tables`)

    // 2. migrate, twice. Each is a container that must exit 0 by itself.
    console.log('\n== migrate (fresh database)')
    const first = report.steps['migrate 1'] = await attempt(migrateImage, 'mq401_3', 'migrate-1')
    console.log(`exit ${first.exit} in ${first.ms} ms`)
    must(first.exit === 0, 'the first migrate failed:\n' + first.log.split('\n').slice(-25).join('\n'))
    const migrated = await snapshot('mq401_3')
    // The control for the comparison itself: two snapshots of an untouched database are equal.
    kept.before = migrated.dump
    const repeat = await snapshot('mq401_3')
    kept.repeat = repeat.dump
    const unchanged = sameDatabase(migrated, repeat)
    if (unchanged.length) {
      report.stability_diff = { only_first:only(migrated.dump, repeat.dump).slice(0, 20), only_second:only(repeat.dump, migrated.dump).slice(0, 20),
        objects_first:only(migrated.objects, repeat.objects).slice(0, 20), objects_second:only(repeat.objects, migrated.objects).slice(0, 20) }
    }
    must(unchanged.length === 0, 'two snapshots of the same untouched database differ in ' + unchanged.join(', '))
    must(total(migrated) > 0 && migrationRows(migrated) > 0, 'the first migrate created no tables or recorded no migration')
    console.log('\n== migrate (database already at head)')
    const second = report.steps['migrate 2'] = await attempt(migrateImage, 'mq401_3', 'migrate-2')
    console.log(`exit ${second.exit} in ${second.ms} ms`)
    must(second.exit === 0, 'the second migrate failed:\n' + second.log.split('\n').slice(-25).join('\n'))
    const again = await snapshot('mq401_3')
    kept.after = again.dump
    const changed = sameDatabase(migrated, again)
    if (changed.length) {
      // Say what moved: schema lines only in one dump, and the tables whose rows differ.
      report.second_run_diff = { only_after_first:only(migrated.dump, again.dump).slice(0, 40), only_after_second:only(again.dump, migrated.dump).slice(0, 40),
        tables:Object.keys(again.tables).filter(name => JSON.stringify(again.tables[name]) !== JSON.stringify(migrated.tables[name])),
        objects_only_after_first:only(migrated.objects, again.objects).slice(0, 40), objects_only_after_second:only(again.objects, migrated.objects).slice(0, 40),
        first_differing_line:lines(migrated.dump).findIndex((line, index) => line !== lines(again.dump)[index]) }
    }
    must(changed.length === 0, 'the second migrate changed the database: ' + changed.join(', '))
    report.database = { tables_before_migrate:total(fresh), tables_after_first:total(migrated), tables_after_second:total(again),
      migration_tables:Object.keys(migrated.migrations), migration_rows:migrationRows(migrated), schema_sha256:migrated.schema, second_run_changed:changed }

    // 3. The comparison must be able to fail: two copies of the migrated database, each altered in one way.
    await docker(['exec', postgres, 'psql', '-U', 'postgres', '-d', 'postgres', '-c', 'create database mq401_3_copy_a template mq401_3', '-c', 'create database mq401_3_copy_b template mq401_3'])
    const migrationTable = Object.keys(migrated.migrations).find(name => migrated.migrations[name].rows > 0)
    await psql('mq401_3_copy_a', `delete from ${migrationTable} where ctid = (select ctid from ${migrationTable} limit 1)`)
    await psql('mq401_3_copy_b', 'create table mq401_3_probe (id int)')
    const controlA = sameDatabase(migrated, await snapshot('mq401_3_copy_a'))
    const controlB = sameDatabase(migrated, await snapshot('mq401_3_copy_b'))
    must(controlA.includes('migrations differ'), 'control: a deleted migration record was not detected, saw: ' + controlA.join(', '))
    must(controlB.includes('schema differ') && controlB.includes('tables differ'), 'control: an added table was not detected, saw: ' + controlB.join(', '))
    report.controls = { deleted_migration_record:controlA, added_table:controlB }

    // 4. Start does not migrate: backend-runtime on an empty database leaves it empty.
    const emptyUrl = `postgres://postgres:${password}@postgres:5432/mq401_3_empty?sslmode=disable`
    const control = namespace + '-empty'
    await docker(['run', ...common, '--name', control, '--env-file', envFile, '-e', 'DATABASE_URL=' + emptyUrl, '--memory', '1g', runtimeImage])
    const empty = await health(control, 45)
    const afterEmpty = await snapshot('mq401_3_empty')
    const emptyState = JSON.parse((await docker(['inspect', '-f', '{{json .State}}', control])).stdout)
    const emptyLog = (await docker(['logs', '--tail', '200', control], { allowFail:true }))
    report.no_auto_migrate = { health_status:empty.status, still_running:empty.running, exit_code:emptyState.ExitCode, tables_after_start:total(afterEmpty),
      log_lines_that_name_a_problem:(emptyLog.stdout + '\n' + emptyLog.stderr).split('\n').filter(line => /error|relation|does not exist|migrat/i.test(line)).slice(0, 6).map(line => line.slice(0, 240)) }
    await docker(['rm', '-f', '-v', control])
    must(total(afterEmpty) === 0, `backend-runtime created ${total(afterEmpty)} tables on start: it migrates`)

    // 5. backend-runtime on the migrated database answers /health 200, and starting it does not change the schema.
    const server = namespace + '-backend'
    await docker(['run', ...common, '--name', server, '--env-file', envFile, '-e', `DATABASE_URL=postgres://postgres:${password}@postgres:5432/mq401_3?sslmode=disable`, '--memory', '1g', runtimeImage])
    const served = await health(server, 120)
    report.backend = { health_status:served.status, running:served.running }
    must(served.status === 200, `backend-runtime /health is ${served.status}:\n` + (await docker(['logs', '--tail', '40', server], { allowFail:true })).stderr)
    const afterStart = await snapshot('mq401_3')
    must(afterStart.schema === migrated.schema, 'starting the backend changed the schema')
    report.backend.schema_equal_after_start = true
    report.backend.log_tail = (await docker(['logs', '--tail', '12', server], { allowFail:true })).stdout.split('\n')

    // 6. Nothing the proof printed or kept may hold a secret.
    const logs = JSON.stringify(report) + first.log + second.log
    must(!secrets.some(value => logs.includes(value)), 'a generated secret appears in the proof output')
    report.pass = true
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
    report.pass = false
    report.error = error.message
  } finally {
    mkdirSync(results, { recursive:true })
    writeFileSync(join(results, 'migrate.json'), JSON.stringify(report, null, 1))
    if (!report.pass) for (const [name, text] of Object.entries(kept)) writeFileSync(join(results, `schema-${name}.sql`), text)
    console.log(`Results written to ${results}/migrate.json`)
    try { await cleanup(); console.log('Disposable containers, network and images removed; cleanup verified.') }
    catch (error) { console.error(error.message); process.exitCode = 1 }
    if (scratch) rmSync(scratch, { recursive:true, force:true })
    if (locked) rmSync(lock, { recursive:true, force:true })
    if (interrupted) process.exitCode = 1
    console.log(process.exitCode ? 'FAIL' : 'PASS migrate once, migrate again with no change, start without migrating, /health 200, cleanup verified')
    console.log(JSON.stringify(report, null, 1))
  }
}

async function main() {
  const argv = process.argv.slice(2)
  if (argv.length === 1 && argv[0] === '--static') {
    const show = async ref => (await run('git', ['show', ref])).stdout
    const problems = dockerfileProblems(await show(`${base}:Dockerfile`), await show('HEAD:Dockerfile'))
    console.log(problems.length ? 'Dockerfile contract broken:\n- ' + problems.join('\n- ') : 'Dockerfile contract: ok')
    process.exitCode = problems.length ? 1 : 0
    if (!problems.length) {
      // The contract must be able to fail: each edit below breaks one rule and has to be reported.
      const current = await show('HEAD:Dockerfile')
      const edits = {
        'migrate starts from the build stage': text => text.replace('FROM backend-runtime AS backend-migrate', 'FROM build AS backend-migrate'),
        'migrate command changed': text => text.replace('cli.js", "db:migrate"', 'cli.js", "db:migrate", "--skip-links"'),
        'migrate stage gains an ENTRYPOINT': text => text.replace(/(AS backend-migrate\n)/, '$1ENTRYPOINT ["true"]\n'),
        'runtime CMD auto-migrates': text => text.replace('exec node ../../node_modules/@medusajs/cli/cli.js start', 'node ../../node_modules/@medusajs/cli/cli.js db:migrate && exec node ../../node_modules/@medusajs/cli/cli.js start'),
        'an existing stage changed': text => text.replace('USER node\nCMD ["sh", "-c", "exec node ./node_modules/next', 'USER root\nCMD ["sh", "-c", "exec node ./node_modules/next'),
        'the migrate target moved to the end': text => { const block = stages(text).find(stage => stage.name === 'backend-migrate').text; return text.replace(block, '').trimEnd() + '\n\n' + block + '\n' },
        'the migrate target is missing': text => text.replace(/FROM backend-runtime AS backend-migrate[\s\S]*?\n\n/, ''),
      }
      for (const [name, edit] of Object.entries(edits)) {
        const edited = edit(current)
        const caught = edited !== current && dockerfileProblems(await show(`${base}:Dockerfile`), edited).length > 0
        console.log(`  control: ${name}: ${caught ? 'reported' : 'NOT REPORTED'}`)
        if (!caught) process.exitCode = 1
      }
    }
  } else if (argv.length === 0) await proof()
  else throw new Error('Usage: node scripts/mq401-3-migrate.mjs [--static]')
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
