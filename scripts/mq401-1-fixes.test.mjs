import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { test } from 'node:test'

// MQ-401-1-S (docs/handoffs/MQ-401-1-HARDENING.md). Offline, no stack, no network.
// Every module under test is loaded inside its test, so a missing module fails that test by name and never crashes the file.
process.env.TS_NODE_PROJECT = new URL('../apps/backend/tsconfig.json', import.meta.url).pathname
const backendRequire = createRequire(new URL('../apps/backend/package.json', import.meta.url))
backendRequire('ts-node/register/transpile-only')
const storefrontRequire = createRequire(new URL('../apps/storefront/package.json', import.meta.url))
const store = path => new URL(`../apps/storefront/src/app/store/${path}`, import.meta.url).pathname
const source = path => readFileSync(new URL(`../apps/storefront/src/app/${path}`, import.meta.url), 'utf8')
const bodyLimit = () => storefrontRequire(store('body-limit.ts'))
const formSecurity = () => storefrontRequire(store('form-security.ts'))

const PRIVATE = 'private, no-store'
const URLENCODED = 'application/x-www-form-urlencoded'
const post = (body, headers = {}, extra = {}) =>
  new Request('https://shop.test/store/cart/action', { method: 'POST', headers: { 'content-type': URLENCODED, ...headers }, body, ...extra })
// A chunked body: no Content-Length, and a count of what the reader actually pulled.
function chunked(total, size = 4096) {
  const state = { pulled: 0 }
  let sent = 0
  const body = new ReadableStream({
    pull(controller) {
      if (sent >= total) return controller.close()
      const length = Math.min(size, total - sent)
      sent += length
      state.pulled += length
      controller.enqueue(new TextEncoder().encode('a=' .padEnd(length, 'x')))
    },
  })
  return { state, request: post(body, {}, { duplex: 'half' }) }
}

test('G-W2-1: the shared cap is 16 KB', () => {
  assert.equal(bodyLimit().FORM_BODY_LIMIT, 16 * 1024)
})

test('G-W2-1: a declared Content-Length over the cap is refused without reading the body', async () => {
  const { readCappedForm, FORM_BODY_LIMIT } = bodyLimit()
  const { request, state } = chunked(FORM_BODY_LIMIT + 1)
  const declared = new Request(request.url, { method: 'POST', headers: { 'content-type': URLENCODED, 'content-length': String(FORM_BODY_LIMIT + 1) }, body: request.body, duplex: 'half' })
  assert.equal(await readCappedForm(declared), null)
  assert.equal(declared.bodyUsed, false)
  assert.ok(state.pulled <= 4096, `pulled ${state.pulled} bytes`)
})

test('G-W2-1: a chunked body over the cap is cut off at the cap, not read to the end', async () => {
  const { readCappedForm, FORM_BODY_LIMIT } = bodyLimit()
  const { request, state } = chunked(1024 * 1024)
  assert.equal(request.headers.get('content-length'), null)
  assert.equal(await readCappedForm(request), null)
  assert.ok(state.pulled <= FORM_BODY_LIMIT + 2 * 4096, `pulled ${state.pulled} bytes`)
})

test('G-W2-1: the cap is exact: the limit passes and one byte more is refused', async () => {
  const { readCappedForm, FORM_BODY_LIMIT } = bodyLimit()
  const fill = length => `a=${'x'.repeat(length - 2)}`
  const ok = await readCappedForm(post(fill(FORM_BODY_LIMIT)))
  assert.equal(ok?.get('a')?.length, FORM_BODY_LIMIT - 2)
  assert.equal(await readCappedForm(post(fill(FORM_BODY_LIMIT + 1))), null)
})

