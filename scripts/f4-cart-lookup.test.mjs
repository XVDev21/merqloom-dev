// F4 · the cart an account saved on one device, shown on another. Offline: the backend route and lookup run against a
// stand-in database, and the storefront's real session.ts and ownership.ts run over an in-memory Redis with stubbed fetch.
// Needs installed dependencies (run in the disposable dependency image; see docs/verification/F4.md).
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import * as crypto from 'node:crypto'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

const storefrontRoot = new URL('../apps/storefront/', import.meta.url)
const storefront = createRequire(new URL('package.json', storefrontRoot))
const backend = createRequire(new URL('../apps/backend/package.json', import.meta.url))
const ts = storefront('typescript')

function load(file, modules) {
  assert.ok(existsSync(file), file.pathname + ' does not exist')
  const compiled = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions:{ module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, esModuleInterop:true },
  })
  const exports = {}
  new Function('exports', 'require', 'module', compiled.outputText)(exports, name => {
    if (Object.hasOwn(modules, name)) return modules[name]
    if (name === 'server-only') return {}
    assert.fail('unexpected import ' + name + ' in ' + file.pathname)
  }, { exports })
  return exports
}
const backendFile = path => new URL('../apps/backend/src/' + path, import.meta.url)
const storeFile = path => new URL('../apps/storefront/src/app/store/' + path, import.meta.url)

const environment = async (values, run) => {
  const saved = Object.fromEntries(Object.keys(values).map(name => [name, process.env[name]]))
  for (const [name, value] of Object.entries(values)) value === undefined ? delete process.env[name] : process.env[name] = value
  try { return await run() } finally {
    for (const [name, value] of Object.entries(saved)) value === undefined ? delete process.env[name] : process.env[name] = value
  }
}
// Captures the backend's lookup lines.
async function logged(run) {
  const real = console.info, lines = []
  console.info = (...args) => lines.push(args.join(' '))
  try { return { result:await run(), lines } } finally { console.info = real }
}

// ---------------------------------------------------------------- the backend route

const secret = 'ab'.repeat(32)
const issuer = 'https://buyer.example.test/'
const proof = { MERQLOOM_C1_CART_TRANSFER_PROOF:'yes', MERQLOOM_C1_BINDING_PROOF:'yes', MERQLOOM_C1_BINDING_SECRET:secret,
  MERQLOOM_C1_BINDING_ISSUER:issuer, MERQLOOM_C1_BINDING_STORE:'store_1', MERQLOOM_C1_BINDING_CHANNEL:'sc_1',
  MERQLOOM_C1_BINDING_DATABASE_URL:'postgres://x/c1_buyer_binding_fresh', DATABASE_URL:'postgres://x/c1_buyer_binding_fresh',
  MERQLOOM_SUPPLIER_ROUTING_PROOF:undefined }
const claims = changes => ({ iss:issuer, aud:'merqloom:buyer', store:'store_1', channel:'sc_1', sub:'synthetic|a',
  purpose:'cart', session:randomBytes(32).toString('hex'), nonce:randomBytes(32).toString('hex'),
  exp:Math.floor(Date.now() / 1000) + 45, ...changes })
function sign(value, key = secret) {
  const payload = 'v1.' + Buffer.from(JSON.stringify(value)).toString('base64url')
  return `Merqloom-Buyer ${payload}.${createHmac('sha256', Buffer.from(key, 'hex')).update(payload).digest('hex')}`
}
const response = () => ({ headers:{}, statusCode:200, body:undefined,
  setHeader(name, value) { this.headers[name.toLowerCase()] = value }, status(code) { this.statusCode = code; return this },
  json(value) { this.body = value; return this } })
const zod = () => backend('@medusajs/framework/zod')

function cartRoute(answer = async () => ({ state:'none' })) {
  const calls = []
  const { POST } = load(backendFile('api/internal/buyer/cart/route.ts'), {
    'node:crypto':crypto, '@medusajs/framework/zod':zod(),
    '../../../../modules/buyer-ownership/service':{
      transferProofEnabled:() => process.env.MERQLOOM_C1_CART_TRANSFER_PROOF === 'yes' && process.env.MERQLOOM_C1_BINDING_PROOF === 'yes' &&
        process.env.MERQLOOM_C1_BINDING_DATABASE_URL === process.env.DATABASE_URL,
      findSavedCart:async (_container, identity) => { calls.push(identity); return answer(identity) },
    },
  })
  const run = async (authorization, body = {}, env = proof) => {
    const res = response()
    const { lines } = await logged(() => environment(env, () =>
      POST({ body, scope:{}, get:name => name === 'authorization' ? authorization : undefined }, res)))
    return Object.assign(res, { lines })
  }
  return { run, calls }
}
const refused = res => {
  assert.equal(res.statusCode, 404)
  assert.deepEqual(res.body, { code:'BUYER_CART_UNAVAILABLE' })
  assert.equal(res.headers['cache-control'], 'private, no-store')
}

test('outside the proof the cart route reads nothing and answers one uniform 404', async () => {
  for (const env of [{ ...proof, MERQLOOM_C1_CART_TRANSFER_PROOF:undefined }, { ...proof, MERQLOOM_C1_BINDING_PROOF:undefined },
    { ...proof, DATABASE_URL:'postgres://x/other' }]) {
    const { run, calls } = cartRoute()
    const res = await run(sign(claims()), {}, env)
    refused(res)
    assert.equal(calls.length, 0)
    assert.deepEqual(res.lines, ['[merqloom] buyer cart lookup: refused disabled'])
  }
  const { run, calls } = cartRoute()
  refused(await run(sign(claims()), {}, { ...proof, MERQLOOM_C1_BINDING_SECRET:undefined }))
  assert.equal(calls.length, 0, 'no secret: nothing verifies')
})

test('a missing, tampered, expired, misdirected or other-purpose assertion reads nothing', async () => {
  const good = sign(claims())
  const mac = good.slice(good.lastIndexOf('.') + 1)
  const other = sign(claims({ sub:'synthetic|b' }))
  const now = Math.floor(Date.now() / 1000)
  const cases = {
    missing:undefined,
    'another payload under this signature':other.slice(0, other.lastIndexOf('.')) + '.' + mac,
    'a changed signature':good.slice(0, -1) + (good.at(-1) === '0' ? '1' : '0'),
    'another key':sign(claims(), 'cd'.repeat(32)),
    expired:sign(claims({ exp:now - 1 })),
    'valid too long':sign(claims({ exp:now + 600 })),
    'another issuer':sign(claims({ iss:'https://evil.example.test/' })),
    'another audience':sign(claims({ aud:'merqloom:admin' })),
    'another store':sign(claims({ store:'store_2' })),
    'another channel':sign(claims({ channel:'sc_2' })),
    'the binding purpose':sign(claims({ purpose:'resolve' })),
    'the transfer purpose':sign(claims({ purpose:'transfer' })),
    'the orders purpose':sign(claims({ purpose:'orders' })),
    'no purpose':sign(claims({ purpose:undefined })),
    'a customer id':sign(claims({ customer_id:'cus_b' })),
    'an email':sign(claims({ email:'a@example.test' })),
    'a cart id':sign(claims({ cart:'cart_2' })),
    'a malformed session':sign(claims({ session:'x' })),
    'a malformed guest cart':sign(claims({ guestCart:'cart_g/../x' })),
    'a guest alias':sign(claims({ guest:'cart_g' })),
  }
  for (const [name, header] of Object.entries(cases)) {
    const { run, calls } = cartRoute()
    const res = await run(header)
    refused(res)
    assert.equal(calls.length, 0, name)
    assert.deepEqual(res.lines, ['[merqloom] buyer cart lookup: refused purpose'], name)
  }
  const { run, calls } = cartRoute()
  const res = await run(good, { cart:'cart_2' })
  refused(res)
  assert.equal(calls.length, 0, 'a body is refused before anything is read')
  assert.deepEqual(res.lines, ['[merqloom] buyer cart lookup: refused scope'])
})

test('the route passes found, none and revoked through, and hides every unavailable reason', async () => {
  const found = { state:'found', cart:'cart_1', region:'reg_1', currency:'php', channel:'sc_1' }
  const cases = [
    [found, found, 'found'], [{ state:'none' }, { state:'none' }, 'none'], [{ state:'revoked' }, { state:'revoked' }, 'revoked'],
    ...['ambiguous', 'pending', 'unresolved', 'ineligible'].map(reason =>
      [{ state:'unavailable', reason }, { state:'unavailable' }, 'unavailable ' + reason]),
  ]
  for (const [answer, body, line] of cases) {
    const { run, calls } = cartRoute(async () => answer)
    const res = await run(sign(claims()))
    assert.equal(res.statusCode, 200, line)
    assert.equal(res.headers['cache-control'], 'private, no-store')
    assert.deepEqual(res.body, body, line)
    assert.equal(calls[0].sub, 'synthetic|a')
    assert.equal(calls[0].purpose, 'cart')
    assert.deepEqual(res.lines, ['[merqloom] buyer cart lookup: ' + line])
  }
  const guest = cartRoute(async () => ({ ...found, guest:'empty' }))
  const marked = await guest.run(sign(claims({ guestCart:'cart_g' })))
  assert.deepEqual(marked.body, { ...found, guest:'empty' })
  assert.equal(guest.calls[0].guestCart, 'cart_g')
  assert.deepEqual(marked.lines, ['[merqloom] buyer cart lookup: found'], 'the guest cart never reaches the log')
  const failing = cartRoute(async () => { throw new Error('database gone cus_secret cart_secret') })
  const failed = await failing.run(sign(claims()))
  assert.deepEqual([failed.statusCode, failed.body], [200, { state:'unavailable' }])
  assert.deepEqual(failed.lines, ['[merqloom] buyer cart lookup: unavailable error'])
  const replayed = cartRoute(async () => null)
  const again = await replayed.run(sign(claims()))
  refused(again)
  assert.deepEqual(again.lines, ['[merqloom] buyer cart lookup: refused scope'])
})

test('a cart assertion is refused by the session, transfer and orders routes', async () => {
  const header = sign(claims())
  const used = []
  const service = {
    transferProofEnabled:() => true,
    resolveBuyerBinding:async () => { used.push('session'); return 'cus_a' },
    adoptGuestCartWorkflow:() => ({ run:async () => { used.push('transfer'); return { result:{ state:'adopted' } } } }),
  }
  const routes = {
    session:load(backendFile('api/internal/buyer/session/route.ts'), { 'node:crypto':crypto, '@medusajs/framework/zod':zod(),
      '../../../../modules/buyer-ownership/service':service }).POST,
    transfer:load(backendFile('api/internal/buyer/transfer/route.ts'), { 'node:crypto':crypto, '@medusajs/framework/zod':zod(),
      '../../../../modules/buyer-ownership/service':service }).POST,
    orders:load(backendFile('api/internal/buyer/orders/route.ts'), {
      'node:crypto':crypto, '@medusajs/framework/zod':zod(), '@medusajs/framework/utils':{ MedusaError:class extends Error {} },
      '@medusajs/medusa/core-flows':{ getOrdersListWorkflow:() => ({ run:async () => { used.push('orders') } }),
        getOrderDetailWorkflow:() => ({ run:async () => { used.push('order') } }) },
      '../../../store/orders/access':{ buyerOrderFields:[], projectBuyerOrders:async () => [] },
      './detail':{ detailFields:[], detailOf:() => ({}) },
      './binding':{ boundCustomer:async () => { used.push('orders binding'); return 'cus_a' } },
    }).POST,
  }
  for (const [name, POST] of Object.entries(routes)) {
    const res = response()
    await environment(proof, () => POST({ body:{}, scope:{}, get:key => key === 'authorization' ? header : undefined }, res))
    assert.equal(res.statusCode, 404, name)
    assert.equal(res.headers['cache-control'], 'private, no-store', name)
  }
  assert.deepEqual(used, [])
})

