// DX-O · a shopper's own order history. Pure: the backend route and storefront modules run with stubbed neighbours.
// Needs installed dependencies (run in the disposable dependency image; see docs/verification/DX-O-ORDER-HISTORY.md).
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import * as crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'

const storefrontRoot = new URL('../apps/storefront/', import.meta.url)
const storefront = createRequire(new URL('package.json', storefrontRoot))
const backend = createRequire(new URL('../apps/backend/package.json', import.meta.url))
const ts = storefront('typescript')
const React = storefront('react')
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
    if (name === 'react') return React
    if (name === 'server-only') return {}
    if (name.endsWith('.css')) return { __esModule:true, default:new Proxy({}, { get:(_, key) => String(key) }) }
    assert.fail('unexpected import ' + name + ' in ' + file.pathname)
  }, { exports })
  return exports
}
const app = path => new URL('src/app/' + path, storefrontRoot)

const environment = async (values, run) => {
  const saved = Object.fromEntries(Object.keys(values).map(name => [name, process.env[name]]))
  for (const [name, value] of Object.entries(values)) value === undefined ? delete process.env[name] : process.env[name] = value
  try { return await run() } finally {
    for (const [name, value] of Object.entries(saved)) value === undefined ? delete process.env[name] : process.env[name] = value
  }
}

// ---------------------------------------------------------------- the backend route

const secret = 'ab'.repeat(32)
const issuer = 'https://buyer.example.test/'
const proof = { MERQLOOM_C1_BINDING_PROOF:'yes', MERQLOOM_C1_BINDING_SECRET:secret, MERQLOOM_C1_BINDING_ISSUER:issuer,
  MERQLOOM_C1_BINDING_STORE:'store_1', MERQLOOM_C1_BINDING_CHANNEL:'sc_1',
  MERQLOOM_C1_BINDING_DATABASE_URL:'postgres://x/db', DATABASE_URL:'postgres://x/db' }
const claims = changes => ({ iss:issuer, aud:'merqloom:buyer', store:'store_1', channel:'sc_1', sub:'synthetic|a',
  nonce:randomBytes(32).toString('hex'), exp:Math.floor(Date.now() / 1000) + 45, purpose:'orders', offset:0, ...changes })
function sign(value, key = secret) {
  const payload = 'v1.' + Buffer.from(JSON.stringify(value)).toString('base64url')
  return `Merqloom-Buyer ${payload}.${createHmac('sha256', Buffer.from(key, 'hex')).update(payload).digest('hex')}`
}
class MedusaError extends Error {
  static Types = { NOT_FOUND:'not_found' }
  constructor(type) { super(type); this.type = type }
}
const order = (id, channel = 'sc_1') => ({ id, display_id:12, currency_code:'php', total:450, status:'pending',
  sales_channel_id:channel, created_at:new Date('2026-12-20T04:00:00Z') })

function route({ customer = 'cus_a', list, detail } = {}) {
  const calls = { bound:[], list:[], detail:[] }
  const { POST } = load(new URL('../apps/backend/src/api/internal/buyer/orders/route.ts', import.meta.url), {
    'node:crypto':crypto,
    '@medusajs/framework/zod':backend('@medusajs/framework/zod'),
    '@medusajs/framework/utils':{ MedusaError },
    '@medusajs/medusa/core-flows':{
      getOrdersListWorkflow:() => ({ run:async ({ input }) => {
        calls.list.push(input)
        return { result:list ? list() : { rows:[order('order_1')], metadata:{ count:11, skip:input.variables.skip, take:input.variables.take } } }
      } }),
      getOrderDetailWorkflow:() => ({ run:async ({ input }) => {
        calls.detail.push(input)
        return { result:detail ? detail() : order(input.order_id) }
      } }),
    },
    '../../../store/orders/access':{ buyerOrderFields:['id', 'sales_channel_id'],
      projectBuyerOrders:async (_container, orders) => orders.map(found => ({ id:found.id, display_id:found.display_id })) },
    './binding':{ boundCustomer:async (_container, identity) => { calls.bound.push(identity); return customer } },
    // B3: the detail projection is tested in order-detail.test.mjs; here only that the detail (not the list) uses it.
    './detail':{ detailFields:['items.id'], detailOf:raw => ({ items:raw.id === 'order_1' ? [] : null }) },
  })
  const run = async (authorization, body = {}, env = proof) => {
    const res = { headers:{}, statusCode:200, body:undefined,
      setHeader(name, value) { this.headers[name.toLowerCase()] = value }, status(code) { this.statusCode = code; return this },
      json(value) { this.body = value; return this } }
    await environment(env, () => POST({ body, scope:{}, get:name => name === 'authorization' ? authorization : undefined }, res))
    return res
  }
  return { run, calls }
}
const denied = (res, status = 404) => {
  assert.equal(res.statusCode, status)
  assert.deepEqual(res.body, { code:'BUYER_BINDING_UNAVAILABLE' })
  assert.equal(res.headers['cache-control'], 'private, no-store')
}

