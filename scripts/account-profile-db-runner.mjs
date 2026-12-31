#!/usr/bin/env node
// ACCOUNT-1 (Q): guarded command for scripts/profile-route-db.test.mjs. Verified against scripts/dx-a-runner.mjs:
//   the stack's database is c1_buyer_binding_fresh, reached as host "postgres" on the dx-a internal network;
//   the test runs INSIDE the dx-a worker (dxa-<12 hex>-worker), which holds /tmp/dxa-env.sh (secrets, DATABASE_URL);
//   the shared heavy lock is the directory <git-common-dir>/merqloom-handoffs/c5-heavy.lock, created with mkdir.
// This script never starts a stack. A worker only exists while dx-a runs, and dx-a holds the same lock, so a standalone run is
// refused by the lock. Live use needs a dx-a mode that runs this command inside its own lock (see the lane record).
//   node scripts/account-profile-db-runner.mjs --worker dxa-<12 hex>-worker              print the command and the guard (no exec)
//   MERQLOOM_PROFILE_DB_APPROVAL=<token> node scripts/account-profile-db-runner.mjs --worker <name> --run --approve <token>
import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const repoRoot = fileURLToPath(new URL('../', import.meta.url))
const DATABASE = /^c1_buyer_binding_[a-z0-9_]{1,40}$/
const HOST = /^(127\.0\.0\.1|postgres)$/
const WORKER = /^dxa-[a-f0-9]{12}-worker$/

// Pure guard on the planned target. The worker re-checks its own DATABASE_URL before the test runs (see buildCommand).
export function checkTarget({ database, host, worker }) {
  const reasons = []
  if (!DATABASE.test(database ?? '')) reasons.push('database name is not a disposable c1_buyer_binding name')
  if (!HOST.test(host ?? '')) reasons.push('database host is not the dx-a postgres alias or loopback')
  if (!WORKER.test(worker ?? '')) reasons.push('worker is not a dx-a worker name (dxa-<12 hex>-worker)')
  return { ok: reasons.length === 0, reasons }
}

// Fixed argv: docker exec into the worker, then a shell that sources dx-a's env, re-checks DATABASE_URL and runs only the test.
// Nothing secret or URL-shaped is in argv; the worker holds those values.
// Guard, layer 1: the worker-made fixture (publicFacts) and the worker env file (export -p at the end of stack) exist, and the backend the test writes to is the stack backend.
// markers.txt is not written by dx-a (only operators and later actions write it), so it is not checked.
// Guard, layer 2: the DATABASE_URL is the disposable database and carries the positive marker (merqloom.c1_buyer_binding = enabled).
// The owner preview also uses host postgres, so the host name alone never passes; the marker and the database name do.
export function buildCommand(target) {
  const check = [
    'const {Client}=require("module").createRequire("/workspace/apps/storefront/package.json")("pg");',
    'const u=new URL(process.env.DATABASE_URL);',
    'if(u.hostname!=="postgres"||!/^c1_buyer_binding_/.test(u.pathname.slice(1)))process.exit(3);',
    'const c=new Client({connectionString:process.env.DATABASE_URL});',
    'c.connect().then(()=>c.query("select current_setting($1, true) as m", ["merqloom.c1_buyer_binding"])).then(async r=>{await c.end();process.exit(r.rows[0].m==="enabled"?0:4)}).catch(()=>process.exit(5))',
  ].join('')
  const script = [
    '. /tmp/dxa-env.sh',
    'test -s /tmp/c6-fixture.json && test -s /tmp/dxa-env.sh || exit 6',
    `node -e 'fetch("http://127.0.0.1:19001/health").then(r=>process.exit(r.ok?0:7),()=>process.exit(7))'`,
    `node -e '${check}'`,
    'node --test scripts/profile-route-db.test.mjs',
    'node --test scripts/address-book-route-db.test.mjs',
    'node --test scripts/saved-route-db.test.mjs',
  ].join(' && ')
  return { command: 'docker', argv: ['exec', target.worker, 'bash', '-c', script] }
}

// The shared heavy lock, the same directory dx-a-runner.mjs creates with mkdirSync.
export function defaultLock() {
  const result = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: repoRoot, encoding: 'utf8' })
  if (result.status !== 0) throw new Error('cannot locate the git common directory for the heavy lock')
  return join(result.stdout.trim(), 'merqloom-handoffs', 'c5-heavy.lock')
}

// Exclusive create with mkdir, the same protocol as dx-a. An existing lock, ours or anyone's, is refused and never removed here.
// The owner note is never the approval token: it names the process and the time only.
export const ownerNote = () => `account-profile-db pid ${process.pid} ${new Date().toISOString()}`
export function acquireLock(path, owner) {
  try { mkdirSync(path) } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`heavy lock is held at ${path}; not removed`)
    throw error
  }
  writeFileSync(join(path, 'owner'), `${owner}\n`)
}
export function releaseLock(path) { rmSync(path, { recursive: true, force: true }) }

// Phase result contract for the browser spec (Addendum B2): the run-code output must hold one JSON value from the matching phase,
// side after, and no findings. Anything else is refused, so a malformed or failing spec cannot pass silently.
export function resultOf(output) {
  const at = output.indexOf('### Result')
  if (at === -1 || output.includes('### Error')) throw new Error('browser phase gave no result')
  const body = output.slice(at + '### Result'.length).trim().split(/\n### /)[0].trim()
  try { return JSON.parse(body) } catch { throw new Error('browser phase result is malformed') }
}
export function checkPhaseResult(value, phase) {
  if (!value || value.phase !== phase) throw new Error(`browser result is for phase ${value?.phase}, not ${phase}`)
  if (value.side !== 'after') throw new Error(`browser result side is ${value.side}, not after`)
  if (!Array.isArray(value.findings) || value.findings.length !== 0) throw new Error('browser result has findings')
  return value
}

const defaultExec = argv => spawnSync('docker', argv, { stdio: 'inherit', timeout: 900_000 })

// Approval first (exact match with the environment token), then the guard, then the lock. The lock is always released.
export async function runWithLock({ target, env = process.env, approval = '', lock = defaultLock(), exec = defaultExec } = {}) {
  if (!approval || approval !== env.MERQLOOM_PROFILE_DB_APPROVAL) throw new Error('no matching approval for this run; nothing was locked or started')
  const guard = checkTarget(target)
  if (!guard.ok) throw new Error('guard refused: ' + guard.reasons.join('; '))
  acquireLock(lock, ownerNote())
  try {
    const child = exec(buildCommand(target).argv)
    if (child.status !== 0) throw new Error(`profile DB test failed with status ${child.status}`)
    return { status: 0 }
  } finally { releaseLock(lock) }
}

function parse(argv) {
  const value = flag => { const i = argv.indexOf(flag); return i === -1 ? undefined : argv[i + 1] }
  return {
    target: { database: 'c1_buyer_binding_fresh', host: 'postgres', worker: value('--worker') },
    approval: value('--approve') ?? '',
    run: argv.includes('--run'),
  }
}

async function main(argv) {
  const { target, approval, run } = parse(argv)
  if (!run) {
    console.log(JSON.stringify({ mode: 'plan', ...buildCommand(target), guard: checkTarget(target) }, null, 2))
    return
  }
  await runWithLock({ target, env: process.env, approval })
  console.log('profile DB test passed; lock released')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1 })
}
