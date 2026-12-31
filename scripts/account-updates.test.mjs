// Milestone B4: the shopper's order updates and account security pages, the header's Notifications link and the account menu.
// Offline: the real components; session and order calls are stand-ins.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
const h = React.createElement

function compile(path, stubs) {
  const js = ts.transpileModule(readFileSync(new URL('src/app/' + path, storefront), 'utf8'), { compilerOptions:{ module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true } }).outputText
  const loaded = { exports:{} }
  new Function('require', 'module', 'exports', js)(id => {
    if (id === 'react') return React
    if (id === 'react/jsx-runtime') return load(id)
    if (id in stubs) return stubs[id]
    if (id.endsWith('.module.css')) return { __esModule:true, default:new Proxy({}, { get:(_, name) => String(name) }) }
    assert.fail(`${path}: no stand-in for ${id}`)
  }, loaded, loaded.exports)
  return loaded.exports
}

class Redirect extends Error { constructor(to) { super(to); this.to = to } }
class NotFound extends Error {}
const navigation = { redirect:to => { throw new Redirect(to) }, notFound:() => { throw new NotFound() } }
const link = { __esModule:true, default:({ prefetch:_, ...props }) => h('a', props) }
const nothing = { __esModule:true, default:() => null }
const words = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim()
const signIn = path => '/store/account/auth/login?' + new URLSearchParams({ returnTo:path })

const order = (id, number, at, label) => ({ id:'order_' + id, display_id:number, created_at:at, state:{ key:'shipped', label } })

async function updates({ shopper = { sub:'s', sid:'i' }, enabled = true, answer } = {}) {
  const asked = []
  const { default:Page } = compile('store/account/notifications/page.tsx', {
    'next/link':link, 'next/navigation':navigation, '../../test-mode-notice':nothing,
    '../../store.module.css':{ __esModule:true, default:{} }, '../../transaction.module.css':{ __esModule:true, default:{} },
    '../ownership':{ ownershipEnabled:() => enabled, shopperOrders:async (_, query) => { asked.push(query); return answer } },
    '../orders/orders.module.css':{ __esModule:true, default:{} }, './notifications.module.css':{ __esModule:true, default:{} },
    '../orders/shopper':{ signedInShopper:async () => shopper, shopperSignIn:signIn },
  })
  try { const html = renderToStaticMarkup(await Page()); return { html, text:words(html), asked } }
  catch (error) {
    if (error instanceof Redirect) return { redirect:error.to, asked }
    if (error instanceof NotFound) return { notFound:true, asked }
    throw error
  }
}
const ok = orders => ({ status:'ok', body:{ orders, count:orders.length } })