test('outside the binding proof the order route answers nothing', async () => {
  for (const env of [{ ...proof, MERQLOOM_C1_BINDING_PROOF:undefined }, { ...proof, DATABASE_URL:'postgres://x/other' },
    { ...proof, MERQLOOM_C1_BINDING_SECRET:undefined }]) {
    const { run, calls } = route()
    denied(await run(sign(claims()), {}, env))
    assert.deepEqual(calls, { bound:[], list:[], detail:[] })
  }
})

test('a missing, tampered, expired or misdirected assertion reads nothing', async () => {
  const good = sign(claims())
  const [head, mac] = [good.slice(0, good.lastIndexOf('.')), good.slice(good.lastIndexOf('.') + 1)]
  const other = sign(claims({ sub:'synthetic|b' }))
  const now = Math.floor(Date.now() / 1000)
  const cases = {
    missing:undefined,
    'another payload under this signature':other.slice(0, other.lastIndexOf('.')) + '.' + mac,
    'a changed signature':head + '.' + (mac[0] === '0' ? '1' : '0') + mac.slice(1),
    'another key':sign(claims(), 'cd'.repeat(32)),
    expired:sign(claims({ exp:now - 1 })),
    'valid too long':sign(claims({ exp:now + 600 })),
    'another issuer':sign(claims({ iss:'https://evil.example.test/' })),
    'another store':sign(claims({ store:'store_2' })),
    'another channel':sign(claims({ channel:'sc_2' })),
    'the binding purpose':sign(claims({ purpose:'resolve' })),
    'a customer id':sign(claims({ customer_id:'cus_b' })),
    'an email':sign(claims({ email:'a@example.test' })),
    'an unbounded offset':sign(claims({ offset:1000 })),
    'an offset between pages':sign(claims({ offset:3 })),
    'a negative offset':sign(claims({ offset:-10 })),
    'a malformed order id':sign(claims({ purpose:'order', offset:undefined, order:'order_1/../x' })),
  }
  for (const [name, header] of Object.entries(cases)) {
    const { run, calls } = route()
    const res = await run(header)
    assert.equal(res.statusCode, 404, name)
    denied(res)
    assert.deepEqual(calls, { bound:[], list:[], detail:[] }, name)
  }
  const { run, calls } = route()
  denied(await run(good, { customer_id:'cus_b' }))
  assert.equal(calls.bound.length, 0, 'a body is refused before the binding is read')
})

test('an unknown, revoked or replayed binding reads no order', async () => {
  const { run, calls } = route({ customer:null })
  denied(await run(sign(claims())))
  assert.equal(calls.bound.length, 1)
  assert.equal(calls.list.length + calls.detail.length, 0)
})

test("the list is the bound customer's only, ten at a time, newest first", async () => {
  const { run, calls } = route()
  const res = await run(sign(claims({ offset:10 })))
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['cache-control'], 'private, no-store')
  assert.equal(calls.bound[0].sub, 'synthetic|a')
  assert.deepEqual(calls.list[0].variables, { filters:{ customer_id:'cus_a', is_draft_order:false, sales_channel_id:['sc_1'] },
    skip:10, take:10, order:{ created_at:'DESC' } })
  assert.ok(calls.list[0].fields.includes('created_at'))
  assert.ok(!calls.list[0].fields.includes('items.id'))
  assert.deepEqual(res.body, { orders:[{ id:'order_1', display_id:12, created_at:'2026-12-20T04:00:00.000Z' }],
    count:11, offset:10, limit:10 })
})

