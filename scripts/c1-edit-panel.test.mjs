// C1-EDIT-1: the saved-cart quantity panel. What a shopper may see and do depends on two facts only: whether the totals
// are verified, and whether this browser still holds a change whose outcome is unknown.
// Compiles the real sources and renders static markup. Needs the installed storefront dependencies; no backend, database,
// provider or network.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, normalize } from 'node:path'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
const h = React.createElement

const styleStub = { __esModule:true, default:new Proxy({}, { get:(_, name) => String(name) }) }
// Stand-ins for the server actions. React renders a server action's address through $$FORM_ACTION.
const action = name => Object.assign(async () => {}, { $$FORM_ACTION:() => ({ action:'/action/' + name, method:'post', name:'$ACTION_ID_' + name }) })
const actions = { editCartLine:action('edit'), checkCartEdit:action('check'), refreshCartTotals:action('refresh') }
const runtime = { 'react/jsx-runtime':load('react/jsx-runtime'), react:React, 'react-dom':load('react-dom'), 'server-only':{},
  'node:crypto':load('node:crypto'), 'next/image':{ __esModule:true, default:({ priority:_, ...props }) => h('img', props) },
  'next/link':{ __esModule:true, default:({ prefetch:_, ...props }) => h('a', props) } }
const sourcePath = path => ['.ts', '.tsx', ''].map(end => path + end).find(candidate => existsSync(new URL('src/' + candidate, storefront)))
// Compiles real sources; `modules` replaces an import by the name the source writes.
function loader(modules) {
  const cache = new Map()
  const compile = path => {
    if (cache.has(path)) return cache.get(path).exports
    assert.ok(existsSync(new URL('src/' + path, storefront)), path + ' does not exist')
    const js = ts.transpileModule(readFileSync(new URL('src/' + path, storefront), 'utf8'),
      { compilerOptions:{ module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true } }).outputText
    const loaded = { exports:{} }
    cache.set(path, loaded)
    new Function('require', 'module', 'exports', js)(id => {
      if (id.endsWith('/action-icon')) return { __esModule:true, default:() => null } // DX-LIGHT: icons are dx-light-icons' subject
      if (id in modules) return modules[id]
      if (id in runtime) return runtime[id]
      assert.ok(id.startsWith('.'), path + ': unexpected import ' + id)
      if (id.endsWith('.module.css')) return styleStub
      const resolved = sourcePath(normalize(join(dirname(path), id)))
      assert.ok(resolved, path + ': cannot resolve ' + id)
      return compile(resolved)
    }, loaded, loaded.exports)
    return loaded.exports
  }
  return compile
}
const panel = loader({ './cart-edit':actions })

const sku = { Walnut:'MQ-DIRECT-TRAY-WALNUT', Natural:'MQ-DIRECT-TRAY' }
const line = (id, variantTitle, quantity) => ({ id, title:'Desk tray', variantTitle, sku:sku[variantTitle], quantity })
const lines = [line('item_w', 'Walnut', 2), line('item_n', 'Natural', 1)]
const verified = { state:'ready', totals:'verified', revision:'7', currency:'php', adopted:false, subtotal:1490,
  lines:[{ ...lines[0], total:1040 }, { ...lines[1], total:450 }] }
const pending = { state:'ready', totals:'pending', revision:'8', adopted:false, lines }
const unknown = { state:'unknown', lines }
const updating = { state:'updating' }
const amounts = { lines:{ item_w:'PHP\u00a01,040.00', item_n:'PHP\u00a0450.00' }, subtotal:'PHP\u00a01,490.00' }

// Amounts are handed in on every render: only a verified view may print them.
function render(view = verified) {
  const Panel = panel('app/store/account/cart-edit-panel.tsx').default
  // React's own hidden action field is how a server action posts without JavaScript; it is not one of the form's fields.
  return renderToStaticMarkup(h(Panel, { view, amounts })).replace(/<input type="hidden" name="\$ACTION[^>]*>/g, '')
}
const text = markup => markup.replace(/<input[^>]*>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim()
const forms = markup => [...markup.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/g)].map(([, attributes, body]) => ({
  action:/ action="([^"]*)"/.exec(attributes)?.[1], body,
  fields:[...body.matchAll(/<input\b[^>]*>/g)].map(([tag]) => / name="([^"]*)"/.exec(tag)?.[1]).filter(Boolean),
}))
const formsFor = (markup, name) => forms(markup).filter(form => form.action === '/action/' + name)
const printed = /PHP|USD|1,040|1,490|450\.00/
const reload = name => new RegExp('<a\\b[^>]*href="/store/account/saved-cart"[^>]*>' + name + '</a>')

test('verified: amounts, one labelled update form per line, no recovery controls', () => {
  const markup = render()
  assert.match(text(markup), /PHP 1,040\.00/)
  assert.match(text(markup), /Item subtotal PHP 1,490\.00/)
  const updates = formsFor(markup, 'edit')
  assert.equal(updates.length, 2)
  for (const form of updates) assert.deepEqual(form.fields, ['line', 'shown', 'revision', 'quantity'])
  for (const value of [/name="line" value="item_w"/, /name="shown" value="2"/, /name="revision" value="7"/]) assert.match(updates[0].body, value)
  const input = /<input[^>]*name="quantity"[^>]*>/.exec(updates[0].body)[0]
  for (const attribute of [/type="number"/, /min="1"/, /max="999"/, /step="1"/, /required=""/, /value="2"/, /aria-label="Quantity, Desk tray Walnut"/]) {
    assert.match(input, attribute)
  }
  assert.match(text(updates[0].body), /Update Desk tray Walnut/)
  assert.equal(forms(markup).length, 2)
  assert.doesNotMatch(markup, /Check again|Update totals|Not confirmed/)
  assert.match(text(markup), /This is the cart saved to your account\./)
  assert.match(text(markup), /Items can’t be removed here\. You can change quantities\./)
  assert.match(text(markup), /Checkout isn’t available\. No order or payment has been submitted\./)
})

