// AUTH-01 · a fresh shopper who opens the store at a loopback alias of APP_BASE_URL is sent to the configured address before a
// cart or sign-in exists, so the shopper sign-in works. Pure: shopper-origin.ts runs with the real next/server.
// Needs installed dependencies (run in the disposable dependency image).
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'

const storefrontRoot = new URL('../apps/storefront/', import.meta.url)
const storefront = createRequire(new URL('package.json', storefrontRoot))
const ts = storefront('typescript')
const { NextRequest, NextResponse } = storefront('next/server')
const { renderToStaticMarkup } = storefront('react-dom/server')

function load(file, modules) {
  assert.ok(existsSync(file), file.pathname + ' does not exist')
  const compiled = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions:{ module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true },
  })
  const exports = {}
  new Function('exports', 'require', 'module', compiled.outputText)(exports, name => {
    if (name.endsWith('/action-icon')) return { __esModule:true, default:() => null } // DX-LIGHT: icons are dx-light-icons' subject
    if (Object.hasOwn(modules, name)) return modules[name]
    if (name === 'react/jsx-runtime') return storefront('react/jsx-runtime')
    if (name.endsWith('.css')) return { __esModule:true, default:new Proxy({}, { get:(_, key) => String(key) }) }
    assert.fail('unexpected import ' + name + ' in ' + file.pathname)
  }, { exports })
  return exports
}
const app = path => new URL('src/app/' + path, storefrontRoot)
const returnPath = () => load(app('store/account/return-path.ts'), {})
// The real auth0.ts supplies the configured address; only its SDK and stores are stubbed.
const auth0 = () => load(app('store/account/auth0.ts'), {
  'server-only':{}, 'next/headers':{}, '../../active-session':{ otherActorHome:async () => null }, '@auth0/nextjs-auth0/server':{ Auth0Client:class {} }, 'node:async_hooks':storefront('node:async_hooks'),
  'next/server':{ NextRequest, NextResponse }, '../session':{ sessionCookie:'merqloom_session' }, './ownership':{}, './return-path':returnPath(),
})
// The session Redis as the pass store: SET NX EX and GETDEL, a clock, an outage and a store that never answers.
const passes = { map:new Map(), now:0, down:false, hang:false }
const resetPasses = () => Object.assign(passes, { map:new Map(), now:0, down:false, hang:false })
const answerOrFail = work => passes.hang ? new Promise(() => {}) : passes.down ? Promise.reject(new Error('down')) : Promise.resolve(work())
const fakeRedis = {
  set:(key, value, ex, seconds, nx) => answerOrFail(() => {
    assert.deepEqual([ex, nx], ['EX', 'NX']); assert.ok(seconds <= 10)
    const held = passes.map.get(key)
    if (held && held.until > passes.now) return null
    passes.map.set(key, { value, until:passes.now + seconds * 1000 })
    return 'OK'
  }),
  getdel:key => answerOrFail(() => { const held = passes.map.get(key); passes.map.delete(key); return held && held.until > passes.now ? held.value : null }),
}
const origin = () => load(app('store/account/shopper-origin.ts'), { 'next/server':{ NextRequest, NextResponse }, './return-path':returnPath(),
  '../session':{ sessionRedis:() => fakeRedis }, 'node:crypto':storefront('node:crypto') })
const recovery = () => load(app('store/account/shopper-recovery.ts'), { 'next/server':{ NextRequest, NextResponse }, './shopper-origin':origin() })

async function environment(values, run) {
  const saved = Object.fromEntries(Object.keys(values).map(name => [name, process.env[name]]))
  for (const [name, value] of Object.entries(values)) value == null ? delete process.env[name] : process.env[name] = value
  try { return await run() } finally {
    for (const [name, value] of Object.entries(saved)) value === undefined ? delete process.env[name] : process.env[name] = value
  }
}
const local = { APP_BASE_URL:'http://localhost:18000', MERQLOOM_LOOPBACK_HTTP:'true' }

// The request as the browser sends it: the address bar's host in Host, cookies in Cookie.
function visit(path, { host = '127.0.0.1:18000', method = 'GET', cookies = {} } = {}) {
  const headers = { host }
  const jar = Object.entries(cookies).map(([name, value]) => `${name}=${value}`).join('; ')
  if (jar) headers.cookie = jar
  // The URL is the server's own; only the Host header carries what the address bar said.
  return new NextRequest('http://127.0.0.1:18000' + path, { method, headers })
}
// The whole chain as Next runs it: the proxy's rewrite (with its overridden request header), then the handler at the fixed
// internal path. last.pass and last.rewrite keep what the browser could and could not see.
const handler = () => load(app('shopper-redirect/route.ts'), { 'next/server':{ NextRequest, NextResponse }, '../store/account/auth0':auth0(),
  '../store/account/shopper-origin':origin() })