test('G-W2-1: normal urlencoded and multipart posts parse as before', async () => {
  const { readCappedForm } = bodyLimit()
  const form = await readCappedForm(post('action=add&quantity=2&handle=mug'))
  assert.deepEqual([form.get('action'), form.get('quantity'), form.get('handle')], ['add', '2', 'mug'])
  const data = new FormData()
  data.set('email', 'buyer@example.test')
  data.set('password', 'p'.repeat(1024))
  const multipart = await readCappedForm(new Request('https://shop.test/x', { method: 'POST', body: data }))
  assert.equal(multipart.get('email'), 'buyer@example.test')
  assert.equal(multipart.get('password').length, 1024)
})

test('G-W2-1: empty and wrong-type bodies behave exactly as request.formData() did', async () => {
  const { readCappedForm } = bodyLimit()
  const outcome = async make => { try { return [...(await make()).entries()] } catch (error) { return error.constructor.name } }
  const requests = [
    () => new Request('https://shop.test/x', { method: 'POST', headers: { 'content-type': URLENCODED } }),
    () => new Request('https://shop.test/x', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'a=1' }),
    () => new Request('https://shop.test/x', { method: 'POST', body: 'a=1' }),
  ]
  for (const make of requests) {
    assert.deepEqual(await outcome(async () => readCappedForm(make())), await outcome(async () => make().formData()))
  }
})

test('G-W3-3: every answer of the form helpers carries private, no-store', () => {
  const { NextRequest } = storefrontRequire('next/server')
  const { redirectForm, privateResponse } = formSecurity()
  const request = new NextRequest('https://shop.test/store/cart/action', { method: 'POST', headers: { origin: 'https://shop.test' } })
  const redirect = redirectForm(request, '/store/cart')
  assert.equal(redirect.status, 303)
  assert.equal(redirect.headers.get('cache-control'), PRIVATE)
  for (const [status, text] of [[403, 'Forbidden'], [404, null], [413, 'Too large']]) {
    const response = privateResponse(status, text)
    assert.equal(response.status, status)
    assert.equal(response.headers.get('cache-control'), PRIVATE)
  }
})