// ---------------------------------------------------------------- the backend lookup

// A stand-in database: where, whereNull, select, limit, first and the nonce insert, over plain rows.
function database(changes = {}) {
  const now = new Date('2026-12-28T00:00:00Z')
  const tables = {
    store:[{ id:'store_1', default_sales_channel_id:'sc_1', deleted_at:null }],
    sales_channel:[{ id:'sc_1', is_disabled:false, deleted_at:null }],
    buyer_binding:[{ id:'bby_1', store_id:'store_1', issuer, subject:'synthetic|a', customer_id:'cus_a', revoked_at:null, deleted_at:null }],
    customer:[{ id:'cus_a', created_by:'merqloom:c1-buyer:bby_1', deleted_at:null }],
    guest_transfer_intent:[{ store_id:'store_1', binding_id:'bby_1', cart_id:'cart_1', channel_id:'sc_1', region_id:'reg_1',
      currency:'php', customer_id:'cus_a', completed_at:now, unresolved_at:null, deleted_at:null }],
    cart:[{ id:'cart_1', customer_id:'cus_a', sales_channel_id:'sc_1', region_id:'reg_1', currency_code:'php', completed_at:null,
      deleted_at:null }],
    buyer_binding_nonce:[],
    cart_line_item:[{ id:'li_1', cart_id:'cart_1', deleted_at:null }],
  }
  const { databaseName = 'c1_buyer_binding_fresh', marker = 'enabled', during, ...rows } = changes
  for (const [name, change] of Object.entries(rows)) tables[name] = typeof change === 'function' ? change(tables[name]) : change
  const writes = [], reads = [], via = [], statements = []
  // source: the live tables, or a transaction's frozen copy (a model of a repeatable-read snapshot). during(tables, name) runs
  // after each snapshot read and changes the live tables, as a concurrent writer would.
  const query = (source, name, kind) => {
    const filters = []
    let count = Infinity
    const rows = () => {
      reads.push(name)
      via.push([kind, name])
      const found = source[name].filter(row => filters.every(filter => filter(row))).slice(0, count)
      if (kind === 'snapshot') during?.(tables, name)
      return found
    }
    const chain = {
      where(value) { filters.push(row => Object.entries(value).every(([key, expected]) => row[key] === expected)); return chain },
      whereNull(column) { filters.push(row => row[column] == null); return chain },
      select() { return chain },
      limit(value) { count = value; return chain },
      async first() { return rows()[0] },
      then(resolve, reject) { return Promise.resolve().then(rows).then(resolve, reject) },
      insert(value) {
        writes.push([name, value])
        if (kind === 'snapshot') throw new Error('a write inside the read-only snapshot')
        return { onConflict:() => ({ ignore:() => ({ returning:async () => {
          if (tables.buyer_binding_nonce.some(row => row.nonce === value.nonce)) return []
          tables.buyer_binding_nonce.push(value)
          return [value.nonce]
        } }) }) }
      },
    }
    return chain
  }
  const db = name => query(tables, name, 'live')
  db.raw = async () => ({ rows:[{ name:databaseName, marker }] })
  db.transaction = async work => {
    const frozen = structuredClone(tables)
    const snapshot = name => query(frozen, name, 'snapshot')
    snapshot.raw = async sql => { statements.push(sql); return { rows:[] } }
    return work(snapshot)
  }
  return { db, writes, reads, via, statements, tables }
}

// Everything service.ts imports but findSavedCart does not use.
const anything = new Proxy(function () {}, { get:(_, key) => key === '__esModule' ? false : anything, apply:() => anything,
  construct:() => anything })
class MedusaError extends Error {
  static Types = { NOT_ALLOWED:'not_allowed' }
  constructor(type, message) { super(message); this.type = type }
}
const service = () => load(backendFile('modules/buyer-ownership/service.ts'), {
  'node:crypto':crypto,
  './target': load(backendFile('modules/buyer-ownership/target.ts'), { 'node:url':{ URL } }),
  './nonces': load(backendFile('modules/buyer-ownership/nonces.ts'), {}),
  '@medusajs/framework/utils':{ ContainerRegistrationKeys:{ PG_CONNECTION:'pg' }, MathBN:anything, MedusaError,
    MedusaService:() => class {}, QueryContext:anything },
  '@medusajs/medusa/core-flows':anything, '@medusajs/framework/workflows-sdk':anything,
  '../supplier/native-inventory':anything, './models/guest-transfer-intent':anything, './models/buyer-binding':anything,
})
const identity = changes => ({ store:'store_1', channel:'sc_1', iss:issuer, sub:'synthetic|a',
  nonce:randomBytes(32).toString('hex'), exp:Math.floor(Date.now() / 1000) + 45, ...changes })
const find = (fake, who = identity(), env = proof) => environment(env, () => service().findSavedCart({ resolve:() => fake.db }, who))
const unavailable = reason => ({ state:'unavailable', reason })
const intent = changes => rows => rows.map(row => ({ ...row, ...changes }))
const cart = (id, changes = {}) => ({ id, customer_id:'cus_a', sales_channel_id:'sc_1', region_id:'reg_1', currency_code:'php',
  completed_at:null, deleted_at:null, ...changes })

test('the adopted open cart is found, and the lookup writes nothing but its nonce', async () => {
  const fake = database()
  const who = identity()
  assert.deepEqual(await find(fake, who), { state:'found', cart:'cart_1', region:'reg_1', currency:'php', channel:'sc_1' })
  assert.deepEqual(fake.writes.map(([name]) => name), ['buyer_binding_nonce'])
  assert.equal(fake.writes[0][1].expires_at.getTime(), who.exp * 1000)
  assert.equal(await find(fake, who), null, 'the same assertion again')
  assert.equal(fake.writes.length, 2)
})

test('outside the proof database, scope or lifetime nothing is read or written', async () => {
  const cases = {
    'proof off':[database(), identity(), { ...proof, MERQLOOM_C1_CART_TRANSFER_PROOF:undefined }],
    'binding proof off':[database(), identity(), { ...proof, MERQLOOM_C1_BINDING_PROOF:undefined }],
    'supplier routing':[database(), identity(), { ...proof, MERQLOOM_SUPPLIER_ROUTING_PROOF:'true' }],
    'another database':[database({ databaseName:'merqloom' }), identity(), proof],
    'not marked disposable':[database({ marker:null }), identity(), proof],
    'another store':[database(), identity({ store:'store_2' }), proof],
    'another channel':[database(), identity({ channel:'sc_2' }), proof],
    'a disabled channel':[database({ sales_channel:[{ id:'sc_1', is_disabled:true, deleted_at:null }] }), identity(), proof],
    expired:[database(), identity({ exp:Math.floor(Date.now() / 1000) - 1 }), proof],
  }
  for (const [name, [fake, who, env]] of Object.entries(cases)) {
    assert.equal(await find(fake, who, env), null, name)
    assert.equal(fake.writes.length, 0, name)
    assert.ok(!fake.reads.some(table => ['buyer_binding', 'guest_transfer_intent', 'cart'].includes(table)), name)
  }
})

test('every saved-cart state is told apart, and anything uncertain is unavailable', async () => {
  const done = new Date('2026-12-28T01:00:00Z')
  const cases = {
    'no binding':[{ buyer_binding:[] }, { state:'revoked' }],
    'a revoked binding':[{ buyer_binding:rows => rows.map(row => ({ ...row, revoked_at:done })) }, { state:'revoked' }],
    'a deleted binding':[{ buyer_binding:rows => rows.map(row => ({ ...row, deleted_at:done })) }, { state:'revoked' }],
    'another subject only':[{ buyer_binding:rows => rows.map(row => ({ ...row, subject:'synthetic|b' })) }, { state:'revoked' }],
    'no customer yet':[{ buyer_binding:rows => rows.map(row => ({ ...row, customer_id:null })) }, unavailable('ineligible')],
    'a customer this binding did not create':[{ customer:[{ id:'cus_a', created_by:'someone', deleted_at:null }] }, unavailable('ineligible')],
    'a deleted customer':[{ customer:rows => rows.map(row => ({ ...row, deleted_at:done })) }, unavailable('ineligible')],
    'never adopted, nothing open':[{ guest_transfer_intent:[], cart:[] }, { state:'none' }],
    'never adopted, a cart open':[{ guest_transfer_intent:[] }, unavailable('ineligible')],
    'adoption pending':[{ guest_transfer_intent:intent({ completed_at:null }) }, unavailable('pending')],
    'adoption unresolved':[{ guest_transfer_intent:intent({ unresolved_at:done }) }, unavailable('unresolved')],
    'adoption for another customer':[{ guest_transfer_intent:intent({ customer_id:'cus_b' }) }, unavailable('ineligible')],
    'adoption in another channel':[{ guest_transfer_intent:intent({ channel_id:'sc_2' }) }, unavailable('ineligible')],
    'two intents (no unique index in the double)':[{ guest_transfer_intent:rows => [...rows, ...rows] }, unavailable('ambiguous')],
    'the adopted cart was completed, nothing open':[{ cart:[cart('cart_1', { completed_at:done })] }, unavailable('ineligible')],
    'a deleted transfer record, nothing open':[{ guest_transfer_intent:intent({ deleted_at:done }), cart:[] }, unavailable('ineligible')],
    'a deleted transfer record, its cart open':[{ guest_transfer_intent:intent({ deleted_at:done }) }, unavailable('ineligible')],
    'the adopted cart is gone':[{ cart:[] }, unavailable('ineligible')],
    'the adopted cart was deleted':[{ cart:[cart('cart_1', { deleted_at:done })] }, unavailable('ineligible')],
    'the adopted cart moved to another customer':[{ cart:[cart('cart_1', { customer_id:'cus_b' })] }, unavailable('ineligible')],
    'the adopted cart is in another channel':[{ cart:[cart('cart_1', { sales_channel_id:'sc_2' })] }, unavailable('ineligible')],
    'a second open cart':[{ cart:rows => [...rows, cart('cart_2')] }, unavailable('ambiguous')],
    'another open cart only':[{ cart:[cart('cart_1', { completed_at:done }), cart('cart_2')] }, unavailable('ambiguous')],
    'region drift':[{ cart:[cart('cart_1', { region_id:'reg_2' })] }, unavailable('ineligible')],
    'currency drift':[{ cart:[cart('cart_1', { currency_code:'usd' })] }, unavailable('ineligible')],
    'an unsupported currency':[{ cart:[cart('cart_1', { currency_code:'eur' })],
      guest_transfer_intent:intent({ currency:'eur' }) }, unavailable('ineligible')],
    'a usd cart':[{ cart:[cart('cart_1', { currency_code:'usd' })], guest_transfer_intent:intent({ currency:'usd' }) },
      { state:'found', cart:'cart_1', region:'reg_1', currency:'usd', channel:'sc_1' }],
  }
  for (const [name, [changes, expected]] of Object.entries(cases)) {
    const fake = database(changes)
    assert.deepEqual(await find(fake), expected, name)
    assert.deepEqual(fake.writes.map(([table]) => table), ['buyer_binding_nonce'], name)
  }
})