const last = {}
async function answer(path, options = {}, env = local) {
  return environment(env, async () => {
    const request = visit(path, options)
    const rewritten = await origin().shopperOriginRewrite(request, auth0().appOrigin())
    if (!rewritten) return null
    const inside = new URL(rewritten.headers.get('x-middleware-rewrite'))
    // Internal: the server's own origin as NextRequest spells it, at the bare fixed path. Next decodes a rewrite query once more
    // before the handler reads it, and shows the rewrite URL to the browser, so the URL carries nothing.
    assert.equal(inside.href, new URL(request.url).origin + '/shopper-redirect', 'the rewrite is not the bare internal path')
    const pass = rewritten.headers.get('x-middleware-request-x-merqloom-origin-pass')
    assert.match(pass, /^[a-f0-9]{64}$/)
    Object.assign(last, { pass, rewrite:inside.href, path:inside.pathname + inside.search, method:request.method })
    const headers = new Headers(request.headers)
    headers.set('x-merqloom-origin-pass', pass)
    return handler()[request.method](new NextRequest(inside, { method:request.method, headers }))
  })
}
// A request that names the handler path itself, as anyone can send, with or without a pass of its own choosing.
async function direct(query, options = {}, env = local, path = '/shopper-redirect') {
  return environment(env, () => {
    const request = visit(path + query, options)
    if (options.pass) request.headers.set('x-merqloom-origin-pass', options.pass)
    return handler()[options.method ?? 'GET'](request)
  })
}
const target = response => response.headers.get('location')

test('a fresh visit to a store page at the alias goes to the same page at the configured address', async () => {
  for (const path of ['/store', '/store/', '/store/desk-tray', '/store/cart', '/store/checkout', '/store/account',
    '/store/account/orders', '/store/account/orders/order_01ABC', '/store/support', '/store/desk-tray?variant=variant_01ABC']) {
    const response = await answer(path)
    assert.ok(response, path)
    assert.equal(response.status, 303, path)
    assert.equal(target(response), 'http://localhost:18000' + path, path)
    assert.equal(response.headers.get('cache-control'), 'private, no-store', path)
    assert.equal(response.headers.get('set-cookie'), null, path)
  }
})

test('every loopback alias of the configured name is recognised, on the same port only', async () => {
  for (const host of ['127.0.0.1:18000', '[::1]:18000']) assert.equal(target(await answer('/store/cart', { host })), 'http://localhost:18000/store/cart', host)
  const reverse = { APP_BASE_URL:'http://127.0.0.1:18000', MERQLOOM_LOOPBACK_HTTP:'true' }
  assert.equal(target(await answer('/store', { host:'localhost:18000' }, reverse)), 'http://127.0.0.1:18000/store')
  for (const host of ['localhost:18000', '127.0.0.1:18001', '127.0.0.1', '127.0.0.2:18000', '0.0.0.0:18000', 'shop.example.test',
    'shop.example.test:18000', '127.0.0.1:18000.evil.test', 'LOCALHOST:18000', '127.0.0.1:018000', 'localhost.:18000', '']) {
    assert.equal(await answer('/store/cart', { host }), null, host)
  }
})

test('the shopper sign-in keeps only its known options and a validated return path', async () => {
  const cases = [
    ['/store/account/auth/login', '/store/account/auth/login'],
    ['/store/account/auth/login?mode=signup', '/store/account/auth/login?mode=signup'],
    ['/store/account/auth/login?provider=google&returnTo=%2Fstore%2Fdesk-tray', '/store/account/auth/login?provider=google&returnTo=%2Fstore%2Fdesk-tray'],
    ['/store/account/auth/login?returnTo=%2Fstore%2Fcart&mode=signup', '/store/account/auth/login?mode=signup&returnTo=%2Fstore%2Fcart'],
    ['/store/account/auth/login?returnTo=https%3A%2F%2Fevil.test%2F', '/store/account/auth/login?returnTo=%2Fstore'],
    ['/store/account/auth/login?returnTo=%2F%2Fevil.test', '/store/account/auth/login?returnTo=%2Fstore'],
    ['/store/account/auth/login?mode=admin&provider=evil&screen_hint=x&connection=y', '/store/account/auth/login'],
    ['/store/account/auth/login?returnTo=%2Fstore&returnTo=%2Fstore%2Fcart', '/store/account/auth/login?returnTo=%2Fstore'],
  ]
  for (const [path, expected] of cases) assert.equal(target(await answer(path)), 'http://localhost:18000' + expected, path)
})

