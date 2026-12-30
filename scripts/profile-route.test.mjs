// PROFILE lane Q: the buyer profile route refuses every bad assertion with one answer, before any database is touched.
// Offline, inside the dependency image with the worktree mounted at /workspace/q so packages resolve:
//   docker run --rm --network none -v <worktree>:/workspace/q:ro --entrypoint node <deps image> --test /workspace/q/scripts/profile-route.test.mjs
// The disposable bound-buyer cases (read, update, clear, another buyer, revoked) are in scripts/profile-route-db.test.mjs and need the disposable worker.
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, afterEach, beforeEach, test } from 'node:test'
import { registerHooks } from 'node:module'

// Medusa's build resolves extensionless imports; plain Node ESM does not. Try the .ts file when the plain path fails.
registerHooks({ resolve(specifier, context, next) { try { return next(specifier, context) } catch (error) { if (!specifier.startsWith('.')) throw error; return next(specifier + '.ts', context) } } })
const { POST } = await import('../apps/backend/src/api/internal/buyer/profile/route.ts')

const secret = randomBytes(32).toString('hex')
const env = { MERQLOOM_C1_BINDING_PROOF: 'yes', MERQLOOM_C1_BINDING_SECRET: secret, MERQLOOM_C1_BINDING_ISSUER: 'https://buyer.example.test/',
  MERQLOOM_C1_BINDING_STORE: 'store_test1', MERQLOOM_C1_BINDING_CHANNEL: 'sc_test1', MERQLOOM_C1_BINDING_DATABASE_URL: 'postgres://x/c1_buyer_binding_fresh', DATABASE_URL: 'postgres://x/c1_buyer_binding_fresh' }
const saved = {}
beforeEach(() => { for (const key of Object.keys(env)) { saved[key] = process.env[key]; process.env[key] = env[key] } })
afterEach(() => { for (const key of Object.keys(env)) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key] } })

function sign(changes, key = Buffer.from(secret, 'hex')) {
  const payload = 'v1.' + Buffer.from(JSON.stringify({ iss: 'https://buyer.example.test/', aud: 'merqloom:buyer', store: 'store_test1', channel: 'sc_test1',
    nonce: randomBytes(32).toString('hex'), exp: Math.floor(Date.now() / 1000) + 45, sub: 'auth0|synthetic-a', ...changes })).toString('base64url')
  return `Merqloom-Buyer ${payload}.${createHmac('sha256', key).update(payload).digest('hex')}`
}
const profile = { firstName: 'Ana', lastName: 'Cruz', phone: '+639171234567', work: 'none', company: '', address: null }

function call({ authorization, body = {} } = {}) {
  const headers = {}
  const res = { headers, code: 200, body: undefined,
    setHeader(name, value) { headers[name.toLowerCase()] = value }, status(code) { this.code = code; return this }, json(value) { this.body = value; return this } }
  const req = { body, get: name => (name.toLowerCase() === 'authorization' ? authorization : undefined), scope: {} }
  return POST(req, res).then(() => res)
}

test('the route answers private, no-store on every refusal', async () => {
  const res = await call({ authorization: sign({ purpose: 'profile' }) })
  assert.equal(res.headers['cache-control'], 'private, no-store')
})

test('with the proof switched off every call gets the one deny answer', async () => {
  process.env.MERQLOOM_C1_BINDING_PROOF = 'no'
  const res = await call({ authorization: sign({ purpose: 'profile' }) })
  assert.equal(res.code, 404)
  assert.deepEqual(res.body, { code: 'BUYER_BINDING_UNAVAILABLE' })
})

test('a missing, malformed or wrongly keyed assertion gets the same deny answer', async () => {
  for (const authorization of [undefined, 'Merqloom-Buyer nope', sign({ purpose: 'profile' }, Buffer.alloc(32))]) {
    const res = await call({ authorization })
    assert.equal(res.code, 404)
    assert.deepEqual(res.body, { code: 'BUYER_BINDING_UNAVAILABLE' })
  }
})

test('an assertion carrying an email is refused: email is never an input', async () => {
  const res = await call({ authorization: sign({ purpose: 'profile', email: 'x@example.test' }) })
  assert.equal(res.code, 404)
})

test('an update that is not signed with the whole profile in the assertion is refused', async () => {
  const res = await call({ authorization: sign({ purpose: 'profile-update', profile: { ...profile, phone: 'not a number' } }) })
  assert.equal(res.code, 404)
})

test('a request body other than an empty object is refused', async () => {
  const res = await call({ authorization: sign({ purpose: 'profile' }), body: { email: 'x@example.test' } })
  assert.equal(res.code, 404)
})