test('verified: an amount never breaks inside the number', () => {
  const markup = render()
  assert.match(markup, /<data class="amount" value="1040">1,040\.00<\/data>/)
  assert.match(markup, /<data class="amount" value="1490">1,490\.00<\/data>/)
})

test('pending: no amounts, edits stay, Update totals and Check again are separate', () => {
  const markup = render(pending)
  assert.doesNotMatch(markup, printed)
  assert.match(text(markup), /Item subtotal Not confirmed/)
  assert.match(text(markup), /Your totals aren’t confirmed yet\./)
  assert.equal(formsFor(markup, 'edit').length, 2)
  assert.match(formsFor(markup, 'edit')[0].body, /name="revision" value="8"/)
  const [refresh, ...rest] = formsFor(markup, 'refresh')
  assert.equal(rest.length, 0)
  assert.deepEqual(refresh.fields, ['revision'], 'a totals refresh carries no line and no quantity')
  assert.match(text(refresh.body), /^Update totals$/)
  assert.match(markup, reload('Check again'))
  assert.equal(formsFor(markup, 'check').length, 0, 'with nothing outstanding, Check again only reads')
  assert.match(text(markup), /Update totals doesn’t change your quantities\. Check again doesn’t update totals\./)
})

test('unknown, same session: nothing can change the cart; Check again asks for the outcome', () => {
  const markup = render(unknown)
  assert.doesNotMatch(markup, printed)
  assert.doesNotMatch(markup, /<input|Update/)
  assert.deepEqual(forms(markup).map(form => [form.action, form.fields.length]), [['/action/check', 0]])
  assert.match(text(forms(markup)[0].body), /^Check again$/)
  assert.match(text(markup), /We couldn’t confirm whether that change was saved\./)
  assert.match(text(markup), /Desk tray Walnut · Qty 2/)
  assert.match(text(markup), /Item subtotal Not confirmed/)
  assert.match(text(markup), /Check again doesn’t send your change again\./)
  assert.doesNotMatch(text(markup), /Items can’t be removed here/)
})

test('unknown with no readable lines: the message and Check again, not an empty list or subtotal', () => {
  const markup = render({ state:'unknown', lines:[] })
  assert.doesNotMatch(markup, /<ul|<dl|Item subtotal/)
  assert.match(text(markup), /We couldn’t confirm whether that change was saved\./)
  assert.deepEqual(forms(markup).map(form => form.action), ['/action/check'])
})

test('unknown, another device: a neutral updating view with a read-only reload', () => {
  const markup = render(updating)
  assert.doesNotMatch(markup, printed)
  assert.equal(forms(markup).length, 0)
  assert.doesNotMatch(markup, /<input|<button|<li|Update|Qty/)
  assert.match(text(markup), /This cart is being updated\. Check again in a moment\./)
  assert.match(markup, reload('Check again'))
  assert.doesNotMatch(text(markup), /couldn’t confirm|was saved|send your change/)
})

const edit = (outcome, code) => ({ action:'edit', outcome, code })
const check = outcome => ({ action:'check', outcome })
const totals = code => ({ action:'totals', code })

test('a failed read shows no cart, no control that changes it, and a read-only Try again', () => {
  const saved = 'Your quantity change was saved.', nothing = 'Your cart has not changed.'
  const unsure = 'We couldn’t confirm whether that change was saved.', stale = 'Your totals are still not confirmed.'
  const cases = [
    [false, edit('written', 'updated'), saved], [false, edit('written', 'saved'), saved], [false, check('written'), saved],
    [false, edit('no-write', 'stale'), nothing], // R1: a busy refusal no longer says the cart has not changed, which the other change may have done.
    [false, edit('no-write', 'busy'), 'A cart change is already in progress. Please wait and try again.'], [false, check('no-write'), nothing],
    [false, edit('unknown', 'unknown'), unsure], [false, totals('refreshed'), stale], [false, totals('pending'), stale],
    [true, undefined, unsure], [true, edit('unknown', 'unknown'), unsure], [false, undefined, ''],
  ]
  for (const [pendingEdit, notice, expected] of cases) {
    const markup = render({ state:'read-failed', pendingEdit, notice })
    const label = JSON.stringify([pendingEdit, notice])
    assert.equal(text(markup), [expected, 'We couldn’t load your saved cart right now.', 'Try again'].filter(Boolean).join(' '), label)
    assert.doesNotMatch(markup, /PHP|USD|Qty|<input|<li|<form|<button/, label)
    assert.match(markup, reload('Try again'), label)
  }
})