test('only the store page options its route reads cross, each validated; everything else is dropped', async () => {
  const at = async path => target(await answer(path))
  const T = 'http://localhost:18000'
  // Catalog controls and the product variant are kept, in the page's own order.
  assert.equal(await at('/store?q=desk&page=2'), T + '/store?q=desk&page=2')
  assert.equal(await at('/store?page=3&collection=office-trays&q=desk+tray'), T + '/store?q=desk+tray&collection=office-trays&page=3')
  assert.equal(await at('/store/desk-tray?variant=variant_01ABC&q=desk&collection=office&page=2'), T + '/store/desk-tray?q=desk&collection=office&page=2&variant=variant_01ABC')
  assert.equal(await at('/store/desk-tray?variant=variant_01ABC'), T + '/store/desk-tray?variant=variant_01ABC')
  // Mixed with unknown names, synthetic codes and tokens included: only the known options survive.
  assert.equal(await at('/store?q=desk&code=abc123&token=t0k&state=s&next=http://evil.test&page=2&utm_source=x'), T + '/store?q=desk&page=2')
  assert.equal(await at('/store/desk-tray?variant=variant_01ABC&code=abc123&access_token=t&id_token=t&session=s'), T + '/store/desk-tray?variant=variant_01ABC')
  // A variant only on a product page; no options on cart, checkout, account, support or deeper pages.
  assert.equal(await at('/store?variant=variant_01ABC&q=desk'), T + '/store?q=desk')
  for (const path of ['/store/cart?error=x&notice=y&q=desk', '/store/checkout?invalid=1&edit=1', '/store/account?error=auth', '/store/support?q=x',
    '/store/Cart?q=desk', '/store/confirmation?code=x', '/store/account/orders?page=2', '/store/account/sign-in?next=%2Fstore%2Fcart', '/store/a/b?q=desk']) {
    assert.equal(await at(path), T + path.split('?')[0], path)
  }
  // Values are checked as the page reads them; a bad one, or a name given twice, is dropped alone.
  for (const [query, kept] of [
    ['?page=1', ''], ['?page=0', ''], ['?page=10001', ''], ['?page=2.5', ''], ['?page=02', ''], ['?page=10000', '?page=10000'],
    ['?q=' + 'a'.repeat(100), '?q=' + 'a'.repeat(100)], ['?q=', ''], ['?collection=', ''], ['?q=desk&q=tray&page=2', '?page=2'],
    ['?collection=a&collection=b&q=desk', '?q=desk'], ['?collection=no-such-collection', '?collection=no-such-collection'],
  ]) assert.equal(await at('/store' + query), T + '/store' + kept, query)
  // A single search or collection the allowlist refuses is not moved: the page cuts the search or shows the collection as
  // unavailable, where dropping it would show every product. Also with valid options beside it, and on a product page.
  for (const path of ['/store?q=' + 'a'.repeat(101), '/store?q=%0d%0aLocation:evil', '/store?collection=a/b', '/store?collection=' + 'c'.repeat(129),
    '/store?page=2&collection=a%2Fb&code=x', '/store?q=' + 'a'.repeat(101) + '&collection=office', '/store/desk-tray?variant=variant_01ABC&q=' + 'a'.repeat(101),
    '/store/desk-tray?collection=a/b']) {
    assert.equal(await answer(path), null, path)
  }
  // A product link that names its variant twice or badly stays at the alias, where the page shows a choice is needed; dropping
  // the variant would select the first one.
  for (const query of ['?variant=v/1', '?variant=a&variant=b', '?variant=', '?variant=' + 'v'.repeat(129), '?variant=variant_01ABC&variant=variant_01ABC', '?q=desk&variant=%00']) {
    assert.equal(await answer('/store/desk-tray' + query), null, query)
  }
  assert.equal(await at('/store/desk-tray?variant=variant_01WALNUT&code=x'), T + '/store/desk-tray?variant=variant_01WALNUT')
  // On the catalog a variant is not an option of the page, so it is simply dropped.
  assert.equal(await at('/store?variant=a&variant=b'), T + '/store')
  // Kept text is re-encoded, so it cannot change the target, and the host always comes from the configured address.
  assert.equal(await at("/store?q=desk%20tray's%26page%3D9"), T + '/store?q=desk+tray%27s%26page%3D9')
  assert.equal(new URL(await at('/store?q=%2F%2Fevil.test')).host, 'localhost:18000')
  assert.equal(new URL(target(await answer('/store/cart', { host:'127.0.0.1:18000' }))).host, 'localhost:18000')
  // The sign-in link keeps its own options, the cart return path among them.
  assert.equal(await at('/store/account/auth/login?returnTo=%2Fstore%2Fcart&code=x&token=y'), T + '/store/account/auth/login?returnTo=%2Fstore%2Fcart')
})

