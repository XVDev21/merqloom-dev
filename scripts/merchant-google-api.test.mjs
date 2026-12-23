// MG-S: merchant Google exchange (docs/handoffs/MERCHANT-GOOGLE.md, "Merchant exchange").
// Runs only inside the guarded disposable runner (scripts/merchant-google-runner.mjs). MG_API_STAGE selects:
//   pure        built provider helpers: settings and every assertion rejection, no network
//   off|partial backend without (complete) merchant Google settings: the provider is absent, passwords unchanged
//   on          native exchange: registration, login, replay, concurrency, isolation, revocation, no email linking
//   redis-down  nonce storage unavailable: the exchange fails closed, passwords still work
//   switch-off  backend restarted without the switch: existing Google sessions are refused, passwords still work
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { createOperator } from './native-admin-test-helper.mjs'

const stage = process.env.MG_API_STAGE
const require = createRequire(new URL('../apps/storefront/package.json', import.meta.url))
const run = promisify(execFile)
const origin = 'http://127.0.0.1:19000'
const issuer = 'https://merchant-issuer.test/'
const audience = 'merqloom:merchant-applicant'
const login = '/auth/merchant_applicant/merchant-google'
const register = login + '/register'
const password = '/auth/merchant_applicant/merchant-emailpass'
const state = '/tmp/mg-api-state.json'
const markers = '/tmp/mg-api-markers.txt'
const now = () => Math.floor(Date.now() / 1000)
const hex = (bytes = 32) => randomBytes(bytes).toString('hex')

function guard() {
  assert.equal(process.env.MG_API_DISPOSABLE, 'yes', 'run only in the disposable MG runner')
  const url = new URL(process.env.DATABASE_URL ?? 'invalid:')
  assert.equal(url.pathname, '/mq_mg_api', 'select the disposable MG database')
  assert.equal(process.env.MG_API_DATABASE_URL, process.env.DATABASE_URL)
  assert.match(process.env.MERQLOOM_MERCHANT_ASSERTION_SECRET ?? '', /^[a-f0-9]{64}$/)
}
async function database() {
  guard()
  const { Client } = require('pg')
  const db = new Client({ connectionString:process.env.DATABASE_URL })
  await db.connect()
  const marker = await db.query("select current_setting('merqloom.mg_api', true) as marker")
  assert.equal(marker.rows[0].marker, 'enabled', 'the database must be marked disposable before any write')
  return db
}

