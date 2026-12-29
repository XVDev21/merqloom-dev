// DX-LIGHT Addendum E, QA: passive gallery baseline. Public GET only on a loopback target, through playwright-cli in a named session.
// Allowlist, not denylist: only the routes below are ever opened. No command types, clicks, submits or evaluates anything.
'use strict'

const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const publicPages = ['/', '/store', '/help', '/store/desk-tray', '/store/felt-desk-mat']
const widths = [320, 390, 768, 1280, 1440]
const session = 'dxq-baseline'
const loopback = new Set(['localhost', '127.0.0.1', '[::1]'])
// Per-run output: a new private directory under the user cache each time. No session path, no machine ID.
function runDirRoot() {
  return path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'merqloom', 'dx-light-gallery')
}

function newRunDir() {
  fs.mkdirSync(runDirRoot(), { recursive: true, mode: 0o700 })
  return fs.mkdtempSync(path.join(runDirRoot(), 'run-'))
}

function parseBase(base) {
  let url
  try { url = new URL(base) } catch { throw new Error(`refused: not a URL (${base})`) }
  if (url.protocol !== 'http:' || !loopback.has(url.hostname)) throw new Error(`refused: target must be loopback http (${base})`)
  return url
}

// Refuses anything outside the allowlist, and any query at all: a query can carry an action, a session or a token.
function assertPublicGet(target) {
  let url
  try { url = new URL(target) } catch { throw new Error(`refused: not a URL (${target})`) }
  parseBase(url.origin)
  if (url.search || url.hash) throw new Error(`refused: query or fragment on ${url.pathname}`)
  if (!publicPages.includes(url.pathname)) throw new Error(`refused: ${url.pathname} is not a public page`)
  return url.href
}

function planPassive(base, out = null) {
  const origin = parseBase(base).origin
  const steps = []
  for (const route of publicPages) {
    const url = assertPublicGet(origin + route)
    steps.push({ args: ['open', url], url })
    for (const width of widths) {
      const name = `${route.replace(/\//g, '_') || 'root'}-${width}.png`
      const shot = out ? path.join(out, name) : name
      steps.push({ args: ['resize', String(width), '900'] })
      steps.push({ args: ['screenshot', `--filename=${shot}`] })
    }
    steps.push({ args: ['snapshot'] })
  }
  steps.push({ args: ['close'] })
  return steps
}

// Runs only with an explicit confirmation, and always closes its session. The exec function is injected for tests.
function runPassive(base, { confirm, out = null, exec } = {}) {
  if (confirm !== true) throw new Error('refused: passive run needs explicit confirmation')
  const run = exec || ((args) => spawnSync('playwright-cli', [`-s=${session}`, ...args], { stdio: 'inherit' }).status)
  const dir = out || newRunDir()
  const plan = planPassive(base, dir)
  let status = 0
  try {
    for (const step of plan) {
      if (step.args[0] === 'close') continue
      status = run(step.args)
      if (status !== 0) break
    }
  } finally {
    run(['close'])
  }
  return status
}

module.exports = { publicPages, widths, session, assertPublicGet, planPassive, runPassive, runDirRoot, newRunDir }

if (require.main === module) {
  const base = process.argv[2] || 'http://localhost:18000'
  if (process.argv.includes('--plan')) {
    process.stdout.write(JSON.stringify(planPassive(base), null, 2) + '\n')
  } else {
    const out = newRunDir()
    process.stderr.write(`output: ${out}\n`)
    process.exitCode = runPassive(base, { confirm: process.argv.includes('--confirm-passive'), out })
  }
}