// The write side: the email is never written and no values are logged. Read as text, so it is checked offline.
test('the route writes only the profile fields, never the email, and logs nothing', () => {
  const route = readFileSync(new URL('../apps/backend/src/api/internal/buyer/profile/route.ts', import.meta.url), 'utf8')
  const deps = readFileSync(new URL('../apps/backend/src/api/internal/buyer/profile/deps.ts', import.meta.url), 'utf8')
  const update = route.slice(route.indexOf('const update = (row'), route.indexOf('const current'))
  assert.ok(update.includes('first_name') && update.includes('last_name') && update.includes('phone') && update.includes('company_name'), 'the four customer fields')
  assert.ok(!/\bemail\b/.test(update) && !/\bemail\b/.test(deps), 'the email is never written')
  assert.ok(!/console\.|logger\.|\.log\(/.test(route + deps), 'nothing is logged')
  assert.ok(deps.includes('updateCustomersWorkflow') && deps.includes('createCustomerAddressesWorkflow'), 'the native workflows are the only writers')
})

// Medusa writes go through deps only. Tests replace them, so each failure path runs offline.
const { deps } = await import('../apps/backend/src/api/internal/buyer/profile/deps.ts')
const realWrites = { ...deps.writes }
const realBound = deps.boundCustomer
const saw = { updates: [], deletes: [], creates: [], updatesAddress: [] }
let stored = null
function fakeScope() {
  return { resolve: () => ({ graph: async () => ({ data: [structuredClone(stored)] }) }) }
}
function reset(row, { failCreate = false } = {}) {
  stored = row
  saw.updates = []; saw.deletes = []; saw.creates = []; saw.updatesAddress = []
  deps.boundCustomer = async () => 'cus_1'
  deps.writes = {
    updateCustomers: async (_s, input) => { saw.updates.push(input.update) },
    deleteAddresses: async (_s, ids) => { saw.deletes.push(...ids) },
    updateAddress: async (_s, id, update) => { saw.updatesAddress.push({ id, update }) },
    createAddress: async (_s, address) => { if (failCreate) throw new Error('address step failed'); saw.creates.push(address) },
  }
}
after(() => { deps.writes = realWrites; deps.boundCustomer = realBound })
const names = { id: 'cus_1', first_name: 'Old', last_name: 'Name', phone: null, company_name: null, metadata: {}, addresses: [] }
const marker = id => ({ id, address_1: '1 Old St', address_2: '', city: 'Manila', province: 'NCR', postal_code: '1000', metadata: { merqloom_profile: true } })
const wanted = { ...profile, firstName: 'Ana', address: { line1: '1 Rizal St', line2: '', city: 'Manila', province: 'NCR', postal: '1000' } }
function post(assertion) {
  const headers = {}
  const res = { headers, code: 200, body: undefined, setHeader(n, v) { headers[n.toLowerCase()] = v }, status(c) { this.code = c; return this }, json(v) { this.body = v; return this } }
  return POST({ body: {}, get: n => (n.toLowerCase() === 'authorization' ? sign(assertion) : undefined), scope: fakeScope() }, res).then(() => res)
}

test('a failed address step puts the previous names back, and the answer is unavailable', async () => {
  reset(names, { failCreate: true })
  const res = await post({ purpose: 'profile-update', profile: wanted })
  assert.equal(res.code, 503)
  assert.equal(res.body?.profile, undefined)
  assert.equal(saw.updates.length, 2, 'the names are written, then restored')
  assert.equal(saw.updates[1].first_name, 'Old')
})

test('update acts on every marked address: the first is updated and the extras are deleted', async () => {
  reset({ ...names, addresses: [marker('addr_1'), marker('addr_2')] })
  const res = await post({ purpose: 'profile-update', profile: wanted })
  assert.equal(res.code, 200)
  assert.equal(saw.updatesAddress[0].id, 'addr_1')
  assert.deepEqual(saw.deletes, ['addr_2'])
})

test('clear removes every marked address', async () => {
  reset({ ...names, addresses: [marker('addr_1'), marker('addr_2')] })
  const res = await post({ purpose: 'profile-update', profile: { ...profile, firstName: 'Ana', address: null } })
  assert.equal(res.code, 200)
  assert.deepEqual(saw.deletes.sort(), ['addr_1', 'addr_2'])
})

test('shopperProfile posts both purposes to the one profile route that exists', () => {
  const ownership = readFileSync(new URL('../apps/storefront/src/app/store/account/ownership.ts', import.meta.url), 'utf8')
  assert.ok(ownership.includes("call(config, 'profile', { sub: buyer.sub, ...claims })"), 'the call posts to profile')
  assert.ok(!ownership.includes('call(config, claims.purpose'), 'no call posts to a route named after the purpose')
})

// U's review of a6a3344: a company name the profile did not write is kept, and a rollback sets the work marker explicitly.
test('saving with no company keeps a company name the profile did not write', async () => {
  reset({ ...names, company_name: 'Acme Trading', metadata: {} })
  const res = await post({ purpose: 'profile-update', profile: { ...wanted, work: 'none', company: '' } })
  assert.equal(res.code, 200)
  assert.equal(saw.updates[0].company_name, 'Acme Trading')
})

test('the rollback sets the work marker explicitly, so it clears a new marker whether metadata merges or replaces', async () => {
  reset({ ...names, metadata: {} }, { failCreate: true })
  await post({ purpose: 'profile-update', profile: { ...wanted, work: 'company', company: 'Acme' } })
  assert.equal(saw.updates[1].metadata.merqloom_work, null)
})