test('a named guest cart is confirmed empty, ownerless and untransferred in the same snapshot before any answer', async () => {
  const guest = changes => ({ id:'cart_g', customer_id:null, sales_channel_id:'sc_1', region_id:'reg_1', currency_code:'php',
    completed_at:null, deleted_at:null, ...changes })
  const withGuest = (changes = {}, extra = {}) => ({ cart:rows => [...rows, guest(changes)], ...extra })
  const who = changes => identity({ guestCart:'cart_g', ...changes })
  const done = new Date('2026-12-28T01:00:00Z')
  const marked = { state:'found', cart:'cart_1', region:'reg_1', currency:'php', channel:'sc_1', guest:'empty' }
  const cases = {
    'confirmed, saved cart found':[withGuest(), marked],
    'confirmed, nothing saved':[withGuest({}, { guest_transfer_intent:[], cart:[guest()] }), { state:'none', guest:'empty' }],
    'a deleted line only':[withGuest({}, { cart_line_item:[{ id:'li_g', cart_id:'cart_g', deleted_at:done }] }), marked],
    'missing':[{}, unavailable('ineligible')],
    'deleted':[withGuest({ deleted_at:done }), unavailable('ineligible')],
    'owned (relation omitted in the Store API)':[withGuest({ customer_id:'cus_b' }), unavailable('ineligible')],
    'completed':[withGuest({ completed_at:done }), unavailable('ineligible')],
    'another channel':[withGuest({ sales_channel_id:'sc_2' }), unavailable('ineligible')],
    'a live line (added between reads)':[withGuest({}, { cart_line_item:[{ id:'li_g', cart_id:'cart_g', deleted_at:null }] }), unavailable('ineligible')],
    'pending transfer evidence':[withGuest({}, { guest_transfer_intent:rows => [...rows, { store_id:'store_1', binding_id:'bby_2',
      cart_id:'cart_g', completed_at:null, unresolved_at:null, deleted_at:null }] }), unavailable('ineligible')],
    'deleted transfer evidence':[withGuest({}, { guest_transfer_intent:rows => [...rows, { store_id:'store_1', binding_id:'bby_2',
      cart_id:'cart_g', completed_at:done, unresolved_at:null, deleted_at:done }] }), unavailable('ineligible')],
    'revoked binding wins':[withGuest({ customer_id:'cus_b' }, { buyer_binding:[] }), { state:'revoked' }],
  }
  for (const [name, [changes, expected]] of Object.entries(cases)) {
    const fake = database(changes)
    assert.deepEqual(await find(fake, who()), expected, name)
    assert.deepEqual(fake.writes.map(([table]) => table), ['buyer_binding_nonce'], name)
    assert.ok(fake.via.filter(([, table]) => table === 'cart_line_item').every(([kind]) => kind === 'snapshot'), name)
  }
  // Without a guest cart named, the answer carries no marker and no guest table is read.
  const plain = database()
  assert.deepEqual(await find(plain), { state:'found', cart:'cart_1', region:'reg_1', currency:'php', channel:'sc_1' })
  assert.ok(!plain.reads.includes('cart_line_item'))
})

test('the lookup reads one repeatable-read, read-only snapshot after an autocommitted nonce', async () => {
  const fake = database()
  assert.equal((await find(fake)).state, 'found')
  assert.deepEqual(fake.statements, ['set transaction isolation level repeatable read, read only'])
  const live = fake.via.filter(([kind]) => kind === 'live').map(([, name]) => name)
  const snapshot = fake.via.filter(([kind]) => kind === 'snapshot').map(([, name]) => name)
  assert.deepEqual(live, ['store', 'sales_channel'], 'only the pre-nonce scope check reads outside the snapshot')
  assert.deepEqual(snapshot, ['store', 'sales_channel', 'buyer_binding', 'customer', 'guest_transfer_intent', 'cart'])
})

test('writes that land during the lookup do not mix into its answer (modelled snapshot; real PG is in Q)', async () => {
  const second = (tables, name) => {
    if (name !== 'guest_transfer_intent') return
    tables.cart.push(cart('cart_2'))
    tables.guest_transfer_intent[0].unresolved_at = new Date()
  }
  assert.equal((await find(database({ during:second }))).state, 'found', 'the snapshot answers as of its start')
  // The same writes before the lookup are seen.
  const before = database()
  second(before.tables, 'guest_transfer_intent')
  assert.deepEqual(await find(before), unavailable('unresolved'))
  // A failure inside the snapshot leaves the nonce consumed: the assertion cannot be replayed.
  const failing = database({ during:() => { throw new Error('connection lost') } })
  const who = identity()
  await assert.rejects(find(failing, who))
  assert.equal(failing.tables.buyer_binding_nonce.length, 1)
  assert.equal(await find(failing, who), null)
})

// ---------------------------------------------------------------- the storefront

const settings = { MERQLOOM_C1_CART_TRANSFER_PROOF:'yes', MERQLOOM_C1_BINDING_SECRET:secret, MERQLOOM_C1_BINDING_ISSUER:issuer,
  MERQLOOM_C1_BINDING_STORE:'store_1', MERQLOOM_C1_BINDING_CHANNEL:'sc_1', MEDUSA_BACKEND_URL:'http://unused.example.test',
  AUTH0_DOMAIN:'buyer.example.test' }
const off = Object.fromEntries(Object.keys(settings).map(name => [name, undefined]))
const subject = value => createHash('sha256').update(value).digest('hex')
const buyer = { sub:'synthetic|a', email:'a@example.test', sid:'sid-1', createdAt:Math.floor(Date.now() / 1000) }
const account = changes => ({ subject:subject(buyer.sub), expiresAt:buyer.createdAt + 3600, signIn:subject(buyer.sid),
  state:'linked', customerId:'cus_a', ...changes })
const nativeCart = changes => ({ id:'cart_1', currency_code:'php', completed_at:null, items:[{ id:'li_1' }],
  customer:{ id:'cus_a' }, region_id:'reg_1', sales_channel_id:'sc_1', item_subtotal:100, shipping_total:0, tax_total:0, total:100,
  shipping_methods:[], ...changes })
const found = { state:'found', cart:'cart_1', region:'reg_1', currency:'php', channel:'sc_1' }
const json = (status, body) => new Response(JSON.stringify(body), { status, headers:{ 'content-type':'application/json' } })

// The real session.ts and ownership.ts with cookies, Redis, getCart and fetch replaced. replies maps a backend route to its answer.
async function storefrontFixture({ replies = {}, carts = () => nativeCart() } = {}) {
  const token = 'a'.repeat(64)
  const values = new Map(), requests = [], reads = []
  const redis = {
    get:async key => values.get(key) ?? null, mget:async (...keys) => keys.map(key => values.get(key) ?? null),
    set:async (key, value, ...options) => { if (options.includes('NX') && values.has(key)) return null; values.set(key, value); return 'OK' },
    del:async key => Number(values.delete(key)), exists:async key => Number(values.has(key)),
    eval:async (_script, _count, key, _marker, value) => { values.set(key, value); return 1 },
  }
  const name = '__f4Fixture' + Math.random().toString(36).slice(2)
  globalThis[name] = { redis, token, getCart:async id => { reads.push(id); return carts(id) } }
  const source = await readFile(storeFile('session.ts'), 'utf8')
  const executable = source.replace("import 'server-only'", '')
    .replace("import { cookies } from 'next/headers'", `const cookies = async () => ({get: () => (globalThis.${name}.token ? {value:globalThis.${name}.token} : undefined),set: (_key, value) => { globalThis.${name}.token = value },delete: () => { globalThis.${name}.token = undefined }})`)
    .replace("import Redis from 'ioredis'", `const Redis = class { constructor() { return globalThis.${name}.redis } }`)
    .replace('  if (!process.env.MERQLOOM_REDIS_URL)', '  if (false)').replace('    client.on(', '    client.on?.(')
  delete globalThis.merqloomRedis
  const sessionModule = 'data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(executable) + '\n// ' + Math.random()).toString('base64')
  const store = await import(sessionModule)
  const ownershipSource = await readFile(storeFile('account/ownership.ts'), 'utf8')
  assert.ok(ownershipSource.includes("import { getCart, type Cart } from '../cart-native'"))
  const ownershipCode = ownershipSource.replace("import 'server-only'", '')
    .replace("import { getCart, type Cart } from '../cart-native'", `const getCart = id => globalThis.${name}.getCart(id)`)
    .replace("from '../session'", 'from ' + JSON.stringify(sessionModule))
  const ownership = await import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(ownershipCode) + '\n// ' + Math.random()).toString('base64'))
  const real = globalThis.fetch
  const fetching = async run => {
    globalThis.fetch = async (url, init) => {
      const route = new URL(String(url)).pathname.replace('/internal/buyer/', '')
      requests.push({ route, init, claims:JSON.parse(Buffer.from(/v1\.([^.]+)\./.exec(init.headers.authorization)[1], 'base64url')) })
      const reply = replies[route]
      if (!reply) throw new Error('unexpected backend call ' + route)
      return reply()
    }
    try { return await run() } finally { globalThis.fetch = real }
  }
  const saved = () => JSON.parse(values.get(store.sessionKey(token)) ?? 'null')
  return { store, ownership, token, values, requests, reads, fetching, saved, cookie:globalThis[name] }
}
const cartCalls = requests => requests.filter(({ route }) => route === 'cart')

test('default mode: no lookup, no native read, and nothing changes', async () => {
  await environment(off, async () => {
    const { ownership, store, token, requests, reads, fetching, saved } = await storefrontFixture()
    for (const session of [{ phase:'open' }, { phase:'open', cartId:'cart_1' }, { phase:'open', account:account({ retrieved:true }), cartId:'cart_1' },
      { phase:'open', account:account({ cartLookup:'unavailable' }) }]) {
      await store.saveSession(token, session)
      assert.equal(await fetching(() => ownership.savedCartView(token, session, buyer)), null)
      assert.deepEqual(saved(), session)
    }
    await fetching(() => ownership.retrySavedCart(token, buyer))
    assert.deepEqual([requests.length, reads.length], [0, 0])
  })
})

test('a browser that is not in a retrieval state makes no lookup and no native read', async () => {
  await environment(settings, async () => {
    const { ownership, token, requests, reads, fetching } = await storefrontFixture()
    const cases = [
      [{ phase:'open' }, null], [{ phase:'open', cartId:'cart_g' }, null], [{ phase:'open', account:account() }, null],
      [{ phase:'open', account:account(), cartId:'cart_g' }, null],
      [{ phase:'open', account:account({ adopted:true }), cartId:'cart_1' }, null],
      [{ phase:'open', account:account({ retrieved:true, subject:subject('synthetic|b') }), cartId:'cart_1' }, null],
      [{ phase:'open', account:account({ cartLookup:'none' }) }, { kind:'none' }],
      [{ phase:'open', account:account({ cartLookup:'unavailable' }) }, { kind:'unavailable' }],
      [{ phase:'open', account:account({ cartLookup:'unavailable', signIn:subject('sid-2') }) }, null],
    ]
    for (const [session, expected] of cases) {
      assert.deepEqual(await fetching(() => ownership.savedCartView(token, session, buyer)), expected, JSON.stringify(session))
    }
    assert.deepEqual([requests.length, reads.length], [0, 0])
    assert.equal(ownership.retrievedCart(undefined), false)
    assert.equal(ownership.retrievedCart({ phase:'open', account:account() }), false)
    assert.equal(ownership.retrievedCart({ phase:'open', account:account({ retrieved:true }) }), true)
    assert.equal(ownership.cartLookupPath, '/store/account/cart-lookup')
  })
})