// The storefront's half of the private interface, reproduced for the producer tests (Addendum 1 / START pins).
function claims(overrides = {}) {
  const issued = now()
  return { v:1, aud:audience, iss:issuer, sub:'google-oauth2|' + hex(10), email:`mg-${hex(6)}@example.test`,
    email_verified:true, intent:'register', nonce:hex(), iat:issued, exp:issued + 30, ...overrides }
}
function seal(payload, { key = process.env.MERQLOOM_MERCHANT_ASSERTION_SECRET, raw } = {}) {
  const body = 'v1.' + (raw ?? Buffer.from(JSON.stringify(payload)).toString('base64url'))
  return body + '.' + createHmac('sha256', Buffer.from(key, 'hex')).update(body, 'utf8').digest('hex')
}
function call(path, { body, token, method = 'POST' } = {}) {
  return fetch(origin + path, { method, redirect:'error', headers:{
    ...(body !== undefined && { 'content-type':'application/json' }), ...(token && { authorization:'Bearer ' + token }) },
  ...(body !== undefined && { body:typeof body === 'string' ? body : JSON.stringify(body) }) })
}
const exchange = (path, payload, options) => call(path, { body:{ assertion:seal(payload, options) } })
async function refused(response, message = 'Authentication failed') {
  assert.equal(response.status, 401)
  assert.equal((await response.json()).message, message)
}
async function token(response) {
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.deepEqual(Object.keys(body), ['token'])
  return body.token
}
const actor = jwt => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()).actor_id
// Storefront convergence after a native exchange: create or confirm the applicant, then a fresh native token.
async function applicantFrom(jwt) {
  const created = await call('/merchant/applicant', { body:{}, token:jwt })
  assert.equal(created.status, 200)
  const { applicant } = await created.json()
  const fresh = await token(await call('/auth/token/refresh', { token:jwt }))
  assert.equal(actor(fresh), applicant.id)
  const read = await call('/merchant/applicant', { method:'GET', token:fresh })
  assert.equal(read.status, 200)
  assert.equal(read.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual((await read.json()).applicant, applicant)
  return { ...applicant, token:fresh }
}
async function identities(db, sub) {
  const rows = await db.query("select auth_identity_id from provider_identity where provider='merchant-google' and entity_id=$1 and deleted_at is null",
    [issuer + sub])
  return rows.rows.map(row => row.auth_identity_id)
}
function remember(...values) { writeFileSync(markers, values.join('\n') + '\n', { flag:'a', mode:0o600 }) }

if (stage === 'pure') {
  const built = new URL('../apps/backend/.medusa/server/src/providers/merchant-google/index.js', import.meta.url)
  const { merchantGoogleSettings, verifyAssertion } = createRequire(import.meta.url)(built.pathname)
  const secret = hex()
  const settings = { issuer, connection:'google-oauth2', secret, redisUrl:'redis://redis:6379' }

  test('settings: off by default, partial or malformed configuration disables Google', () => {
    const full = { MERQLOOM_MERCHANT_GOOGLE:'yes', AUTH0_DOMAIN:'merchant-issuer.test', MERQLOOM_AUTH0_GOOGLE_CONNECTION:'google-oauth2',
      MERQLOOM_MERCHANT_ASSERTION_SECRET:secret, REDIS_URL:'redis://redis:6379' }
    assert.deepEqual(merchantGoogleSettings(full), settings)
    for (const change of [{ MERQLOOM_MERCHANT_GOOGLE:undefined }, { MERQLOOM_MERCHANT_GOOGLE:'true' }, { AUTH0_DOMAIN:'' },
      { AUTH0_DOMAIN:'https://merchant-issuer.test' }, { AUTH0_DOMAIN:'merchant-issuer.test/' }, { MERQLOOM_AUTH0_GOOGLE_CONNECTION:'' },
      { MERQLOOM_AUTH0_GOOGLE_CONNECTION:'google oauth2' }, { MERQLOOM_MERCHANT_ASSERTION_SECRET:'' },
      { MERQLOOM_MERCHANT_ASSERTION_SECRET:secret.slice(1) }, { MERQLOOM_MERCHANT_ASSERTION_SECRET:secret.toUpperCase() },
      { REDIS_URL:'' }, { REDIS_URL:'http://redis:6379' }]) {
      assert.equal(merchantGoogleSettings({ ...full, ...change }), null, JSON.stringify(Object.keys(change)))
    }
  })

  test('assertion: only an exact, fresh, correctly signed merchant claim set for the requested intent is accepted', () => {
    const at = 1_900_000_000
    const good = { v:1, aud:audience, iss:issuer, sub:'google-oauth2|1234567890', email:'merchant@example.test', email_verified:true,
      intent:'login', nonce:'a'.repeat(64), iat:at, exp:at + 30 }
    const ok = (payload, options, intent = 'login', time = at) => verifyAssertion(seal(payload, { key:secret, ...options }), settings, intent, time)
    assert.deepEqual(ok(good), good)
    assert.deepEqual(ok(good, {}, 'login', at + 30), good, 'accepted up to and including exp')
    assert.deepEqual(ok({ ...good, iat:at + 5 }), { ...good, iat:at + 5 }, 'iat up to 5 s ahead')
    const rejected = {
      'after exp': [good, {}, 'login', at + 31],
      'iat more than 5 s ahead': [{ ...good, iat:at + 6, exp:at + 36 }],
      'lifetime over 30 s': [{ ...good, exp:at + 31 }],
      'exp before iat': [{ ...good, exp:at - 1 }],
      'wrong intent': [good, {}, 'register'],
      'wrong key': [good, { key:hex() }],
      'wrong audience': [{ ...good, aud:'merqloom:buyer' }],
      'wrong issuer': [{ ...good, iss:'https://other.test/' }],
      'issuer without slash': [{ ...good, iss:'https://merchant-issuer.test' }],
      'database subject': [{ ...good, sub:'auth0|1234567890' }],
      'apple subject': [{ ...good, sub:'apple|1234567890' }],
      'prefix only': [{ ...good, sub:'google-oauth2|' }],
      'subject with space': [{ ...good, sub:'google-oauth2|12 34' }],
      'oversized subject': [{ ...good, sub:'google-oauth2|' + '1'.repeat(151) }],
      'unverified email': [{ ...good, email_verified:false }],
      'string verified flag': [{ ...good, email_verified:'true' }],
      'mixed-case email': [{ ...good, email:'Merchant@example.test' }],
      'malformed email': [{ ...good, email:'merchant' }],
      'oversized email': [{ ...good, email:'m'.repeat(243) + '@example.test' }],
      'short nonce': [{ ...good, nonce:'a'.repeat(63) }],
      'uppercase nonce': [{ ...good, nonce:'A'.repeat(64) }],
      'fractional time': [{ ...good, iat:at + 0.5 }],
      'string time': [{ ...good, exp:String(at + 30) }],
      'version 2': [{ ...good, v:2 }],
      'extra claim': [{ ...good, role:'operator' }],
      'missing claim': [Object.fromEntries(Object.entries(good).filter(([key]) => key !== 'email'))],
      'array payload': [null, { raw:Buffer.from('[]').toString('base64url') }],
      'non-JSON payload': [null, { raw:Buffer.from('not json').toString('base64url') }],
    }
    for (const [name, [payload, options, intent, time]] of Object.entries(rejected)) {
      assert.equal(ok(payload, options, intent, time), null, name)
    }
    const valid = seal(good, { key:secret })
    for (const [name, raw] of Object.entries({
      'tampered payload': valid.replace(/^v1\.(.)/, (_, c) => 'v1.' + (c === 'A' ? 'B' : 'A')),
      'tampered mac': valid.slice(0, -1) + (valid.endsWith('0') ? '1' : '0'),
      'uppercase mac': valid.slice(0, -64) + valid.slice(-64).toUpperCase(),
      'v0 prefix': valid.replace(/^v1\./, 'v0.'), 'missing mac': valid.slice(0, -65), 'trailing data': valid + '.x',
      'oversized': 'v1.' + 'A'.repeat(2048) + '.' + '0'.repeat(64), 'not a string': 42,
    })) assert.equal(verifyAssertion(raw, settings, 'login', at), null, name)
  })
} else {
  test.before(() => guard())

  if (stage === 'off' || stage === 'partial') {
    test(`${stage}: the merchant Google provider is absent and every other entry is unchanged`, async () => {
      const db = await database()
      try {
        const payload = claims({ intent:'login' })
        for (const path of [login, register]) assert.equal((await exchange(path, { ...payload, intent:path === login ? 'login' : 'register' })).status, 404)
        for (const path of [login, register, login + '/callback']) assert.equal((await call(path, { method:'GET' })).status, 404)
        assert.equal((await identities(db, payload.sub)).length, 0)
        const providers = await fetch(origin + '/auth/user/providers')
        assert.deepEqual((await providers.json()).providers.map(provider => provider.id), ['emailpass'])
        const credentials = { email:`mg-password-${hex(6)}@example.test`, password:hex(16) }
        const jwt = await token(await call(password + '/register', { body:credentials }))
        const applicant = await applicantFrom(jwt)
        assert.equal(applicant.email, credentials.email)
        assert.equal(actor(await token(await call(password, { body:credentials }))), applicant.id)
      } finally { await db.end() }
    })
  }

  if (stage === 'on') {
    test('on: login never provisions; registration creates one applicant; retries and known identities converge', async () => {
      const db = await database()
      try {
        const person = claims()
        const before = (await db.query('select count(*)::int as n from merchant_applicant')).rows[0].n
        // Unknown identity at /sign-in: the distinct refusal only after a valid signed assertion, and nothing written.
        await refused(await exchange(login, { ...person, intent:'login', nonce:hex() }), 'Registration required')
        assert.equal((await identities(db, person.sub)).length, 0)
        assert.equal((await db.query('select count(*)::int as n from merchant_applicant')).rows[0].n, before)
        // New identity (register intent from the /sign-in Google control): one actorless native token, then the existing bootstrap creates the applicant.
        const first = await token(await exchange(register, person))
        assert.equal(actor(first), '')
        const applicant = await applicantFrom(first)
        assert.equal(applicant.email, person.email)
        const [identity] = await identities(db, person.sub)
        const stored = (await db.query("select provider_metadata, user_metadata from provider_identity where provider='merchant-google' and auth_identity_id=$1", [identity])).rows[0]
        assert.deepEqual(stored, { provider_metadata:{ issuer, connection:'google-oauth2' }, user_metadata:{ email:person.email } })
        // Known identity at /sign-in: a native token already bound to the applicant.
        const again = await token(await exchange(login, { ...person, intent:'login', nonce:hex() }))
        assert.equal(actor(again), applicant.id)
        // Known identity (register intent): resumes the same applicant; no duplicate identity or applicant.
        const resumed = await applicantFrom(await token(await exchange(register, { ...person, nonce:hex() })))
        assert.equal(resumed.id, applicant.id)
        assert.deepEqual(await identities(db, person.sub), [identity])
        assert.equal((await db.query('select count(*)::int as n from merchant_applicant where auth_identity_id=$1', [identity])).rows[0].n, 1)
        // Interrupted registration: identity created, applicant not yet. A later login converges on one applicant.
        const interrupted = claims()
        await token(await exchange(register, interrupted))
        const converged = await applicantFrom(await token(await exchange(login, { ...interrupted, intent:'login', nonce:hex() })))
        assert.equal((await identities(db, interrupted.sub)).length, 1)
        assert.equal((await db.query('select count(*)::int as n from merchant_applicant where id=$1', [converged.id])).rows[0].n, 1)
        writeFileSync(state, JSON.stringify({ google:{ sub:person.sub, email:person.email, id:applicant.id, token:again } }), { mode:0o600 })
        remember(person.sub, person.email, interrupted.sub, interrupted.email)
      } finally { await db.end() }
    })

    test('on: an assertion is consumed once, atomically, even under concurrent use', async () => {
      const db = await database()
      try {
        const person = claims()
        const assertion = seal(person)
        const results = await Promise.all(Array.from({ length:6 }, () => call(register, { body:{ assertion } })))
        assert.deepEqual(results.map(response => response.status).sort(), [200, 401, 401, 401, 401, 401])
        assert.equal((await identities(db, person.sub)).length, 1)
        await refused(await call(register, { body:{ assertion } }))
        // Concurrent first registrations with distinct assertions converge on one identity and one applicant.
        const racer = claims()
        const tokens = await Promise.all([0, 1, 2].map(() => exchange(register, { ...racer, nonce:hex() }).then(token)))
        assert.equal((await identities(db, racer.sub)).length, 1)
        const ids = await Promise.all(tokens.map(jwt => call('/merchant/applicant', { body:{}, token:jwt }).then(r => r.json())))
        assert.equal(new Set(ids.map(body => body.applicant.id)).size, 1)
        remember(person.sub, person.email, racer.sub, racer.email)
      } finally { await db.end() }
    })

    test('on: tampered, stale, wrong-provider and malformed exchanges write nothing and reveal nothing', async () => {
      const db = await database()
      try {
        const base = claims()
        const cases = [
          seal({ ...base, intent:'login' }), // login assertion presented for registration
          seal(base, { key:hex() }),
          seal({ ...base, aud:'merqloom:buyer' }),
          seal({ ...base, iss:'https://other.test/' }),
          seal({ ...base, sub:'auth0|' + hex(6) }),
          seal({ ...base, sub:'apple|' + hex(6) }),
          seal({ ...base, email_verified:false }),
          seal({ ...base, iat:now() - 40, exp:now() - 10 }),
          seal({ ...base, iat:now() + 20, exp:now() + 40 }),
          seal({ ...base, role:'operator' }),
        ]
        for (const assertion of cases) await refused(await call(register, { body:{ assertion } }))
        for (const body of [{}, { assertion:42 }, { assertion:'x'.repeat(2049) }, { assertion:seal(base), extra:true },
          { assertion:seal(base), callback_url:'https://attacker.test/' }, '[]', 'not json']) {
          const response = await call(register, { body })
          assert.ok([400, 401].includes(response.status), JSON.stringify(body).slice(0, 40))
        }
        assert.equal((await identities(db, base.sub)).length, 0)
      } finally { await db.end() }
    })

    test('on: actor isolation and no linking by email', async () => {
      const db = await database()
      try {
        const payload = claims()
        for (const actorType of ['customer', 'user']) {
          for (const path of ['', '/register']) {
            assert.equal((await call(`/auth/${actorType}/merchant-google${path}`, { body:{ assertion:seal(payload) } })).status, 404)
          }
        }
        for (const path of [login, register, login + '/callback', register + '/callback']) {
          assert.equal((await call(path, { method:'GET' })).status, 404)
        }
        assert.equal((await call(login + '/callback', { body:{ assertion:seal(payload) } })).status, 404)
        const providers = await fetch(origin + '/auth/user/providers')
        assert.deepEqual((await providers.json()).providers.map(provider => provider.id), ['emailpass'])
        // Same email: a password applicant and a Google applicant stay separate identities and applicants.
        const shared = `mg-shared-${hex(6)}@example.test`
        const credentials = { email:shared, password:hex(16) }
        const viaPassword = await applicantFrom(await token(await call(password + '/register', { body:credentials })))
        const google = claims({ email:shared })
        const viaGoogle = await applicantFrom(await token(await exchange(register, google)))
        assert.notEqual(viaGoogle.id, viaPassword.id)
        assert.equal(actor(await token(await call(password, { body:credentials }))), viaPassword.id)
        // A Google merchant token is never a customer or Admin credential. Store routes get a valid disposable
        // publishable key so the refusal comes from authentication, not from the missing key.
        const admin = await createOperator(db, origin, `mg-admin-${hex(6)}@example.test`, hex(16))
        const key = await call('/admin/api-keys', { token:admin, body:{ title:'MG API disposable', type:'publishable' } })
        assert.equal(key.status, 200)
        const publishable = (await key.json()).api_key.token
        for (const path of ['/admin/users/me', '/admin/products']) {
          assert.equal((await call(path, { method:'GET', token:viaGoogle.token })).status, 401, path)
        }
        const store = await fetch(origin + '/store/customers/me', { redirect:'error',
          headers:{ authorization:'Bearer ' + viaGoogle.token, 'x-publishable-api-key':publishable } })
        assert.equal(store.status, 401, '/store/customers/me')
        // A customer or Admin credential never reads the merchant applicant.
        assert.equal((await call('/merchant/applicant', { method:'GET', token:admin })).status, 401)
        remember(shared, google.sub)
      } finally { await db.end() }
    })

    test('on: assignment stays explicit; revocation holds across re-registration', async () => {
      const db = await database()
      try {
        const person = claims()
        const applicant = await applicantFrom(await token(await exchange(register, person)))
        const waiting = await call('/merchant/applicant/activation', { method:'GET', token:applicant.token })
        assert.deepEqual(await waiting.json(), { email:person.email, status:'waiting' })
        const owner = `mg-owner-${hex(6)}@example.test`
        await createOperator(db, origin, owner, hex(16))
        const ownerId = (await db.query('select id from "user" where email=$1', [owner])).rows[0].id
        const storeId = (await db.query('select id from store where deleted_at is null')).rows[0].id
        const operate = action => run('pnpm', ['--dir', 'apps/backend', 'exec', 'medusa', 'exec', './src/scripts/merchant-activation.ts'], {
          env:{ ...process.env, MERQLOOM_ACTIVATION_ACTION:action, MERQLOOM_ACTIVATION_APPLICANT_ID:applicant.id,
            MERQLOOM_ACTIVATION_STORE_ID:storeId, MERQLOOM_ACTIVATION_OWNER_ID:ownerId }, timeout:120000 })
        try {
          await operate('assign')
          const assigned = await call('/merchant/applicant/activation', { method:'GET', token:applicant.token })
          assert.equal((await assigned.json()).status, 'assigned')
          await operate('revoke')
          const revoked = await call('/merchant/applicant/activation', { method:'GET', token:applicant.token })
          assert.equal((await revoked.json()).status, 'unavailable')
          // The stable Google subject resumes the same revoked applicant; re-registration cannot undo revocation.
          const again = await applicantFrom(await token(await exchange(register, { ...person, nonce:hex() })))
          assert.equal(again.id, applicant.id)
          const still = await call('/merchant/applicant/activation', { method:'GET', token:again.token })
          assert.equal((await still.json()).status, 'unavailable')
        } finally {
          await db.query('delete from merchant_activation where applicant_id=$1', [applicant.id])
        }
        remember(person.sub, person.email)
      } finally { await db.end() }
    })
  }

  if (stage === 'redis-down') {
    test('redis-down: nonce storage failure refuses the exchange; passwords still work', async () => {
      const db = await database()
      try {
        const person = claims()
        await refused(await exchange(register, person))
        assert.equal((await identities(db, person.sub)).length, 0)
        const credentials = { email:`mg-redis-${hex(6)}@example.test`, password:hex(16) }
        const applicant = await applicantFrom(await token(await call(password + '/register', { body:credentials })))
        assert.equal(applicant.email, credentials.email)
      } finally { await db.end() }
    })
  }

  if (stage === 'switch-off') {
    test('switch-off: an existing Google session is refused at once; password sessions continue', async () => {
      assert.ok(existsSync(state), 'the on stage records a Google session first')
      const { google } = JSON.parse(readFileSync(state, 'utf8'))
      assert.equal((await call('/merchant/applicant', { method:'GET', token:google.token })).status, 401)
      assert.equal((await call('/merchant/applicant/activation', { method:'GET', token:google.token })).status, 401)
      assert.equal((await exchange(login, claims({ sub:google.sub, email:google.email, intent:'login' }))).status, 404)
      const credentials = { email:`mg-off-${hex(6)}@example.test`, password:hex(16) }
      const applicant = await applicantFrom(await token(await call(password + '/register', { body:credentials })))
      assert.equal(applicant.email, credentials.email)
    })
  }
}
