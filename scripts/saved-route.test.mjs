// B1-O (Opus): account saved items. The route reads and writes only the bound customer's own list, kept in native customer
// metadata (merqloom_saved), and refuses everything else with the one profile answer.
// Offline: node --test scripts/saved-route.test.mjs inside the dependency image. DB cases need the disposable worker.
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, afterEach, beforeEach, test } from 'node:test'
import { registerHooks } from 'node:module'

registerHooks({ resolve(specifier, context, next) { try { return next(specifier, context) } catch (error) { if (!specifier.startsWith('.')) throw error; return next(specifier + '.ts', context) } } })
const { POST, mergeSaved, removeSaved, savedLimit, mergeBatch } = await import('../apps/backend/src/api/internal/buyer/saved/route.ts')
const { deps } = await import('../apps/backend/src/api/internal/buyer/saved/deps.ts')

const secret = randomBytes(32).toString('hex')
const env = { MERQLOOM_C1_BINDING_PROOF: 'yes', MERQLOOM_SAVED_ITEMS_PROOF: 'yes', MERQLOOM_C1_BINDING_SECRET: secret, MERQLOOM_C1_BINDING_ISSUER: 'https://buyer.example.test/',
  MERQLOOM_C1_BINDING_STORE: 'store_test1', MERQLOOM_C1_BINDING_CHANNEL: 'sc_test1', MERQLOOM_C1_BINDING_DATABASE_URL: 'postgres://x/c1_buyer_binding_fresh', DATABASE_URL: 'postgres://x/c1_buyer_binding_fresh' }
const kept = {}
const real = { bound: deps.boundCustomer, read: deps.readMetadata, write: deps.writeMetadata }
let store, writes
beforeEach(() => {
  for (const key of Object.keys(env)) { kept[key] = process.env[key]; process.env[key] = env[key] }
  store = { cus_a: { merqloom_work: 'none', merqloom_saved: ['tote-bag'] }, cus_b: { merqloom_saved: ['b-only'] } }
  writes = []
  deps.boundCustomer = async (_scope, identity) => ({ 'auth0|a': 'cus_a', 'auth0|b': 'cus_b' })[identity.sub] ?? null
  deps.readMetadata = async (_scope, id) => (id in store ? { ...store[id] } : null)
  deps.writeMetadata = async (_scope, id, metadata) => { writes.push(id); store[id] = metadata }
})
afterEach(() => { for (const key of Object.keys(env)) { if (kept[key] === undefined) delete process.env[key]; else process.env[key] = kept[key] } })
after(() => { deps.boundCustomer = real.bound; deps.readMetadata = real.read; deps.writeMetadata = real.write })

function sign(changes, key = Buffer.from(secret, 'hex')) {
  const payload = 'v1.' + Buffer.from(JSON.stringify({ iss: 'https://buyer.example.test/', aud: 'merqloom:buyer', store: 'store_test1', channel: 'sc_test1',
    nonce: randomBytes(32).toString('hex'), exp: Math.floor(Date.now() / 1000) + 45, sub: 'auth0|a', ...changes })).toString('base64url')
  return `Merqloom-Buyer ${payload}.${createHmac('sha256', key).update(payload).digest('hex')}`
}
function call(authorization, body = {}) {
  const res = { headers: {}, code: 200, body: undefined,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value }, status(code) { this.code = code; return this }, json(value) { this.body = value; return this } }
  return POST({ body, get: n => (n.toLowerCase() === 'authorization' ? authorization : undefined), scope: {} }, res).then(() => res)
}
const denied = res => { assert.equal(res.code, 404); assert.deepEqual(res.body, { code: 'BUYER_BINDING_UNAVAILABLE' }) }

test('merge keeps the account order, adds new handles once, and caps at 200 without dropping what the account had', () => {
  assert.deepEqual(mergeSaved(['a', 'b'], ['b', 'c', 'a', 'd']), ['a', 'b', 'c', 'd'])
  const full = Array.from({ length: savedLimit }, (_, i) => 'p' + i)
  assert.deepEqual(mergeSaved(full, ['new-one']), full)
  assert.equal(savedLimit, 200)
  assert.deepEqual(removeSaved(['a', 'b', 'c'], 'b'), ['a', 'c'])
})

test('a buyer reads only their own list, private and no-store', async () => {
  const res = await call(sign({ purpose: 'saved' }))
  assert.equal(res.code, 200)
  assert.deepEqual(res.body, { saved: ['tote-bag'] })
  assert.equal(res.headers['cache-control'], 'private, no-store')
  assert.deepEqual(writes, [])
})

