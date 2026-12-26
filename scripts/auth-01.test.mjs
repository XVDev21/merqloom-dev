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
  'server-only':{}, '@auth0/nextjs-auth0/server':{ Auth0Client:class {} }, 'node:async_hooks':storefront('node:async_hooks'),
  'next/server':{ NextRequest, NextResponse }, '../session':{ sessionCookie:'merqloom_session' }, './ownership':{}, './return-path':returnPath(),
})
const origin = () => load(app('store/account/shopper-origin.ts'), { 'next/server':{ NextRequest, NextResponse }, './return-path':returnPath() })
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
// The whole chain as Next runs it: the proxy's rewrite, then the handler at the fixed internal path with the same request.
const handler = () => load(app('shopper-redirect/route.ts'), { 'next/server':{ NextRequest, NextResponse }, '../store/account/auth0':auth0(),
  '../store/account/shopper-origin':origin() })
async function answer(path, options = {}, env = local) {
  return environment(env, () => {
    const request = visit(path, options)
    const rewritten = origin().shopperOriginRewrite(request, auth0().appOrigin())
    if (!rewritten) return null
    const inside = new URL(rewritten.headers.get('x-middleware-rewrite'))
    // Internal: the server's own origin as NextRequest spells it, at the fixed path.
    assert.equal(inside.origin + inside.pathname, new URL(request.url).origin + '/shopper-redirect', 'the rewrite left the fixed internal path')
    assert.deepEqual([...inside.searchParams.keys()], ['page'])
    return handler()[request.method](new NextRequest(inside, { method:request.method, headers:request.headers }))
  })
}
// A request that names the handler path itself, as anyone can send: it meets the proxy's refusal first, as in proxy.ts.
async function direct(query, options = {}, env = local, path = '/shopper-redirect') {
  return environment(env, () => {
    const request = visit(path + query, options)
    return origin().directOriginRequest(request) ?? handler()[options.method ?? 'GET'](request)
  })
}
// The handler alone, as only the proxy's internal rewrite reaches it.
async function internal(query, options = {}, env = local) {
  return environment(env, () => handler()[options.method ?? 'GET'](visit('/shopper-redirect' + query, options)))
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

test('a page query is kept only when it is plain, and the target never comes from the request host', async () => {
  assert.equal(target(await answer('/store?q=desk&page=2')), 'http://localhost:18000/store?q=desk&page=2')
  for (const query of ['?next=http://evil.test', '?a=b/c', '?a=b:c', '?a=b;c', '?' + 'a'.repeat(300), '?x=%0d%0aLocation:evil']) {
    assert.equal(target(await answer('/store' + query)), 'http://localhost:18000/store', query)
  }
  // A percent-encoded value stays encoded, so it cannot change the target.
  assert.equal(target(await answer("/store?q=desk%20tray&a='b'")), "http://localhost:18000/store?q=desk%20tray&a=%27b%27")
  const response = await answer('/store/cart', { host:'127.0.0.1:18000' })
  assert.equal(new URL(target(response)).host, 'localhost:18000')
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
  assert.match(body.split('\n').slice(0, 9).join('\n'), /const base = appOrigin\(\)[\s\S]*shopperOriginRewrite\(request, base\) \?\? recoveryRedirect\(request, base\)/)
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
    assert.equal(target(response), '/store/account/recovery?returnTo=%2Fstore%2Fcart', cookie)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.equal(response.headers.get('set-cookie'), null)
  }
  assert.equal(target(await recover('/store/account/auth/login?mode=signup&provider=google&returnTo=https%3A%2F%2Fevil.test&state=x&code=y', { cookies:holding })),
    '/store/account/recovery?mode=signup&provider=google&returnTo=%2Fstore')
  assert.equal(target(await recover('/store/account/auth/login', { cookies:holding })), '/store/account/recovery')
  assert.doesNotMatch(target(await recover('/store/account/auth/login', { cookies:holding })), /x{16}|merqloom_/)
})