test('a browser that already has a cart or a sign-in at the alias is left where it is', async () => {
  for (const cookie of ['merqloom_session', 'merqloom_buyer', 'merqloom_store_account']) {
    for (const path of ['/store', '/store/cart', '/store/account/auth/login']) {
      assert.equal(await answer(path, { cookies:{ [cookie]:'x'.repeat(64) } }), null, cookie + ' ' + path)
    }
  }
  // Cookies that hold no shopper state do not count.
  assert.ok(await answer('/store', { cookies:{ merqloom_appearance:'dark' } }))
})

test('writes, the callback, sign-out and non-store pages are never redirected', async () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) assert.equal(await answer('/store/cart', { method }), null, method)
  assert.equal((await answer('/store/cart', { method:'HEAD' }))?.status, 303)
  for (const path of ['/store/account/auth/callback?code=x&state=y', '/store/account/auth/logout', '/store/account/auth/other',
    '/store/cart/action', '/store/checkout/action', '/', '/start', '/start/supplier', '/help', '/sign-in', '/onboarding',
    '/merchant-auth', '/merchant-auth/google', '/storefront', '/store-x', '/admin', '/store//evil.test',
    '/store/%2e%2e/admin', '/store/a/../../admin']) {
    assert.equal(await answer(path), null, path)
  }
})

test('nothing changes off loopback HTTP or with an unusable configured address', async () => {
  for (const env of [
    { APP_BASE_URL:'https://shop.example.test', MERQLOOM_LOOPBACK_HTTP:'true' },
    { APP_BASE_URL:'http://localhost:18000', MERQLOOM_LOOPBACK_HTTP:null },
    { APP_BASE_URL:'http://localhost:18000', MERQLOOM_LOOPBACK_HTTP:'false' },
    { APP_BASE_URL:null, MERQLOOM_LOOPBACK_HTTP:'true' },
    { APP_BASE_URL:'', MERQLOOM_LOOPBACK_HTTP:'true' },
    { APP_BASE_URL:'http://localhost:18000/store', MERQLOOM_LOOPBACK_HTTP:'true' },
    { APP_BASE_URL:'http://shop.internal:18000', MERQLOOM_LOOPBACK_HTTP:'true' },
    { APP_BASE_URL:'not a url', MERQLOOM_LOOPBACK_HTTP:'true' },
  ]) {
    assert.equal(await answer('/store/cart', {}, env), null, JSON.stringify(env))
    assert.equal(await answer('/store/cart', { host:'shop.example.test' }, env), null, JSON.stringify(env))
  }
})

test('the proxy asks for the origin first, and the sign-in guard reads the same configured address', () => {
  const proxy = readFileSync(new URL('src/proxy.ts', storefrontRoot), 'utf8')
  const body = proxy.slice(proxy.indexOf('export async function proxy'))
  assert.match(body.split('\n').slice(0, 12).join('\n'), /const base = appOrigin\(\)[\s\S]*shopperOriginRewrite\(request, base\) \?\? recoveryRedirect\(request, base\)/)
  assert.match(proxy, /if \(request\.nextUrl\.pathname === recoveryPath\) \{\n\s+const response = NextResponse\.next\(\)\n\s+response\.headers\.set\("Cache-Control", "private, no-store"\)/)
  assert.match(proxy, /matcher:\s*\[[^\]]*"\/store"[^\]]*"\/store\/:path\*"/)
  for (const file of ['store/account/shopper-origin.ts', 'store/account/shopper-recovery.ts']) {
    const source = readFileSync(app(file), 'utf8')
    assert.doesNotMatch(source, /from '\.\/auth0'|process\.env|x-forwarded/, file)
  }
  // The sign-in handler itself is unchanged apart from sharing its address check.
  assert.match(readFileSync(app('store/account/auth0.ts'), 'utf8'), /export function appOrigin\(\)/)
})

test('the shopper state cookies are exactly the cart, buyer and account cookies of the store', () => {
  const read = path => readFileSync(app(path), 'utf8')
  const named = [
    read('store/session.ts').match(/export const sessionCookie = '([^']+)'/)[1],
    read('store/buyer-session.ts').match(/const name = '([^']+)'/)[1],
    read('store/account/auth0.ts').match(/cookie:\{name:'([^']+)'/)[1],
  ]
  const listed = read('store/account/shopper-origin.ts').match(/const shopperState = \[([^\]]+)\]/)[1].match(/'[^']+'/g).map(name => name.slice(1, -1))
  assert.deepEqual(listed.sort(), named.sort())
})