test('each result has its own words and role, and they follow the fresh read', () => {
  const said = (notice, view = verified) => {
    const found = /<p[^>]*id="saved-cart"[^>]*>([\s\S]*?)<\/p>/.exec(render({ ...view, notice }))
    assert.ok(found, JSON.stringify(notice) + ': no result line')
    assert.match(found[0], /tabindex="-1"/i)
    return [/role="([a-z]+)"/.exec(found[0])[1], text(found[1])]
  }
  assert.deepEqual(said(edit('written', 'updated')), ['status', 'Cart updated.'])
  assert.deepEqual(said(check('written')), ['status', 'Your quantity change was saved.'])
  assert.deepEqual(said(check('no-write')), ['status', 'Your cart has not changed.'])
  assert.deepEqual(said(edit('no-write', 'unchanged')), ['status', 'Your cart already has that quantity.'])
  assert.deepEqual(said(edit('no-write', 'quantity')), ['alert', 'Enter a whole quantity of at least one.'])
  assert.deepEqual(said(edit('no-write', 'stock')), ['alert', 'That item or quantity is no longer available. Check the available stock and try again.'])
  assert.deepEqual(said(edit('no-write', 'unavailable')), ['alert', 'That item is no longer available, so it couldn’t be changed. Your cart has not changed.'])
  assert.deepEqual(said(edit('no-write', 'cart')), ['alert', 'This saved cart can’t be changed right now. Your cart has not changed.'])
  assert.deepEqual(said(edit('no-write', 'busy')), ['alert', 'A cart change is already in progress. Please wait and try again.'])
  assert.deepEqual(said(totals('busy'), pending), ['alert', 'A cart change is already in progress. Please wait and try again.'])
  assert.deepEqual(said(edit('no-write', 'stale')),
    ['alert', 'Nothing was changed, because your cart changed since this page was shown. Check the quantities and try again.'])
  assert.deepEqual(said(edit('written', 'saved'), pending), ['alert', 'Your quantity change was saved, but we couldn’t finish updating your totals.'])
  assert.deepEqual(said(totals('pending'), pending), ['alert', 'Your totals are still not confirmed. Try updating them again.'])
  assert.deepEqual(said(totals('unknown'), pending), ['alert', 'Your totals are still not confirmed. Try updating them again.'])
  assert.deepEqual(said(totals('refreshed')), ['status', 'Totals updated.'])
  // Once the read says the totals are verified, no line may claim they are not, and the reverse.
  assert.deepEqual(said(edit('written', 'saved')), ['status', 'Your quantity change was saved.'])
  assert.deepEqual(said(edit('written', 'updated'), pending), ['alert', 'Your quantity change was saved, but we couldn’t finish updating your totals.'])
  assert.deepEqual(said(totals('refreshed'), pending), ['status', 'Your totals aren’t confirmed yet.'])
  assert.deepEqual(said(totals('pending')), ['status', 'This is the cart saved to your account.'])
})

test('a cart that can’t be changed offers no edit', () => {
  const markup = render({ ...verified, notice:edit('no-write', 'cart') })
  assert.equal(forms(markup).length, 0)
  assert.doesNotMatch(markup, /<input/)
  assert.match(text(markup), /Desk tray Walnut · Qty 2/)
})

test('an adopted cart is introduced by the page, not a second time by the panel', () => {
  const markup = render({ ...verified, adopted:true })
  assert.doesNotMatch(markup, /id="saved-cart"|This is the cart saved to your account/)
})

