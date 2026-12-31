// ACCOUNT-1 (Q, Addendum B1): disposable bound-buyer cases for /internal/buyer/profile. Runs ONLY inside the disposable dx-a worker
// that holds /tmp/dxa-env.sh and the c6 fixture (scripts/account-profile-db-runner.mjs builds that command). Synthetic buyers and data only.
//   node --test scripts/profile-route-db.test.mjs
// Binding is made the native way: a signed /internal/buyer/session "resolve" per synthetic subject, the same step a sign-in takes.
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { after, before, test } from 'node:test'
import { backend, connect, fixture } from './c6-fixtures.mjs'

const secret = () => Buffer.from(process.env.MERQLOOM_C1_BINDING_SECRET ?? process.env.C6_BINDING_SECRET, 'hex')
const hex = () => randomBytes(32).toString('hex')
const A = 'auth0|synthetic-profile-a', B = 'auth0|synthetic-profile-b', UNBOUND = 'auth0|synthetic-profile-unbound'
const EMAIL_A = 'synthetic-profile-a@example.test', EMAIL_B = 'synthetic-profile-b@example.test'
const empty = { firstName: '', lastName: '', phone: '', work: 'none', company: '', address: null }
const full = {
  firstName: 'Synthetic', lastName: 'Shopper', phone: '+639170001234', work: 'company', company: 'Test Trading Co',
  address: { line1: '100 Test Road', line2: '', city: 'Test City', province: 'NCR', postal: '1000' },
}
const cleared = { firstName: '', lastName: '', phone: '', work: 'none', company: '', address: null }
const other = { firstName: 'Second', lastName: 'Tester', phone: '', work: 'self-employed', company: '', address: null }

// One signed assertion per call; the header is returned so a replay can send the same one again.
function assertion(changes) {
  const facts = fixture()
  const payload = 'v1.' + Buffer.from(JSON.stringify({ iss: 'https://buyer.example.test/', aud: 'merqloom:buyer',
    store: facts.storeId, channel: facts.channelId, nonce: hex(), exp: Math.floor(Date.now() / 1000) + 45, ...changes })).toString('base64url')
  return `Merqloom-Buyer ${payload}.${createHmac('sha256', secret()).update(payload).digest('hex')}`
}
async function post(path, header) {
  const response = await fetch(backend + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: header },
    body: '{}', signal: AbortSignal.timeout(30000) })
  const text = await response.text()
  return { status: response.status, text, body: (() => { try { return JSON.parse(text) } catch { return null } })(), cache: response.headers.get('cache-control') }
}
const read = sub => post('/internal/buyer/profile', assertion({ sub, purpose: 'profile' }))
const update = (sub, profile) => post('/internal/buyer/profile', assertion({ sub, purpose: 'profile-update', profile }))
async function bind(sub, email) {
  const answer = await post('/internal/buyer/session', assertion({ sub, purpose: 'resolve', session: hex(), email }))
  assert.equal(answer.status, 200, `binding ${sub} answered ${answer.status}`)
  assert.equal(typeof answer.body?.customerId, 'string', `binding ${sub} gave a customer id`)
  return answer.body.customerId
}
const deny = result => {
  assert.equal(result.status, 404, 'the one deny answer')
  assert.equal(JSON.parse(result.text).code, 'BUYER_BINDING_UNAVAILABLE')
}

let db, customerA, customerB
before(async () => {
  db = await connect()
  customerA = await bind(A, EMAIL_A)
  customerB = await bind(B, EMAIL_B)
})
after(async () => { await db?.end() })

test('setup: two synthetic subjects are bound natively to two distinct customers, and an unbound subject is denied', async () => {
  assert.notEqual(customerA, customerB, 'distinct customers')
  const { rows } = await db.query('select id, email from customer where id = any($1)', [[customerA, customerB]])
  assert.equal(rows.length, 2)
  assert.equal(rows.find(row => row.id === customerA).email, EMAIL_A, 'the bound email is the synthetic one')
  deny(await read(UNBOUND))
})

test('the initial record is empty for both subjects, with the no-store answer', async () => {
  for (const sub of [A, B]) {
    const result = await read(sub)
    assert.equal(result.status, 200)
    assert.equal(result.cache, 'private, no-store')
    assert.deepEqual(result.body, { profile: empty })
  }
})

test('an update is answered with the stored profile and read back exactly', async () => {
  const result = await update(A, full)
  assert.equal(result.status, 200)
  assert.equal(result.cache, 'private, no-store')
  assert.deepEqual(result.body, { profile: full })
  assert.deepEqual((await read(A)).body, { profile: full })
})

test('the email is never changed by a profile update (read natively before and after)', async () => {
  const email = async () => (await db.query('select email from customer where id = $1', [customerA])).rows[0].email
  const before = await email()
  await update(A, { ...full, firstName: 'Synthetic2' })
  assert.equal(await email(), before)
  assert.equal(before, EMAIL_A)
  assert.equal((await read(A)).body.profile.firstName, 'Synthetic2')
  await update(A, full)
})

test('isolation: B sees none of A\'s details, and B\'s own update does not change A', async () => {
  assert.deepEqual((await read(B)).body, { profile: empty })
  const written = await update(B, other)
  assert.deepEqual(written.body, { profile: other })
  assert.deepEqual((await read(A)).body, { profile: full }, 'A is unchanged by B')
  assert.deepEqual((await read(B)).body, { profile: other }, 'B reads its own record')
})

test('replay: the same signed assertion works once; the second use is denied and writes nothing', async () => {
  const header = assertion({ sub: A, purpose: 'profile-update', profile: other })
  const first = await post('/internal/buyer/profile', header)
  assert.equal(first.status, 200)
  assert.deepEqual(first.body, { profile: other })
  deny(await post('/internal/buyer/profile', header))
  assert.deepEqual((await read(A)).body, { profile: other }, 'the replay wrote nothing')
  await update(A, full)
})

test('a refused value (5-digit postal) is denied and leaves the stored record unchanged', async () => {
  const bad = { ...full, address: { ...full.address, postal: '10001' } }
  deny(await update(A, bad))
  assert.deepEqual((await read(A)).body, { profile: full })
})

test('clear: both subjects can empty their record, and the cleared state is read back', async () => {
  for (const sub of [A, B]) {
    assert.deepEqual((await update(sub, cleared)).body, { profile: cleared })
    assert.deepEqual((await read(sub)).body, { profile: cleared })
  }
})

test('cleanup: after the clear both records are empty, and no marked address remains for either customer', async () => {
  const { rows } = await db.query("select count(*)::int as n from customer_address where customer_id = any($1) and metadata->>'merqloom_profile' = 'true' and deleted_at is null", [[customerA, customerB]])
  assert.equal(rows[0].n, 0)
  assert.deepEqual((await read(A)).body, { profile: cleared })
  assert.deepEqual((await read(B)).body, { profile: cleared })
})
