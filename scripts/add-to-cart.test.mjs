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
  const { ToastStack } = load()
  const show = result => renderToStaticMarkup(React.createElement(ToastStack, { toasts: [{ id: 1, result, name: 'Desk Tray' }], expanded: false, onToggle() {}, onDismiss() {} }))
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
  const { useCartAdd, toasts } = load()
  stubs.react = React
  const render = () => {
    cleanups.splice(0).forEach(run => run?.()); state = 0; ref = 0; effects = []
    const hook = useCartAdd('Desk Tray')
    cleanups.push(...effects.map(run => run()))
    return hook
  }
  const press = hook => hook.onSubmit({ preventDefault() {}, currentTarget: { querySelector: () => null } })
  return { render, press, announcer, fire, toasts }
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

test('a confirmed or refused answer goes to the page stack, newest first, and is announced', () => restored(async sent => {
  const page = mount()
  page.press(page.render()); await settle(); sent[0](); await settle()
  page.press(page.render()); await settle(); sent[1](); await settle()
  const list = page.toasts.snapshot().toasts
  assert.deepEqual(list.map(item => [item.name, item.result.kind]), [['Desk Tray', 'added'], ['Desk Tray', 'added']])
  assert.ok(list[0].id > list[1].id)
  assert.equal(page.announcer.textContent, 'Added to your cart: Desk Tray')
  page.toasts.clear()
}))

