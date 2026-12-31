// MILESTONE B1 (Q): the address book route refuses every bad request with one uniform answer, before any database is touched.
// Offline, in the deps image (see ~/b1-run.sh): node --test scripts/address-book-route.test.mjs
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { afterEach, beforeEach, test } from 'node:test'
import { registerHooks } from 'node:module'

registerHooks({ resolve(specifier, context, next) { try { return next(specifier, context) } catch (error) { if (!specifier.startsWith('.')) throw error; return next(specifier + '.ts', context) } } })
const { POST } = await import('../apps/backend/src/api/internal/buyer/addresses/route.ts')

const secret = randomBytes(32).toString('hex')
const env = { MERQLOOM_ADDRESS_BOOK_PROOF: 'yes', MERQLOOM_C1_BINDING_PROOF: 'yes', MERQLOOM_C1_BINDING_SECRET: secret,
  MERQLOOM_C1_BINDING_ISSUER: 'https://buyer.example.test/', MERQLOOM_C1_BINDING_STORE: 'store_test1', MERQLOOM_C1_BINDING_CHANNEL: 'sc_test1',
  MERQLOOM_C1_BINDING_DATABASE_URL: 'postgres://x/c1_buyer_binding_fresh', DATABASE_URL: 'postgres://x/c1_buyer_binding_fresh' }
const saved = {}
beforeEach(() => { for (const key of Object.keys(env)) { saved[key] = process.env[key]; process.env[key] = env[key] } })
afterEach(() => { for (const key of Object.keys(env)) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key] } })

const address = { line1: '1 Sample Street', line2: '', city: 'Sample City', province: 'Sample Province', postal: '1000', phone: '' }
function sign(changes = {}, key = Buffer.from(secret, 'hex')) {
  const claims = { iss: 'https://buyer.example.test/', aud: 'merqloom:buyer', store: 'store_test1', channel: 'sc_test1',
    nonce: randomBytes(32).toString('hex'), exp: Math.floor(Date.now() / 1000) + 45, sub: 'auth0|synthetic-a', purpose: 'addresses', ...changes }
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url')
  return `Merqloom-Buyer v1.${payload}.${createHmac('sha256', key).update('v1.' + payload).digest('hex')}`
}

// A small request harness: no database container, so any path that reaches the DB would answer 503, not 404.
function call({ authorization, body = {} } = {}) {
  const headers = {}
  const res = { headers, code: 200, body: undefined,
    setHeader(name, value) { headers[name.toLowerCase()] = value }, status(code) { this.code = code; return this }, json(value) { this.body = value; return this } }
  const req = { body, get: name => (name.toLowerCase() === 'authorization' ? authorization : undefined), scope: {} }
  return POST(req, res).then(() => res)
}
const refused = res => { assert.equal(res.code, 404, `expected 404, got ${res.code}`); assert.deepEqual(res.body, { code: 'BUYER_BINDING_UNAVAILABLE' }) }

test('the route is off by default: the flag must be yes', async () => {
  delete process.env.MERQLOOM_ADDRESS_BOOK_PROOF
  refused(await call({ authorization: sign() }))
})

test('every answer is private, no-store', async () => {
  const res = await call({ authorization: sign({ nonce: 'not-hex' }) })
  assert.equal(res.headers['cache-control'], 'private, no-store')
})

test('no assertion, a malformed one, or a tampered one is refused as 404', async () => {
  refused(await call({}))
  refused(await call({ authorization: 'Merqloom-Buyer v1.abc.def' }))
  const good = sign()
  const tampered = good.slice(0, -1) + (good.endsWith('0') ? '1' : '0')
  refused(await call({ authorization: tampered }))
})

test('an assertion signed with another key is refused as 404', async () => {
  refused(await call({ authorization: sign({}, randomBytes(32)) }))
})

test('an expired assertion, or one more than 60 seconds ahead, is refused as 404', async () => {
  const now = Math.floor(Date.now() / 1000)
  refused(await call({ authorization: sign({ exp: now - 1 }) }))
  refused(await call({ authorization: sign({ exp: now + 61 }) }))
})

test('a body other than {} is refused as 404', async () => {
  refused(await call({ authorization: sign(), body: { anything: 1 } }))
})

test('an unknown purpose, or a profile purpose sent here, is refused as 404', async () => {
  refused(await call({ authorization: sign({ purpose: 'profile' }) }))
  refused(await call({ authorization: sign({ purpose: 'delete-everything' }) }))
})

test('a wrong audience or a foreign store or channel is refused as 404', async () => {
  refused(await call({ authorization: sign({ aud: 'other' }) }))
  refused(await call({ authorization: sign({ store: 'store_other' }) }))
  refused(await call({ authorization: sign({ channel: 'sc_other' }) }))
})

test('an add with a bad PH address is refused before any database is touched (404, not 503)', async () => {
  refused(await call({ authorization: sign({ purpose: 'address-add', makeDefault: false, address: { ...address, postal: '100' } }) }))
})

test('an add with an unknown field is refused as 404 before the database', async () => {
  refused(await call({ authorization: sign({ purpose: 'address-add', makeDefault: false, address: { ...address, email: 'x@example.test' } }) }))
})

test('edit, delete and default need a well-formed id before the database', async () => {
  refused(await call({ authorization: sign({ purpose: 'address-edit', id: '', address }) }))
  refused(await call({ authorization: sign({ purpose: 'address-delete', id: 42 }) }))
  refused(await call({ authorization: sign({ purpose: 'address-default', id: 'x'.repeat(81) }) }))
})
