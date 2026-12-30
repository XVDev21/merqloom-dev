#!/usr/bin/env node
// ACCOUNT-1 (Q): guarded runner for scripts/profile-route-db.test.mjs. Synthetic buyers only, in a disposable c1_buyer_binding database.
// It never starts a stack or a container. Its live use needs a disposable worker that already holds the synthetic fixture,
// Xyrel's approval for this exact run, and the shared heavy lock. Plan is the default and changes nothing.
//   node scripts/account-profile-db-runner.mjs                       print the plan and the guard result (no lock, no spawn)
//   MERQLOOM_PROFILE_DB_APPROVAL=<token> node scripts/account-profile-db-runner.mjs --run --approve <token>
import { spawnSync } from 'node:child_process'
import { closeSync, openSync, rmSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const repoRoot = fileURLToPath(new URL('../', import.meta.url))
export const testFile = 'scripts/profile-route-db.test.mjs'
const DATABASE = /^c1_buyer_binding_[a-z0-9_]{1,40}$/
const HOST = /^(127\.0\.0\.1|localhost|postgres-profile-[a-f0-9]{12})$/

// Pure guard: the database must be a disposable c1_buyer_binding name on loopback or the disposable container, never production.
export function checkTarget(env) {
  const reasons = []
  let url = null, binding = null
  try { url = new URL(env.DATABASE_URL ?? '') } catch { reasons.push('DATABASE_URL is missing or invalid') }
  try { binding = new URL(env.MERQLOOM_C1_BINDING_DATABASE_URL ?? '') } catch { reasons.push('MERQLOOM_C1_BINDING_DATABASE_URL is missing or invalid') }
  if (url) {
    const name = decodeURIComponent(url.pathname.slice(1))
    if (!DATABASE.test(name)) reasons.push('database name is not a disposable c1_buyer_binding name')
    if (!HOST.test(url.hostname)) reasons.push('database host is not loopback or the disposable container')
  }
  if (url && binding && url.href !== binding.href) reasons.push('binding URL does not equal DATABASE_URL')
  if (env.NODE_ENV === 'production') reasons.push('NODE_ENV is production')
  if (!env.MERQLOOM_C1_BINDING_SECRET) reasons.push('binding secret is missing')
  return { ok: reasons.length === 0, reasons }
}

// The shared heavy lock lives with the handoffs in the git common directory, next to the other heavy-run lock.
export function defaultLock() {
  const result = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: repoRoot, encoding: 'utf8' })
  if (result.status !== 0) throw new Error('cannot locate the git common directory for the heavy lock')
  return join(result.stdout.trim(), 'merqloom-handoffs', 'c5-heavy.lock')
}

// Argv carries no secret: the test reads its values from the environment.
export function planFor(env, lock) {
  return { command: 'node', argv: ['--test', testFile], lock, guard: checkTarget(env) }
}

// Exclusive create: an existing lock (ours or anyone's) is refused and never removed here.
export function acquireLock(path, owner) {
  let fd
  try { fd = openSync(path, 'wx') } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`heavy lock is held at ${path}; not removed`)
    throw error
  }
  writeSync(fd, `${owner}\n`)
  closeSync(fd)
}
export function releaseLock(path) { rmSync(path, { force: true }) }

const defaultSpawn = (argv, env) => spawnSync('node', argv, { cwd: repoRoot, env, encoding: 'utf8', timeout: 900_000, maxBuffer: 64 * 1024 ** 2, stdio: 'inherit' })

// Approval first (exact match with the environment token), then the guard, then the lock. The lock is always released.
export async function runWithLock({ env = process.env, approval = '', lock = defaultLock(), spawn = defaultSpawn } = {}) {
  if (!approval || approval !== env.MERQLOOM_PROFILE_DB_APPROVAL) throw new Error('no matching approval for this run; nothing was locked or started')
  const guard = checkTarget(env)
  if (!guard.ok) throw new Error('guard refused: ' + guard.reasons.join('; '))
  acquireLock(lock, approval)
  try {
    const child = spawn(['--test', testFile], env)
    if (child.status !== 0) throw new Error(`profile DB test failed with status ${child.status}`)
    return { status: 0 }
  } finally { releaseLock(lock) }
}

async function main(argv) {
  if (!argv.includes('--run')) {
    const plan = planFor(process.env, defaultLock())
    console.log(JSON.stringify({ mode: 'plan', ...plan }, null, 2))
    return
  }
  const index = argv.indexOf('--approve')
  const approval = index === -1 ? '' : argv[index + 1] ?? ''
  await runWithLock({ env: process.env, approval })
  console.log('profile DB test passed; lock released')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1 })
}