test('an add still waiting at restore is not sent twice, then frees the button without showing its late result', () => restored(async sent => {
  const page = mount()
  page.press(page.render()); await settle()
  page.fire({ type: 'pagehide', persisted: true })
  page.press(page.render()); await settle()
  assert.equal(sent.length, 1, 'one request in flight')
  sent[0](); await settle()
  assert.equal(page.render().busy, false)
  assert.equal(page.toasts.snapshot().toasts.length, 0)
  assert.equal(page.announcer.textContent, '')
  page.press(page.render()); await settle()
  assert.equal(sent.length, 2, 'a new press works')
  sent[1](); await settle()
  assert.equal(page.toasts.snapshot().toasts.length, 1, 'and reports normally')
  page.toasts.clear()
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

// The page stack and its clock (DESIGN_SYSTEM.md "Notifications (toasts)"), on fake timers.
function stack(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const { toasts } = load()
  const names = () => toasts.snapshot().toasts.map(item => item.name)
  const add = (name, kind = 'added') => toasts.push({ result: kind === 'refused' ? { kind, next: '/store/cart' } : { kind }, name })
  return { toasts, names, add, tick: ms => t.mock.timers.tick(ms) }
}

test('an added message closes by itself after 4 seconds', t => {
  const { add, names, tick } = stack(t)
  add('a'); tick(3999); assert.deepEqual(names(), ['a']); tick(1); assert.deepEqual(names(), [])
})

test('each new toast gives the ones already showing 10 more seconds, newest first', t => {
  const { add, names, tick } = stack(t)
  add('a'); tick(1000); add('b'); assert.deepEqual(names(), ['b', 'a'])
  tick(4000); assert.deepEqual(names(), ['a'], 'b had its own 4 s')
  tick(8999); assert.deepEqual(names(), ['a'], 'a: 3 s left plus 10')
  tick(1); assert.deepEqual(names(), [])
})

test('a message that only informs closes on the same clock, problems included', t => {
  const { add, names, tick } = stack(t)
  add('refused', 'refused'); tick(3999); assert.deepEqual(names(), ['refused']); tick(1); assert.deepEqual(names(), [])
  add('unknown', 'unknown'); tick(1000); add('refused', 'refused')
  tick(4000); assert.deepEqual(names(), ['unknown'])
  tick(9000); assert.deepEqual(names(), [], '3 s left plus 10')
})

test('hover, focus and a hidden page each pause every timer, which resume from the time left', t => {
  const { toasts, add, names, tick } = stack(t)
  add('a'); tick(3000)
  toasts.hold('hover'); toasts.hold('focus'); tick(60000); assert.deepEqual(names(), ['a'])
  toasts.release('hover'); tick(60000); assert.deepEqual(names(), ['a'], 'focus still holds')
  toasts.hold('hidden'); toasts.release('focus'); tick(60000); assert.deepEqual(names(), ['a'])
  toasts.release('hidden'); tick(999); assert.deepEqual(names(), ['a']); tick(1); assert.deepEqual(names(), [])
  toasts.hold('hover'); add('b'); tick(60000); assert.deepEqual(names(), ['b'], 'a toast arriving while paused waits too')
  toasts.release('hover'); tick(4000); assert.deepEqual(names(), [])
})

test('dismiss closes one, the list closes when fewer than two remain, and nothing stays paused once empty', t => {
  const { toasts, add, names, tick } = stack(t)
  add('a', 'refused'); add('b', 'refused'); add('c', 'refused')
  toasts.setExpanded(true); assert.equal(toasts.snapshot().expanded, true)
  toasts.hold('focus'); toasts.dismiss(toasts.snapshot().toasts[1].id); assert.deepEqual(names(), ['c', 'a'])
  toasts.dismiss(toasts.snapshot().toasts[0].id); assert.equal(toasts.snapshot().expanded, false)
  toasts.dismiss(toasts.snapshot().toasts[0].id)
  add('d'); tick(4000); assert.deepEqual(names(), [], 'the old pause is gone')
})

const items = n => Array.from({ length: n }, (_, i) => ({ id: n - i, name: 'item' + (n - i), result: { kind: 'added' } }))
const view = (n, expanded) => {
  const { ToastStack } = load()
  return renderToStaticMarkup(React.createElement(ToastStack, { toasts: items(n), expanded, onToggle() {}, onDismiss() {} }))
}

test('collapsed: the newest in full, older ones inert, a count beyond three and a toggle that says how many', () => {
  const html = view(5, false)
  assert.match(html, /data-cart-toasts="" data-expanded="false"/)
  assert.match(html, /role="region" aria-label="Notifications"/)
  assert.match(html, /<button type="button"[^>]*aria-expanded="false"[^>]*>(<svg[^>]*><\/svg>)?Show all notifications \(5\)<\/button>/)
  assert.deepEqual([...html.matchAll(/item(\d)/g)].map(found => found[1]), ['5', '4', '3', '2', '1'], 'newest first')
  assert.equal((html.match(/<li[^>]*inert/g) ?? []).length, 4)
  assert.match(html, /\+2 more/)
  assert.doesNotMatch(view(3, false), /more</)
  assert.doesNotMatch(view(1, false), /aria-expanded|more</)
  assert.equal(view(0, false), '')
})

test('expanded: every toast is reachable with its own close', () => {
  const html = view(5, true)
  assert.match(html, /data-expanded="true"/)
  assert.match(html, /aria-expanded="true"[^>]*>(<svg[^>]*><\/svg>)?Show fewer<\/button>/)
  assert.doesNotMatch(html, /inert|more</)
  assert.equal((html.match(/aria-label="Dismiss"/g) ?? []).length, 5)
})

test('one viewport for the store, mounted by its layout', () => {
  assert.match(file('layout.tsx'), /<CartToasts \/>/)
  assert.doesNotMatch(file('quick-add-form.tsx') + file('[handle]/page.tsx'), /toast\}|CartToasts/)
})

// The store resets every list item (`.store li`, one class and one element), so the toast's own rules must outrank that.
test('every rule for a toast item outranks the store list reset', () => {
  const css = file('cart-toast.module.css').replace(/\/\*[\s\S]*?\*\//g, '')
  const selectors = [...css.matchAll(/(?:^|[{}])\s*([^{}@]+)\{/g)].flatMap(found => found[1].split(/,(?![^(]*\))/)).map(one => one.trim())
  const item = selectors.filter(one => /^(\.stack )?\.toast\b(?![^ ]* )/.test(one))
  assert.ok(item.length >= 4, String(item))
  for (const one of item) assert.ok(one.startsWith('.stack .toast'), one)
})

// A1R: the stack must not hide the control in use, and must be reachable from the button that raised it.
const box = (top, bottom, left = 0, right = 100) => ({ top, bottom, left, right, height: bottom - top })

test('the page scrolls just enough to bring a covered control out from under the stack', () => {
  const { uncover } = load()
  assert.equal(uncover(box(700, 744), box(600, 750), true), 744 - 600 + 8, 'a bottom stack: scroll down')
  assert.equal(uncover(box(40, 84), box(12, 170), false), 40 - 170 - 8, 'a top stack: scroll up')
  assert.equal(uncover(box(300, 344), box(600, 750), true), 0, 'clear of it')
  assert.equal(uncover(box(700, 744, 0, 100), box(600, 750, 200, 600), true), 0, 'beside it')
  assert.equal(uncover(box(0, 2000), box(600, 750), true), 0, 'a whole region is not a control')
})

test('Tab goes from the add button into the stack and back out to what follows the button', () => {
  const { tabTarget } = load()
  const [add, other, link, close, outside] = ['add', 'other', 'link', 'close', 'outside']
  const at = (focused, shift) => tabTarget({ focused, shift, controls: [link, close], triggers: [add, other], back: add })
  assert.deepEqual(at(add, false), { to: link, hold: true }, 'into the stack')
  assert.deepEqual(at(other, false), { to: link, hold: true })
  assert.deepEqual(at(link, true), { to: add, hold: true }, 'back to the button')
  assert.deepEqual(at(close, false), { to: add, hold: false }, 'the browser then moves to what follows the button')
  for (const [focused, shift] of [[add, true], [link, false], [close, true], [outside, false], [outside, true]]) assert.equal(at(focused, shift), null, focused)
  assert.equal(tabTarget({ focused: add, shift: false, controls: [], triggers: [add], back: add }), null)
  assert.equal(tabTarget({ focused: close, shift: false, controls: [link, close], triggers: [], back: null }), null, 'the button is gone: native order')
})

test('on phones the open list leaves part of the page showing', () => {
  assert.match(file('cart-toast.module.css'), /@media \(max-width:767\.98px\) \{\s*\.stack\[data-expanded="true"\] \{ max-height:70vh; max-height:70dvh; \}/)
})

// Safari before 17.4 has no checkVisibility; calling it would abort the Tab handler.
test('Tab handling does not depend on checkVisibility being there', () => {
  assert.match(file('add-to-cart.tsx'), /typeof item\.checkVisibility !== "function" \|\| item\.checkVisibility\(/)
})