test('merging the device list writes only the bound customer and keeps their other metadata', async () => {
  const res = await call(sign({ purpose: 'saved-merge', handles: ['mug', 'tote-bag'] }))
  assert.deepEqual(res.body, { saved: ['tote-bag', 'mug'] })
  assert.deepEqual(writes, ['cus_a'])
  assert.deepEqual(store.cus_a, { merqloom_work: 'none', merqloom_saved: ['tote-bag', 'mug'] })
  assert.deepEqual(store.cus_b, { merqloom_saved: ['b-only'] })
})

test('a merge that changes nothing does not write (idempotent)', async () => {
  await call(sign({ purpose: 'saved-merge', handles: ['tote-bag'] }))
  assert.deepEqual(writes, [])
})

test('removing a handle writes the shorter list', async () => {
  const res = await call(sign({ purpose: 'saved-remove', handle: 'tote-bag' }))
  assert.deepEqual(res.body, { saved: [] })
  assert.deepEqual(store.cus_a.merqloom_saved, [])
})

test('a stored list that is not a clean list of handles reads as the cleaned list', async () => {
  store.cus_a.merqloom_saved = ['ok-1', 'BAD!', 7, 'ok-1', 'ok-2']
  assert.deepEqual((await call(sign({ purpose: 'saved' }))).body, { saved: ['ok-1', 'ok-2'] })
})

test('flag off, proof off, an unbound subject, a bad signature, a body or an email: the same refusal and no write', async () => {
  for (const setup of [() => { process.env.MERQLOOM_SAVED_ITEMS_PROOF = 'no' }, () => { process.env.MERQLOOM_C1_BINDING_PROOF = 'no' }]) {
    setup(); denied(await call(sign({ purpose: 'saved' }))); Object.assign(process.env, env)
  }
  denied(await call(sign({ purpose: 'saved', sub: 'auth0|nobody' })))
  denied(await call(sign({ purpose: 'saved' }, Buffer.alloc(32))))
  denied(await call(sign({ purpose: 'saved' }), { handles: ['x'] }))
  denied(await call(sign({ purpose: 'saved', email: 'a@example.test' })))
  denied(await call(sign({ purpose: 'saved-merge', handles: ['Not A Handle'] })))
  denied(await call(sign({ purpose: 'saved-merge', handles: Array.from({ length: mergeBatch + 1 }, (_, i) => 'h' + i) })))
  denied(await call(sign({ purpose: 'saved', exp: Math.floor(Date.now() / 1000) + 120 })))
  assert.deepEqual(writes, [])
})

test('a failed write answers 503, never a list the database does not hold', async () => {
  deps.writeMetadata = async () => { throw new Error('db down') }
  const res = await call(sign({ purpose: 'saved-merge', handles: ['mug'] }))
  assert.equal(res.code, 503)
})

test('the route uses the shared binding and the native customer workflow only', () => {
  const source = readFileSync(new URL('../apps/backend/src/api/internal/buyer/saved/deps.ts', import.meta.url), 'utf8')
  assert.match(source, /from '\.\.\/orders\/binding'/)
  assert.match(source, /updateCustomersWorkflow/)
})

test('the saved and address routes share the internal buyer refusal and have body limits', () => {
  const source = readFileSync(new URL('../apps/backend/src/api/middlewares.ts', import.meta.url), 'utf8')
  assert.match(source, /buyerBindingPath = \/\^\\\/internal\\\/buyer\\\/\(\?:session\|orders\|profile\|saved\|addresses\)/)
  assert.ok(source.includes("{ matcher: '/internal/buyer/saved', method:['POST'], bodyParser:{sizeLimit:'1kb'} }"))
  assert.ok(source.includes("{ matcher: '/internal/buyer/addresses', method:['POST'], bodyParser:{sizeLimit:'2kb'} }"))
})

test('a full batch of the longest handles fits the signed header and is accepted', async () => {
  store.cus_a.merqloom_saved = []
  const long = Array.from({ length: mergeBatch }, (_, i) => (String(i).padStart(3, '0') + '-').padEnd(128, 'x'))
  const authorization = sign({ purpose: 'saved-merge', handles: long })
  assert.ok(authorization.length <= 12288, `header is ${authorization.length}`)
  const res = await call(authorization)
  assert.equal(res.code, 200)
  assert.equal(res.body.saved.length, mergeBatch)
})
