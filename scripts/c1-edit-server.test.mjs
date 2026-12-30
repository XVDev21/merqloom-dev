// C1-EDIT-1 · S server logic, offline. The storefront's real session.ts and ownership.ts run over an in-memory Redis with stubbed
// fetch and native reads; the backend's real assertion verifier and edit routes run with stubbed workflows. Database behaviour
// (fence, resolver, migration) is proven on a disposable PostgreSQL in docs/verification/C1-EDIT-S.md and in Q's matrix.
// Needs installed dependencies (run in the disposable dependency image).
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import * as crypto from 'node:crypto'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

const storefront = createRequire(new URL('../apps/storefront/package.json', import.meta.url))
const backend = createRequire(new URL('../apps/backend/package.json', import.meta.url))
const ts = storefront('typescript')
const backendFile = path => new URL('../apps/backend/' + path, import.meta.url)
const storeFile = path => new URL('../apps/storefront/src/app/store/' + path, import.meta.url)
const source = file => readFileSync(file, 'utf8')

function load(file, modules) {
  assert.ok(existsSync(file), file.pathname + ' does not exist')
  const compiled = ts.transpileModule(source(file), {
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
const environment = async (values, run) => {
  const saved = Object.fromEntries(Object.keys(values).map(name => [name, process.env[name]]))
  for (const [name, value] of Object.entries(values)) value === undefined ? delete process.env[name] : process.env[name] = value
  try { return await run() } finally {
    for (const [name, value] of Object.entries(saved)) value === undefined ? delete process.env[name] : process.env[name] = value
  }
}
async function logged(run) {
  const real = console.info, lines = []
  console.info = (...args) => lines.push(args.join(' '))
  try { return { result:await run(), lines } } finally { console.info = real }
}

const secret = 'cd'.repeat(32)
const issuer = 'https://buyer.example.test/'
const hex = () => randomBytes(32).toString('hex')
const digest = value => createHash('sha256').update(value).digest('hex')

// ---------------------------------------------------------------- backend: assertions and routes

const backendProof = { MERQLOOM_C1_CART_TRANSFER_PROOF:'yes', MERQLOOM_C1_BINDING_PROOF:'yes', MERQLOOM_C1_BINDING_SECRET:secret,
  MERQLOOM_C1_BINDING_ISSUER:issuer, MERQLOOM_C1_BINDING_STORE:'store_1', MERQLOOM_C1_BINDING_CHANNEL:'sc_1',
  MERQLOOM_C1_BINDING_DATABASE_URL:'postgres://x/c1_buyer_binding_fresh', DATABASE_URL:'postgres://x/c1_buyer_binding_fresh',
  MERQLOOM_SUPPLIER_ROUTING_PROOF:undefined, MERQLOOM_C1_OWNER_EDIT_PROOF:'yes' }
const claims = (purpose, changes = {}) => ({ iss:issuer, aud:'merqloom:buyer', store:'store_1', channel:'sc_1', sub:'synthetic|a',
  purpose, session:hex(), nonce:hex(), exp:Math.floor(Date.now() / 1000) + 45, cart:'cart_1',
  ...(purpose === 'cart-edit' ? { lease:hex(), line:'cali_1', shown:2, quantity:3, revision:'0' } : {}),
  ...(purpose === 'cart-outcome' ? { lease:hex() } : {}), ...(purpose === 'cart-totals' ? { revision:'1' } : {}), ...changes })
function sign(value, key = secret) {
  const payload = 'v1.' + Buffer.from(JSON.stringify(value)).toString('base64url')
  return `Merqloom-Buyer ${payload}.${createHmac('sha256', Buffer.from(key, 'hex')).update(payload).digest('hex')}`
}
const anything = new Proxy(function () {}, { get:(_, key) => key === '__esModule' ? false : anything, apply:() => anything,
  construct:() => anything })
class MedusaError extends Error {
  static Types = { NOT_ALLOWED:'not_allowed', INVALID_DATA:'invalid_data' }
  constructor(type, message) { super(message); this.type = type }
}
const ownerEdit = (service = {}) => load(backendFile('src/modules/buyer-ownership/owner-edit.ts'), {
  'node:crypto':crypto, '@medusajs/framework/utils':{ MedusaError }, '@medusajs/framework/zod':backend('@medusajs/framework/zod'),
  '@medusajs/medusa/core-flows':anything, '@medusajs/framework/workflows-sdk':anything,
  './service':{ transferProofEnabled:() => true, transferProofRequested:() => true, ownerEditEnabled:() => true, ...service },
  './nonces': load(backendFile('src/modules/buyer-ownership/nonces.ts'), {}),
})
const response = () => ({ headers:{}, statusCode:200, body:undefined,
  setHeader(name, value) { this.headers[name.toLowerCase()] = value }, status(code) { this.statusCode = code; return this },
  json(value) { this.body = value; return this } })

test('each owner edit purpose accepts only its own strict assertion', async () => {
  const { verifyAssertion } = ownerEdit()
  await environment(backendProof, async () => {
    for (const purpose of ['cart-edit', 'cart-outcome', 'cart-totals']) {
      const value = claims(purpose)
      assert.deepEqual(verifyAssertion(sign(value), purpose), value, purpose)
      for (const other of ['cart-edit', 'cart-outcome', 'cart-totals', 'cart']) {
        if (other !== purpose) assert.equal(verifyAssertion(sign({ ...value, purpose:other }), purpose), null, purpose + ' as ' + other)
      }
      assert.equal(verifyAssertion(sign(value, 'ef'.repeat(32)), purpose), null, 'another key')
      assert.equal(verifyAssertion(sign({ ...value, extra:1 }), purpose), null, 'an unknown claim')
      assert.equal(verifyAssertion(sign({ ...value, exp:Math.floor(Date.now() / 1000) + 120 }), purpose), null, 'too long a lifetime')
      assert.equal(verifyAssertion(sign({ ...value, exp:Math.floor(Date.now() / 1000) - 1 }), purpose), null, 'expired')
      assert.equal(verifyAssertion(sign({ ...value, channel:'sc_2' }), purpose), null, 'another channel')
      assert.equal(verifyAssertion(sign({ ...value, cart:'order_1' }), purpose), null, 'not a cart id')
      assert.equal(verifyAssertion(undefined, purpose), null)
    }
    const edit = claims('cart-edit')
    for (const [name, value] of [['quantity', 0], ['quantity', 1000], ['quantity', 1.5], ['shown', 0], ['revision', '01'],
      ['revision', 1], ['line', 'li_1'], ['lease', 'ab']]) {
      assert.equal(verifyAssertion(sign({ ...edit, [name]:value }), 'cart-edit'), null, name + ' ' + value)
    }
  })
})

function route(kind, answer) {
  const calls = []
  const fns = { edit:'ownerEdit', outcome:'ownerEditOutcome', totals:'refreshOwnerTotals' }
  const real = ownerEdit()
  const { POST } = load(backendFile(`src/api/internal/buyer/cart/${kind}/route.ts`), {
    '@medusajs/framework/zod':backend('@medusajs/framework/zod'),
    '../../../../../modules/buyer-ownership/owner-edit':{ verifyAssertion:real.verifyAssertion,
      [fns[kind]]:async (_scope, value) => { calls.push(value); return answer(value) } },
  })
  const run = async (authorization, body = {}) => {
    const res = response()
    const { lines } = await logged(() => environment(backendProof, () =>
      POST({ body, scope:{}, get:name => name === 'authorization' ? authorization : undefined }, res)))
    return Object.assign(res, { lines })
  }
  return { run, calls }
}

test('the edit, outcome and totals routes refuse uniformly, answer fixed codes and log no id', async () => {
  const purposes = { edit:'cart-edit', outcome:'cart-outcome', totals:'cart-totals' }
  const answers = { edit:{ outcome:'written', code:'updated', totals:'verified' }, outcome:{ outcome:'no-write' }, totals:{ totals:'busy' } }
  const unknown = { edit:{ outcome:'unknown', code:'unknown', totals:'unknown' }, outcome:{ outcome:'unknown' }, totals:{ totals:'unknown' } }
  for (const kind of ['edit', 'outcome', 'totals']) {
    const value = claims(purposes[kind])
    const ok = route(kind, async () => answers[kind])
    const res = await ok.run(sign(value))
    assert.deepEqual([res.statusCode, res.body, res.headers['cache-control']], [200, answers[kind], 'private, no-store'], kind)
    for (const line of res.lines) for (const secretValue of [value.session, value.nonce, value.cart, value.sub, value.lease ?? 'none']) {
      assert.ok(!line.includes(secretValue), kind + ' log carries a value')
    }
    for (const [label, authorization, body] of [['other purpose', sign({ ...value, purpose:'cart' }), {}], ['no header', undefined, {}],
      ['a body', sign(value), { quantity:5 }]]) {
      const refused = route(kind, async () => assert.fail('called'))
      const denied = await refused.run(authorization, body)
      assert.deepEqual([denied.statusCode, denied.body], [404, { code:'BUYER_CART_UNAVAILABLE' }], kind + ' ' + label)
    }
    assert.deepEqual((await route(kind, async () => null).run(sign(value))).body, { code:'BUYER_CART_UNAVAILABLE' }, kind + ' hidden')
    const failing = await route(kind, async () => { throw new Error('postgres://secret ' + value.lease) }).run(sign(value))
    assert.deepEqual([failing.statusCode, failing.body], [200, unknown[kind]], kind + ' an error is unknown, never no-write')
    assert.ok(failing.lines.every(line => !line.includes('postgres') && !line.includes('secret')))
  }
})

test('the reserved key is recognised only as an own property, and a refused run maps to fixed codes only', () => {
  const { carriesReservedKey, reservedKey } = ownerEdit()
  assert.equal(reservedKey, 'merqloom_owner_edit')
  assert.equal(carriesReservedKey({ merqloom_owner_edit:'x' }), true)
  assert.equal(carriesReservedKey({ merqloom_owner_edit:undefined }), true)
  for (const value of [null, undefined, 'merqloom_owner_edit', {}, { other:'x' }, Object.create({ merqloom_owner_edit:'x' })]) {
    assert.equal(carriesReservedKey(value), false, JSON.stringify(value))
  }
})

test('the grant is admitted only with equal ids in additional_data and metadata, a quantity-only update and the transfer proof', async () => {
  const queries = []
  const db = name => { queries.push(name); return { where:() => ({ whereNull:() => ({ whereNull:() => ({ where:() => ({ first:async () => undefined }) }) }) }) } }
  db.fn = { now:() => 'now' }
  const { admitOwnerEdit } = ownerEdit({ transferDatabase:async () => db })
  const cart = { id:'cart_1', items:[{ id:'cali_1', quantity:2 }] }
  const grant = hex()
  assert.equal(await admitOwnerEdit({}, cart, { item_id:'cali_1', update:{ quantity:3 } }), false, 'no grant: the guard applies')
  const refused = [
    { item_id:'cali_1', update:{ quantity:3, metadata:{ merqloom_owner_edit:grant } } },
    { item_id:'cali_1', update:{ quantity:3 }, additional_data:{ merqloom_owner_edit:grant } },
    { item_id:'cali_1', update:{ quantity:3, metadata:{ merqloom_owner_edit:hex() } }, additional_data:{ merqloom_owner_edit:grant } },
    { item_id:'cali_1', update:{ quantity:3, unit_price:1, metadata:{ merqloom_owner_edit:grant } }, additional_data:{ merqloom_owner_edit:grant } },
    { item_id:'cali_1', update:{ quantity:3, metadata:{ merqloom_owner_edit:grant, note:'x' } }, additional_data:{ merqloom_owner_edit:grant } },
    { item_id:'cali_1', update:{ quantity:3, metadata:{ merqloom_owner_edit:'ab' } }, additional_data:{ merqloom_owner_edit:'ab' } },
  ]
  for (const input of refused) await assert.rejects(admitOwnerEdit({}, cart, input), /Owner edit unavailable/, JSON.stringify(input))
  assert.deepEqual(queries, [], 'refused before any read')
  await assert.rejects(admitOwnerEdit({}, cart, { item_id:'cali_1', update:{ quantity:3, metadata:{ merqloom_owner_edit:grant } },
    additional_data:{ merqloom_owner_edit:grant } }), /Owner edit unavailable/, 'no live lease')
  assert.deepEqual(queries, ['buyer_owner_edit_lease'])
  const off = load(backendFile('src/modules/buyer-ownership/owner-edit.ts'), {
    'node:crypto':crypto, '@medusajs/framework/utils':{ MedusaError }, '@medusajs/framework/zod':backend('@medusajs/framework/zod'),
    '@medusajs/medusa/core-flows':anything, '@medusajs/framework/workflows-sdk':anything,
    './service':{ transferProofRequested:() => false, ownerEditEnabled:() => false },
    './nonces': load(backendFile('src/modules/buyer-ownership/nonces.ts'), {}),
  })
  assert.equal(await off.admitOwnerEdit({}, cart, refused[0]), false, 'transfer proof off: native, nothing registered')
})

// ---------------------------------------------------------------- backend: source contracts

test('the edit schema is a gated module: registered only with both proofs, migrated only on the marked disposable database', () => {
  const config = source(backendFile('medusa-config.ts'))
  assert.match(config, /ownerEditProof \? \[\{ resolve:'\.\/src\/modules\/buyer-owner-edit' \}\] : \[\]/)
  assert.match(config, /ownerEditProof && \(!bindingProof \|\| process\.env\.MERQLOOM_C1_CART_TRANSFER_PROOF !== 'yes'/)
  const migration = source(backendFile('src/modules/buyer-owner-edit/migrations/Migration20261229000100.ts'))
  assert.match(migration, /pg_db_role_setting/)
  assert.match(migration, /expectedDatabase\(process\.env\)/)
  assert.match(migration, /'merqloom\.c1_buyer_binding=\$\{facts\.marker\}' = any \(s\.setconfig\)/)
  assert.match(source(backendFile('src/modules/buyer-ownership/target.ts')), /MERQLOOM_C1_BINDING_DATABASE_URL !== env\.DATABASE_URL/, 'the URL pair is checked in the shared target')
  assert.doesNotMatch(migration, /current_setting\(/, 'no session override is trusted')
  assert.doesNotMatch(migration, /drop |truncate /i)
  assert.match(migration, /deferrable initially deferred/)
  assert.ok(!existsSync(backendFile('src/modules/buyer-ownership/migrations/Migration20261229000100.ts')), 'no duplicate migration')
  const index = source(backendFile('src/modules/buyer-owner-edit/index.ts'))
  assert.match(index, /loaders: \[requireCompleteSchema\]/, 'a started service refuses an absent or incomplete schema')
  const job = source(backendFile('src/jobs/c1-owner-edit-reconcile.ts'))
  assert.match(job, /isDisabled: \(\) => !ownerEditEnabled\(\)/)
  assert.match(job, /schedule: '\*\/1 \* \* \* \*'/)
})

test('the Store API refuses the reserved key, guards native reads of unconfirmed carts and maps fence refusals to one code', () => {
  const middlewares = source(backendFile('src/api/middlewares.ts'))
  for (const matcher of ["'/store/carts', method:['POST' as const]", "'/store/carts/:id/line-items', method:['POST' as const]",
    "'/store/carts/:id/line-items/:line_id', method:['POST' as const]"]) {
    assert.ok(middlewares.includes(`{ matcher: ${matcher}, middlewares: [refuseReservedField(`), matcher)
  }
  assert.match(middlewares, /res\.status\(400\)\.json\(\{ code: 'RESERVED_FIELD' \}\)/)
  assert.match(middlewares, /res\.status\(409\)\.json\(\{ code: 'CART_TOTALS_UNCONFIRMED' \}\)/)
  assert.match(middlewares, /res\.status\(409\)\.json\(\{ code: 'CART_EDIT_REFUSED' \}\)/)
  for (const path of ['edit', 'outcome', 'totals']) assert.ok(middlewares.includes(`'/internal/buyer/cart/${path}'`))
  const hook = source(backendFile('src/workflows/hooks/supplier-routing-proof.ts'))
  assert.match(hook, /if \(!await admitOwnerEdit\(container, cart, input\)\) await guardTransferCartMutation\(container, cart\.id\)/)
  assert.equal(hook.match(/createCartWorkflow\.hooks\.validate/g).length, 1, 'one createCart handler')
  const service = source(backendFile('src/modules/buyer-ownership/service.ts'))
  assert.match(service, /where\('u\.created_by', 'like', 'merqloom:c1-buyer:%'\)/, 'P includes C1 buyer carts without a record')
})

// ---------------------------------------------------------------- storefront

const settings = { MERQLOOM_C1_CART_TRANSFER_PROOF:'yes', MERQLOOM_C1_BINDING_SECRET:secret, MERQLOOM_C1_BINDING_ISSUER:issuer,
  MERQLOOM_C1_BINDING_STORE:'store_1', MERQLOOM_C1_BINDING_CHANNEL:'sc_1', MEDUSA_BACKEND_URL:'http://unused.example.test',
  AUTH0_DOMAIN:'buyer.example.test', MERQLOOM_C1_OWNER_EDIT_PROOF:'yes' }
const editOff = { ...settings, MERQLOOM_C1_OWNER_EDIT_PROOF:undefined }
const buyer = { sub:'synthetic|a', email:'a@example.test', sid:'sid-1', createdAt:Math.floor(Date.now() / 1000) }
const account = changes => ({ subject:digest(buyer.sub), expiresAt:buyer.createdAt + 3600, signIn:digest(buyer.sid),
  state:'linked', customerId:'cus_a', ...changes })
const line = (changes = {}) => ({ id:'cali_1', quantity:2, title:'Tea', variantTitle:'Box', sku:'TEA-1', ...changes })
const found = (edit = {}) => ({ state:'found', cart:'cart_1', region:'reg_1', currency:'php', channel:'sc_1',
  totals:'verified', revision:'4', lines:[line()], ...edit })
const nativeCart = changes => ({ id:'cart_1', currency_code:'php', completed_at:null, customer:{ id:'cus_a' }, region_id:'reg_1',
  sales_channel_id:'sc_1', item_subtotal:250, shipping_total:0, tax_total:0, total:250,
  items:[{ id:'cali_1', title:'Tea', variant_title:'Box', variant_sku:'TEA-1', quantity:2, unit_price:125, total:250 }], ...changes })
const json = (status, body) => new Response(JSON.stringify(body), { status, headers:{ 'content-type':'application/json' } })
class StoreFailure extends Error { constructor(status, code) { super('Store request failed'); this.status = status; this.code = code } }

async function fixture({ replies = {}, carts = () => nativeCart() } = {}) {
  const token = 'b'.repeat(64)
  const values = new Map(), requests = [], reads = []
  const redis = {
    get:async key => values.get(key) ?? null, mget:async (...keys) => {
      const found = keys.map(key => values.get(key) ?? null)
      const during = fixtureState.onRead; fixtureState.onRead = null
      if (during) await during()
      return found
    },
    set:async (key, value, ...options) => { if (options.includes('NX') && values.has(key)) return null; values.set(key, value); return 'OK' },
    del:async key => Number(values.delete(key)), exists:async key => Number(values.has(key)),
    getdel:async key => { const value = values.get(key) ?? null; values.delete(key); return value },
    eval:async (script, _count, key, second, value) => {
      if (script.includes("redis.call('get'")) return values.get(key) === second ? Number(values.delete(key)) : 0
      if (fixtureState.failSave) throw new Error('store down')
      values.set(key, value)
      return 1
    },
  }
  const fixtureState = { failSave:false, onRead:null }
  const name = '__c1EditFixture' + Math.random().toString(36).slice(2)
  globalThis[name] = { redis, token, getCart:async id => { reads.push(id); return carts(id) } }
  const executable = (await readFile(storeFile('session.ts'), 'utf8')).replace("import 'server-only'", '')
    .replace("import { cookies } from 'next/headers'", `const cookies = async () => ({get: () => (globalThis.${name}.token ? {value:globalThis.${name}.token} : undefined),set: (_key, value) => { globalThis.${name}.token = value },delete: () => { globalThis.${name}.token = undefined }})`)
    .replace("import Redis from 'ioredis'", `const Redis = class { constructor() { return globalThis.${name}.redis } }`)
    .replace('  if (!process.env.MERQLOOM_REDIS_URL)', '  if (false)').replace('    client.on(', '    client.on?.(')
  delete globalThis.merqloomRedis
  const sessionModule = 'data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(executable) + '\n// ' + Math.random()).toString('base64')
  const store = await import(sessionModule)
  const ownershipSource = await readFile(storeFile('account/ownership.ts'), 'utf8')
  assert.ok(ownershipSource.includes("import { getCart, type Cart } from '../cart-native'"))
  const ownership = await import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(ownershipSource
    .replace("import 'server-only'", '')
    .replace("import { getCart, type Cart } from '../cart-native'", `const getCart = id => globalThis.${name}.getCart(id)`)
    .replace("from '../session'", 'from ' + JSON.stringify(sessionModule))) + '\n// ' + Math.random()).toString('base64'))
  const real = globalThis.fetch
  const fetching = async run => {
    globalThis.fetch = async (url, init) => {
      const route = new URL(String(url)).pathname.replace('/internal/buyer/', '')
      const claimsSent = JSON.parse(Buffer.from(/v1\.([^.]+)\./.exec(init.headers.authorization)[1], 'base64url'))
      requests.push({ route, claims:claimsSent, session:saved() })
      const reply = replies[route]
      if (!reply) throw new Error('unexpected backend call ' + route)
      return reply(claimsSent, requests.filter(request => request.route === route).length)
    }
    try { return await run() } finally { globalThis.fetch = real }
  }
  const saved = () => JSON.parse(values.get(store.sessionKey(token)) ?? 'null')
  const put = async session => { await store.saveSession(token, session); return session }
  return { store, ownership, token, values, requests, reads, fetching, saved, put, state:fixtureState }
}
// A submission's stored answer, read without taking it (the view's taking is proven in the R1 tests).
const toldBy = (f, correlation) => JSON.parse(f.values.get(f.store.sessionKey(f.token) + ':feedback:' + digest(correlation)) ?? 'null')?.notice
const feedbackKeysOf = f => [...f.values.keys()].filter(key => key.includes(':feedback:'))
const pendingEdit = changes => ({ lease:hex(), reference:hex(), cart:'cart_1', line:'cali_1', shown:2, quantity:3, revision:'4', ...changes })
const retrieved = changes => ({ phase:'open', cartId:'cart_1', account:account({ retrieved:true, ...changes }) })
const adopted = changes => ({ phase:'open', cartId:'cart_1', account:account({ adopted:true, state:'adopted', ...changes }) })

test('edit off: no call and null, unless a pending edit is held (read-failed, nothing sent)', async () => {
  await environment(editOff, async () => {
    const { ownership, token, requests, reads, fetching, put } = await fixture()
    for (const session of [retrieved(), adopted(), { phase:'open', account:account() }, { phase:'open', cartId:'cart_g', account:account() }]) {
      assert.equal(await fetching(async () => ownership.ownerCartEditView(token, await put(session), buyer)), null)
    }
    const held = await put(retrieved({ pendingEdit:pendingEdit() }))
    assert.deepEqual(await fetching(() => ownership.ownerCartEditView(token, held, buyer)), { state:'read-failed', pendingEdit:true })
    assert.deepEqual([requests.length, reads.length], [0, 0])
  })
})

test('access loss wins before any pending edit or read', async () => {
  await environment(settings, async () => {
    const { ownership, store, token, requests, reads, fetching, put } = await fixture({ replies:{ cart:() => json(200, found()) } })
    for (const session of [retrieved({ signIn:digest('sid-2'), pendingEdit:pendingEdit() }), adopted({ signIn:digest('sid-2') })]) {
      assert.deepEqual(await fetching(async () => ownership.ownerCartEditView(token, await put(session), buyer)), { state:'access' })
    }
    await put(retrieved({ pendingEdit:pendingEdit() }))
    await store.sessionRedis().set(store.revokedBuyerKey(digest(buyer.sid)), '1')
    assert.deepEqual(await fetching(async () => ownership.ownerCartEditView(token, retrieved({ pendingEdit:pendingEdit() }), buyer)),
      { state:'access' })
    assert.deepEqual([requests.length, reads.length], [0, 0])
  })
})

test('enabled: pending shows quantities only, unknown shows the neutral updating view, a held edit stays unknown', async () => {
  await environment(settings, async () => {
    let answer = found({ totals:'pending', revision:'5', lines:[line({ quantity:3 })] })
    const { ownership, token, reads, fetching, put } = await fixture({ replies:{ cart:() => json(200, answer) } })
    const pendingView = await fetching(async () => ownership.ownerCartEditView(token, await put(adopted()), buyer))
    assert.deepEqual(pendingView, { state:'ready', totals:'pending', revision:'5', adopted:true, notice:undefined, lines:[line({ quantity:3 })] })
    assert.ok(!('subtotal' in pendingView) && !('currency' in pendingView) && pendingView.lines.every(item => !('total' in item)))
    answer = found({ totals:'unknown' })
    assert.deepEqual(await fetching(async () => ownership.ownerCartEditView(token, await put(retrieved()), buyer)), { state:'updating' })
    answer = found({ totals:'verified' })
    assert.deepEqual(await fetching(async () => ownership.ownerCartEditView(token, await put(retrieved({ pendingEdit:pendingEdit() })), buyer)),
      { state:'unknown', lines:[line()] }, 'a held edit is unknown until Check again, whatever the totals say')
    assert.deepEqual(reads, [], 'no native read while pending or unknown')
  })
})

test('verified amounts come only from a native read between two lookups that agree on revision and quantities', async () => {
  await environment(settings, async () => {
    const { ownership, token, reads, requests, fetching, put } = await fixture({ replies:{ cart:() => json(200, found()) } })
    const view = await fetching(async () => ownership.ownerCartEditView(token, await put(retrieved()), buyer))
    assert.deepEqual(view, { state:'ready', totals:'verified', revision:'4', currency:'php', adopted:false, notice:undefined,
      subtotal:250, lines:[{ ...line(), total:250 }] })
    assert.deepEqual([requests.map(request => request.route), reads], [['cart', 'cart'], ['cart_1']])
    const races = {
      'a newer revision after the read':(_claims, count) => json(200, count === 1 ? found() : found({ revision:'5', totals:'pending' })),
      'an edit started during the read':(_claims, count) => json(200, count === 1 ? found() : found({ totals:'unknown' })),
      'the second lookup failed':(_claims, count) => count === 1 ? json(200, found()) : json(503, {}),
    }
    for (const [label, reply] of Object.entries(races)) {
      const raced = await fixture({ replies:{ cart:reply } })
      const session = await raced.put(retrieved())
      assert.deepEqual(await raced.fetching(() => raced.ownership.ownerCartEditView(raced.token, session, buyer)),
        { state:'read-failed', pendingEdit:false, notice:undefined }, label)
      assert.deepEqual(raced.saved(), session, label + ': pointer kept')
    }
    const revoked = await fixture({ replies:{ cart:(_claims, count) => json(200, count === 1 ? found() : { state:'revoked' }) } })
    const before = await revoked.put(retrieved())
    assert.deepEqual(await revoked.fetching(() => revoked.ownership.ownerCartEditView(revoked.token, before, buyer)), { state:'access' })
    assert.equal(await revoked.store.browserSessionActive(revoked.token), false,
      'a revoked second lookup ends this browser session (its pointer is never read again), as the first does')
    const drift = await fixture({ replies:{ cart:() => json(200, found()) }, carts:() => nativeCart({ items:[{ ...nativeCart().items[0], quantity:3 }] }) })
    const kept = await drift.put(retrieved())
    assert.equal((await drift.fetching(() => drift.ownership.ownerCartEditView(drift.token, kept, buyer))).state, 'read-failed',
      'native quantities differ from the backend')
  })
})

test('a totals-only 409 or a failed lookup keeps the pointer and the pending edit; a definitive answer lets the pointer go', async () => {
  await environment(settings, async () => {
    const blocked = await fixture({ replies:{ cart:() => json(200, found()) },
      carts:() => { throw new StoreFailure(409, 'CART_TOTALS_UNCONFIRMED') } })
    const session = await blocked.put(retrieved())
    assert.equal((await blocked.fetching(() => blocked.ownership.ownerCartEditView(blocked.token, session, buyer))).state, 'read-failed')
    assert.deepEqual(blocked.saved(), session)
    const down = await fixture({ replies:{ cart:() => json(503, {}) } })
    const held = await down.put(retrieved({ pendingEdit:pendingEdit() }))
    assert.deepEqual(await down.fetching(() => down.ownership.ownerCartEditView(down.token, held, buyer)),
      { state:'read-failed', pendingEdit:true, notice:undefined })
    assert.deepEqual(down.saved(), held)
    const gone = await fixture({ replies:{ cart:() => json(200, { state:'none' }) } })
    const pending = pendingEdit()
    await gone.put(retrieved({ pendingEdit:pending }))
    assert.deepEqual(await gone.fetching(() => gone.ownership.ownerCartEditView(gone.token, retrieved({ pendingEdit:pending }), buyer)),
      { state:'unknown', lines:[] })
    assert.equal(gone.saved().cartId, undefined, 'definitive: the pointer goes')
    assert.deepEqual(gone.saved().account.pendingEdit, pending, 'the pending edit stays until its outcome is known')
    const malformed = await fixture({ replies:{ cart:() => json(200, found({ revision:'x' })) } })
    assert.equal((await malformed.fetching(async () => malformed.ownership.ownerCartEditView(malformed.token,
      await malformed.put(retrieved()), buyer))).state, 'read-failed', 'edit fields not understood: no legacy fallback')
  })
})

test('legacy reads: the typed 409 alone keeps the pointer, any other failure behaves as before', async () => {
  await environment(editOff, async () => {
    const plain = { state:'found', cart:'cart_1', region:'reg_1', currency:'php', channel:'sc_1' }
    const blocked = await fixture({ replies:{ cart:() => json(200, plain), session:() => json(200, { customerId:'cus_a' }) },
      carts:() => { throw new StoreFailure(409, 'CART_TOTALS_UNCONFIRMED') } })
    const session = await blocked.put(retrieved())
    assert.deepEqual(await blocked.fetching(() => blocked.ownership.savedCartView(blocked.token, session, buyer)), { kind:'unconfirmed' })
    assert.deepEqual(blocked.saved(), session)
    const owned = await blocked.put(adopted())
    assert.equal(await blocked.fetching(() => blocked.ownership.ownedCartState(blocked.token, owned, buyer)), 'unconfirmed')
    assert.deepEqual(blocked.saved(), owned)
    assert.equal(await blocked.fetching(() => blocked.ownership.ownedCart(blocked.token, owned, buyer)), 'refused', 'the old union')
    const other = await fixture({ replies:{ cart:() => json(200, plain) }, carts:() => { throw new StoreFailure(409) } })
    const dropped = await other.put(retrieved())
    assert.deepEqual(await other.fetching(() => other.ownership.savedCartView(other.token, dropped, buyer)), { kind:'unavailable' })
    assert.equal(other.saved().cartId, undefined, 'an unrelated 409 still disconnects, as before')
  })
})

test('an edit saves its pending edit before the one call, and only a definitive answer clears it', async () => {
  await environment(settings, async () => {
    const answers = { written:json(200, { outcome:'written', code:'saved', totals:'pending' }) }
    const f = await fixture({ replies:{ 'cart/edit':() => answers.next } })
    const { ownership, token, requests, fetching, put, saved } = f
    await put(retrieved())
    answers.next = answers.written
    const told = await fetching(() => ownership.submitCartEdit(token, buyer, { line:'cali_1', shown:'2', revision:'4', quantity:'3' }))
    assert.equal(requests.length, 1)
    const [{ claims:sent, session:atCall }] = requests
    assert.deepEqual(atCall.account.pendingEdit, { lease:sent.lease, reference:sent.session, cart:'cart_1', line:'cali_1', shown:2,
      quantity:3, revision:'4' }, 'saved before the call, with the same server-generated ids')
    assert.deepEqual([sent.purpose, sent.cart, sent.line, sent.shown, sent.quantity, sent.revision], ['cart-edit', 'cart_1', 'cali_1', 2, 3, '4'])
    assert.equal(saved().account.pendingEdit, undefined)
    assert.deepEqual(toldBy(f, told), { action:'edit', outcome:'written', code:'saved' })
    assert.equal(saved().account.editNotice, undefined, 'nothing session-wide')
    for (const reply of [() => json(200, { outcome:'unknown', code:'unknown', totals:'unknown' }), () => json(500, {}),
      () => json(200, { outcome:'no-write', code:'updated' }), () => { throw new Error('lost') }]) {
      await put(retrieved())
      answers.next = undefined
      const lost = await fixture({ replies:{ 'cart/edit':reply } })
      await lost.put(retrieved())
      const unsure = await lost.fetching(() => lost.ownership.submitCartEdit(lost.token, buyer, { line:'cali_1', shown:'2', revision:'4', quantity:'3' }))
      assert.ok(lost.saved().account.pendingEdit, 'kept: unknown')
      assert.equal(unsure, undefined, 'an unknown outcome stores no answer: the unresolved view says it, and a reload after it is\n        resolved elsewhere must not repeat it')
      assert.deepEqual(feedbackKeysOf(lost), [])
      assert.equal(await lost.fetching(() => lost.ownership.submitCartEdit(lost.token, buyer, { line:'cali_1', shown:'2', revision:'4', quantity:'4' })),
        undefined, 'a pending edit already held: no answer of its own')
      assert.equal(lost.requests.length, 1, 'never replaced or repeated while unresolved')
    }
  })
})

test('nothing is sent for an invalid or unchanged quantity, a failed save, or a session that is not an owner cart', async () => {
  await environment(settings, async () => {
    const f = await fixture({ replies:{ 'cart/edit':() => assert.fail('sent') } })
    const { ownership, token, requests, fetching, put, saved, state } = f
    for (const [quantity, code] of [['0', 'quantity'], ['1000', 'quantity'], ['2.5', 'quantity'], ['', 'quantity'], ['2', 'unchanged']]) {
      await put(retrieved())
      const told = await fetching(() => ownership.submitCartEdit(token, buyer, { line:'cali_1', shown:'2', revision:'4', quantity }))
      assert.deepEqual(toldBy(f, told), { action:'edit', outcome:'no-write', code }, quantity)
      assert.deepEqual(saved(), retrieved(), 'the session is not written for a refusal')
      assert.equal(saved().account.pendingEdit, undefined)
    }
    for (const session of [{ phase:'open', cartId:'cart_g', account:account() }, retrieved({ signIn:digest('sid-2') }),
      { ...retrieved(), phase:'completing' }]) {
      await put(session)
      await fetching(() => ownership.submitCartEdit(token, buyer, { line:'cali_1', shown:'2', revision:'4', quantity:'3' }))
      assert.deepEqual(saved(), session)
    }
    await put(retrieved())
    state.failSave = true
    await fetching(() => ownership.submitCartEdit(token, buyer, { line:'cali_1', shown:'2', revision:'4', quantity:'3' })).catch(() => {})
    assert.equal(requests.length, 0)
  })
})

test('Check again resolves only the held edit; Update totals sends only the revision; neither repeats an edit', async () => {
  await environment(settings, async () => {
    let outcome = { outcome:'unknown' }
    const f = await fixture({ replies:{
      'cart/outcome':() => json(200, outcome), 'cart/totals':() => json(200, { totals:'refreshed' }) } })
    const { ownership, token, requests, fetching, put, saved } = f
    const pending = pendingEdit()
    await put(retrieved({ pendingEdit:pending }))
    assert.equal(await fetching(() => ownership.checkPendingEdit(token, buyer)), undefined, 'still unknown: nothing to tell')
    assert.deepEqual(saved().account.pendingEdit, pending, 'still unknown')
    outcome = { outcome:'no-write' }
    const checked = await fetching(() => ownership.checkPendingEdit(token, buyer))
    assert.equal(saved().account.pendingEdit, undefined)
    assert.deepEqual(toldBy(f, checked), { action:'check', outcome:'no-write' })
    const sent = requests.map(request => request.claims)
    assert.deepEqual(sent.map(value => [value.purpose, value.lease, value.session, value.cart]),
      [['cart-outcome', pending.lease, pending.reference, 'cart_1'], ['cart-outcome', pending.lease, pending.reference, 'cart_1']])
    await put(retrieved({ pendingEdit:pendingEdit() }))
    await fetching(() => ownership.refreshTotals(token, buyer, '4'))
    assert.equal(requests.length, 2, 'no totals refresh while an edit is unresolved')
    await put(retrieved())
    const refreshed = await fetching(() => ownership.refreshTotals(token, buyer, '4'))
    const totals = requests.at(-1).claims
    assert.deepEqual([totals.purpose, totals.cart, totals.revision, 'quantity' in totals, 'lease' in totals], ['cart-totals', 'cart_1', '4', false, false])
    assert.deepEqual(toldBy(f, refreshed), { action:'totals', code:'refreshed' })
    assert.equal(saved().account.editNotice, undefined)
  })
})

test('the notice is shown once, and a render never overwrites an action\'s pending edit', async () => {
  await environment(settings, async () => {
    const f = await fixture({ replies:{ cart:() => json(200, found({ totals:'pending' })),
      'cart/edit':() => json(200, { outcome:'written', code:'saved', totals:'pending' }) } })
    const { ownership, token, fetching, put, saved, store } = f
    const session = await put(retrieved())
    const told = await fetching(() => ownership.submitCartEdit(token, buyer, { line:'cali_1', shown:'2', revision:'4', quantity:'3' }))
    // An action saved a pending edit after this render read the session.
    const pending = pendingEdit()
    await store.saveSession(token, retrieved({ pendingEdit:pending }))
    const view = await fetching(() => ownership.ownerCartEditView(token, session, buyer, told))
    assert.deepEqual(view.notice, { action:'edit', outcome:'written', code:'saved' })
    assert.deepEqual(saved().account.pendingEdit, pending)
    assert.equal((await fetching(() => ownership.ownerCartEditView(token, session, buyer, told))).notice, undefined, 'once')
  })
})

test('the account actions are server actions that check origin and sign-in, then always return to the account page', () => {
  const actions = source(storeFile('account/cart-edit.ts'))
  assert.match(actions, /^'use server'/)
  assert.deepEqual([...actions.matchAll(/^export (?:async )?(\w+) (\w+)/gm)].map(match => match[1] + ' ' + match[2]),
    ['function editCartLine', 'function checkCartEdit', 'function refreshCartTotals'])
  assert.equal(actions.match(/redirect\(/g).length, 1, 'one way back')
  assert.match(actions, /const back = \(feedback: string \| undefined\) => redirect\(feedback \? `\/store\/account\/saved-cart\?r=\$\{feedback\}` : '\/store\/account\/saved-cart'\)/,
    'the saved-cart page, carrying at most the opaque value the action itself answered')
  assert.equal(actions.match(/\n  back\(feedback\)\n\}/g).length, 3, 'every action returns there whatever happened')
  assert.equal(actions.match(/if \(who\) feedback = await (submitCartEdit|checkPendingEdit|refreshTotals)\(/g).length, 3)
  assert.match(actions, /head\.get\('origin'\) !== appOrigin\(\)!\.origin/)
  assert.match(actions, /site && site !== 'same-origin'/)
  const ownership = source(storeFile('account/ownership.ts'))
  assert.match(ownership, /if \(ownerEditEnabled\(\) && validSessionToken\(token\)\) \{\n    const locked = await withSessionLock\(token, cleanup\)/,
    'sign-out B: ordered through the session lock')
  assert.match(ownership, /return cleanup\(\)\n\}/, 'and the cleanup always runs')
})

test('a held session lock sends nothing and leaves a one-time busy answer for that submission; edit off keeps today\'s reads for an ended sign-in', async () => {
  await environment(settings, async () => {
    const { ownership, store, token, requests, fetching, put } = await fixture({ replies:{ cart:() => json(200, found({ totals:'pending' })) } })
    const session = await put(retrieved())
    await store.sessionRedis().set(store.sessionKey(token) + ':lock', 'other', 'EX', 120, 'NX')
    const refused = await fetching(() => ownership.submitCartEdit(token, buyer, { line:'cali_1', shown:'2', revision:'4', quantity:'3' }))
    assert.equal(requests.length, 0)
    await store.sessionRedis().del(store.sessionKey(token) + ':lock')
    assert.equal((await fetching(() => ownership.ownerCartEditView(token, session, buyer))).notice, undefined, 'not for another tab')
    assert.deepEqual((await fetching(() => ownership.ownerCartEditView(token, session, buyer, refused))).notice,
      { action:'edit', outcome:'no-write', code:'busy' })
    assert.equal((await fetching(() => ownership.ownerCartEditView(token, session, buyer, refused))).notice, undefined, 'once')
  })
  await environment(editOff, async () => {
    const { ownership, token, requests, fetching, put } = await fixture()
    assert.equal(await fetching(async () => ownership.ownerCartEditView(token, await put(retrieved({ signIn:digest('sid-2') })), buyer)),
      null, 'the F4 path decides, as before')
    assert.equal(requests.length, 0)
  })
})

test('a cancelled sign-in writes its one-time view only through the lock on a fresh read of a session that is still active', async () => {
  await environment(settings, async () => {
    const cookie = token => ({ cookies:{ get:name => (name === 'merqloom_session' && token ? { value:token } : undefined) } })
    const reply = () => { const set = []; return { set, cookies:{ set:(...args) => set.push(args) } } }
    const cancel = async (f, token) => { const response = reply(); return { done:await f.ownership.buyerCancelled(cookie(token), response), response } }

    // Idle and active: the view is added; the cart, the pending edit and the account stay as they are; no cookie changes.
    const idle = await fixture()
    await idle.put({ ...retrieved(), account:{ ...retrieved().account, pendingEdit:pendingEdit() } })
    const quiet = await cancel(idle, idle.token)
    assert.equal(quiet.done, true)
    assert.deepEqual([quiet.response.set, idle.saved().entry, idle.saved().cartId, idle.saved().account.pendingEdit?.cart],
      [[], 'cancelled', 'cart_1', 'cart_1'])

    // An action that takes the lock while the cancellation reads: before the lock it wins and its change is kept; inside the
    // lock it is refused. Either way no older snapshot overwrites it.
    for (const [label, reads] of [['before the lock', 1], ['inside the lock', 2]]) {
      const raced = await fixture()
      await raced.put(retrieved())
      let action, seen = 0
      const hook = async () => {
        if (++seen < reads) { raced.state.onRead = hook; return }
        action = await raced.store.withSessionLock(raced.token, async () => {
          const current = raced.saved()
          current.account.pendingEdit = pendingEdit()
          await raced.store.saveSession(raced.token, current)
        })
      }
      raced.state.onRead = hook
      await cancel(raced, raced.token)
      assert.deepEqual([action.busy, Boolean(raced.saved().account.pendingEdit), raced.saved().entry],
        reads === 1 ? [false, true, 'cancelled'] : [true, false, 'cancelled'], label)
    }
    // Run in the other order, the action's change stays and the view is added beside it.
    const ordered = await fixture()
    await ordered.put(retrieved())
    const first = await ordered.store.withSessionLock(ordered.token, async () => {
      const current = ordered.saved()
      current.account.pendingEdit = pendingEdit()
      await ordered.store.saveSession(ordered.token, current)
    })
    await cancel(ordered, ordered.token)
    assert.deepEqual([first.busy, ordered.saved().entry, ordered.saved().account.pendingEdit?.cart], [false, 'cancelled', 'cart_1'])

    // Held lock: nothing is written and nothing is published.
    const held = await fixture()
    const before = await held.put(retrieved())
    await held.store.sessionRedis().set(held.store.sessionKey(held.token) + ':lock', 'other', 'EX', 120, 'NX')
    const busy = await cancel(held, held.token)
    assert.deepEqual([busy.done, busy.response.set, held.saved()], [true, [], before])

    // An ended session (signed out, or rotated: both leave the detached marker) is never written, and no new session replaces this browser's cookie.
    const ended = await fixture()
    const detached = await ended.put(retrieved())
    await ended.store.disconnectSession(ended.token)
    const gone = await cancel(ended, ended.token)
    assert.deepEqual([gone.done, gone.response.set, ended.saved()], [true, [], detached])
    // Revoked (this sign-in ended elsewhere): the same, and the session is never written.
    const revokedSignIn = await fixture()
    const kept = await revokedSignIn.put(retrieved())
    await revokedSignIn.store.sessionRedis().set(revokedSignIn.store.revokedBuyerKey(digest(buyer.sid)), '1')
    const refused = await cancel(revokedSignIn, revokedSignIn.token)
    assert.deepEqual([refused.done, refused.response.set, revokedSignIn.saved()], [true, [], kept])

    // Expiry wins: an expired sign-in keeps its expiry notice; the cancellation does not replace the session or its view.
    const late = await fixture()
    await late.put(retrieved({ expiresAt:Math.floor(Date.now() / 1000) - 1 }))
    const expired = await cancel(late, late.token)
    assert.deepEqual([expired.done, expired.response.set, late.saved().entry], [true, [], undefined])
    assert.ok((await late.store.browserSession(late.token)).expired)
    const marked = await fixture()
    await marked.put({ ...retrieved(), entry:'expired' })
    await cancel(marked, marked.token)
    assert.equal(marked.saved().entry, 'expired', 'a one-time expiry view is not replaced')

    // Fresh: no session (or none stored for this token) gets a new one with only the cancelled view, as before.
    for (const token of [undefined, 'c'.repeat(64)]) {
      const fresh = await fixture()
      const { done, response } = await cancel(fresh, token)
      assert.equal(done, true)
      assert.equal(response.set.length, 1)
      const [name, published] = response.set[0]
      assert.equal(name, 'merqloom_session')
      assert.deepEqual(JSON.parse(fresh.values.get(fresh.store.sessionKey(published))), { phase:'open', entry:'cancelled' })
    }
  })
})

// ---------------------------------------------------------------- edit-12 R1: per-submission feedback (two tabs, one session)

const hexValue = /^[a-f0-9]{64}$/
const feedbackKeys = f => [...f.values.keys()].filter(key => key.includes(':feedback:'))
const sharedFallbacks = f => [[...f.values.keys()].filter(key => key.endsWith(':edit-busy')), f.saved()?.account?.editNotice]
const busyEdit = { action:'edit', outcome:'no-write', code:'busy' }
const holdLock = f => f.store.sessionRedis().set(f.store.sessionKey(f.token) + ':lock', 'tab-a', 'EX', 120, 'NX')
const freeLock = f => f.store.sessionRedis().del(f.store.sessionKey(f.token) + ':lock')
const edit = quantity => ({ line:'cali_1', shown:'2', revision:'4', quantity })

test('R1 order 1: a tab refused by the lock while the other tab\'s edit is in flight is told busy, not unknown', async () => {
  await environment(settings, async () => {
    const f = await fixture({ replies:{ cart:() => json(200, found()) } })
    const inFlight = pendingEdit()
    const session = await f.put(retrieved({ pendingEdit:inFlight }))
    await holdLock(f)
    const correlation = await f.fetching(() => f.ownership.submitCartEdit(f.token, buyer, edit('3')))
    assert.match(String(correlation), hexValue, 'a fresh opaque value for this submission')
    assert.equal(f.requests.length, 0, 'nothing sent')
    assert.deepEqual(await f.fetching(() => f.ownership.ownerCartEditView(f.token, session, buyer, correlation)),
      { state:'unknown', lines:[line()], notice:busyEdit }, 'the refused tab renders while the other edit is still pending')
    assert.deepEqual(f.saved().account.pendingEdit, inFlight, 'the other tab\'s pending edit is untouched')
    assert.deepEqual(await f.fetching(() => f.ownership.ownerCartEditView(f.token, session, buyer)), { state:'unknown', lines:[line()] },
      'the other tab never acquires the busy answer')
    assert.equal((await f.fetching(() => f.ownership.ownerCartEditView(f.token, session, buyer, correlation))).notice, undefined, 'once')
    assert.deepEqual(sharedFallbacks(f), [[], undefined], 'no session-wide busy marker or notice')
  })
})

test('R1 order 2: the tab that saved and the tab that was refused each see only their own answer, whichever renders first', async () => {
  for (const first of ['saved', 'refused']) {
    await environment(settings, async () => {
      const f = await fixture({ replies:{ cart:() => json(200, found()),
        'cart/edit':() => json(200, { outcome:'written', code:'updated', totals:'verified' }) } })
      const session = await f.put(retrieved())
      await holdLock(f)
      const refused = await f.fetching(() => f.ownership.submitCartEdit(f.token, buyer, edit('3')))
      await freeLock(f)
      const saved = await f.fetching(() => f.ownership.submitCartEdit(f.token, buyer, edit('3')))
      assert.equal(f.requests.length, 1, 'only the tab that held the lock sent its edit')
      assert.ok(hexValue.test(refused) && hexValue.test(saved) && refused !== saved)
      const views = {}
      for (const tab of first === 'saved' ? ['saved', 'refused'] : ['refused', 'saved']) {
        views[tab] = await f.fetching(() => f.ownership.ownerCartEditView(f.token, session, buyer, tab === 'saved' ? saved : refused))
      }
      assert.deepEqual([views.saved.state, views.saved.notice], ['ready', { action:'edit', outcome:'written', code:'updated' }], first)
      assert.deepEqual([views.refused.state, views.refused.notice], ['ready', busyEdit], first)
      assert.deepEqual(sharedFallbacks(f), [[], undefined])
    })
  }
})

test('R1: busy and stale are told apart deterministically; a pending edit already held is neither and stores nothing', async () => {
  await environment(settings, async () => {
    const f = await fixture({ replies:{ cart:() => json(200, found()), 'cart/edit':() => json(200, { outcome:'no-write', code:'stale' }) } })
    const session = await f.put(retrieved())
    await holdLock(f)
    const busy = await f.fetching(() => f.ownership.submitCartEdit(f.token, buyer, edit('3')))
    await freeLock(f)
    const stale = await f.fetching(() => f.ownership.submitCartEdit(f.token, buyer, edit('3')))
    assert.equal(f.requests.length, 1)
    assert.deepEqual((await f.fetching(() => f.ownership.ownerCartEditView(f.token, session, buyer, busy))).notice, busyEdit)
    assert.deepEqual((await f.fetching(() => f.ownership.ownerCartEditView(f.token, session, buyer, stale))).notice,
      { action:'edit', outcome:'no-write', code:'stale' })

    const held = await f.put(retrieved({ pendingEdit:pendingEdit() }))
    const before = feedbackKeys(f).length
    assert.equal(await f.fetching(() => f.ownership.submitCartEdit(f.token, buyer, edit('4'))), undefined, 'no feedback: a bare redirect')
    assert.deepEqual([f.requests.filter(request => request.route === 'cart/edit').length, feedbackKeys(f).length], [1, before],
      'nothing sent, nothing stored')
    assert.deepEqual(await f.fetching(() => f.ownership.ownerCartEditView(f.token, held, buyer)), { state:'unknown', lines:[line()] },
      'the existing unresolved state answers')
  })
})

test('R1: another tab, a reload, an invalid or unknown value, another sign-in or a revoked session never acquire a result', async () => {
  await environment(settings, async () => {
    const f = await fixture({ replies:{ cart:() => json(200, found()),
      'cart/edit':() => json(200, { outcome:'written', code:'updated', totals:'verified' }) } })
    const session = await f.put(retrieved())
    const correlation = await f.fetching(() => f.ownership.submitCartEdit(f.token, buyer, edit('3')))
    const [key] = feedbackKeys(f)
    assert.equal(key, f.store.sessionKey(f.token) + ':feedback:' + digest(correlation), 'stored under its digest only')
    assert.deepEqual(Object.keys(JSON.parse(f.values.get(key))).sort(), ['notice', 'signIn', 'subject'],
      'no lease, cart, reference or authorization')
    for (const value of [undefined, '', 'x', correlation.toUpperCase(), correlation + '0', hex(), ['a']]) {
      assert.equal((await f.fetching(() => f.ownership.ownerCartEditView(f.token, session, buyer, value))).notice, undefined, String(value))
    }
    const other = { ...buyer, sid:'sid-2' }
    const reSigned = await f.put(retrieved({ signIn:digest('sid-2') }))
    assert.equal((await f.fetching(() => f.ownership.ownerCartEditView(f.token, reSigned, other, correlation))).notice, undefined,
      'a later sign-in on this browser does not acquire it')
    assert.deepEqual(await f.fetching(() => f.ownership.ownerCartEditView(f.token, reSigned, buyer, correlation)), { state:'access' })
    await f.put(retrieved())
    await f.store.sessionRedis().set(f.store.revokedBuyerKey(digest(buyer.sid)), '1')
    assert.deepEqual(await f.fetching(() => f.ownership.ownerCartEditView(f.token, session, buyer, correlation)), { state:'access' })
    await f.store.sessionRedis().del(f.store.revokedBuyerKey(digest(buyer.sid)))
    assert.deepEqual((await f.fetching(() => f.ownership.ownerCartEditView(f.token, session, buyer, correlation))).notice,
      { action:'edit', outcome:'written', code:'updated' }, 'its own tab, once access holds')
    assert.equal((await f.fetching(() => f.ownership.ownerCartEditView(f.token, session, buyer, correlation))).notice, undefined,
      'a reload shows nothing again')
  })
})

test('R1: feedback is never consumed by a view that would not show it', async () => {
  await environment(settings, async () => {
    const f = await fixture({ replies:{ cart:() => json(200, found()),
      'cart/edit':() => json(200, { outcome:'written', code:'updated', totals:'verified' }) } })
    const session = await f.put(retrieved())
    const correlation = await f.fetching(() => f.ownership.submitCartEdit(f.token, buyer, edit('3')))
    const kept = () => feedbackKeys(f).length === 1
    const held = await f.put(retrieved({ pendingEdit:pendingEdit() }))
    assert.deepEqual(await f.fetching(() => f.ownership.ownerCartEditView(f.token, held, buyer, correlation)), { state:'unknown', lines:[line()] },
      'unknown carries only a busy answer')
    assert.ok(kept(), 'not consumed by unknown')
    assert.deepEqual(await f.fetching(async () => f.ownership.ownerCartEditView(f.token, await f.put(retrieved({ signIn:digest('sid-2') })), buyer,
      correlation)), { state:'access' })
    assert.ok(kept(), 'not consumed by access')
    await environment(editOff, async () => {
      assert.equal(await f.fetching(async () => f.ownership.ownerCartEditView(f.token, await f.put(retrieved()), buyer, correlation)), null)
    })
    assert.ok(kept(), 'not consumed by a null view')
    assert.deepEqual((await f.fetching(async () => f.ownership.ownerCartEditView(f.token, await f.put(retrieved()), buyer, correlation))).notice,
      { action:'edit', outcome:'written', code:'updated' })
    assert.ok(!kept())
    void session
  })
})

test('R1: Update totals refused by the lock is told busy through its own submission only', async () => {
  await environment(settings, async () => {
    const f = await fixture({ replies:{ cart:() => json(200, found({ totals:'pending' })) } })
    const session = await f.put(retrieved())
    await holdLock(f)
    const correlation = await f.fetching(() => f.ownership.refreshTotals(f.token, buyer, '4'))
    await freeLock(f)
    assert.equal(f.requests.filter(request => request.route === 'cart/totals').length, 0)
    assert.equal((await f.fetching(() => f.ownership.ownerCartEditView(f.token, session, buyer))).notice, undefined)
    assert.deepEqual((await f.fetching(() => f.ownership.ownerCartEditView(f.token, session, buyer, correlation))).notice,
      { action:'totals', code:'busy' })
    assert.deepEqual(sharedFallbacks(f), [[], undefined])
  })
})