test('one order is read with the same scope, and another buyer’s order looks like a missing one', async () => {
  const found = route()
  const res = await found.run(sign(claims({ purpose:'order', offset:undefined, order:'order_1' })))
  assert.equal(res.statusCode, 200)
  assert.deepEqual(found.calls.detail[0].filters, { customer_id:'cus_a', is_draft_order:false, sales_channel_id:['sc_1'] })
  assert.equal(found.calls.detail[0].order_id, 'order_1')
  assert.deepEqual(res.body, { order:{ id:'order_1', display_id:12, created_at:'2026-12-20T04:00:00.000Z', items:[] } })
  assert.ok(found.calls.detail[0].fields.includes('items.id'))
  // A failed workflow rethrows a plain object, not the error class the step threw.
  const missing = route({ detail:() => { throw { __isMedusaError:true, type:'not_found', message:'order id not found' } } })
  denied(await missing.run(sign(claims({ purpose:'order', offset:undefined, order:'order_2' }))))
  const elsewhere = route({ detail:() => order('order_3', 'sc_2') })
  denied(await elsewhere.run(sign(claims({ purpose:'order', offset:undefined, order:'order_3' }))))
})

test('a failed read is unavailable, not a missing order', async () => {
  const { run } = route({ list:() => { throw new Error('database gone') } })
  denied(await run(sign(claims())), 503)
})

test('an assertion expires under the same rule as the binding route', async () => {
  const accepted = async offset => {
    const header = purpose => sign(claims({ purpose, exp:Math.floor(Date.now() / 1000) + offset,
      ...(purpose === 'resolve' ? { offset:undefined, session:'e'.repeat(64), email:'a@example.test' } : {}) }))
    const { POST } = load(new URL('../apps/backend/src/api/internal/buyer/session/route.ts', import.meta.url), {
      'node:crypto':crypto, '@medusajs/framework/zod':backend('@medusajs/framework/zod'),
      '../../../../modules/buyer-ownership/service':{ resolveBuyerBinding:async () => 'cus_a' },
    })
    const session = { setHeader() {}, statusCode:200, status(code) { this.statusCode = code; return this }, json() { return this } }
    await environment(proof, () => POST({ body:{}, scope:{}, get:() => header('resolve') }, session))
    return [session.statusCode === 200, (await route().run(header('orders'))).statusCode === 200]
  }
  for (const [offset, expected] of [[-1, false], [0, false], [5, true], [45, true], [60, true], [62, false], [600, false]]) {
    assert.deepEqual(await accepted(offset), [expected, expected], `exp ${offset}s from now`)
  }
})

// A stand-in database that answers the binding lookup and records what is written to it.
function database({ binding = { id:'bby_1', customer_id:'cus_a' }, revoked = false, customer = { id:'cus_a' } } = {}) {
  const writes = [], nonces = new Set()
  const table = name => {
    const filters = []
    const chain = {
      where(value) { filters.push(value); return chain }, whereNull(column) { filters.push({ [column]:null }); return chain },
      whereNotNull() { return chain }, select() { return chain }, limit:async () => [{ id:'store_1', default_sales_channel_id:'sc_1' }],
      insert(value) {
        writes.push([name, value])
        return { onConflict:() => ({ ignore:() => ({ returning:async () => nonces.has(value.nonce) ? [] : (nonces.add(value.nonce), [value.nonce]) }) }) }
      },
      async first() {
        if (name === 'sales_channel') return { id:'sc_1' }
        if (name === 'buyer_binding') return revoked && filters.some(filter => filter.revoked_at === null) ? undefined : binding ?? undefined
        if (name === 'customer') return filters.some(filter => filter.created_by === 'merqloom:c1-buyer:bby_1') ? customer ?? undefined : undefined
      },
    }
    return chain
  }
  table.raw = async () => ({ rows:[{ name:'c1_buyer_binding_fresh', marker:'enabled' }] })
  return { db:table, writes }
}
const lookup = () => load(new URL('../apps/backend/src/api/internal/buyer/orders/binding.ts', import.meta.url), {
  '@medusajs/framework/utils':{ ContainerRegistrationKeys:{ PG_CONNECTION:'pg' } },
  '../../../../modules/buyer-ownership/target': load(new URL('../apps/backend/src/modules/buyer-ownership/target.ts', import.meta.url), { 'node:url':{ URL } }),
  '../../../../modules/buyer-ownership/nonces': load(new URL('../apps/backend/src/modules/buyer-ownership/nonces.ts', import.meta.url), {}),
}).boundCustomer
const identity = changes => ({ store:'store_1', channel:'sc_1', iss:issuer, sub:'synthetic|a', nonce:'f'.repeat(64),
  exp:Math.floor(Date.now() / 1000) + 45, ...changes })
