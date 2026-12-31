// SESSION + TOAST, lane U: the in-place add contract (store/add-to-cart.tsx). Offline: the module is transpiled and evaluated.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const storefront = createRequire(new URL('../apps/storefront/package.json', import.meta.url))
const ts = storefront('typescript'), React = storefront('react'), { renderToStaticMarkup } = storefront('react-dom/server')
const file = name => readFileSync(path.join(root, 'apps/storefront/src/app/store', name), 'utf8')
const stubs = {
  react: React, 'react/jsx-runtime': storefront('react/jsx-runtime'), 'react-dom': storefront('react-dom'),
  '../components/action-icon': { __esModule: true, default: ({ name }) => React.createElement('svg', { 'data-action-icon': name }) },
  './cart-toast.module.css': { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) },
}
function load() {
  const code = ts.transpileModule(file('add-to-cart.tsx'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText
  const module = { exports: {} }
  new Function('module', 'exports', 'require', code)(module, module.exports, name => stubs[name])
  return module.exports
}
const reply = (status, body) => ({ status, json: async () => body })
const body = new URLSearchParams({ action: 'add', handle: 'desk-tray', variant_id: 'variant_1', quantity: '2' })

test('the add is one same-origin POST of the native fields, marked for JSON, never following a redirect', async () => {
  const calls = []
  const result = await load().sendAdd(body, async (...args) => { calls.push(args); return reply(200, { added: true }) })
  assert.deepEqual(result, { kind: 'added' })
  assert.equal(calls.length, 1)
  const [url, init] = calls[0]
  assert.equal(url, '/store/cart/action')
  assert.equal(init.method, 'POST')
  assert.equal(init.body, body)
  assert.equal(init.credentials, 'same-origin')
  assert.equal(init.redirect, 'error')
  assert.equal(init.headers['X-Merqloom-Add'], '1')
  assert.ok(init.signal, 'a hung request ends')
})

test('only 200 {added:true} counts as added', async () => {
  const { sendAdd } = load()
  for (const [status, value] of [[200, { added: false }], [200, {}], [200, null], [200, { added: 'true' }], [201, { added: true }],
    [409, { added: true }], [500, { added: true }], [403, {}]]) {
    assert.deepEqual(await sendAdd(body, async () => reply(status, value)), { kind: 'unknown' }, `${status} ${JSON.stringify(value)}`)
  }
})

test('409 {added:false,next} is a refusal with a recovery link, only to an allowed same-origin route', async () => {
  const { sendAdd } = load()
  for (const next of ['/store/cart', '/store/cart?error=separate', '/store/checkout?error=uncertain', '/store/confirmation',
    '/store/account/sign-in?next=%2Fstore%2Fdesk-tray']) {
    assert.deepEqual(await sendAdd(body, async () => reply(409, { added: false, next })), { kind: 'refused', next })
  }
  for (const next of ['https://evil.test/store/cart', '//evil.test/store/cart', '/\\evil.test', 'store/cart', '/store', '/store/cart/../account',
    '/store/cartx', 'javascript:alert(1)', '', 7, undefined]) {
    assert.deepEqual(await sendAdd(body, async () => reply(409, { added: false, next })), { kind: 'unknown' }, String(next))
  }
})

test('a service error or an ended session can follow a write, so it is never reported as not added', async () => {
  const { sendAdd } = load()
  for (const next of ['/store/cart?error=service', '/store/cart?error=expired', '/store/cart?error=service&notice=x', '/store/cart?notice=x&error=expired']) {
    assert.deepEqual(await sendAdd(body, async () => reply(409, { added: false, next })), { kind: 'unknown' }, next)
  }
})

test('a transport failure, a redirect or a body that is not JSON is unknown, and nothing is sent again', async () => {
  const { sendAdd } = load()
  let calls = 0
  assert.deepEqual(await sendAdd(body, async () => { calls++; throw new TypeError('redirect') }), { kind: 'unknown' })
  assert.deepEqual(await sendAdd(body, async () => { calls++; return { status: 200, json: async () => { throw new SyntaxError() } } }), { kind: 'unknown' })
  assert.equal(calls, 2)
})

test('adds from different forms go one at a time, so a second add reuses the cart the first one made', async () => {
  const { inTurn } = load()
  const order = []
  let release
  const first = inTurn(() => new Promise(done => { order.push('first'); release = done }))
  const second = inTurn(async () => { order.push('second') })
  await new Promise(done => setImmediate(done))
  assert.deepEqual(order, ['first'])
  release(); await first; await second
  assert.deepEqual(order, ['first', 'second'])
  await assert.rejects(inTurn(async () => { throw new Error('x') }))
  assert.equal(await inTurn(async () => 3), 3, 'a failure does not stop the next one')
})

test('each outcome says only what is known and links to the right place', () => {
  const { CartToast } = load()
  const show = result => renderToStaticMarkup(React.createElement(CartToast, { result, name: 'Desk Tray', onDismiss() {} }))
  assert.match(show({ kind: 'added' }), /data-cart-toast="added"/)
  assert.match(show({ kind: 'added' }), /Added to your cart: Desk Tray/)
  // One span holds words and arrow: the link is a flex box, which would otherwise drop the space between them.
  assert.match(show({ kind: 'added' }), /href="\/store\/cart"[^>]*><span>View cart <span aria-hidden="true">→<\/span><\/span><\/a>/)
  assert.match(show({ kind: 'refused', next: '/store/cart?error=separate' }), /Desk Tray was not added.*href="\/store\/cart\?error=separate"[^>]*><span>Review cart /)
  assert.match(show({ kind: 'refused', next: '/store/checkout?error=uncertain' }), /><span>Go to checkout /)
  assert.match(show({ kind: 'refused', next: '/store/confirmation' }), /><span>View your order /)
  assert.match(show({ kind: 'refused', next: '/store/account/sign-in?next=%2Fstore' }), /><span>Sign in /)
  const unknown = show({ kind: 'unknown' })
  assert.match(unknown, /couldn’t confirm.*Check your cart before adding it again/)
  assert.doesNotMatch(unknown, /Added to your cart|not added/)
  assert.match(unknown, /><span>View cart /)
  assert.match(unknown, /<button type="button"[^>]*aria-label="Dismiss"/)
})

test('without script both forms are still the plain native POST', () => {
  const { AddToCartForm } = load()
  const html = renderToStaticMarkup(React.createElement(AddToCartForm, { name: 'Desk Tray', label: 'Add Natural to cart', icon: null, className: 'c' },
    React.createElement('input', { type: 'hidden', name: 'action', value: 'add' })))
  assert.match(html, /<form class="c" action="\/store\/cart\/action" method="post">/)
  assert.match(html, /<button type="submit" class="add"><span>Add Natural to cart<\/span><\/button>/)
  assert.doesNotMatch(html, /data-cart-toast|aria-disabled/)
  assert.match(file('quick-add-form.tsx'), /action="\/store\/cart\/action" method="post"/)
  assert.match(file('[handle]/page.tsx'), /<AddToCartForm\b/)
})

// The hook run against a minimal React, window and document: enough to press, leave and come back.
function mount() {
  const listeners = {}, states = [], refs = [], cleanups = []
  let state = 0, ref = 0, effects = []
  const announcer = { textContent: '', setAttribute() {}, style: {} }
  const on = (type, run) => (listeners[type] ??= new Set()).add(run), off = (type, run) => listeners[type]?.delete(run)
  const fire = event => [...(listeners[event.type] ?? [])].forEach(run => run(event))
  globalThis.window = { addEventListener: on, removeEventListener: off, dispatchEvent: fire }
  globalThis.document = { querySelector: () => announcer, addEventListener() {}, removeEventListener() {}, activeElement: null }
  stubs.react = { useState: first => { const i = state++; if (i === states.length) states.push(first); return [states[i], value => { states[i] = value }] },
    useRef: first => refs[ref++] ??= { current: first }, useEffect: run => effects.push(run) }
  const { useCartAdd } = load()
  stubs.react = React
  const render = () => {
    cleanups.splice(0).forEach(run => run?.()); state = 0; ref = 0; effects = []
    const hook = useCartAdd('Desk Tray')
    cleanups.push(...effects.map(run => run()))
    return hook
  }
  const press = hook => hook.onSubmit({ preventDefault() {}, currentTarget: { querySelector: () => null } })
  return { render, press, announcer, fire }
}
const settle = () => new Promise(done => setImmediate(done))
function fakeSend() {
  const sent = []
  globalThis.fetch = () => new Promise(answer => sent.push(() => answer(reply(200, { added: true }))))
  globalThis.FormData = class { *[Symbol.iterator]() { yield ['action', 'add'] } }
  return sent
}
async function restored(run) {
  const kept = { fetch: globalThis.fetch, FormData: globalThis.FormData }
  try { await run(fakeSend()) } finally { Object.assign(globalThis, kept); delete globalThis.window; delete globalThis.document }
}

test('a page restored from history shows no earlier message', () => restored(async sent => {
  const page = mount()
  page.press(page.render()); await settle(); sent[0](); await settle()
  assert.ok(page.render().toast, 'shown before leaving')
  page.fire({ type: 'pagehide', persisted: true }); page.fire({ type: 'pageshow', persisted: true })
  const back = page.render()
  assert.equal(back.toast, null)
  assert.equal(back.busy, false)
  assert.equal(page.announcer.textContent, '')
}))

test('an add still waiting at restore is not sent twice, then frees the button without showing its late result', () => restored(async sent => {
  const page = mount()
  page.press(page.render()); await settle()
  page.fire({ type: 'pagehide', persisted: true }); page.fire({ type: 'pageshow', persisted: true })
  page.press(page.render()); await settle()
  assert.equal(sent.length, 1, 'one request in flight')
  sent[0](); await settle()
  const after = page.render()
  assert.equal(after.busy, false)
  assert.equal(after.toast, null)
  assert.equal(page.announcer.textContent, '')
  page.press(after); await settle()
  assert.equal(sent.length, 2, 'a new press works')
  sent[1](); await settle()
  assert.ok(page.render().toast, 'and reports normally')
}))

test('a waiting button stays focusable and refuses a second click', () => {
  for (const name of ['add-to-cart.tsx', 'quick-add-form.tsx']) {
    assert.match(file(name), /aria-disabled=\{/, name)
    assert.doesNotMatch(file(name), /\sdisabled=\{/, name)
  }
  assert.match(file('add-to-cart.tsx'), /if \(sending\.current\) return/)
})

// The one status region speaks; a second live region on the button would say the same add twice.
test('only the status region announces, and the toast is placed from its on-screen box', () => {
  assert.doesNotMatch(file('add-to-cart.tsx'), /aria-live/)
  assert.doesNotMatch(file('add-to-cart.tsx'), /offsetTop/)
})
