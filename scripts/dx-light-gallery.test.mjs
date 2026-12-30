// DX-LIGHT Addendum E, QA: the passive gallery plan and its guard. Offline: nothing is opened, nothing is sent.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const gallery = require('./dx-light-gallery.js')

const mutating = ['fill', 'click', 'dblclick', 'type', 'press', 'select', 'check', 'uncheck', 'upload', 'drop', 'drag', 'dialog-accept', 'dialog-dismiss', 'eval']

test('the passive plan only opens public GET pages on the loopback target', () => {
  const plan = gallery.planPassive('http://localhost:18000')
  assert.ok(plan.length > 0)
  for (const step of plan) if (step.args[0] === 'open' || step.args[0] === 'goto') assert.ok(step.url.startsWith('http://localhost:18000/'), step.url)
})

test('no step submits, types, clicks or evaluates anything: the baseline sends no state', () => {
  const plan = gallery.planPassive('http://localhost:18000')
  for (const step of plan) assert.ok(!mutating.includes(step.args[0]), `refused command ${step.args[0]}`)
})

test('the plan covers every public route at every gallery width', () => {
  const plan = gallery.planPassive('http://localhost:18000')
  const widths = new Set(plan.filter(step => step.args[0] === 'resize').map(step => Number(step.args[1])))
  assert.deepEqual([...widths].sort((a, b) => a - b), [320, 390, 768, 1280, 1440])
  const pages = new Set(plan.filter(step => step.args[0] === 'open').map(step => step.url))
  assert.deepEqual([...pages].sort(), gallery.publicPages.map(route => `http://localhost:18000${route}`).sort())
})

test('cart, checkout, account, actions and admin routes are refused', () => {
  for (const route of ['/store/cart', '/store/cart/action', '/store/checkout', '/store/account', '/admin', '/auth/login', '/api/store/cart']) {
    assert.throws(() => gallery.assertPublicGet(`http://localhost:18000${route}`), /refused/, route)
  }
})

test('a query that carries an action or a session is refused', () => {
  assert.throws(() => gallery.assertPublicGet('http://localhost:18000/store?action=add'), /refused/)
  assert.throws(() => gallery.assertPublicGet('http://localhost:18000/store?session=abc'), /refused/)
})

test('a non-loopback target is refused, so no outside host is reached', () => {
  assert.throws(() => gallery.planPassive('https://shop.example.com'), /refused/)
  assert.throws(() => gallery.planPassive('http://10.0.0.5:18000'), /refused/)
})

test('the run refuses without the explicit passive confirmation', () => {
  assert.throws(() => gallery.runPassive('http://localhost:18000', { confirm: false, exec: () => 0 }), /refused/)
})

// Output goes to a private, unique, per-run directory under the user cache: no session path, no machine or session ID.
test('the run directory lives under the user cache, is new each run and is private', async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'dxq-cache-'))
  const previous = process.env.XDG_CACHE_HOME
  process.env.XDG_CACHE_HOME = cache
  try {
    const first = gallery.newRunDir()
    const second = gallery.newRunDir()
    assert.notEqual(first, second, 'each run gets its own directory')
    assert.ok(first.startsWith(path.join(cache, 'merqloom', 'dx-light-gallery') + path.sep), first)
    assert.equal(fs.statSync(first).mode & 0o777, 0o700, 'private to the user')
    assert.ok(!/claude|\d{6,}/.test(path.relative(cache, first)), 'no session or machine identifier in the path')
  } finally {
    if (previous === undefined) delete process.env.XDG_CACHE_HOME; else process.env.XDG_CACHE_HOME = previous
  }
})