const handlers = ['cart', 'checkout', 'account/sign-in']
for (const name of handlers) {
  test(`G-W2-1 and G-W3-3: ${name}/action/route.ts caps before it parses and answers only through the private helpers`, () => {
    const text = source(`store/${name}/action/route.ts`)
    assert.ok(!/request\.formData\(\)/.test(text), 'request.formData() is still called directly')
    assert.ok(/readCappedForm\(request\)/.test(text), 'the capped reader is not used')
    assert.ok(!/new NextResponse\(/.test(text), 'a bare NextResponse bypasses the private header')
    const origin = text.indexOf('sameOrigin(request)')
    const cap = text.indexOf('readCappedForm(request)')
    assert.ok(origin >= 0 && cap > origin, 'the same-origin check must run before the cap')
    assert.ok(/privateResponse\(413/.test(text), 'an over-cap post must answer 413')
  })
}

const pages = [
  'store/cart/page.tsx', 'store/checkout/page.tsx', 'store/confirmation/page.tsx',
  'store/account/orders/[id]/page.tsx', 'store/account/sign-in/page.tsx',
]
for (const page of pages) {
  test(`G-W3-1: ${page} is noindex`, () => {
    assert.match(source(page), /robots\s*:\s*\{\s*index\s*:\s*false\s*,\s*follow\s*:\s*false\s*\}/)
  })
}
test('G-W3-2: the merchant /sign-in page is noindex in both modes', () => {
  const text = source('(merchant)/sign-in/page.tsx')
  assert.match(text, /robots\s*:\s*\{\s*index\s*:\s*false\s*,\s*follow\s*:\s*false\s*\}/)
  assert.ok(/title\s*:/.test(text), 'the title must stay')
})

test('G-W2-2: the server-action body limit is explicit and 64 KB', async () => {
  const config = (await import(new URL('../apps/storefront/next.config.mjs', import.meta.url).href)).default
  assert.equal(config.experimental?.serverActions?.bodySizeLimit, '64kb')
  assert.equal(config.logging?.incomingRequests, false, 'existing logging settings stay')
})

// --- backend: the real middleware list, ordered by Medusa's own sorter and run through Express 5's router.
function backendRouter() {
  const { default: config } = backendRequire('./src/api/middlewares.ts')
  const dist = dirname(backendRequire.resolve('@medusajs/framework'))
  const frameworkRequire = createRequire(`${dist}/http/router.js`)
  const { RoutesSorter } = frameworkRequire('./routes-sorter.js')
  const { toExpressPath } = frameworkRequire('./utils/to-express-path.js')
  const express = frameworkRequire('express')
  const entries = config.routes.flatMap(route => (route.middlewares ?? []).map(handler => ({ matcher: route.matcher, methods: route.methods, handler })))
  const router = express.Router()
  for (const entry of new RoutesSorter(entries).sort()) {
    const handler = (req, res, next) => { try { const out = entry.handler(req, res, next); if (out?.catch) out.catch(next) } catch (error) { next(error) } }
    if (!entry.methods) router.use(toExpressPath(entry.matcher), handler)
    else for (const method of entry.methods) router[method.toLowerCase()](toExpressPath(entry.matcher), handler)
  }
  return { router, config }
}
// What the client would see by the time the first handler stops the chain (a reply, an error, or the end of the list).
function headersFor(method, path) {
  const { router } = backendRouter()
  return new Promise(resolve => {
    const headers = {}
    let settled = false
    const finish = () => { if (!settled) { settled = true; resolve({ ...headers }) } }
    const res = {
      locals: {}, statusCode: 200,
      setHeader(name, value) { headers[name.toLowerCase()] = String(value); return this },
      getHeader: name => headers[name.toLowerCase()],
      removeHeader: name => { delete headers[name.toLowerCase()] },
      on() { return this }, status(code) { this.statusCode = code; return this },
      json() { finish(); return this }, end() { finish(); return this }, send() { finish(); return this },
    }
    const req = { method, url: path, originalUrl: path, path, headers: {}, query: {}, scope: undefined, params: {} }
    router.handle(req, res, finish)
    setTimeout(finish, 200)
  })
}

const privatePaths = [
  ['GET', '/auth/customer/emailpass'], ['POST', '/auth/user/emailpass'],
  ['POST', '/store/carts'], ['GET', '/store/carts/cart_1'], ['POST', '/store/carts/cart_1/line-items'],
  ['GET', '/store/customers/me'], ['POST', '/store/customers/me/addresses'],
  ['POST', '/store/payment-collections'],
  ['GET', '/admin/orders'], ['GET', '/admin/products'],
  ['GET', '/merchant/applicant'], ['POST', '/merchant/applicant'],
]
for (const [method, path] of privatePaths) {
  test(`G-W3-4/5: ${method} ${path} is private, no-store before any later handler can stop the chain`, async () => {
    assert.equal((await headersFor(method, path))['cache-control'], PRIVATE)
  })
}
for (const [method, path] of [['GET', '/store/products'], ['GET', '/store/regions'], ['GET', '/store/collections'], ['GET', '/health'], ['GET', '/app']]) {
  test(`G-W3-5: public ${method} ${path} carries no private header`, async () => {
    assert.notEqual((await headersFor(method, path))['cache-control'], PRIVATE)
  })
}

test('G-W3-5: a native error on a private store path (publishable-key failure) still carries the header', async () => {
  const { config } = backendRouter()
  const headers = {}
  const res = {
    locals: {}, statusCode: 200, setHeader(name, value) { headers[name.toLowerCase()] = String(value) }, getHeader: name => headers[name.toLowerCase()],
    on() { return this }, status(code) { this.statusCode = code; return this }, json() { return this }, end() { return this },
  }
  const req = { method: 'GET', originalUrl: '/store/carts/cart_1', path: '/store/carts/cart_1', url: '/store/carts/cart_1', headers: {}, scope: undefined }
  await config.errorHandler(Object.assign(new Error('Publishable API key required'), { type: 'not_allowed' }), req, res, () => {})
  assert.equal(headers['cache-control'], PRIVATE)
})