// Addendum A: a browser that already holds store state at the alias is told where sign-in works.
const holding = { merqloom_session:'x'.repeat(64) }
async function recover(path, options = {}, env = local) {
  return environment(env, () => recovery().recoveryRedirect(visit(path, options), auth0().appOrigin()))
}

test('a sign-in at the alias with store state goes to the recovery page on the same address, with only the login options', async () => {
  for (const cookie of ['merqloom_session', 'merqloom_buyer', 'merqloom_store_account']) {
    const response = await recover('/store/account/auth/login?returnTo=%2Fstore%2Fcart', { cookies:{ [cookie]:'x'.repeat(64) } })
    assert.equal(response.status, 303, cookie)
    assert.equal(target(response), 'http://127.0.0.1:18000/store/account/recovery?returnTo=%2Fstore%2Fcart', cookie)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.equal(response.headers.get('set-cookie'), null)
  }
  assert.equal(target(await recover('/store/account/auth/login?mode=signup&provider=google&returnTo=https%3A%2F%2Fevil.test&state=x&code=y', { cookies:holding })),
    'http://127.0.0.1:18000/store/account/recovery?mode=signup&provider=google&returnTo=%2Fstore')
  assert.equal(target(await recover('/store/account/auth/login', { cookies:holding })), 'http://127.0.0.1:18000/store/account/recovery')
  // Reversed: the configured address is 127.0.0.1, the alias localhost; the answer names the alias it came from.
  const reversed = { APP_BASE_URL:'http://127.0.0.1:18000', MERQLOOM_LOOPBACK_HTTP:'true' }
  assert.equal(target(await recover('/store/account/auth/login?returnTo=%2Fstore%2Fcart', { host:'localhost:18000', cookies:holding }, reversed)),
    'http://localhost:18000/store/account/recovery?returnTo=%2Fstore%2Fcart')
  // Addendum E: Next parses a proxy's Location with no base. The answer parses there, and keeps the alias it came from.
  const { NextURL } = storefront('next/dist/server/web/next-url.js')
  assert.throws(() => new NextURL('/store/account/recovery', { forceLocale:false, headers:{} }), { code:'ERR_INVALID_URL' })
  for (const [options, env, host] of [[{ cookies:holding }, local, '127.0.0.1'], [{ host:'localhost:18000', cookies:holding }, reversed, 'localhost']]) {
    const parsed = new URL(target(await recover('/store/account/auth/login?returnTo=%2Fstore%2Fcart', options, env)))
    assert.equal(new NextURL(parsed.href, { forceLocale:false, headers:{} }).pathname, '/store/account/recovery')
    assert.equal(parsed.hostname, host)
  }
  // The helper never names a host aliasOf has not accepted: every refused host gets no answer at all.
  assert.equal(recovery().recoveryLocation(new URL('http://localhost:18000'), '127.0.0.1:18000', new URLSearchParams('returnTo=%2Fstore&code=x')),
    'http://127.0.0.1:18000/store/account/recovery?returnTo=%2Fstore')
  assert.doesNotMatch(target(await recover('/store/account/auth/login', { cookies:holding })), /x{16}|merqloom_/)
})

test('the recovery redirect leaves fresh browsers, the configured address, other hosts, callbacks, writes and production alone', async () => {
  assert.equal(await recover('/store/account/auth/login'), null)
  assert.equal(await recover('/store/account/auth/login', { cookies:{ merqloom_appearance:'dark' } }), null)
  for (const host of ['localhost:18000', '127.0.0.1:18001', 'shop.example.test', '127.0.0.2:18000', '127.0.0.1:18000@evil.test', '127.0.0.1:18000/x',
    'evil.test#127.0.0.1:18000', '127.0.0.1', 'LOCALHOST:18000', '[::1]:18001', '']) {
    assert.equal(await recover('/store/account/auth/login', { host, cookies:holding }), null, host)
  }
  for (const path of ['/store/account/auth/callback?code=x&state=y', '/store/account/auth/logout', '/store/cart', '/store/account', '/store/account/recovery']) {
    assert.equal(await recover(path, { cookies:holding }), null, path)
  }
  for (const method of ['POST', 'HEAD', 'PUT']) assert.equal(await recover('/store/account/auth/login', { method, cookies:holding }), null, method)
  for (const env of [{ APP_BASE_URL:'https://shop.example.test', MERQLOOM_LOOPBACK_HTTP:'true' }, { APP_BASE_URL:'http://localhost:18000', MERQLOOM_LOOPBACK_HTTP:null },
    { APP_BASE_URL:null, MERQLOOM_LOOPBACK_HTTP:'true' }]) {
    assert.equal(await recover('/store/account/auth/login', { cookies:holding }, env), null, JSON.stringify(env))
  }
})