test('order updates: one row per order from the first page, newest first, in Manila time, each linking to its order', async () => {
  const { html, text, asked } = await updates({ answer:ok([
    order('a', 1001, '2026-12-20T02:00:00Z', 'Delivered'), order('b', 1002, '2026-12-27T17:00:00Z', 'Shipped')]) })
  assert.deepEqual(asked, [{ purpose:'orders', offset:0 }])
  assert.match(text, /^Order updates Shipped Order #1002 Ordered 28 December 2026 Delivered Order #1001 Ordered 20 December 2026/)
  assert.deepEqual([...html.matchAll(/href="(\/store\/account\/orders\/[^"]+)"/g)].map(m => m[1]), ['/store/account/orders/order_b', '/store/account/orders/order_a'])
})

test('order updates: empty, signed out, switched off, denied and unavailable stay distinct', async () => {
  assert.match((await updates({ answer:ok([]) })).text, /No order updates yet\./)
  const back = signIn('/store/account/notifications')
  assert.equal((await updates({ shopper:null })).redirect, back)
  assert.equal((await updates({ answer:{ status:'signed-out' } })).redirect, back)
  assert.equal((await updates({ enabled:false })).notFound, true)
  assert.match((await updates({ answer:{ status:'denied' } })).text, /Orders are not available for this account\./)
  for (const answer of [{ status:'unavailable' }, { status:'ok', body:{ orders:[{ id:'x' }] } }]) {
    const { html, text } = await updates({ answer })
    assert.match(text, /Order history temporarily unavailable Retry/)
    assert.match(html, /href="\/store\/account\/notifications"[^>]*>Retry</)
    assert.doesNotMatch(text, /No order updates/)
  }
})

async function security({ sub = 'google-oauth2|sample-subject', active = true } = {}) {
  const { default:Page } = compile('store/account/security/page.tsx', {
    'next/link':link, 'next/navigation':navigation,
    '../../../components/action-icon':nothing, '../settings-panel.module.css':{ __esModule:true, default:{} },
    '../auth0':{ shopperActive:async () => active, buyerAuth:() => ({ getSession:async () => ({ user:{ sub, email:'sample@example.test' } }) }) },
    '../orders/shopper':{ shopperSignIn:signIn },
  })
  try { const html = renderToStaticMarkup(await Page()); return { html, text:words(html) } }
  catch (error) { if (error instanceof Redirect) return { redirect:error.to }; throw error }
}

test('account security: the sign-in method comes from the subject prefix, and neither subject nor email is shown', async () => {
  for (const [sub, name] of [['google-oauth2|sample-subject', 'Google'], ['auth0|sample-abc', 'Email and password'], ['apple|sample-zzz', 'Your sign-in provider'], ['x-google-oauth2|sample-one', 'Your sign-in provider']]) {
    const { html, text } = await security({ sub })
    assert.match(text, new RegExp('How you sign in ' + name + ' '), sub)
    assert.ok(!html.includes(sub) && !html.includes(sub.split('|')[1]) && !html.includes('sample@'), sub)
  }
})

test('account security: sign out of this device only, and linking is described as coming with nothing to press', async () => {
  const { html, text } = await security()
  assert.match(html, /href="\/store\/account\/auth\/logout"[^>]*>Sign out on this device</)
  assert.match(text, /Connected accounts Linking more sign-in methods is coming\./)
  assert.doesNotMatch(text, /everywhere|all devices/i)
  assert.doesNotMatch(html, /<button|<form|<input/)
  assert.equal((await security({ active:false })).redirect, signIn('/store/account/security'))
})

test('both pages are places a sign-in may return to', () => {
  const { shopperReturn } = compile('store/account/return-path.ts', {})
  for (const path of ['/store/account/notifications', '/store/account/security']) assert.equal(shopperReturn(path), path)
})

test('header band: Notifications links to order updates only where the history exists for a signed-in shopper', async () => {
  const Band = compile('store/store-utilities.tsx', { 'next/link':link, '../components/action-icon':nothing }).default
  const on = renderToStaticMarkup(h(Band, { updates:true })), off = renderToStaticMarkup(h(Band))
  assert.match(on, /href="\/store\/account\/notifications"[^>]*><span[^>]*>Notifications<\/span>/)
  assert.equal(words(on).match(/Notifications/g).length, 1)
  assert.doesNotMatch(off, /account\/notifications/)
  for (const [enabled, email, expected] of [[true, 'a@example.test', true], [true, '', true], [true, null, false], [false, 'a@example.test', false]]) {
    const { default:Wrapper } = compile('store/store-band.tsx', { './store-utilities':{ __esModule:true, default:({ updates }) => String(updates) },
      './account/identity':{ shopperEmail:async () => email }, './account/ownership':{ ownershipEnabled:() => enabled } })
    assert.equal((await Wrapper()).props.updates, expected, `${enabled} ${email}`)
  }
})

test('account menu: Order updates beside Orders, Account security for any signed-in shopper, neither for a guest', () => {
  const { default:Panel } = compile('components/account-menu-panel.tsx', {
    './action-icon':nothing, 'next/link':link, 'next/navigation':{ usePathname:() => '/store', useSearchParams:() => new URLSearchParams() },
    '../store/account/return-path':{ shopperReturn:value => value },
  })
  const menu = props => renderToStaticMarkup(h(Panel, { merchant:false, ...props }))
  const both = menu({ email:'a@example.test', orders:true })
  assert.match(both, /href="\/store\/account\/notifications"[^>]*>Order updates</)
  assert.match(both, /href="\/store\/account\/security"[^>]*>Account security</)
  const without = menu({ email:'', orders:false })
  assert.doesNotMatch(without, /Order updates/)
  assert.match(without, /Account security/)
  assert.doesNotMatch(menu({ email:null, orders:false }), /Order updates|Account security/)
})