test('the recovery redirect leaves fresh browsers, the configured address, other hosts, callbacks, writes and production alone', async () => {
  assert.equal(await recover('/store/account/auth/login'), null)
  assert.equal(await recover('/store/account/auth/login', { cookies:{ merqloom_appearance:'dark' } }), null)
  for (const host of ['localhost:18000', '127.0.0.1:18001', 'shop.example.test', '127.0.0.2:18000']) {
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
test('a direct request for the handler is a private 404 everywhere; behind the rewrite it answers only a fresh entry', async () => {
  // Direct with a page a fresh shopper could have asked for, at either address and in either direction: still a private 404.
  const reverse = { APP_BASE_URL:'http://127.0.0.1:18000', MERQLOOM_LOOPBACK_HTTP:'true' }
  for (const [options, env] of [[{}, local], [{ method:'HEAD' }, local], [{ host:'localhost:18000' }, local],
    [{ host:'localhost:18000' }, reverse], [{ host:'localhost:18000', method:'HEAD' }, reverse], [{}, reverse]]) {
    for (const [path, query] of [['/shopper-redirect', '?page=%2Fstore%2Fcart'], ['/shopper-redirect', ''], ['/shopper-redirect/', '?page=%2Fstore'],
      ['/shopper-redirect/x', ''], ['/Shopper-Redirect', '?page=%2Fstore'], ['/shopper%2Dredirect', '?page=%2Fstore']]) {
      const response = await direct(query, options, env, path)
      const where = path + query + ' ' + JSON.stringify(options) + ' ' + env.APP_BASE_URL
      assert.equal(response.status, 404, where)
      assert.equal(response.headers.get('location'), null, where)
      assert.equal(response.headers.get('cache-control'), 'private, no-store', where)
    }
  }
  // The handler behind the rewrite still answers only a fresh entry and checks it all again.
  assert.equal(target(await internal('?page=%2Fstore%2Fcart')), 'http://localhost:18000/store/cart')
  assert.equal((await internal('?page=%2Fstore%2Fcart', { method:'HEAD' })).status, 303)
  for (const [query, options] of [
    ['', {}], ['?page=', {}], ['?page=%2Fstore&page=%2Fstore%2Fcart', {}], ['?page=%2Fstore&next=x', {}],
    ['?page=%2F%2Fevil.test', {}], ['?page=https%3A%2F%2Fevil.test%2Fstore', {}], ['?page=%2Fadmin', {}], ['?page=%2Fsign-in', {}],
    ['?page=%2Fstore%2Fcart%2Faction', {}], ['?page=%2Fstore%2Faccount%2Fauth%2Fcallback%3Fcode%3Dx', {}],
    ['?page=%2Fstore%3Fa%3Db%3Ac', {}], ['?page=%2Fstore%2Faccount%2Fauth%2Flogin%3Fconnection%3Dx', {}], ['?page=%5Cevil.test', {}],
    ['?page=%2Fstore%2Fcart', { host:'localhost:18000' }], ['?page=%2Fstore%2Fcart', { host:'shop.example.test' }],
    ['?page=%2Fstore%2Fcart', { host:'127.0.0.1:18001' }], ['?page=%2Fstore%2Fcart', { cookies:{ merqloom_session:'x'.repeat(64) } }],
  ]) {
    const response = await internal(query, options)
    assert.equal(response.status, 404, query + ' ' + JSON.stringify(options))
    assert.equal(response.headers.get('location'), null)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
  }
  for (const env of [{ APP_BASE_URL:'https://shop.example.test', MERQLOOM_LOOPBACK_HTTP:'true' }, { APP_BASE_URL:'http://localhost:18000', MERQLOOM_LOOPBACK_HTTP:null }]) {
    assert.equal((await internal('?page=%2Fstore%2Fcart', {}, env)).status, 404, JSON.stringify(env))
  }
  assert.equal(handler().POST, undefined)
})

test('the move is one absolute hop, also when the configured address is the listen host or the names are reversed', async () => {
  const response = await answer('/store/desk-tray?variant=variant_01ABC')
  assert.match(target(response), /^http:\/\/localhost:18000\/store\/desk-tray\?variant=variant_01ABC$/)
  const reverse = { APP_BASE_URL:'http://127.0.0.1:18000', MERQLOOM_LOOPBACK_HTTP:'true' }
  assert.equal(target(await answer('/store/cart', { host:'localhost:18000' }, reverse)), 'http://127.0.0.1:18000/store/cart')
  // The target itself is never moved again.
  assert.equal(await answer('/store/cart', { host:'127.0.0.1:18000' }, reverse), null)
  assert.equal(await answer('/store/cart', { host:'localhost:18000' }), null)
})

test('the proxy refuses the handler path first, by its exact matcher entries, and it has its private header row', () => {
  const proxy = readFileSync(new URL('src/proxy.ts', storefrontRoot), 'utf8')
  const matcher = JSON.parse(proxy.match(/matcher:\s*(\[[^\]]*\])/)[1])
  assert.deepEqual(matcher.filter(entry => entry.includes('shopper-redirect')), ['/shopper-redirect', '/shopper-redirect/:path*'])
  assert.ok(!matcher.some(entry => ['/:path*', '/(.*)', '/'].includes(entry)))
  const body = proxy.slice(proxy.indexOf('export async function proxy'))
  assert.match(body.split('\n').slice(1, 3).join('\n'), /^  const direct = directOriginRequest\(request\)\n  if \(direct\) return direct$/)
  const route = readFileSync(app('shopper-redirect/route.ts'), 'utf8')
  assert.match(route, /export const HEAD = GET/)
  assert.doesNotMatch(route, /export (async )?function (POST|PUT|PATCH|DELETE)/)
  const headers = readFileSync(new URL('mq401-headers.test.mjs', import.meta.url), 'utf8')
  assert.match(headers, /\['A15 origin', 'GET', '\/shopper-redirect', 'none', private_\(404\)\]/)
  assert.match(headers, /\['A15 recovery', 'GET', '\/store\/account\/recovery', 'cookie', private_\(307\)\]/)
})