async function recoveryPage({ host = '127.0.0.1:18000', cookies = holding, query = {}, env = local } = {}) {
  const redirected = new Error('redirected')
  const { default:Page } = load(app('store/account/recovery/page.tsx'), {
    'next/headers':{ cookies:async () => ({ has:name => Object.hasOwn(cookies, name) }), headers:async () => new Headers({ host }) },
    'next/navigation':{ redirect:to => { redirected.to = to; throw redirected } },
    '../auth0':auth0(), '../shopper-recovery':recovery(),
  })
  try { return renderToStaticMarkup(await environment(env, () => Page({ searchParams:Promise.resolve(query) }))) }
  catch (error) { if (error === redirected) return { redirect:error.to }; throw error }
}

test('the recovery page names both addresses, claims no cart, and offers exactly its two plain links', async () => {
  const markup = await recoveryPage({ query:{ returnTo:'/store/desk-tray', mode:'signup', state:'x' } })
  assert.match(markup, /<h1>Sign in at the store’s address<\/h1>/)
  assert.match(markup, /You are using this store at 127\.0\.0\.1:18000\. Sign-in works only at localhost:18000\./)
  assert.match(markup, /Any cart you started at 127\.0\.0\.1:18000 stays at this address\. It does not move to localhost:18000 when you sign in there\./)
  assert.doesNotMatch(markup, /your cart (is|has)|items? in your cart|saved|moved to your account|<script|<form/i)
  const links = [...markup.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map(([, href, label]) => [label, href.replaceAll('&amp;', '&')])
  assert.deepEqual(links, [['Continue to sign in', 'http://localhost:18000/store/account/auth/login?mode=signup&returnTo=%2Fstore%2Fdesk-tray'], ['Return to cart', '/store/cart']])
  assert.match(markup, /Continue to sign in/)
  const unsafe = await recoveryPage({ query:{ returnTo:'//evil.test', provider:'evil' } })
  assert.match(unsafe, /href="http:\/\/localhost:18000\/store\/account\/auth\/login\?returnTo=%2Fstore"/)
})

test('the recovery page is only for an alias that holds store state; anyone else goes to the account page', async () => {
  for (const options of [{ cookies:{} }, { host:'localhost:18000' }, { host:'shop.example.test' }, { host:'127.0.0.1:18001' },
    { env:{ APP_BASE_URL:'https://shop.example.test', MERQLOOM_LOOPBACK_HTTP:'true' } }, { env:{ APP_BASE_URL:null, MERQLOOM_LOOPBACK_HTTP:'true' } }]) {
    assert.deepEqual(await recoveryPage(options), { redirect:'/store/account' }, JSON.stringify(options))
  }
})

test('a fresh browser opening the recovery page at the alias is moved like any store page, and it is never indexed', async () => {
  assert.equal(target(await answer('/store/account/recovery')), 'http://localhost:18000/store/account/recovery')
  assert.equal(await answer('/store/account/recovery', { cookies:holding }), null)
  const page = readFileSync(app('store/account/recovery/page.tsx'), 'utf8')
  assert.match(page, /robots:\{ index:false, follow:false \}/)
  assert.match(page, /export const dynamic = 'force-dynamic'/)
})

// Addendum B: the move is answered by a route handler, whose Location Next sends as given.
const refusedPrivately = (response, where) => {
  assert.equal(response.status, 404, where)
  assert.equal(response.headers.get('location'), null, where)
  assert.equal(response.headers.get('cache-control'), 'private, no-store', where)
}
const reverse = { APP_BASE_URL:'http://127.0.0.1:18000', MERQLOOM_LOOPBACK_HTTP:'true' }

test('a direct request for the handler is a private 404 at either address, with a valid page, a guessed pass or none', async () => {
  resetPasses()
  for (const [options, env] of [[{}, local], [{ method:'HEAD' }, local], [{ host:'localhost:18000' }, local],
    [{ host:'localhost:18000' }, reverse], [{ host:'localhost:18000', method:'HEAD' }, reverse], [{}, reverse]]) {
    for (const query of ['?page=%2Fstore%2Fcart', '?page=%2Fstore%2Fdesk-tray%3Fvariant%3Dvariant_01ABC', '', '?page=%2F%2Fevil.test', '/', '/x']) {
      for (const pass of [undefined, 'a'.repeat(64), 'not-a-pass']) {
        refusedPrivately(await direct(query, { ...options, pass }, env), query + ' ' + JSON.stringify({ ...options, pass }) + ' ' + env.APP_BASE_URL)
      }
    }
  }
  assert.equal(handler().POST, undefined)
})

test('the move is one absolute private hop, both ways round, and the pass never shows in what the browser gets', async () => {
  resetPasses()
  for (const [path, options, env, expected] of [
    ['/store/desk-tray?variant=variant_01ABC', {}, local, 'http://localhost:18000/store/desk-tray?variant=variant_01ABC'],
    ['/store/desk-tray?variant=variant_01ABC', { method:'HEAD' }, local, 'http://localhost:18000/store/desk-tray?variant=variant_01ABC'],
    ['/store/cart', { host:'localhost:18000' }, reverse, 'http://127.0.0.1:18000/store/cart'],
    ['/store/cart', { host:'localhost:18000', method:'HEAD' }, reverse, 'http://127.0.0.1:18000/store/cart'],
    // The live fault at 1cbc8ea: an encoded query in the page did not survive a rewrite query.
    ['/store/account/auth/login?mode=signup&returnTo=%2Fstore%2Fcart&connection=x', {}, local, 'http://localhost:18000/store/account/auth/login?mode=signup&returnTo=%2Fstore%2Fcart'],
  ]) {
    const response = await answer(path, options, env)
    assert.equal(response.status, 303, path)
    assert.equal(target(response), expected)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.equal(response.headers.get('set-cookie'), null)
    for (const visible of [last.rewrite, target(response), JSON.stringify([...response.headers])]) assert.ok(!visible.includes(last.pass), visible)
    assert.equal(passes.map.size, 0, 'the pass was not consumed')
  }
  // The target itself is never moved again.
  assert.equal(await answer('/store/cart', { host:'127.0.0.1:18000' }, reverse), null)
  assert.equal(await answer('/store/cart', { host:'localhost:18000' }), null)
  // The stored record holds the validated host, page and method only.
  await environment(local, () => origin().shopperOriginRewrite(visit('/store/cart', { cookies:{ merqloom_appearance:'dark' } }), auth0().appOrigin()))
  assert.deepEqual([...passes.map.values()].map(({ value }) => JSON.parse(value)), [{ host:'127.0.0.1:18000', page:'/store/cart', method:'GET' }])
})

test('a pass works once, for ten seconds, for its own host and method, on the bare handler or matching original URL', async () => {
  resetPasses()
  const use = (pass, path, options = {}, env = local) => environment(env, () => handler()[options.method ?? 'GET'](
    new NextRequest('http://127.0.0.1:18000' + path, { method:options.method ?? 'GET', headers:{ host:options.host ?? '127.0.0.1:18000', 'x-merqloom-origin-pass':pass } })))
  const issue = async (path = '/store/cart', options = {}) => {
    await environment(local, () => origin().shopperOriginRewrite(visit(path, options), auth0().appOrigin()))
    const [key] = [...passes.map.keys()].slice(-1)
    return key.split(':').at(-1)
  }
  // Replay.
  let pass = await issue()
  assert.equal(target(await use(pass, '/shopper-redirect')), 'http://localhost:18000/store/cart')
  refusedPrivately(await use(pass, '/shopper-redirect'), 'replay')
  // Next dev may dispatch the rewrite with the original URL.
  pass = await issue('/store?q=tray')
  assert.equal(target(await use(pass, '/store?q=tray')), 'http://localhost:18000/store?q=tray')
  refusedPrivately(await use(pass, '/store?q=tray'), 'original replay')
  refusedPrivately(await use(await issue(), '/store/account'), 'different original path')
  refusedPrivately(await use(await issue('/store?q=tray'), '/store?q=desk'), 'different search')
  // Expiry.
  pass = await issue(); passes.now += 10_001
  refusedPrivately(await use(pass, '/shopper-redirect'), 'expired')
  // Any query on the handler path, the page included: refused before the pass is read, so it still works once after.
  pass = await issue()
  for (const query of ['?page=%2Fstore', '?page=%2Fstore%2Fcart', '?next=x', '?x']) refusedPrivately(await use(pass, '/shopper-redirect' + query), 'query ' + query)
  assert.equal((await use(pass, '/shopper-redirect')).status, 303)
  // Another method: refused, and the pass is spent.
  pass = await issue()
  refusedPrivately(await use(pass, '/shopper-redirect', { method:'HEAD' }), 'other method')
  refusedPrivately(await use(pass, '/shopper-redirect'), 'spent after a mismatch')
  // A record whose host is not an alias or whose page is not a fresh entry (planted, as no request could make one), or a
  // browser that has a cart by the time it arrives.
  for (const [record, options] of [[{ host:'localhost:18000', page:'/store/cart', method:'GET' }, {}], [{ host:'shop.example.test', page:'/store/cart', method:'GET' }, {}],
    [{ host:'127.0.0.1:18000', page:'/store/cart/action', method:'GET' }, {}], [{ host:'127.0.0.1:18000', page:'//evil.test/store', method:'GET' }, {}],
    [{ host:'127.0.0.1:18000', page:'https://evil.test/store', method:'GET' }, {}], [{ host:'127.0.0.1:18000', page:'/admin', method:'GET' }, {}],
    [{ host:'127.0.0.1:18000', method:'GET' }, {}], [{ host:'127.0.0.1:18000', page:'/store/cart', method:'GET' }, { cookie:'merqloom_session=' + 'x'.repeat(64) }]]) {
    const planted = 'c'.repeat(64)
    passes.map.set('merqloom:origin:pass:' + planted, { value:JSON.stringify(record), until:passes.now + 10_000 })
    const response = await environment(local, () => handler().GET(new NextRequest('http://127.0.0.1:18000/shopper-redirect',
      { headers:{ host:'localhost:18000', 'x-merqloom-origin-pass':planted, ...options } })))
    refusedPrivately(response, JSON.stringify(record) + JSON.stringify(options))
  }
  passes.map.set('merqloom:origin:pass:' + 'd'.repeat(64), { value:'not json', until:passes.now + 10_000 })
  refusedPrivately(await use('d'.repeat(64), '/shopper-redirect'), 'unreadable record')
  // Next gives the handler the rewrite target's host and keeps the original only in x-forwarded-host: neither is read.
  pass = await issue()
  const spoofed = await environment(local, () => handler().GET(new NextRequest('http://127.0.0.1:18000/shopper-redirect',
    { headers:{ host:'evil.example.test', 'x-forwarded-host':'evil.example.test', 'x-merqloom-origin-pass':pass } })))
  assert.equal(target(spoofed), 'http://localhost:18000/store/cart')
})

test('when the pass store is down or does not answer, nobody is moved and nothing loops', async () => {
  for (const state of ['down', 'hang']) {
    resetPasses(); passes[state] = true
    const started = Date.now()
    assert.equal(await answer('/store/desk-tray'), null, state)
    assert.ok(Date.now() - started < 1500, `${state} held the page ${Date.now() - started} ms`)
    refusedPrivately(await direct('?page=%2Fstore%2Fcart', { pass:'a'.repeat(64) }), state + ' handler')
  }
  resetPasses()
})

test('the proxy lets the handler path through first, by its exact matcher entry, and it has its private header row', () => {
  const proxy = readFileSync(new URL('src/proxy.ts', storefrontRoot), 'utf8')
  const matcher = JSON.parse(proxy.match(/matcher:\s*(\[[^\]]*\])/)[1])
  assert.deepEqual(matcher.filter(entry => entry.includes('shopper-redirect')), ['/shopper-redirect'])
  assert.ok(!matcher.some(entry => ['/:path*', '/(.*)', '/'].includes(entry)))
  const body = proxy.slice(proxy.indexOf('export async function proxy'))
  assert.match(body.split('\n').slice(1, 4).join('\n'), /if \(request\.nextUrl\.pathname === originRoute\) return NextResponse\.next\(\)$/)
  assert.doesNotMatch(proxy, /directOriginRequest/)
  const origin_ = readFileSync(app('store/account/shopper-origin.ts'), 'utf8')
  assert.match(origin_, /randomBytes\(32\)/)
  assert.match(origin_, /'EX', passSeconds, 'NX'/)
  assert.match(origin_, /getdel\(passKey\(pass\)\)/)
  assert.doesNotMatch(origin_, /x-forwarded|console\./)
  const route = readFileSync(app('shopper-redirect/route.ts'), 'utf8')
  assert.match(route, /export const HEAD = GET/)
  assert.doesNotMatch(route, /export (async )?function (POST|PUT|PATCH|DELETE)/)
  const headers = readFileSync(new URL('mq401-headers.test.mjs', import.meta.url), 'utf8')
  assert.match(headers, /\['A15 origin', 'GET', '\/shopper-redirect', 'none', private_\(404\)\]/)
  assert.match(headers, /\['A15 recovery', 'GET', '\/store\/account\/recovery', 'cookie', private_\(307\)\]/)
})