const bound = (fake, who) => environment({ DATABASE_URL:'postgres://x/c1_buyer_binding_fresh', MERQLOOM_C1_BINDING_DATABASE_URL:'postgres://x/c1_buyer_binding_fresh' },
  () => lookup()({ resolve:() => fake.db }, who))

test('a captured assertion cannot be used twice, and the lookup writes nothing but its nonce', async () => {
  const fake = database()
  const who = identity()
  assert.equal(await bound(fake, who), 'cus_a')
  assert.equal(await bound(fake, who), null, 'the same nonce again')
  assert.deepEqual(fake.writes.map(([name]) => name), ['buyer_binding_nonce', 'buyer_binding_nonce'])
  assert.equal(fake.writes[0][1].expires_at.getTime(), who.exp * 1000)
})

test('no binding, a revoked one or a lost customer reads nobody, and nothing is ever created', async () => {
  for (const options of [{ binding:null }, { revoked:true }, { customer:null }]) {
    const fake = database(options)
    assert.equal(await bound(fake, identity()), null, JSON.stringify(options))
    assert.deepEqual(fake.writes.map(([name]) => name), ['buyer_binding_nonce'])
  }
  const fake = database()
  assert.equal(await bound(fake, identity({ store:'store_2' })), null)
  assert.equal(fake.writes.length, 0)
})

// ---------------------------------------------------------------- the storefront

const settings = { MERQLOOM_C1_CART_TRANSFER_PROOF:'yes', MERQLOOM_C1_BINDING_SECRET:secret, MERQLOOM_C1_BINDING_ISSUER:issuer,
  MERQLOOM_C1_BINDING_STORE:'store_1', MERQLOOM_C1_BINDING_CHANNEL:'sc_1', MEDUSA_BACKEND_URL:'http://127.0.0.1:19001',
  AUTH0_DOMAIN:'buyer.example.test' }

function ownership(revoked) {
  return load(app('store/account/ownership.ts'), {
    'node:crypto':crypto,
    '../cart-native':{ getCart:async () => null },
    '../session':{ sessionRedis:() => ({ exists:async () => revoked ? 1 : 0 }), revokedBuyerKey:key => key,
      newToken:() => randomBytes(32).toString('hex') },
  })
}
async function fetched(reply, run) {
  const real = globalThis.fetch, requests = []
  globalThis.fetch = async (url, init) => { requests.push({ url:String(url), ...init }); return reply() }
  try { return { result:await run(), requests } } finally { globalThis.fetch = real }
}
const json = (status, body) => new Response(JSON.stringify(body), { status, headers:{ 'content-type':'application/json' } })
const buyer = { sub:'synthetic|a', sid:'sid-1' }
const signed = request => JSON.parse(Buffer.from(/v1\.([^.]+)\./.exec(request.headers.authorization)[1], 'base64url'))

test('the storefront asks for orders with a signed assertion that names no customer and no email', async () => {
  await environment(settings, async () => {
    const { result, requests } = await fetched(() => json(200, { orders:[], count:0, offset:10, limit:10 }),
      () => ownership(false).shopperOrders(buyer, { purpose:'orders', offset:10 }))
    assert.equal(requests.length, 1)
    assert.equal(requests[0].url, 'http://127.0.0.1:19001/internal/buyer/orders')
    assert.equal(requests[0].body, '{}')
    assert.deepEqual(Object.keys(signed(requests[0])).sort(), ['aud', 'channel', 'exp', 'iss', 'nonce', 'offset', 'purpose', 'store', 'sub'])
    assert.equal(signed(requests[0]).sub, 'synthetic|a')
    assert.deepEqual(result, { status:'ok', body:{ orders:[], count:0, offset:10, limit:10 } })
  })
})