test('a retrieved cart is shown after one signed lookup and a matching native read', async () => {
  await environment(settings, async () => {
    const { ownership, store, token, requests, reads, fetching, saved } = await storefrontFixture({ replies:{ cart:() => json(200, found) } })
    const session = { phase:'open', cartId:'cart_1', account:account({ retrieved:true }) }
    await store.saveSession(token, session)
    const view = await fetching(() => ownership.savedCartView(token, session, buyer))
    assert.equal(view.kind, 'saved')
    assert.equal(view.cart.id, 'cart_1')
    assert.equal(requests.length, 1)
    const [{ claims, init }] = requests
    assert.deepEqual(Object.keys(claims).sort(), ['aud', 'channel', 'exp', 'iss', 'nonce', 'purpose', 'session', 'store', 'sub'])
    assert.deepEqual([claims.purpose, claims.sub, claims.aud], ['cart', 'synthetic|a', 'merqloom:buyer'])
    assert.equal(init.body, '{}')
    assert.equal(init.redirect, 'error')
    assert.deepEqual(reads, ['cart_1'])
    assert.deepEqual(saved(), session, 'nothing in the session changes')
    // ownedCart takes the same path for a retrieved pointer, and never the binding (session) route.
    assert.equal((await fetching(() => ownership.ownedCart(token, session, buyer))).cart.id, 'cart_1')
    assert.deepEqual(requests.map(({ route }) => route), ['cart', 'cart'])
  })
})

test('any drift, failure or doubt disconnects a retrieved pointer and never falls through to a guest cart', async () => {
  const cases = {
    'another cart named':[() => json(200, { ...found, cart:'cart_2' }), nativeCart(), 'unavailable'],
    'lookup unavailable':[() => json(200, { state:'unavailable' }), nativeCart(), 'unavailable'],
    'lookup refused':[() => json(404, { code:'BUYER_CART_UNAVAILABLE' }), nativeCart(), 'unavailable'],
    'lookup down':[() => json(503, {}), nativeCart(), 'unavailable'],
    'lookup lost':[() => { throw new Error('timeout') }, nativeCart(), 'unavailable'],
    'a malformed cart id':[() => json(200, { ...found, cart:'cart_1/../x' }), nativeCart(), 'unavailable'],
    'another channel answered':[() => json(200, { ...found, channel:'sc_2' }), nativeCart(), 'unavailable'],
    'an unsupported currency answered':[() => json(200, { ...found, currency:'eur' }), nativeCart(), 'unavailable'],
    'nothing saved now':[() => json(200, { state:'none' }), nativeCart(), 'none'],
    'binding revoked':[() => json(200, { state:'revoked' }), nativeCart(), 'revoked'],
    'native owner changed':[() => json(200, found), nativeCart({ customer:{ id:'cus_b' } }), 'unavailable'],
    'native cart completed':[() => json(200, found), nativeCart({ completed_at:'2026-12-28T00:00:00Z' }), 'unavailable'],
    'native region drift':[() => json(200, found), nativeCart({ region_id:'reg_2' }), 'unavailable'],
    'native currency drift':[() => json(200, found), nativeCart({ currency_code:'usd' }), 'unavailable'],
    'native channel drift':[() => json(200, found), nativeCart({ sales_channel_id:'sc_2' }), 'unavailable'],
    'native cart missing':[() => json(200, found), null, 'unavailable'],
  }
  await environment(settings, async () => {
    for (const [name, [reply, native, kind]] of Object.entries(cases)) {
      const { ownership, store, token, requests, fetching, saved } = await storefrontFixture({ replies:{ cart:reply },
        carts:() => { if (!native) throw new Error('404'); return native } })
      const session = { phase:'open', cartId:'cart_1', reviewed:{ currency:'php' }, account:account({ retrieved:true }) }
      await store.saveSession(token, session)
      assert.deepEqual(await fetching(() => ownership.savedCartView(token, session, buyer)), { kind }, name)
      assert.equal(cartCalls(requests).length, 1, name)
      const after = saved()
      assert.equal(after.cartId, undefined, name)
      assert.equal(after.reviewed, undefined, name)
      assert.equal(after.account.retrieved, undefined, name)
      assert.equal(after.account.cartLookup, kind === 'revoked' ? undefined : kind, name)
      assert.equal(after.account.customerId, 'cus_a', name)
      assert.equal(await ownership.buyerRevoked(buyer.sid), kind === 'revoked', name + ': only the backend revoked ends the sign-in')
      assert.equal(await ownership.buyerRevoked('sid-2'), false, name + ': another sign-in is untouched')
      // Only the backend's revoked disconnects the browser session (as sign-out does): the next page is signed out, not expired.
      const browser = await store.readSession()
      assert.equal(Boolean(browser.detached), kind === 'revoked', name)
      assert.equal(browser.session === undefined, kind === 'revoked', name)
      assert.equal((await fetching(() => ownership.ownedCart(token, after, buyer))), null, name + ': no guest read afterwards')
      assert.equal(cartCalls(requests).length, 1, name)
    }
  })
})

test('a pointer saved by another sign-in, or in an inactive browser session, is dropped without a lookup or a revocation', async () => {
  await environment(settings, async () => {
    const other = await storefrontFixture({ replies:{ cart:() => json(200, { state:'revoked' }) } })
    const held = { phase:'open', cartId:'cart_1', account:account({ retrieved:true, signIn:subject('sid-2') }) }
    await other.store.saveSession(other.token, held)
    assert.deepEqual(await other.fetching(() => other.ownership.savedCartView(other.token, held, buyer)), { kind:'unavailable' })
    assert.equal(other.requests.length + other.reads.length, 0)
    assert.equal(await other.ownership.buyerRevoked(buyer.sid), false)
    assert.equal((await other.store.readSession()).detached, undefined, 'another sign-in keeps its browser session')
    const inactive = await storefrontFixture({ replies:{ cart:() => json(200, { state:'revoked' }) } })
    const gone = { phase:'open', cartId:'cart_1', account:account({ retrieved:true }) }
    assert.deepEqual(await inactive.fetching(() => inactive.ownership.savedCartView(inactive.token, gone, buyer)), { kind:'unavailable' })
    assert.equal(inactive.requests.length, 0, 'the browser session is not stored')
    assert.equal(await inactive.ownership.buyerRevoked(buyer.sid), false)
  })
})

test('a signed-out or expired browser session shows nothing and makes no lookup', async () => {
  await environment(settings, async () => {
    const { ownership, store, token, requests, values, fetching, saved } = await storefrontFixture({ replies:{ cart:() => json(200, found) } })
    const session = { phase:'open', cartId:'cart_1', account:account({ retrieved:true }) }
    await store.saveSession(token, session)
    values.set(store.revokedBuyerKey(subject(buyer.sid)), '1')
    assert.deepEqual(await fetching(() => ownership.savedCartView(token, session, buyer)), { kind:'revoked' })
    assert.equal(requests.length, 0)
    assert.equal(saved().cartId, undefined)
    for (const phase of ['completing', 'complete']) {
      const other = await storefrontFixture({ replies:{ cart:() => json(200, found) } })
      const held = { phase, cartId:'cart_1', account:account({ retrieved:true }) }
      await other.store.saveSession(other.token, held)
      assert.deepEqual(await other.fetching(() => other.ownership.savedCartView(other.token, held, buyer)), { kind:'unavailable' }, phase)
      assert.equal(other.requests.length, 0, phase)
    }
  })
})