// ---- The saved-cart page (SETTINGS: the account page's protected views): which view it asks for, what it prints around the panel ----
function accountPage({ view = null, saved = null, owned = null, linkState = 'adopted', query = {} } = {}) {
  const calls = [], correlations = []
  const link = { subject:'subject', expiresAt:9e9, state:linkState }
  const Page = loader({
    './auth0':{ buyerAuth:() => ({ getSession:async () => ({ user:{ sub:'sub', email:'shopper@example.test' }, internal:{ sid:'sid', createdAt:1 } }) }),
      buyerRoutes:{ login:'/login', logout:'/logout' }, socialConnections:() => ({}) },
    // The page has no edit switch of its own: the view decides, so that a switched-off cart stays guarded.
    './ownership':{ ownershipEnabled:() => true, buyerAccountExpired:async () => false, buyerRevoked:async () => false,
      buyerRevoke:async () => {}, buyerSubject:() => 'subject', cartLookupPath:'/store/account/cart-lookup',
      ownerCartEditView:async (...args) => { calls.push('edit'); correlations.push(args[3]); return view },
      savedCartView:async () => { calls.push('saved'); return saved },
      ownedCartState:async () => { calls.push('owned'); return owned } },
    '../session':{ readSession:async () => ({ token:'t', session:{ cartId:'cart_1', phase:'open', account:link } }), saveSession:async () => {},
      disconnectSession:async () => {} },
    '../buyer-session':{ getSessionCart:async () => null },
    './cart-edit-panel':{ __esModule:true, default:props => h('pre', null, JSON.stringify(props)) },
    './cart-edit':actions,
    'next/navigation':{ redirect:to => { throw Object.assign(new Error('redirect'), { to }) } },
  })('app/store/account/saved-cart.tsx').default
  return { calls, correlations, markup:async () => renderToStaticMarkup(await resolve(await Page({ searchParams:Promise.resolve(query) }))) }
}
// Server components inside the page are async; resolve them before the static render.
async function resolve(node) {
  if (Array.isArray(node)) return Promise.all(node.map(resolve))
  if (!React.isValidElement(node)) return node
  if (typeof node.type === 'function' && node.type.constructor.name === 'AsyncFunction') return resolve(await node.type(node.props))
  const { children, ...props } = node.props
  return React.createElement(node.type, { ...props, key:node.key }, ...(children === undefined ? [] : [await resolve(children)]))
}
const given = markup => JSON.parse(/<pre>([\s\S]*)<\/pre>/.exec(markup)[1].replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&'))
const PRICES = 'Your cart is saved to your account. Prices were checked again, so review it before you continue.'

// R1: the refused one of two submits is told only that a change was in progress, never whether that other change was saved.
const BUSY = 'A cart change is already in progress. Please wait and try again.'
const busyEdit = { action:'edit', outcome:'no-write', code:'busy' }, busyTotals = { action:'totals', code:'busy' }
const OUTCOME = /couldn’t confirm whether|has not changed|was saved|Cart updated|Totals updated|still not confirmed/

test('busy over an unconfirmed change: it says busy, offers only Check again, and nothing about the other change', () => {
  for (const view of [unknown, { ...unknown, lines:[] }]) {
    const markup = render({ ...view, notice:busyEdit })
    assert.match(markup, new RegExp(`<p id="saved-cart"[^>]*role="alert"[^>]*>${BUSY}</p>`))
    assert.doesNotMatch(text(markup), OUTCOME)
    assert.doesNotMatch(text(markup), /send your change again/, 'this tab sent none')
    assert.doesNotMatch(markup, printed)
    assert.equal(formsFor(markup, 'edit').length, 0)
    assert.equal(formsFor(markup, 'check').length, 1)
  }
})

test('busy while the cart is updating or cannot be read: busy, and nothing about an outcome', () => {
  for (const view of [{ ...updating, notice:busyEdit }, { ...updating, notice:busyTotals },
    ...[true, false].flatMap(pendingEdit => [busyEdit, busyTotals].map(notice => ({ state:'read-failed', pendingEdit, notice })))]) {
    const markup = render(view)
    assert.match(markup, new RegExp(`<p id="saved-cart"[^>]*>${BUSY}</p>`), JSON.stringify(view))
    assert.doesNotMatch(text(markup), OUTCOME, JSON.stringify(view))
    assert.equal(forms(markup).length, 0)
  }
})

test('page: only a single correlation value from the address is handed to the view, and it is never printed', async () => {
  const value = 'ab'.repeat(32)
  for (const [query, handed] of [[{ r:value }, value], [{}, undefined], [{ r:[value, value] }, undefined]]) {
    const run = accountPage({ view:verified, query })
    const markup = await run.markup()
    assert.deepEqual(run.correlations, [handed], JSON.stringify(query))
    assert.doesNotMatch(markup, new RegExp(value))
  }
})

test('page: an editable cart is asked for once, and the other cart reads are skipped', async () => {
  const run = accountPage({ view:verified })
  const markup = await run.markup()
  assert.deepEqual(run.calls, ['edit'])
  assert.deepEqual(given(markup).view, verified)
  assert.deepEqual(given(markup).amounts, amounts)
  assert.match(markup, /href="\/logout"[^>]*>Sign out</)
})

test('page: the price notice and the amounts appear only when totals are verified', async () => {
  const shown = async view => await accountPage({ view }).markup()
  assert.match(text(await shown({ ...verified, adopted:true })), new RegExp(PRICES))
  assert.doesNotMatch(text(await shown(verified)), /Prices were checked again/)
  const unconfirmed = await shown({ ...pending, adopted:true })
  assert.match(text(unconfirmed), /Your cart is saved to your account\./)
  assert.doesNotMatch(text(unconfirmed), /Prices were checked again/)
  for (const view of [pending, unknown, updating, { state:'read-failed', pendingEdit:false }]) {
    const markup = await shown(view)
    assert.equal(given(markup).amounts, undefined, view.state)
    assert.doesNotMatch(markup, /PHP|Prices were checked again/, view.state)
  }
})

test('page: access lost shows the signed-out panel, with no cart and nothing about a change', async () => {
  const run = accountPage({ view:{ state:'access' } })
  const markup = await run.markup()
  assert.deepEqual(run.calls, ['edit'])
  assert.match(text(markup), /Your sign-in expired Sign in again to continue\./)
  // A shared device: whoever is here now learns nothing about the previous buyer's change.
  assert.doesNotMatch(markup, /<pre>|shopper@example|Qty|PHP|last change|has not changed|saved/)
})

test('page: without an editable cart, today’s reads run unchanged', async () => {
  const run = accountPage()
  assert.doesNotMatch(await run.markup(), /<pre>/)
  assert.deepEqual(run.calls, ['edit', 'saved', 'owned'])
})

test('page: a legacy read that may not give amounts shows the read-only failed view', async () => {
  for (const [name, options, calls] of [
    ['cart saved on another device', { saved:{ kind:'unconfirmed' }, linkState:'linked' }, ['edit', 'saved']],
    ['cart adopted at sign-in', { owned:'unconfirmed' }, ['edit', 'saved', 'owned']],
  ]) {
    const run = accountPage(options)
    const markup = await run.markup()
    assert.deepEqual(run.calls, calls, name)
    assert.deepEqual(given(markup), { view:{ state:'read-failed', pendingEdit:false } }, name)
    assert.match(markup, /href="\/logout"[^>]*>Sign out</, name)
    assert.doesNotMatch(markup, /PHP|Prices were checked|<form/, name)
  }
})

// ---- The one-time account view: shown from this render's read, cleared from a fresh read under the session lock ----
// The real page over the real session store, with an in-memory Redis. `during` is another request of the same browser that
// lands after this render read the session and before it clears the view; it runs once.
const TOKEN = 'a'.repeat(64)
function entryPage(initial) {
  const values = new Map(), revoked = []
  const redis = { on() {},
    get:async key => values.get(key) ?? null, mget:async (...keys) => keys.map(key => values.get(key) ?? null),
    set:async (key, value, ...options) => { if (world.fail === 'lock') throw new Error('store down'); if (options.includes('NX') && values.has(key)) return null; values.set(key, value); return 'OK' },
    del:async key => Number(values.delete(key)), exists:async key => Number(values.has(key)),
    // The two scripts the store runs: release the lock if still owned, and save a session.
    eval:async (script, _count, key, _second, value) => {
      if (script.includes("redis.call('get'")) return values.get(key) === _second ? Number(values.delete(key)) : 0
      if (world.fail === 'save') throw new Error('store down')
      values.set(key, value)
      return 1
    } }
  delete globalThis.merqloomRedis
  process.env.MERQLOOM_REDIS_URL = 'redis://in-memory.invalid'
  const store = loader({ 'next/headers':{ cookies:async () => ({ get:() => ({ value:TOKEN }) }) },
    ioredis:{ __esModule:true, default:class { constructor() { return redis } } } })('app/store/session.ts')
  const key = store.sessionKey(TOKEN)
  values.set(key, JSON.stringify(initial))
  const world = { values, revoked, key, lock:key + ':lock', detached:key + ':detached', during:undefined,
    stored:() => JSON.parse(values.get(key) ?? 'null'), write:session => values.set(key, JSON.stringify(session)) }
  const Page = loader({ '../session':store, './cart-edit':actions, '../buyer-session':{ getSessionCart:async () => null },
    'next/navigation':{ redirect:() => assert.fail('unexpected account redirect') }, '../../active-session':{ otherActorHome:async () => null },
    './cart-edit-panel':{ __esModule:true, default:() => null },
    './account-frame':{ __esModule:true, default:({ children }) => children },
    './auth0':{ buyerAuth:() => ({ getSession:async () => ({ user:{ sub:'sub', email:'shopper@example.test' }, internal:{ sid:'sid', createdAt:1 } }) }),
      buyerRoutes:{ login:'/login', logout:'/logout' }, socialConnections:() => ({}) },
    './ownership':{ ownershipEnabled:() => true, buyerSubject:() => 'subject', shopperProfile:async () => 'unavailable', cartLookupPath:'/store/account/cart-lookup',
      buyerAccountExpired:async browser => { const other = world.during; world.during = undefined; other?.(); return Boolean(browser.expiredAccount) },
      buyerRevoke:async sid => { revoked.push(sid) }, buyerRevoked:async sid => revoked.includes(sid),
      ownerCartEditView:async () => null, savedCartView:async () => null, ownedCartState:async () => null },
  })('app/store/account/page.tsx').default
  world.render = async () => text(renderToStaticMarkup(await resolve(await Page({ searchParams:Promise.resolve({}) }))))
  return world
}
const signedInAccount = extra => ({ subject:'subject', signIn:'signin', expiresAt:9e9, state:'linked', ...extra })
const CANCELLED = /Sign-in was cancelled/, EXPIRED = /Your sign-in expired/

test('entry: the one-time view shows once and is cleared, leaving no lock behind', async () => {
  const world = entryPage({ phase:'open', cartId:'cart_1', entry:'cancelled', account:signedInAccount() })
  assert.match(await world.render(), CANCELLED)
  assert.deepEqual(world.stored(), { phase:'open', cartId:'cart_1', account:signedInAccount() })
  assert.equal(world.values.has(world.lock), false)
  assert.doesNotMatch(await world.render(), CANCELLED)
})

test('entry: a change saved during the render survives the clear', async () => {
  const world = entryPage({ phase:'open', cartId:'cart_1', entry:'cancelled', account:signedInAccount() })
  const pendingEdit = { lease:'lease', reference:'reference', cart:'cart_2', line:'line', shown:1, quantity:2, revision:'3' }
  const newer = { phase:'open', cartId:'cart_2', entry:'cancelled', account:signedInAccount({ pendingEdit }) }
  world.during = () => world.write(newer)
  assert.match(await world.render(), CANCELLED)
  assert.deepEqual(world.stored(), { phase:'open', cartId:'cart_2', account:signedInAccount({ pendingEdit }) })
})

test('entry: a different view written during the render is left for the next one', async () => {
  const world = entryPage({ phase:'open', entry:'expired' })
  world.during = () => world.write({ phase:'open', entry:'cancelled' })
  assert.match(await world.render(), EXPIRED)
  assert.deepEqual(world.stored(), { phase:'open', entry:'cancelled' })
})

test('entry: a held lock writes nothing; the view shows again and the sign-in stays ended', async () => {
  const world = entryPage({ phase:'open', entry:'expired' })
  world.values.set(world.lock, 'another request')
  // The second render already sees the sign-in revoked, so it does not end it again.
  for (let renders = 0; renders < 2; renders++) {
    assert.match(await world.render(), EXPIRED)
    assert.deepEqual(world.stored(), { phase:'open', entry:'expired' })
    assert.equal(world.values.get(world.lock), 'another request')
    assert.deepEqual(world.revoked, ['sid'])
  }
  world.values.delete(world.lock)
  assert.match(await world.render(), EXPIRED)
  assert.deepEqual(world.stored(), { phase:'open' })
})

test('entry: a session signed out, replaced or expired during the render is never written back', async () => {
  const initial = { phase:'open', cartId:'cart_1', entry:'cancelled', account:signedInAccount() }
  const signedOut = entryPage(initial)
  signedOut.during = () => signedOut.values.set(signedOut.detached, '1')
  await signedOut.render()
  assert.deepEqual(signedOut.stored(), initial)

  const rotated = entryPage(initial)
  rotated.during = () => rotated.values.delete(rotated.key)
  await rotated.render()
  assert.equal(rotated.values.has(rotated.key), false)

  const expired = entryPage(initial)
  const ended = { ...initial, account:signedInAccount({ expiresAt:1 }) }
  expired.during = () => expired.write(ended)
  await expired.render()
  assert.deepEqual(expired.stored(), ended)
  // Expiry still wins on the next render.
  assert.match(await expired.render(), EXPIRED)
})

test('entry: a store failure while clearing still shows the view and writes nothing', async () => {
  const initial = { phase:'open', entry:'cancelled', account:signedInAccount() }
  for (const fail of ['lock', 'save']) {
    const world = entryPage(initial)
    world.fail = fail
    assert.match(await world.render(), CANCELLED, fail)
    assert.deepEqual(world.stored(), initial, fail)
    assert.equal(world.values.has(world.lock), false, fail)
  }
})

test('browser captures: five widths in Light, Dark and System (either OS setting), and 200% text in Light', async () => {
  const body = (0, eval)('(' + readFileSync(new URL('./c1-edit-browser.js', import.meta.url), 'utf8').replace('/* @wire */', '') + ')')
  const shots = []
  let now = {}
  const surface = { goto:async () => {}, setViewportSize:async size => { now.width = size.width },
    emulateMedia:async media => { now.os = media.colorScheme }, screenshot:async ({ path }) => shots.push({ path, ...now }),
    addStyleTag:async () => { now.zoom = true; return { evaluate:async () => { now.zoom = false } } },
    evaluate:async (run, value) => { if (typeof value === 'string') now.appearance = value; return 0 } }
  const context = { identity:'c1edit-fixture', pages:() => [surface] }
  globalThis.QA = { phase:'visual' }
  try {
    await body({ context:() => ({ browser:() => ({ contexts:() => [context] }) }) })
  } finally { delete globalThis.QA }
  const expected = { light:['light', 'light'], dark:['light', 'dark'], 'system-light':['light', 'system'], 'system-dark':['dark', 'system'], 200:['light', 'light'] }
  assert.equal(shots.length, 25)
  for (const width of [320, 390, 768, 1280, 1440]) {
    for (const [look, [os, appearance]] of Object.entries(expected)) {
      const shot = shots.find(item => item.path === `/work/out/visual-${width}-${look}.png`)
      assert.ok(shot, `${width} ${look} captured`)
      assert.deepEqual([shot.width, shot.os, shot.appearance, Boolean(shot.zoom)], [width, os, appearance, look === '200'], `${width} ${look}`)
    }
  }
})

// A stand-in shop for the browser body's cart setup. Choosing a finish re-renders the product page later, not on the click: here
// only waiting for the new button brings it, the worst case of the live run (96010e5b), where the Walnut pair went to Natural.
function shop({ drops, accountShows } = {}) {
  const world = { cart:{}, signedIn:false, shots:[] }
  let at = '', shown = 'Natural', chosen = 'Natural', typed = 1
  const lines = () => Object.entries(world.cart)
  const element = (finish, quantity) => ({ textContent:`${finish} · Qty ${quantity}`,
    querySelector:selector => selector === 'h2 + p' ? { textContent:finish } : selector === 'input[name=quantity]' ? { value:String(quantity) } : null })
  const add = name => ({
    waitFor:async () => {
      const finish = /^Add (\w+) to cart$/.exec(name)?.[1]
      assert.ok(finish === shown || finish === chosen, `no button named ${name}`)
      shown = finish
    },
    click:async () => { if (shown !== drops) world.cart[shown] = (world.cart[shown] ?? 0) + typed; at = '/store/cart' },
  })
  const surface = {
    setDefaultTimeout() {}, on() {}, url:() => 'http://127.0.0.1:8000' + at, setViewportSize:async () => {}, emulateMedia:async () => {},
    addStyleTag:async () => ({ evaluate:async () => {} }), screenshot:async ({ path }) => world.shots.push(path),
    goto:async url => { at = new URL(url).pathname; shown = chosen = 'Natural'; typed = 1 },
    waitForURL:async match => assert.ok(match(new URL('http://127.0.0.1:8000' + at)), `still on ${at}`),
    getByLabel:() => ({ fill:async value => { typed = Number(value) } }),
    getByRole:(role, { name }) => role === 'group' ? { getByRole:(_, link) => ({ click:async () => { chosen = link.name } }) }
      : name === 'Sign in' ? { click:async () => { world.signedIn = true; at = '/store/account' } }
      : name instanceof RegExp ? add(`Add ${shown} to cart`) : add(name),
    locator:() => ({ filter:({ hasText }) => ({ waitFor:async () => { if (!drops) assert.ok(hasText in world.cart, `no line for ${hasText}`) } }) }),
    evaluate:async run => {
      const list = selector => !selector.startsWith('main li') ? []
        : (at === '/store/account' && accountShows ? accountShows : lines()).map(([finish, quantity]) => element(finish, quantity))
      const main = { innerText:'PHP 450.00', querySelectorAll:() => [], querySelector:() => null }
      globalThis.document = { documentElement:{ scrollWidth:0, clientWidth:0, dataset:{} }, activeElement:null, querySelectorAll:list,
        querySelector:selector => selector === 'main' ? main : null }
      try { return run() } finally { delete globalThis.document }
    },
  }
  const context = { newPage:async () => surface, close:async () => {}, pages:() => [surface] }
  world.browser = { context:() => ({ browser:() => ({ newContext:async () => context, contexts:() => [context] }) }) }
  return world
}
async function journey(phase, world) {
  const source = readFileSync(new URL('./c1-edit-browser.js', import.meta.url), 'utf8')
  const body = (0, eval)('(' + source.replace('/* @wire */', 'const wire = async () => {}') + ')')
  globalThis.QA = { phase }
  try { return await body(world.browser) } finally { delete globalThis.QA }
}

test('browser cart setup waits for the chosen finish: one Natural and two Walnut reach the account', async () => {
  const world = shop()
  const report = await journey('before', world)
  assert.deepEqual(world.cart, { Natural:1, Walnut:2 })
  assert.equal(world.signedIn, true)
  assert.deepEqual(report.steps.map(step => step.pass), [true])
})

test('browser cart setup stops before sign-in when the guest cart is not exactly those two lines', async () => {
  const world = shop({ drops:'Walnut' })
  await assert.rejects(journey('fixture-setup', world), /Natural x1 and Walnut x2.*Natural x1$/)
  assert.equal(world.signedIn, false)
})

test('the before capture cannot pass with one line on the account page', async () => {
  const report = await journey('before', shop({ accountShows:[['Natural', 3]] }))
  assert.deepEqual(report.steps.map(step => step.pass), [false])
})

// The live app remounts the panel after an action's redirect (run 96010e5b, edit-08, reproduced in a real browser): the old
// instance takes the submit, a new one gets the answer. These run the real panel's effect over a minimal hook runtime.
// One `page()` is one browser document: module state survives a remount and not a load.
function page() {
  let hooks, at, effects
  const react = {
    useRef:initial => hooks[at++] ??= { current:initial },
    useEffect:(run, deps) => { const slot = at++; effects.push(() => {
      const seen = hooks[slot]
      if (!seen || deps.some((dep, i) => dep !== seen[i])) { hooks[slot] = deps; run() }
    }) },
  }
  const Panel = loader({ './cart-edit':actions, react })('app/store/account/cart-edit-panel.tsx').default
  const focused = []
  const walk = (node, found) => {
    if (Array.isArray(node)) node.forEach(child => walk(child, found))
    else if (node?.props) { found.push(node); walk(node.props.children, found) }
    return found
  }
  return {
    focused,
    mount() {
      const mine = []
      let nodes = []
      return {
        show(view) {
          hooks = mine; at = 0; effects = []
          nodes = walk(Panel({ view, amounts }), [])
          const message = nodes.find(node => node.props.id === 'saved-cart')
          if (message) message.props.ref.current = { focus:() => focused.push(message.props.children) }
          effects.forEach(run => run())
          return this
        },
        submit(name) {
          const form = nodes.find(node => node.type === 'form' && node.props.action === actions[name])
          assert.ok(form, name + ' form')
          form.props.onSubmit?.({})
        },
      }
    },
  }
}
const updated = { ...verified, notice:{ action:'edit', outcome:'written', code:'updated' } }

test('focus: the panel that replaces the submitting one says the answer once, every time, for each action', () => {
  const doc = page()
  const answers = [
    [verified, 'editCartLine', updated, 'Cart updated.'],
    [updated, 'editCartLine', { ...updated, revision:'9' }, 'Cart updated.'],
    [updated, 'editCartLine', unknown, 'We couldn’t confirm whether that change was saved.'],
    [unknown, 'checkCartEdit', { ...verified, notice:{ action:'check', outcome:'written' } }, 'Your quantity change was saved.'],
    [pending, 'refreshCartTotals', { ...verified, notice:{ action:'totals', code:'refreshed' } }, 'Totals updated.'],
  ]
  let current = doc.mount().show(verified)
  for (const [before, name, after, said] of answers) {
    current.show(before)
    doc.focused.length = 0
    current.submit(name)
    current = doc.mount().show(after)
    assert.deepEqual(doc.focused, [said], `${name}: ${said}`)
    current.show(after)
    assert.equal(doc.focused.length, 1, 'once')
  }
})

test('focus: an ordinary load or a return to the page takes none, even when it shows an answer', () => {
  for (const view of [verified, updated, pending, unknown, updating]) {
    const doc = page()
    doc.mount().show(view)
    assert.deepEqual(doc.focused, [], view.state)
  }
  // Once an answer was said, the next mount without an action stays quiet.
  const doc = page()
  doc.mount().show(verified).submit('editCartLine')
  doc.mount().show(updated)
  doc.focused.length = 0
  doc.mount().show(unknown)
  assert.deepEqual(doc.focused, [])
})

test('focus: a panel that stays mounted still says the new answer', () => {
  const doc = page()
  const current = doc.mount().show(verified)
  current.submit('editCartLine')
  current.show(updated)
  assert.deepEqual(doc.focused, ['Cart updated.'])
})

// A stand-in signed-in account for the whole 'edit' phase. It holds the two things run a6fe1fa706ee3687 got wrong: a role
// locator stops matching an input whose type changed, and 'networkidle' on a loaded page returns at once, so nothing started
// by a click has happened yet. An answer arrives only when the script waits for it; a tab closed first never finishes.
function accountShop() {
  const world = { cart:{}, revision:1, signedIn:false, writes:[], submits:[] }
  const stock = { Natural:12, Walnut:6 }
  const timeout = what => { throw new Error(`locator.${what}: Timeout 30000ms exceeded.`) }
  const open = (options = {}) => {
    const context = { identity:null, options }
    const newPage = async () => {
      let path = '', inputs = {}, revision = 0, message = null, out = true, chosen = 'Natural', typed = 1, form = {}
      let next = null, said = null
      const load = () => {
        out = !world.signedIn; form = { noValidate:false }; message = said; said = null; revision = world.revision
        inputs = Object.fromEntries(Object.entries(world.cart).map(([finish, value]) =>
          [finish, { type:'number', required:true, value:String(value), form }]))
      }
      const settle = async () => { const run = next; next = null; run?.() }
      const submit = finish => {
        const input = inputs[finish], quantity = Number(input.value), seen = revision
        if (input.type === 'number' && quantity < 1 && !form.noValidate) return
        world.submits.push(`${finish}:${input.value}`)
        next = () => {
          if (world.signedIn) {
            said = seen !== world.revision ? 'Nothing was changed. Review the newest quantity.'
              : quantity < 1 ? 'Enter a whole quantity of at least one.' : quantity === world.cart[finish] ? 'Your cart already has that quantity.'
              : quantity > stock[finish] ? 'That item or quantity is no longer available.' : 'Cart updated.'
            if (said === 'Cart updated.') { world.cart[finish] = quantity; world.revision++; world.writes.push(`${finish}:${quantity}`) }
          }
          load()
        }
      }
      const spinbutton = finish => {
        const node = () => inputs[finish]?.type === 'number' ? inputs[finish] : null
        return { evaluate:async run => run(node() ?? timeout('evaluate')), inputValue:async () => (node() ?? timeout('inputValue')).value,
          fill:async value => { (node() ?? timeout('fill')).value = String(value) } }
      }
      const element = finish => ({ textContent:`${finish} · Qty ${world.cart[finish]}`, querySelector:selector => selector === 'small'
        ? { textContent:finish } : selector === 'h2 + p' ? { textContent:finish }
        : selector === 'input[name=quantity]' ? { value:String(world.cart[finish]) } : null })
      const read = run => {
        // SETTINGS: the saved cart and its forms are on the protected saved-cart page; the account page is sign-in only.
        const shown = path === '/store/account/saved-cart' && !out
        const result = shown && message ? { textContent:message } : null
        const main = { innerText:shown ? `PHP 450.00 ${message ?? ''}` : 'Sign in or sign up',
          querySelector:selector => !shown ? null : selector.endsWith('dl dd') ? { textContent:'PHP 450.00' } : null,
          querySelectorAll:selector => !shown ? [] : selector === 'input[name=quantity]' ? Object.values(inputs)
            : selector.endsWith(' li') ? Object.keys(world.cart).map(element) : [] }
        globalThis.document = { documentElement:{ scrollWidth:0, clientWidth:0, dataset:{} }, activeElement:null,
          querySelectorAll:selector => selector.startsWith('main li') ? Object.keys(world.cart).map(element) : [],
          querySelector:selector => selector === 'main' ? main : selector === '#saved-cart' ? result
            : selector === '[data-saved-cart]' && shown ? { dataset:{ savedCart:'saved', totals:'verified' } } : null }
        try { return run() } finally { delete globalThis.document }
      }
      const surface = {
        setDefaultTimeout() {}, on() {}, url:() => 'http://127.0.0.1:8000' + path, context:() => context,
        setViewportSize:async () => {}, emulateMedia:async () => {}, screenshot:async () => {}, route:async () => {}, unroute:async () => {},
        addStyleTag:async () => ({ evaluate:async () => {} }), close:async () => { next = null },
        goto:async url => { next = null; path = new URL(url).pathname; chosen = 'Natural'; typed = 1; load() },
        goBack:async () => { path = '/store/account/saved-cart'; load() },
        waitForURL:async () => {}, waitForLoadState:async () => {}, waitForResponse:async () => { await null; if (!next) throw new Error('no response') },
        waitForNavigation:async () => { await null; await settle() }, waitForFunction:settle, evaluate:async run => read(run),
        getByLabel:() => ({ fill:async value => { typed = Number(value) } }),
        getByText:text => ({ waitFor:async () => { await settle(); if (message !== text) timeout('waitFor') } }),
        getByRole:(role, { name } = {}) => {
          if (role === 'group') return { getByRole:(_, link) => ({ click:async () => { chosen = link.name } }) }
          if (role === 'heading') return { count:async () => path === '/store/account' && !world.signedIn && !context.said ? (context.said = 1) : 0 }
          if (name === 'Sign in') return { click:async () => { path = '/store/account'; if (context.identity) world.signedIn = true; load() },
            waitFor:async () => { await settle(); if (!out) timeout('waitFor') } }
          if (name === 'Sign out') return { click:async () => { next = () => { world.signedIn = false; load() } } }
          return { waitFor:async () => {}, click:async () => { world.cart[chosen] = (world.cart[chosen] ?? 0) + typed; path = '/store/cart' } }
        },
        locator:selector => selector.endsWith('button:disabled') ? { first:() => ({ innerText:async () => 'Updating…' }) } : {
          waitFor:async () => {},
          filter:({ hasText:finish }) => ({ waitFor:async () => {},
            getByRole:role => role === 'spinbutton' ? spinbutton(finish) : { click:async () => submit(finish) } }) },
      }
      return surface
    }
    return Object.assign(context, { newPage, close:async () => {}, pages:() => [] })
  }
  world.browser = { context:() => ({ browser:() => ({ newContext:async options => open(options), contexts:() => [] }) }) }
  return world
}
const stepsOf = report => Object.fromEntries(report.steps.map(step => [step.title, step]))

test('browser edit phase: a refused value is sent as typed, and each later step starts from a page it can use', async () => {
  const world = accountShop()
  const steps = stepsOf(await journey('edit', world))
  for (const title of ['Same quantity changes nothing', 'A quantity below one is refused', 'More than stock is refused',
    'An older tab cannot overwrite a newer quantity']) assert.equal(steps[title].pass, true, `${title}: ${steps[title].actual}`)
  assert.ok(world.submits.includes('Walnut:0') && world.submits.includes('Walnut:999'), world.submits.join())
  assert.ok(!world.writes.includes('Walnut:5'), 'the older tab wrote nothing')
})

test('browser edit phase: sign-out has finished before the old tab submits, and its answer is what is read', async () => {
  const world = accountShop()
  const steps = stepsOf(await journey('edit', world))
  const step = steps['After sign-out an open tab can change nothing']
  assert.equal(world.signedIn, false, 'signed out')
  assert.ok(!world.writes.includes('Walnut:5'), 'the old tab wrote nothing')
  assert.equal(step.pass, true, step.actual)
})

test('browser pending phase: Check again is read only after the page it asks for has loaded', async () => {
  const events = []
  const seen = { totals:'pending', text:'', subtotal:'Not confirmed', quantities:['1', '3'], buttons:['Update totals'], focused:true }
  const node = name => ({ click:async () => { events.push('click:' + name) }, waitFor:async () => {}, fill:async () => {},
    filter:() => node(name), getByRole:(_, options) => node(options?.name ?? name) })
  const surface = { screenshot:async () => {}, setViewportSize:async () => {}, emulateMedia:async () => {},
    addStyleTag:async () => ({ evaluate:async () => {} }), evaluate:async () => { events.push('read'); return seen },
    waitForLoadState:async () => {}, waitForNavigation:async () => { await null; events.push('loaded') },
    waitForResponse:async () => {}, waitForFunction:async () => {},
    getByRole:(_, { name }) => node(name), getByText:() => node(), locator:() => node() }
  const context = { identity:'c1edit-fixture', pages:() => [surface] }
  await journey('pending', { browser:{ context:() => ({ browser:() => ({ contexts:() => [context] }) }) } })
  const after = events.slice(events.indexOf('click:Check again') + 1)
  assert.ok(events.includes('click:Check again'))
  assert.equal(after[0], 'loaded', after.slice(0, 3).join())
})