test('a refusal, a failure, a signed-out sign-in and a switched-off deployment stay distinct', async () => {
  await environment(settings, async () => {
    const ask = reply => fetched(reply, () => ownership(false).shopperOrders(buyer, { purpose:'orders', offset:0 }))
    assert.deepEqual((await ask(() => json(404, {}))).result, { status:'denied' })
    assert.deepEqual((await ask(() => json(503, {}))).result, { status:'unavailable' })
    assert.deepEqual((await ask(() => { throw new Error('refused') })).result, { status:'unavailable' })
    const revoked = await fetched(() => json(200, {}), () => ownership(true).shopperOrders(buyer, { purpose:'orders', offset:0 }))
    assert.deepEqual(revoked, { result:{ status:'signed-out' }, requests:[] })
  })
  await environment({ ...settings, MERQLOOM_C1_CART_TRANSFER_PROOF:undefined }, async () => {
    const off = await fetched(() => json(200, {}), () => ownership(false).shopperOrders(buyer, { purpose:'orders', offset:0 }))
    assert.deepEqual(off, { result:{ status:'denied' }, requests:[] })
  })
})

test('a shopper can be returned to the order history', () => {
  const { shopperReturn } = load(app('store/account/return-path.ts'), {})
  for (const path of ['/store/account/orders', '/store/account/orders?page=2', '/store/account/orders/order_1']) {
    assert.equal(shopperReturn(path), path)
  }
  for (const path of ['/store/account/orders/', '/store/account/orders/x', '/store/account/anything']) assert.equal(shopperReturn(path), undefined)
})

class Redirect extends Error { constructor(to) { super('redirect ' + to); this.to = to } }
class NotFound extends Error {}
const navigation = { redirect:to => { throw new Redirect(to) }, notFound:() => { throw new NotFound() } }
const link = { __esModule:true, default:({ href, prefetch:_prefetch, ...rest }) => React.createElement('a', { href, ...rest }) }
const money = (amount, currency) => `${currency.toUpperCase()} ${amount.toFixed(2)}`
const session = { user:{ sub:'synthetic|a' }, internal:{ sid:'sid-1' } }

const groups = () => load(app('store/account/orders/groups.ts'), {})

async function history({ signedIn = true, enabled = true, answer, page, group } = {}) {
  const asked = []
  const shopper = load(app('store/account/orders/shopper.ts'), {
    '../auth0':{ buyerAuth:() => ({ getSession:async () => signedIn ? session : null }) },
    'next/headers':{ cookies:async () => ({}) },
  })
  const { default:Page } = load(app('store/account/orders/page.tsx'), {
    'next/link':link, 'next/navigation':navigation, './shopper':shopper, './groups':groups(),
    '../ownership':{ ownershipEnabled:() => enabled, shopperOrders:async (who, claim) => { asked.push({ who, claim }); return typeof answer === 'function' ? answer(claim.offset) : answer } },
    '../../cart-native':{ money, isStoreCurrency:value => value === 'php' || value === 'usd' },
    '../../store.module.css':{ __esModule:true, default:{} },
    '../../test-mode-notice':{ __esModule:true, default:() => null },
    './orders.module.css':{ __esModule:true, default:{} },
  })
  try {
    return { html:renderToStaticMarkup(await Page({ searchParams:Promise.resolve({ ...(page && { page }), ...(group && { group }) }) })), asked }
  } catch (error) {
    if (error instanceof Redirect) return { redirect:error.to, asked }
    if (error instanceof NotFound) return { notFound:true, asked }
    throw error
  }
}
const row = (number, changes) => ({ id:'order_' + number, display_id:number, currency_code:'php', total:'450',
  created_at:'2026-12-20T17:00:00.000Z', state:{ key:'preparing', label:'Preparing', next:'' }, ...changes })