test('retry over a guest pointer checks the cart again, under the lock, and never replaces one that gained lines', async () => {
  await environment(settings, async () => {
    const held = () => ({ phase:'open', cartId:'cart_g', account:account({ cartLookup:'unavailable' }) })
    const cases = {
      'still empty, found confirmed':[emptyGuest(), { ...found, guest:'empty' }, ['cart'], { cartId:'cart_1', retrieved:true, cartLookup:undefined }],
      'still empty, none confirmed':[emptyGuest(), { state:'none', guest:'empty' }, ['cart'], { cartId:'cart_g', retrieved:undefined, cartLookup:undefined }],
      'still empty, unconfirmed':[emptyGuest(), found, ['cart'], { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
      'still empty, lines added before the snapshot':[emptyGuest(), { state:'unavailable' }, ['cart'], { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
      // F4-R1: an owner-bearing or filled pointer changes only on the backend's positive classification; a retry never transfers.
      // A saved-cart answer to a pointer lookup is not a classification, so it changes nothing.
      'gained lines, still ownerless, not classified':[emptyGuest({ items:[{ id:'li_g' }] }), found, ['cart'], { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
      'gained another owner, not classified':[emptyGuest({ customer:{ id:'cus_b' } }), found, ['cart'], { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
      'gained lines, guest':[emptyGuest({ items:[{ id:'li_g' }] }), { state:'pointer', owner:'guest' }, ['cart'], { cartId:'cart_g', retrieved:undefined, cartLookup:undefined }],
      'an ordinary checkout guest customer':[emptyGuest({ customer:{ id:'cus_guest' }, items:[{ id:'li_g' }] }), { state:'pointer', owner:'guest' }, ['cart'], { cartId:'cart_g', retrieved:undefined, cartLookup:undefined }],
      // Foreign: the local reference goes (no native write, the sign-in stays) and a pointer-free retry is offered.
      'gained another owner, foreign':[emptyGuest({ customer:{ id:'cus_b' } }), { state:'pointer', owner:'foreign' }, ['cart'], { cartId:undefined, retrieved:undefined, cartLookup:'unavailable' }],
      'another owner with lines, foreign':[emptyGuest({ customer:{ id:'cus_b' }, items:[{ id:'li_g' }] }), { state:'pointer', owner:'foreign' }, ['cart'], { cartId:undefined, retrieved:undefined, cartLookup:'unavailable' }],
      'an owner id only, foreign':[emptyGuest({ customer_id:'cus_b' }), { state:'pointer', owner:'foreign' }, ['cart'], { cartId:undefined, retrieved:undefined, cartLookup:'unavailable' }],
      // Unclassified answers keep the fence: unavailable, an unknown owner, extra keys, the wrong state, a failed request.
      "this account's, unavailable":[emptyGuest({ customer:{ id:'cus_a' } }), { state:'unavailable' }, ['cart'], { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
      'an unknown owner word':[emptyGuest({ customer:{ id:'cus_b' } }), { state:'pointer', owner:'registered' }, ['cart'], { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
      'an answer with more':[emptyGuest({ customer:{ id:'cus_b' } }), { state:'pointer', owner:'guest', cart:'cart_b' }, ['cart'], { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
      'none is no classification':[emptyGuest({ items:[{ id:'li_g' }] }), { state:'none' }, ['cart'], { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
      // Uncertain: nothing changes, and the kept pointer stays guarded.
      'unreadable':[null, found, [], { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
      'items malformed':[emptyGuest({ items:undefined }), found, [], { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
      'a malformed owner':[emptyGuest({ customer:{} }), found, [], { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
      'completed':[emptyGuest({ completed_at:'2026-12-28T00:00:00Z' }), found, [], { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
      'another cart answered':[emptyGuest({ id:'cart_x' }), found, [], { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
    }
    for (const [name, [native, answer, routes, expected]] of Object.entries(cases)) {
      const { ownership, store, token, requests, reads, fetching, saved } = await storefrontFixture({ replies:{ cart:() => json(200, answer) },
        carts:() => { if (!native) throw new Error('404'); return native } })
      await store.saveSession(token, held())
      await fetching(() => ownership.retrySavedCart(token, buyer))
      assert.deepEqual(requests.map(({ route }) => route), routes, name)
      const classifying = typeof answer.state === 'string' && !name.startsWith('still empty')
      if (routes.length) {
        // The empty candidate keeps the v1.1 guestCart lookup; every other pointer is classified, never both.
        assert.equal(requests[0].claims.guestCart, classifying ? undefined : 'cart_g', name)
        assert.equal(requests[0].claims.pointer, classifying ? 'cart_g' : undefined, name)
      }
      assert.deepEqual(reads, ['cart_g'], name + ': one fresh native read of the guest cart')
      const after = saved()
      assert.deepEqual({ cartId:after.cartId, retrieved:after.account.retrieved, cartLookup:after.account.cartLookup }, expected, name)
      assert.equal(after.account.customerId, 'cus_a', name + ': the account link stays')
      assert.equal(await ownership.buyerRevoked(buyer.sid), false, name + ': the shopper is not signed out')
    }
    // While unconfirmed, the account shows unavailable over the guest pointer, with no lookup and no native read.
    const view = await storefrontFixture()
    const session = held()
    assert.deepEqual(await view.fetching(() => view.ownership.savedCartView(view.token, session, buyer)), { kind:'unavailable' })
    assert.equal(view.requests.length + view.reads.length, 0)
  })
})

test('retry makes exactly one lookup, only from an unconfirmed state, and saves its answer', async () => {
  await environment(settings, async () => {
    const answers = [[found, { cartId:'cart_1', retrieved:true, cartLookup:undefined }],
      [{ state:'none' }, { cartId:undefined, retrieved:undefined, cartLookup:'none' }],
      [{ state:'unavailable' }, { cartId:undefined, retrieved:undefined, cartLookup:'unavailable' }],
      [{ state:'revoked' }, { cartId:undefined, retrieved:undefined, cartLookup:undefined }]]
    for (const [answer, expected] of answers) {
      const { ownership, store, token, requests, reads, fetching, saved } = await storefrontFixture({ replies:{ cart:() => json(200, answer) } })
      await store.saveSession(token, { phase:'open', account:account({ cartLookup:'unavailable' }) })
      await fetching(() => ownership.retrySavedCart(token, buyer))
      const after = saved()
      assert.deepEqual({ cartId:after.cartId, retrieved:after.account.retrieved, cartLookup:after.account.cartLookup }, expected, answer.state)
      assert.equal(requests.length, 1, answer.state)
      assert.equal(reads.length, 0, 'the retry itself reads no cart: the account page checks it')
      assert.equal(await ownership.buyerRevoked(buyer.sid), answer.state === 'revoked', answer.state)
      assert.equal(await ownership.buyerRevoked('sid-2'), false)
      assert.equal(Boolean((await store.readSession()).detached), answer.state === 'revoked', answer.state + ': the retry 303 lands signed out')
    }
    const ignored = [
      { phase:'open', account:account() }, { phase:'open', account:account({ cartLookup:'none' }) },
      { phase:'open', cartId:'cart_1', account:account({ retrieved:true }) },
      { phase:'open', supplierBuyerId:'cus_s', account:account({ cartLookup:'unavailable' }) },
      { phase:'completing', account:account({ cartLookup:'unavailable' }) },
      { phase:'open', account:account({ cartLookup:'unavailable', subject:subject('synthetic|b') }) },
      { phase:'open', account:account({ cartLookup:'unavailable', customerId:undefined }) },
      { phase:'open', account:account({ cartLookup:'unavailable', signIn:subject('sid-2') }) },
      { phase:'open' },
    ]
    for (const session of ignored) {
      const { ownership, store, token, requests, fetching, saved } = await storefrontFixture({ replies:{ cart:() => json(200, found) } })
      await store.saveSession(token, session)
      await fetching(() => ownership.retrySavedCart(token, buyer))
      assert.equal(requests.length, 0, JSON.stringify(session))
      assert.deepEqual(saved(), JSON.parse(JSON.stringify(session)))
    }
    const { ownership, store, token, requests, values, fetching } = await storefrontFixture({ replies:{ cart:() => json(200, found) } })
    await store.saveSession(token, { phase:'open', account:account({ cartLookup:'unavailable' }) })
    values.set(store.revokedBuyerKey(subject(buyer.sid)), '1')
    await fetching(() => ownership.retrySavedCart(token, buyer))
    assert.equal(requests.length, 0, 'a signed-out sign-in')
  })
})

// A NextRequest and NextResponse stand-in, enough for buyerSignedIn.
const signInRequest = token => ({ cookies:{ get:key => key === 'merqloom_session' && token ? { value:token } : undefined } })
const signInResponse = () => { const set = []; return { set, cookies:{ set:(...args) => set.push(args) } } }

test('signing in where the browser holds no cart looks once for the saved cart', async () => {
  const outcomes = [[() => json(200, found), { cartId:'cart_1', retrieved:true, cartLookup:undefined }],
    [() => json(200, { state:'none' }), { cartId:undefined, retrieved:undefined, cartLookup:'none' }],
    [() => json(200, { state:'unavailable' }), { cartId:undefined, retrieved:undefined, cartLookup:'unavailable' }],
    [() => { throw new Error('timeout') }, { cartId:undefined, retrieved:undefined, cartLookup:'unavailable' }]]
  await environment(settings, async () => {
    for (const [reply, expected] of outcomes) {
      const { ownership, store, requests, reads, fetching, values } = await storefrontFixture({
        replies:{ session:() => json(200, { customerId:'cus_a' }), cart:reply } })
      const res = signInResponse()
      // SETTINGS: a found saved cart is answered 'retrieved' (the callback shows it on the saved-cart page); the link stays 'linked'.
      assert.equal(await fetching(() => ownership.buyerSignedIn(signInRequest(undefined), res, buyer)), expected.retrieved ? 'retrieved' : 'linked')
      assert.deepEqual(requests.map(({ route }) => route), ['session', 'cart'])
      assert.equal(reads.length, 0, 'sign-in reads no cart: the account page checks it')
      const token = res.set[0][1]
      const after = JSON.parse(values.get(store.sessionKey(token)))
      assert.deepEqual({ cartId:after.cartId, retrieved:after.account.retrieved, cartLookup:after.account.cartLookup }, expected)
      assert.equal(after.account.customerId, 'cus_a')
    }
    // The backend's revoked ends this sign-in: nothing is saved or published, and every page then shows it signed out.
    const { ownership, requests, values, fetching } = await storefrontFixture({
      replies:{ session:() => json(200, { customerId:'cus_a' }), cart:() => json(200, { state:'revoked' }) } })
    const res = signInResponse()
    assert.equal(await fetching(() => ownership.buyerSignedIn(signInRequest(undefined), res, buyer)), undefined)
    assert.deepEqual(requests.map(({ route }) => route), ['session', 'cart'])
    assert.deepEqual(res.set, [])
    assert.equal(await ownership.buyerRevoked(buyer.sid), true)
    assert.equal(await ownership.buyerRevoked('sid-2'), false)
    assert.ok(![...values.keys()].some(key => key.includes(':session:')), 'no session saved')
  })
})

// The native shape of a real empty guest cart (Q's probe on the disposable stack): items [], completed_at null, no customer key.
const emptyGuest = (changes = {}) => {
  const cart = nativeCart({ id:'cart_g', items:[], ...changes })
  if (!('customer' in changes)) delete cart.customer
  return cart
}

test('signing in over an empty guest cart asks the signed lookup to confirm it, and only a marked found replaces it', async () => {
  const marked = { guest:'empty' }
  const outcomes = {
    'found, confirmed':[{ ...found, ...marked }, { cartId:'cart_1', retrieved:true, cartLookup:undefined }],
    'none, confirmed':[{ state:'none', ...marked }, { cartId:'cart_g', retrieved:undefined, cartLookup:undefined }],
    'found, unmarked':[found, { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
    'none, unmarked':[{ state:'none' }, { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
    'found, another marker':[{ ...found, guest:'other' }, { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
    'unavailable':[{ state:'unavailable' }, { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
    'unavailable, marked':[{ state:'unavailable', ...marked }, { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
    'found, the guest cart itself':[{ ...found, cart:'cart_g', ...marked }, { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
    'timeout':[null, { cartId:'cart_g', retrieved:undefined, cartLookup:'unavailable' }],
  }
  await environment(settings, async () => {
    for (const customer of ['absent', null]) {
      for (const [name, [answer, expected]] of Object.entries(outcomes)) {
        const label = `${name} (customer ${customer})`
        const { ownership, store, token, requests, reads, fetching, values } = await storefrontFixture({
          replies:{ session:() => json(200, { customerId:'cus_a' }), cart:() => { if (!answer) throw new Error('timeout'); return json(200, answer) } },
          carts:() => emptyGuest(customer === null ? { customer:null } : {}) })
        await store.saveSession(token, { phase:'open', cartId:'cart_g' })
        const res = signInResponse()
        assert.equal(await fetching(() => ownership.buyerSignedIn(signInRequest(token), res, buyer)), expected.retrieved ? 'retrieved' : 'linked', label)
        assert.deepEqual(requests.map(({ route }) => route), ['session', 'cart'], label)
        assert.equal(requests[1].claims.guestCart, 'cart_g', label + ': the claim names the locked session cart')
        assert.ok(!reads.includes('cart_1'), label + ': the saved cart is never read at sign-in')
        const after = JSON.parse(values.get(store.sessionKey(res.set[0][1])))
        assert.deepEqual({ cartId:after.cartId, retrieved:after.account.retrieved, cartLookup:after.account.cartLookup }, expected, label)
      }
    }
    // Without a guest pointer the claim is absent, and a guest marker makes the answer unavailable.
    const plain = await storefrontFixture({ replies:{ session:() => json(200, { customerId:'cus_a' }), cart:() => json(200, { ...found, guest:'empty' }) } })
    const res = signInResponse()
    await plain.fetching(() => plain.ownership.buyerSignedIn(signInRequest(undefined), res, buyer))
    assert.equal('guestCart' in plain.requests[1].claims, false)
    const after = JSON.parse(plain.values.get(plain.store.sessionKey(res.set[0][1])))
    assert.deepEqual([after.cartId, after.account.cartLookup], [undefined, 'unavailable'])
  })
})

test('signing in where the browser holds its own cart, or outside the proof, makes no saved-cart lookup', async () => {
  await environment(settings, async () => {
    const kept = {
      'a cart with lines (transfer conflict)':[nativeCart({ id:'cart_g', customer:null }), { phase:'open', cartId:'cart_g' }, 'conflict'],
      'an empty cart of another customer':[nativeCart({ id:'cart_g', items:[], customer:{ id:'cus_b' } }), { phase:'open', cartId:'cart_g' }, 'linked'],
      'an empty completed cart':[nativeCart({ id:'cart_g', items:[], customer:null, completed_at:'2026-12-28T00:00:00Z' }), { phase:'open', cartId:'cart_g' }, 'linked'],
      'an empty cart under review':[nativeCart({ id:'cart_g', items:[], customer:null }), { phase:'ready', cartId:'cart_g' }, 'linked'],
      'an unreadable cart':[null, { phase:'open', cartId:'cart_g' }, 'denied'],
      'a supplier cart':[nativeCart({ id:'cart_g', items:[], customer:null }), { phase:'open', cartId:'cart_g', supplierBuyerId:'cus_s' }, 'linked'],
      'a pending transfer of an empty cart':[nativeCart({ id:'cart_g', items:[], customer:null }), { phase:'open', cartId:'cart_g',
        account:account({ transfer:{ cartId:'cart_g', intent:'i'.repeat(64), reference:'r'.repeat(64) } }) }, 'linked'],
      'an adopted cart, now empty':[nativeCart({ id:'cart_g', items:[], customer:null }), { phase:'open', cartId:'cart_g',
        account:account({ adopted:true }) }, 'linked'],
    }
    for (const [name, [native, session, state]] of Object.entries(kept)) {
      const { ownership, store, token, requests, fetching } = await storefrontFixture({
        replies:{ session:() => json(200, { customerId:'cus_a' }), cart:() => json(200, found),
          transfer:() => json(409, { code:'BUYER_CART_CONFLICT' }) },
        carts:() => { if (!native) throw new Error('404'); return native } })
      await store.saveSession(token, session)
      const answer = await fetching(() => ownership.buyerSignedIn(signInRequest(token), signInResponse(), buyer))
      if (state) assert.equal(answer, state, name)
      assert.deepEqual(cartCalls(requests), [], name)
    }
    // Emptiness is shown, never assumed: a missing or malformed line list, an omitted completion, owner evidence, or a cart
    // other than the pointer's starts neither the transfer nor discovery, and the pointer stays.
    const unclear = {
      'items omitted':{ items:undefined }, 'items null':{ items:null }, 'items an object':{ items:{} }, 'items a string':{ items:'x' },
      'items a number':{ items:0 }, 'completion omitted':{ completed_at:undefined }, 'another cart answered':{ id:'cart_x' },
      'an owner id':{ customer_id:'cus_b' }, 'an owner relation':{ customer:{ id:'cus_b' } },
    }
    for (const [name, change] of Object.entries(unclear)) {
      const { ownership, store, token, requests, values, fetching } = await storefrontFixture({
        replies:{ session:() => json(200, { customerId:'cus_a' }), cart:() => json(200, found), transfer:() => json(200, { state:'adopted' }) },
        carts:() => nativeCart({ id:'cart_g', items:[], customer:null, ...change }) })
      await store.saveSession(token, { phase:'open', cartId:'cart_g' })
      const res = signInResponse()
      assert.equal(await fetching(() => ownership.buyerSignedIn(signInRequest(token), res, buyer)), 'linked', name)
      assert.deepEqual(requests.map(({ route }) => route), ['session'], name)
      assert.equal(JSON.parse(values.get(store.sessionKey(res.set[0][1]))).cartId, 'cart_g', name + ': the pointer stays')
    }
    // Someone's order in progress stays in its own session, untouched. The buyer gets a new session, which may look.
    const { ownership, store, token, saved, fetching } = await storefrontFixture({
      replies:{ session:() => json(200, { customerId:'cus_a' }), cart:() => json(200, found) } })
    await store.saveSession(token, { phase:'completing', cartId:'cart_g' })
    await fetching(() => ownership.buyerSignedIn(signInRequest(token), signInResponse(), buyer))
    assert.deepEqual(saved(), { phase:'completing', cartId:'cart_g' })
    const denied = await storefrontFixture({ replies:{ session:() => json(404, {}), cart:() => json(200, found) } })
    assert.equal(await denied.fetching(() => denied.ownership.buyerSignedIn(signInRequest(undefined), signInResponse(), buyer)), 'denied')
    assert.deepEqual(cartCalls(denied.requests), [], 'no bound customer, no lookup')
    // A fresh sign-in after the binding was revoked: the binding route's generic 404 (or a transport failure) denies the
    // sign-in through the existing path. No cart lookup runs, and revocation is never inferred from it.
    for (const reply of [() => json(404, { code:'BUYER_BINDING_UNAVAILABLE' }), () => json(503, {}), () => { throw new Error('reset') }]) {
      const fresh = await storefrontFixture({ replies:{ session:reply, cart:() => json(200, { state:'revoked' }) } })
      const res = signInResponse()
      assert.equal(await fresh.fetching(() => fresh.ownership.buyerSignedIn(signInRequest(undefined), res, buyer)), 'denied')
      assert.deepEqual(fresh.requests.map(({ route }) => route), ['session'])
      assert.equal(await fresh.ownership.buyerRevoked(buyer.sid), false)
      const after = JSON.parse(fresh.values.get(fresh.store.sessionKey(res.set[0][1])))
      assert.deepEqual([after.cartId, after.account.state, after.account.retrieved, after.account.cartLookup], [undefined, 'denied', undefined, undefined])
    }
  })
  await environment(off, async () => {
    const { ownership, requests, fetching } = await storefrontFixture()
    assert.equal(await fetching(() => ownership.buyerSignedIn(signInRequest(undefined), signInResponse(), buyer)), undefined)
    assert.equal(requests.length, 0)
  })
})

test('the guest cart reader refuses a retrieved pointer before any native read', async () => {
  class StoreFailure extends Error { constructor(status) { super('Store request failed'); this.status = status } }
  const reads = []
  const { getSessionCart } = load(storeFile('buyer-session.ts'), {
    'node:crypto':crypto, 'next/headers':{ cookies:async () => ({ get:() => undefined }) },
    './cart-native':{ getCart:async id => { reads.push(id); return nativeCart() }, native:async () => ({}), StoreFailure },
    './session':{ sessionRedis:() => ({}) }, './supplier-config':{ supplierProofKey:() => undefined },
  })
  for (const account of [{ retrieved:true }, { retrieved:true, customerId:'cus_b' }, { adopted:true }]) {
    await assert.rejects(getSessionCart({ phase:'open', cartId:'cart_1', account }), error => error.status === 403)
  }
  assert.deepEqual(reads, [])
})

test('a kept unconfirmed guest pointer is read only while it shows no owner, and genuine guest use is unchanged', async () => {
  class StoreFailure extends Error { constructor(status) { super('Store request failed'); this.status = status } }
  let native
  const reader = load(storeFile('buyer-session.ts'), {
    'node:crypto':crypto, 'next/headers':{ cookies:async () => ({ get:() => undefined }) },
    './cart-native':{ getCart:async () => native, native:async () => ({}), StoreFailure },
    './session':{ sessionRedis:() => ({}) }, './supplier-config':{ supplierProofKey:() => undefined },
  })
  const unconfirmed = { phase:'open', cartId:'cart_g', account:{ customerId:'cus_a', cartLookup:'unavailable' } }
  const refused = { 'another owner':emptyGuest({ customer:{ id:'cus_b' } }), 'an owner id':emptyGuest({ customer_id:'cus_b' }),
    'a malformed owner':emptyGuest({ customer:{} }), "this account's":emptyGuest({ customer:{ id:'cus_a' } }),
    // Astra's candidate 6 probes: another id, no line list, no explicit open state, completed.
    'another cart answered':emptyGuest({ id:'cart_other' }), 'items malformed':emptyGuest({ items:undefined }),
    'open state absent':emptyGuest({ completed_at:undefined }), 'completed':emptyGuest({ completed_at:'2026-12-28T00:00:00Z' }),
    'with lines and an owner':emptyGuest({ customer:{ id:'cus_b' }, items:[{ id:'li_g' }] }) }
  for (const [name, cart] of Object.entries(refused)) {
    native = cart
    await assert.rejects(reader.getSessionCart(unconfirmed), error => error.status === 403, name)
  }
  // Genuine guest use: ownerless, empty or with lines, is readable (and so usable by the cart action).
  for (const cart of [emptyGuest(), emptyGuest({ customer:null }), emptyGuest({ items:[{ id:'li_g' }] })]) {
    native = cart
    assert.equal((await reader.getSessionCart(unconfirmed)).id, 'cart_g')
  }
  // The reader and retry agree: exactly the carts retry classifies 'lines' or 'empty' are readable.
  const { ownership:{ pointerEvidence } } = await storefrontFixture()
  for (const cart of [...Object.values(refused), emptyGuest(), emptyGuest({ customer:null }), emptyGuest({ items:[{ id:'li_g' }] })]) {
    assert.equal(reader.unconfirmedGuestCart(cart, 'cart_g'), ['lines', 'empty'].includes(pointerEvidence(cart, 'cart_g')))
  }
  assert.equal(reader.unconfirmedPointer(unconfirmed), true)
  assert.equal(reader.unconfirmedPointer({ ...unconfirmed, cartId:undefined }), false)
  assert.equal(reader.unconfirmedPointer({ ...unconfirmed, supplierBuyerId:'cus_s' }), false)
  // Characterization, unchanged by F4: an ordinary linked pointer (no lookup state) keeps the existing guards only, because
  // Medusa links a guest customer to a guest cart once checkout sets its email (core-flows updateCartWorkflow).
  native = emptyGuest({ customer:{ id:'cus_guest' } })
  assert.equal((await reader.getSessionCart({ phase:'open', cartId:'cart_g', account:{ customerId:'cus_a' } })).id, 'cart_g')
  assert.equal((await reader.getSessionCart({ phase:'open', cartId:'cart_g' })).id, 'cart_g', 'default guest path unchanged')
})

test('the cart action shows or changes an unconfirmed pointer only as that open guest cart, and keeps the marker until success', async () => {
  class StoreFailure extends Error { constructor(status) { super('Store request failed'); this.status = status } }
  const line = { id:'li_g', variant_id:'variant_1', product_handle:'desk-tray', quantity:1 }
  const run = async (native, fields, { supplier = false } = {}) => {
    const calls = [], session = { phase:'open', cartId:'cart_g', account:{ subject:'auth0|a', customerId:'cus_a', signIn:'h', cartLookup:'unavailable' } }
    const reader = load(storeFile('buyer-session.ts'), {
      'node:crypto':crypto, 'next/headers':{ cookies:async () => ({ get:() => undefined }) },
      './cart-native':{ getCart:async () => structuredClone(native), native:async () => ({}), StoreFailure },
      './session':{ sessionRedis:() => ({}) }, './supplier-config':{ supplierProofKey:() => undefined },
    })
    const action = load(storeFile('cart/action/route.ts'), {
      '../../body-limit':{ readCappedForm:async request => request.form },
      '../../form-security':{ sameOrigin:() => true, privateResponse:status => status, redirectForm:(_, to) => to },
      '../../catalog':{ isSupplierProofProduct:() => supplier,
        getProduct:async handle => ({ handle, metadata:{ source:'direct' }, variants:[{ id:'variant_1', manage_inventory:true, inventory_quantity:9, calculated_price:{} }] }) },
      '../../buyer-session':{ ...reader, buyerForCart:async () => undefined, readBuyer:async () => null },
      // B2: the price this line was added at (store/cart/price-change.ts); not under test here.
      '../price-change':{ addedPrice:() => undefined },
      '../../cart-native':{ StoreFailure, createCart:async () => { calls.push('create'); return emptyGuest({ id:'cart_new' }) },
        native:async (path, _body, method) => { calls.push(`${method} ${path}`) } },
      '../../session':{ readSession:async () => ({ session, token:'t' }), browserSessionActive:async () => true, clearSession:async () => {},
        createSession:async () => ({}), saveSession:async (_, value) => { calls.push(['saved', structuredClone(value)]) },
        withSessionLock:async (_, work) => ({ busy:false, value:await work() }) },
    })
    const to = await action.POST({ form:new Map(Object.entries(fields)) })
    return { to, calls }
  }
  const add = { action:'add', handle:'desk-tray', variant_id:'variant_1', quantity:'1' }, update = { action:'update', line_id:'li_g', quantity:'2' }
  const refused = { 'another cart answered':emptyGuest({ id:'cart_other', items:[line] }), 'items malformed':emptyGuest({ items:undefined }),
    'open state absent':emptyGuest({ completed_at:undefined, items:[line] }), 'completed':emptyGuest({ completed_at:'2026-12-28T00:00:00Z', items:[line] }),
    'another owner':emptyGuest({ customer:{ id:'cus_b' }, items:[line] }), 'an owner id':emptyGuest({ customer_id:'cus_b', items:[line] }),
    'a malformed owner':emptyGuest({ customer:{}, items:[line] }) }
  for (const [name, native] of Object.entries(refused)) {
    // Stale Add, stale Update, and an Add that would switch to a supplier cart: refused before any write or save.
    for (const [form, options] of [[add], [update], [add, { supplier:true }]]) {
      assert.deepEqual(await run(native, form, options), { to:'/store/cart?error=account', calls:[] }, `${name} ${form.action}`)
    }
  }
  // Genuine guest use is unchanged, and the marker goes only with the successful save.
  for (const native of [emptyGuest(), emptyGuest({ customer:null, items:[line] })]) {
    const { to, calls } = await run(native, add)
    assert.equal(to, '/store/cart?notice=updated')
    assert.deepEqual(calls[0], 'POST carts/cart_g/line-items')
    assert.equal(calls[1][0], 'saved')
    assert.equal(calls[1][1].cartId, 'cart_g')
    assert.equal('cartLookup' in calls[1][1].account, false)
  }
  const updated = await run(emptyGuest({ items:[line] }), update)
  assert.equal(updated.to, '/store/cart?notice=updated')
  assert.deepEqual(updated.calls[0], 'POST carts/cart_g/line-items/li_g')
  assert.equal('cartLookup' in updated.calls[1][1].account, false)
  // A refused change (too many) writes and saves nothing, so the marker stays.
  assert.deepEqual(await run(emptyGuest({ items:[line] }), { ...add, quantity:'9' }), { to:'/store/cart?error=unavailable', calls:[] })
})

test('the cart and checkout actions refuse a retrieved pointer like an adopted one, and a cart change clears a lookup result', () => {
  // Structural: both handlers need a full request harness; Q's browser journey exercises them end to end.
  const cartAction = readFileSync(storeFile('cart/action/route.ts'), 'utf8')
  const checkoutAction = readFileSync(storeFile('checkout/action/route.ts'), 'utf8')
  assert.ok(cartAction.includes("if ((session.account?.adopted || session.account?.retrieved) && session.cartId) return '/store/cart?error=account'"))
  assert.ok(checkoutAction.includes("if (session.account?.adopted || session.account?.retrieved || (session.cartId && session.account?.cartLookup && !session.supplierBuyerId)) {"))
  // Checkout inlines the same test as unconfirmedPointer (buyer-session.ts), so the existing stubs stay valid.
  const inline = 'session.cartId && session.account?.cartLookup && !session.supplierBuyerId'
  assert.ok(readFileSync(storeFile('buyer-session.ts'), 'utf8').includes(`Boolean(${inline})`))
  assert.ok(checkoutAction.indexOf(inline) > -1 && checkoutAction.indexOf(inline) < checkoutAction.indexOf('prepareCart('))
  // The cart action no longer clears the marker up front or rebuilds the session; it clears it only with a successful save.
  assert.equal(cartAction.includes('const unconfirmed'), false)
  const saves = [...cartAction.matchAll(/saveSession\(token, session\)/g)].length
  assert.equal([...cartAction.matchAll(/if \(session\.account\?\.cartLookup\) delete session\.account\.cartLookup\n\s+await saveSession\(token, session\)/g)].length, saves)
  // The guard comes before the first native cart write in each handler.
  assert.ok(cartAction.indexOf('session.account?.retrieved') < cartAction.indexOf('line-items'))
  assert.ok(checkoutAction.indexOf('session.account?.retrieved') < checkoutAction.indexOf('prepareCart('))
})

// ---------------------------------------------------------------- the retry route

function retryRoute({ sdk = { user:{ sub:buyer.sub, email:buyer.email }, internal:{ sid:buyer.sid, createdAt:buyer.createdAt } },
  session = { phase:'open', account:account({ cartLookup:'unavailable' }) }, retry = async () => {} } = {}) {
  const next = storefront('next/server')
  const calls = []
  const security = load(storeFile('form-security.ts'), { 'next/server':next })
  const limit = load(storeFile('body-limit.ts'), {})
  const route = load(storeFile('account/cart-lookup/route.ts'), {
    'next/server':next, '../../form-security':security, '../../body-limit':limit,
    '../../session':{ readSession:async () => ({ token:'a'.repeat(64), session }) },
    '../auth0':{ appOrigin:() => new URL('https://shop.example.test/'), buyerAuth:() => ({ getSession:async () => sdk }) },
    '../ownership':{ buyerSubject:subject, retrySavedCart:async (...args) => { calls.push(args); return retry() } },
  })
  const send = (method = 'POST', headers = {}, body) => route[method](new next.NextRequest('https://shop.example.test/store/account/cart-lookup', {
    method, body:method === 'POST' ? body ?? '' : undefined,
    headers:{ host:'shop.example.test', origin:'https://shop.example.test', 'content-type':'application/x-www-form-urlencoded', ...headers } }))
  return { route, send, calls }
}

test('the retry route answers only a same-origin POST, once, and always returns to the account page', async () => {
  const ok = retryRoute()
  const answer = await ok.send()
  assert.equal(answer.status, 303)
  assert.equal(answer.headers.get('location'), 'https://shop.example.test/store/account/saved-cart')
  assert.equal(answer.headers.get('cache-control'), 'private, no-store')
  assert.equal(ok.calls.length, 1)
  assert.deepEqual(ok.calls[0][1], { sub:buyer.sub, email:buyer.email, sid:buyer.sid, createdAt:buyer.createdAt })
  const sameOrigin = retryRoute()
  assert.equal((await sameOrigin.send('POST', { 'sec-fetch-site':'same-origin' })).status, 303)
  assert.equal(sameOrigin.calls.length, 1)

  for (const method of ['GET', 'PUT', 'PATCH', 'DELETE']) {
    const { send, calls, route } = retryRoute()
    assert.equal(typeof route[method], 'function', method)
    const refused = await send(method)
    assert.deepEqual([refused.status, refused.headers.get('allow'), refused.headers.get('cache-control')], [405, 'POST', 'private, no-store'])
    assert.equal(calls.length, 0, method)
  }
  for (const headers of [{ origin:'https://elsewhere.example.test' }, { origin:'' },
    { origin:'https://other.example.test', host:'other.example.test' }, { 'sec-fetch-site':'cross-site' },
    { 'sec-fetch-site':'same-site' }, { 'sec-fetch-site':'none' }]) {
    const { send, calls } = retryRoute()
    const refused = await send('POST', headers)
    assert.deepEqual([refused.status, refused.headers.get('cache-control')], [403, 'private, no-store'], JSON.stringify(headers))
    assert.equal(calls.length, 0)
  }
  const oversized = retryRoute()
  assert.equal((await oversized.send('POST', {}, 'pad=' + 'x'.repeat(32 * 1024))).status, 413)
  assert.equal(oversized.calls.length, 0)

  const cases = { 'no sign-in':{ sdk:null }, 'another subject':{ sdk:{ user:{ sub:'synthetic|b' }, internal:{ sid:'s', createdAt:1 } } },
    'no account link':{ session:{ phase:'open' } }, 'a failing retry':{ retry:async () => { throw new Error('down') } } }
  for (const [name, options] of Object.entries(cases)) {
    const { send, calls } = retryRoute(options)
    const answer = await send()
    assert.deepEqual([answer.status, answer.headers.get('location')], [303, 'https://shop.example.test/store/account/saved-cart'], name)
    assert.equal(calls.length, name === 'a failing retry' ? 1 : 0, name)
  }
})

// ---------------------------------------------------------------- F4-R1: a pointer another registered account owns

const customers = rows => [...rows, { id:'cus_b', has_account:true, deleted_at:null }, { id:'cus_guest', has_account:false, deleted_at:null },
  { id:'cus_odd', has_account:null, deleted_at:null }, { id:'cus_gone', has_account:true, deleted_at:new Date('2026-12-28T01:00:00Z') }]

test('F4-R1: an owner is read from the cart row itself and is foreign only for a live registered other account', async () => {
  const { cartOwner } = service()
  const fake = database({ customer:customers })
  const expected = { null:'guest', cus_guest:'guest', cus_b:'foreign', cus_a:'unknown', cus_odd:'unknown', cus_gone:'unknown',
    cus_missing:'unknown', undefined:'unknown', '':'unknown' }
  for (const [given, owner] of Object.entries(expected)) {
    const value = given === 'null' ? null : given === 'undefined' ? undefined : given
    assert.equal(await cartOwner(fake.db, value, 'cus_a'), owner, given)
  }
  assert.deepEqual(fake.writes, [])
})

test('F4-R1: a kept pointer is classified after revocation, scope and lifecycle, read only, and never as a saved cart', async () => {
  const done = new Date('2026-12-28T01:00:00Z')
  const pointer = changes => ({ id:'cart_p', customer_id:'cus_b', sales_channel_id:'sc_1', region_id:'reg_1', currency_code:'php',
    completed_at:null, deleted_at:null, ...changes })
  const withPointer = (changes = {}, extra = {}) => ({ customer:customers, cart:rows => [...rows, pointer(changes)], ...extra })
  const intentFor = changes => rows => [...rows, { store_id:'store_1', binding_id:'bby_2', cart_id:'cart_p', completed_at:null,
    unresolved_at:null, deleted_at:null, ...changes }]
  const cases = {
    'registered other account':[withPointer(), { state:'pointer', owner:'foreign' }],
    'no owner':[withPointer({ customer_id:null }), { state:'pointer', owner:'guest' }],
    'an ordinary checkout guest':[withPointer({ customer_id:'cus_guest' }), { state:'pointer', owner:'guest' }],
    "this buyer's own, without adoption evidence":[withPointer({ customer_id:'cus_a' }), unavailable('ineligible')],
    'an owner row that is gone':[withPointer({ customer_id:'cus_gone' }), unavailable('ineligible')],
    'an owner row that is missing':[withPointer({ customer_id:'cus_missing' }), unavailable('ineligible')],
    'an owner whose account flag is unclear':[withPointer({ customer_id:'cus_odd' }), unavailable('ineligible')],
    // Lifecycle and scope come first: each is unavailable even though a foreign owner is present.
    'completed, foreign owner':[withPointer({ completed_at:done }), unavailable('ineligible')],
    'another channel, foreign owner':[withPointer({ sales_channel_id:'sc_2' }), unavailable('ineligible')],
    'deleted, foreign owner':[withPointer({ deleted_at:done }), unavailable('ineligible')],
    'missing':[{ customer:customers }, unavailable('ineligible')],
    'transfer evidence, foreign owner':[withPointer({}, { guest_transfer_intent:intentFor({}) }), unavailable('ineligible')],
    'deleted transfer evidence, foreign owner':[withPointer({}, { guest_transfer_intent:intentFor({ deleted_at:done }) }), unavailable('ineligible')],
    'two rows':[withPointer({}, { cart:rows => [...rows, pointer(), pointer()] }), unavailable('ineligible')],
    'revoked binding wins':[withPointer({}, { buyer_binding:[] }), { state:'revoked' }],
    'ambiguous binding wins':[withPointer({}, { buyer_binding:rows => [...rows, { ...rows[0], id:'bby_9' }] }), unavailable('ambiguous')],
  }
  for (const [name, [changes, expected]] of Object.entries(cases)) {
    const fake = database(changes)
    assert.deepEqual(await find(fake, identity({ pointer:'cart_p' })), expected, name)
    assert.deepEqual(fake.writes.map(([table]) => table), ['buyer_binding_nonce'], name + ': only the nonce is written')
    assert.ok(fake.via.filter(([, table]) => ['cart', 'customer', 'guest_transfer_intent'].includes(table)).every(([kind]) => kind === 'snapshot'), name)
    assert.ok(!fake.reads.includes('cart_line_item'), name + ': no saved-cart or guest-emptiness read')
  }
  assert.deepEqual(await find(database(withPointer()), identity({ pointer:'cart_p', guestCart:'cart_g' })), unavailable('ineligible'))
})

test('F4-R1: the cart route takes a pointer claim alone, passes its classification and logs no id', async () => {
  const { run, calls } = cartRoute(async () => ({ state:'pointer', owner:'foreign' }))
  const res = await run(sign(claims({ pointer:'cart_p' })))
  assert.deepEqual([res.statusCode, res.body], [200, { state:'pointer', owner:'foreign' }])
  assert.equal(calls[0].pointer, 'cart_p')
  assert.deepEqual(res.lines, ['[merqloom] buyer cart lookup: pointer foreign'])
  for (const changes of [{ pointer:'cart_p', guestCart:'cart_g' }, { pointer:'cart p' }, { pointer:'order_1' }]) {
    const route = cartRoute(async () => ({ state:'pointer', owner:'guest' }))
    refused(await route.run(sign(claims(changes))))
    assert.deepEqual(route.calls, [], JSON.stringify(changes))
  }
})

test('F4-R1: the transfer route answers a confirmed foreign owner to the storefront alone, and the claim writes nothing for it', async () => {
  const transfer = state => load(backendFile('api/internal/buyer/transfer/route.ts'), { 'node:crypto':crypto, '@medusajs/framework/zod':zod(),
    '../../../../modules/buyer-ownership/service':{ transferProofEnabled:() => true,
      adoptGuestCartWorkflow:() => ({ run:async () => ({ result:{ state } }) }) } }).POST
  const header = sign(claims({ purpose:'transfer', cart:'cart_p', region:'reg_1', currency:'php', intent:'a'.repeat(64) }))
  const answers = { foreign:[409, { code:'BUYER_CART_FOREIGN' }], conflict:[409, { code:'BUYER_CART_CONFLICT' }],
    unavailable:[404, { code:'BUYER_TRANSFER_UNAVAILABLE' }], adopted:[200, { state:'adopted' }] }
  for (const [state, [status, body]] of Object.entries(answers)) {
    const res = response()
    await environment(proof, () => transfer(state)({ body:{}, scope:{}, get:key => key === 'authorization' ? header : undefined }, res))
    assert.deepEqual([res.statusCode, res.body, res.headers['cache-control']], [status, body, 'private, no-store'], state)
  }
  // Structural (the claim step runs inside a Medusa workflow; its live path is in c1-ownership and Q's run): the foreign answer
  // comes only after the existing-intent refusals, from cartOwner, before any conflict check or intent write, and the
  // confirmation step passes it on without reading or writing intents.
  const source = readFileSync(backendFile('modules/buyer-ownership/service.ts'), 'utf8')
  const claim = source.slice(source.indexOf("const claimGuestTransfer"), source.indexOf("const recordTransferRefresh"))
  const at = text => { const index = claim.indexOf(text); assert.ok(index > -1, text); return index }
  const foreignAt = at("if (await cartOwner(trx, cart.customer_id, customerId) === 'foreign') return { action: 'foreign', customerId }")
  assert.ok(at('if (existing && foreignOwner) return deny(') < foreignAt)
  assert.ok(foreignAt < at("return { action: 'conflict', customerId }") && foreignAt < at("trx('guest_transfer_intent').insert"))
  const confirm = source.slice(source.indexOf('const confirmGuestTransfer'), source.indexOf('export const adoptGuestCartWorkflow'))
  assert.ok(confirm.indexOf("if (claim.action === 'foreign')") < confirm.indexOf("live(db, 'guest_transfer_intent')"))
  const workflow = source.slice(source.indexOf('export const adoptGuestCartWorkflow'))
  assert.equal(workflow.includes("'foreign'"), false, 'no native transfer, refresh or evidence step runs for it')
})

test('F4-R1: signing in over a foreign-owned pointer lets it go locally, looks nothing up, and keeps the sign-in', async () => {
  await environment(settings, async () => {
    const foreignCart = nativeCart({ id:'cart_g', customer:{ id:'cus_b' }, items:[{ id:'li_b' }] })
    const { ownership, store, token, requests, fetching, values } = await storefrontFixture({
      replies:{ session:() => json(200, { customerId:'cus_a' }), cart:() => json(200, found),
        transfer:() => json(409, { code:'BUYER_CART_FOREIGN' }) }, carts:() => foreignCart })
    await store.saveSession(token, { phase:'open', cartId:'cart_g' })
    const res = signInResponse()
    assert.equal(await fetching(() => ownership.buyerSignedIn(signInRequest(token), res, buyer)), 'linked')
    assert.deepEqual(requests.map(({ route }) => route), ['session', 'transfer'], 'no saved-cart lookup in this sign-in')
    const after = JSON.parse(values.get(store.sessionKey(res.set[0][1])))
    assert.deepEqual({ cartId:after.cartId, cartLookup:after.account.cartLookup, state:after.account.state, transfer:after.account.transfer },
      { cartId:undefined, cartLookup:'unavailable', state:'linked', transfer:undefined })
    assert.equal(await ownership.buyerRevoked(buyer.sid), false, 'still signed in')
    assert.equal(JSON.stringify(after).includes('cus_b'), false, 'no owner detail kept')
  })
})

test('F4-R1: a refused sign-in keeps an owner-bearing or unreadable pointer fenced, and leaves an ownerless guest cart alone', async () => {
  await environment(settings, async () => {
    const cases = {
      'another owner':[nativeCart({ id:'cart_g', customer:{ id:'cus_b' } }), 'unavailable'],
      'an owner id only':[nativeCart({ id:'cart_g', customer:undefined, customer_id:'cus_b' }), 'unavailable'],
      'unreadable':[null, 'unavailable'],
      'ownerless with lines':[nativeCart({ id:'cart_g', customer:null }), undefined],
    }
    for (const [name, [native, cartLookup]] of Object.entries(cases)) {
      const { ownership, store, token, requests, fetching, values } = await storefrontFixture({
        replies:{ session:() => json(200, { customerId:'cus_a' }), cart:() => json(200, found),
          transfer:() => json(404, { code:'BUYER_TRANSFER_UNAVAILABLE' }) },
        carts:() => { if (!native) throw new Error('404'); return native } })
      await store.saveSession(token, { phase:'open', cartId:'cart_g' })
      const res = signInResponse()
      assert.equal(await fetching(() => ownership.buyerSignedIn(signInRequest(token), res, buyer)), 'denied', name)
      assert.deepEqual(cartCalls(requests), [], name)
      const after = JSON.parse(values.get(store.sessionKey(res.set[0][1])))
      assert.deepEqual({ cartId:after.cartId, cartLookup:after.account.cartLookup }, { cartId:'cart_g', cartLookup }, name)
    }
  })
})

test('F4-R1: Try again classifies a kept pointer with one read-only lookup and never transfers', async () => {
  await environment(settings, async () => {
    const held = () => ({ phase:'open', cartId:'cart_g', account:account({ cartLookup:'unavailable' }) })
    const replies = { foreign:{ state:'pointer', owner:'foreign' }, guest:{ state:'pointer', owner:'guest' }, unavailable:{ state:'unavailable' } }
    for (const [name, answer] of Object.entries(replies)) {
      const { ownership, store, token, requests, fetching, saved } = await storefrontFixture({
        replies:{ cart:() => json(200, answer), transfer:() => { throw new Error('a retry never transfers') } },
        carts:() => emptyGuest({ customer:{ id:'cus_b' }, items:[{ id:'li_b' }] }) })
      await store.saveSession(token, held())
      await fetching(() => ownership.retrySavedCart(token, buyer))
      assert.deepEqual(requests.map(({ route }) => route), ['cart'], name)
      assert.deepEqual(Object.keys(requests[0].claims).filter(key => ['pointer', 'guestCart'].includes(key)), ['pointer'], name)
      assert.equal(await ownership.buyerRevoked(buyer.sid), false, name)
      if (name === 'foreign') assert.equal(saved().cartId, undefined, name)
    }
    // The backend's revoked ends this sign-in, exactly as any other lookup's.
    const { ownership, store, token, fetching } = await storefrontFixture({ replies:{ cart:() => json(200, { state:'revoked' }) },
      carts:() => emptyGuest({ customer:{ id:'cus_b' } }) })
    await store.saveSession(token, held())
    await fetching(() => ownership.retrySavedCart(token, buyer))
    assert.equal(await ownership.buyerRevoked(buyer.sid), true)
  })
})

test('F4-R1: while the lookup is unavailable and no cart is held, Add creates nothing, direct or supplier, and keeps the marker', async () => {
  class StoreFailure extends Error { constructor(status) { super('Store request failed'); this.status = status } }
  const run = async (session, { supplier = false } = {}) => {
    const calls = []
    const action = load(storeFile('cart/action/route.ts'), {
      '../../body-limit':{ readCappedForm:async request => request.form },
      '../../form-security':{ sameOrigin:() => true, privateResponse:status => status, redirectForm:(_, to) => to },
      '../../catalog':{ isSupplierProofProduct:() => supplier, getProduct:async handle => { calls.push('product'); return { handle,
        metadata:{ source:supplier ? 'supplier' : 'direct' }, variants:[{ id:'variant_1', manage_inventory:true, inventory_quantity:9, calculated_price:{} }] } } },
      '../../buyer-session':{ buyerForCart:async () => supplier ? { access:{ token:'t' }, customer:{ id:'cus_s' } } : undefined,
        readBuyer:async () => supplier ? { access:{ token:'t' }, customer:{ id:'cus_s' } } : null,
        checkCartOwner:cart => cart, getSessionCart:async () => emptyGuest({ id:'cart_new' }), signInPath:to => '/sign-in?next=' + to },
      // B2: the price this line was added at (store/cart/price-change.ts); not under test here.
      '../price-change':{ addedPrice:() => undefined },
      '../../cart-native':{ StoreFailure, createCart:async () => { calls.push('create'); return emptyGuest({ id:'cart_new' }) },
        native:async (path, _body, method) => { calls.push(`${method} ${path}`) } },
      '../../session':{ readSession:async () => ({ session, token:'t' }), browserSessionActive:async () => true, clearSession:async () => {},
        createSession:async () => ({}), saveSession:async (_, value) => { calls.push(['saved', structuredClone(value)]) },
        withSessionLock:async (_, work) => ({ busy:false, value:await work() }) },
    })
    const to = await action.POST({ form:new Map(Object.entries({ action:'add', handle:'desk-tray', variant_id:'variant_1', quantity:'1' })) })
    return { to, calls }
  }
  const fenced = () => ({ phase:'open', account:account({ cartLookup:'unavailable' }) })
  for (const supplier of [false, true]) {
    const session = fenced()
    assert.deepEqual(await run(session, { supplier }), { to:'/store/cart?error=account', calls:[] }, supplier ? 'supplier' : 'direct')
    assert.equal(session.account.cartLookup, 'unavailable', 'the marker stays')
  }
  // The guard comes after the locked reread and the phase answers.
  assert.deepEqual(await run({ ...fenced(), phase:'completing' }), { to:'/store/checkout?error=uncertain', calls:[] })
  // Not fenced: no saved-cart state at all (an ordinary or default-mode guest), or an account with no saved cart.
  for (const session of [{ phase:'open' }, { phase:'open', account:account({ cartLookup:'none' }) }]) {
    const { to, calls } = await run(session)
    assert.equal(to, '/store/cart?notice=updated', JSON.stringify(session))
    assert.ok(calls.includes('create'))
    assert.equal(calls.find(call => call[0] === 'saved')[1].account?.cartLookup, undefined, 'a successful Add clears none')
  }
  // After a retry answered none, a first supplier Add is created for the signed-in buyer.
  const supplierAdd = await run({ phase:'open', account:account({ cartLookup:'none' }) }, { supplier:true })
  assert.equal(supplierAdd.to, '/store/cart?notice=updated')
  assert.ok(supplierAdd.calls.includes('create'))
})