const listed = (orders, count = orders.length, offset = 0) => ({ status:'ok', body:{ orders, count, offset, limit:10 } })

test('the order history exists only with the binding, and asks a signed-out visitor to sign in and come back', async () => {
  assert.equal((await history({ enabled:false })).notFound, true)
  const out = await history({ signedIn:false })
  assert.equal(out.redirect, '/store/account/auth/login?returnTo=%2Fstore%2Faccount%2Forders')
  assert.equal(out.asked.length, 0)
  assert.equal((await history({ signedIn:false, page:'3' })).redirect,
    '/store/account/auth/login?returnTo=%2Fstore%2Faccount%2Forders%3Fpage%3D3')
  assert.equal((await history({ answer:{ status:'signed-out' } })).redirect, out.redirect)
})

test('each listed order shows its number, date in Manila, state and total, and links to its page', async () => {
  const { html, asked } = await history({ answer:listed([row(12), row(11, { state:{ key:'delivered', label:'Delivered' } })]) })
  assert.deepEqual(asked, [{ who:{ sub:'synthetic|a', sid:'sid-1' }, claim:{ purpose:'orders', offset:0 } }])
  assert.match(html, /<h1>Order history<\/h1>/)
  assert.match(html, /href="\/store\/account\/orders\/order_12"/)
  assert.match(html, /Order #12/)
  assert.match(html, /21 December 2026/, 'the date is the one in Manila')
  assert.match(html, /<span>To ship<\/span>/); assert.match(html, /<span>Completed<\/span>/); assert.match(html, /PHP 450\.00/)
  assert.doesNotMatch(html, /page=/, 'one page needs no paging links')
})

test('paging is ten at a time and stays inside its cap', async () => {
  const first = await history({ answer:listed([row(1)], 25) })
  assert.match(first.html, /href="\/store\/account\/orders\?page=2"[^>]*>Older orders</)
  assert.doesNotMatch(first.html, /Newer orders/)
  const second = await history({ page:'2', answer:listed([row(1)], 25, 10) })
  assert.equal(second.asked[0].claim.offset, 10)
  assert.match(second.html, /href="\/store\/account\/orders"[^>]*>Newer orders</)
  assert.match(second.html, /href="\/store\/account\/orders\?page=3"/)
  for (const page of ['0', '-1', 'x', '1.5', '101', ['2', '3']]) {
    assert.equal((await history({ page, answer:listed([]) })).asked[0].claim.offset, 0, String(page))
  }
  const last = await history({ page:'100', answer:listed([row(1)], 5000, 990) })
  assert.equal(last.asked[0].claim.offset, 990)
  assert.doesNotMatch(last.html, /Older orders/, 'no link past the cap')
})

test('no orders, a refusal and a failure each say so plainly', async () => {
  assert.match((await history({ answer:listed([]) })).html, /You have no orders yet\./)
  const refused = (await history({ answer:{ status:'denied' } })).html
  assert.match(refused, /Orders are not available for this account\./)
  assert.doesNotMatch(refused, /order_/)
  const failed = (await history({ answer:{ status:'unavailable' } })).html
  assert.match(failed, /temporarily unavailable/); assert.match(failed, /href="\/store\/account\/orders"[^>]*>Retry</)
})

async function orderPage({ shopper = session, enabled = true, supplier, answer, id = 'order_1' } = {}) {
  const asked = []
  const { default:Page } = load(app('store/account/orders/[id]/page.tsx'), {
    'next/link':link, 'next/navigation':navigation,
    // B3: the detail view has its own tests (order-detail-page.test.mjs); these answers carry no items, so the card shows.
    '../detail-types':{ readDetail:() => ({ items:[] }) }, './order-detail':{ __esModule:true, default:() => null },
    '../shopper':{ signedInShopper:async () => shopper && { sub:shopper.user.sub, sid:shopper.internal.sid },
      shopperSignIn:path => '/store/account/auth/login?' + new URLSearchParams({ returnTo:path }) },
    '../../ownership':{ ownershipEnabled:() => enabled, shopperOrders:async (_who, claim) => { asked.push(claim); return answer } },
    '../../../buyer-session':{ readBuyer:async () => supplier?.buyer ?? null, signInPath:next => '/store/account/sign-in?next=' + next },
    '../../../cart-native':{ money, isStoreCurrency:value => value === 'php' || value === 'usd',
      native:async () => supplier.native(), StoreFailure:class extends Error { constructor(status) { super(''); this.status = status } } },
    '../../../supplier-config':{ supplierProofKey:() => supplier ? 'pk_1' : undefined },
    '../../../store.module.css':{ __esModule:true, default:{} },
    '../../../transaction.module.css':{ __esModule:true, default:{} },
    '../../../test-mode-notice':{ __esModule:true, default:() => null },
  })
  try {
    return { html:renderToStaticMarkup(await Page({ params:Promise.resolve({ id }) })), asked }
  } catch (error) {
    if (error instanceof Redirect) return { redirect:error.to, asked }
    if (error instanceof NotFound) return { notFound:true, asked }
    throw error
  }
}
const detail = { status:'ok', body:{ order:{ ...row(1), state:{ key:'preparing', label:'Preparing', next:'Dispatch' } } } }

test('the order page shows the signed-in shopper their order', async () => {
  const { html, asked } = await orderPage({ answer:detail })
  assert.deepEqual(asked, [{ purpose:'order', order:'order_1' }])
  assert.match(html, /data-order-state="preparing"/); assert.match(html, /Order #1 · PHP 450\.00/)
  assert.match(html, /href="\/store\/account\/orders"[^>]*>Back to order history</)
})

test('the order page tells a non-owner nothing, and asks a signed-out visitor to sign in and come back', async () => {
  const refused = (await orderPage({ answer:{ status:'denied' } })).html
  assert.match(refused, /Order unavailable/); assert.doesNotMatch(refused, /data-order-state|PHP/)
  const failed = (await orderPage({ answer:{ status:'unavailable' } })).html
  assert.match(failed, /temporarily unavailable/)
  const back = '/store/account/auth/login?returnTo=%2Fstore%2Faccount%2Forders%2Forder_1'
  assert.equal((await orderPage({ shopper:null })).redirect, back)
  assert.equal((await orderPage({ answer:{ status:'signed-out' } })).redirect, back)
  assert.equal((await orderPage({ shopper:null, enabled:false })).notFound, true)
  assert.match((await orderPage({ id:'order_1x!', answer:detail })).html, /Order unavailable/)
})

test('with both a supplier-proof buyer and a shopper present, only the shopper is used', async () => {
  const supplier = { buyer:{ access:{} }, native:() => assert.fail('the supplier-proof buyer was used') }
  const shown = await orderPage({ supplier, answer:detail })
  assert.match(shown.html, /data-order-state="preparing"/)
  const refused = await orderPage({ supplier, answer:{ status:'denied' } })
  assert.match(refused.html, /Order unavailable/, 'a refusal never falls back to the other buyer')
  assert.match((await orderPage({ supplier, answer:{ status:'unavailable' } })).html, /temporarily unavailable/)
})

test('without a shopper the supplier-proof buyer reads the order as before', async () => {
  const supplier = { buyer:{ access:{} }, native:() => ({ order:{ ...row(7), total:'450', status:'placed' } }) }
  const { html, asked } = await orderPage({ shopper:null, supplier })
  assert.match(html, /Order #7/); assert.equal(asked.length, 0)
  assert.match(html, /href="\/store"[^>]*>Back to store</)
  assert.equal((await orderPage({ shopper:null, supplier:{ buyer:null } })).redirect, '/store/account/sign-in?next=/store/account/orders/order_1')
})

test('"Orders" is in the account menu only for a signed-in shopper where the history exists', async () => {
  const { default:Panel } = load(app('components/account-menu-panel.tsx'), {
    'next/link':link, 'next/navigation':{ usePathname:() => '/store', useSearchParams:() => new URLSearchParams() },
    '../store/account/return-path':load(app('store/account/return-path.ts'), {}),
    './account-menu.module.css':{ __esModule:true, default:{} },
  })
  const menu = props => renderToStaticMarkup(React.createElement(Panel, { email:null, merchant:false, orders:false, ...props }))
  assert.match(menu({ email:'a@example.test', orders:true }), /href="\/store\/account\/orders"[^>]*>Orders</)
  assert.doesNotMatch(menu({ email:'a@example.test' }), /Orders/)
  assert.doesNotMatch(menu({ orders:true }), /Orders/)
  for (const [email, enabled, expected] of [['a@example.test', true, true], ['a@example.test', false, false], [null, true, false]]) {
    const { default:AccountMenu } = load(app('components/account-menu.tsx'), {
      '../store/account/sign-in/active-supplier':{ activeSupplierBuyer:async () => false },
      '../(merchant)/session':{ readApplicant:async () => null },
      '../store/account/identity':{ shopperEmail:async () => email },
      '../store/account/ownership':{ ownershipEnabled:() => enabled },
      './account-menu-panel':{ __esModule:true, default:props => React.createElement('i', null, String(props.orders)) },
    })
    assert.equal(renderToStaticMarkup(await AccountMenu()), `<i>${expected}</i>`)
  }
})

// MILESTONE B1-U: the list is grouped the way buyers know; the detail page keeps the exact label.
const inState = (number, key) => row(number, { state:{ key, label:'Exact ' + key, next:'' } })

test('every order state the backend can report has exactly one group', () => {
  const { ORDER_STATE_KEYS } = load(new URL('../apps/backend/src/modules/order-state/rules.ts', import.meta.url), {})
  const { orderGroups, groupOf } = groups()
  assert.deepEqual(orderGroups.map(group => group.label), ['To pay', 'To ship', 'To receive', 'Completed', 'Cancelled', 'Returns and refunds'])
  assert.deepEqual(orderGroups.flatMap(group => group.keys).sort(), [...ORDER_STATE_KEYS].sort())
  for (const key of ['retrying', 'late', 'paid_sending']) assert.equal(groupOf(key).label, 'To ship', key + ' is paid and not yet sent')
  assert.equal(groupOf('not_a_state'), undefined)
})

test('the group filters are plain links that mark the one in use', async () => {
  const all = (await history({ answer:listed([inState(1, 'shipped')]) })).html
  for (const id of ['to-pay', 'to-ship', 'to-receive', 'completed', 'cancelled', 'returns']) {
    assert.match(all, new RegExp('href="/store/account/orders\\?group=' + id + '"'))
  }
  assert.match(all, /href="\/store\/account\/orders" aria-current="page">All</)
  const one = (await history({ group:'to-pay', answer:listed([]) })).html
  assert.match(one, /aria-current="page">To pay</)
  assert.match(one, /No orders in this group\./)
  assert.doesNotMatch(one, /You have no orders yet/)
})

test('a group is looked for across every page, not only the first', async () => {
  const pages = offset => listed(offset === 20 ? [inState(21, 'awaiting_payment')] : [inState(offset + 1, 'delivered')], 21, offset)
  const { html, asked } = await history({ group:'to-pay', answer:pages })
  assert.deepEqual(asked.map(call => call.claim.offset), [0, 10, 20])
  assert.match(html, /Order #21/); assert.doesNotMatch(html, /Order #1</)
  assert.doesNotMatch(html, /Older orders|most recent/)
})

test('a very long history says how far the group looked, and a failed page is never shown as a full answer', async () => {
  const long = await history({ group:'completed', answer:offset => listed([inState(offset + 1, 'delivered')], 500, offset) })
  assert.equal(long.asked.length, 10)
  assert.match(long.html, /Only your 100 most recent orders are shown in groups\./)
  const broken = await history({ group:'completed', answer:offset => offset ? { status:'unavailable' } : listed([inState(1, 'delivered')], 30) })
  assert.match(broken.html, /temporarily unavailable/); assert.doesNotMatch(broken.html, /Order #1/)
  assert.match(broken.html, /href="\/store\/account\/orders\?group=completed"[^>]*>Retry</)
})

test('an unknown group reads as All, and an unknown state keeps its own words', async () => {
  const { html, asked } = await history({ group:'<x>', answer:listed([inState(1, 'not_a_state')]) })
  assert.equal(asked.length, 1)
  assert.match(html, /Exact not_a_state/); assert.doesNotMatch(html, /<x>/)
})
