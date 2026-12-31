// MILESTONE B1-Q2 (Q): disposable bound-buyer cases for the address book route. Runs ONLY inside the dx-a worker, after the profile
// DB file, with MERQLOOM_ADDRESS_BOOK_PROOF=yes set on the disposable backend (scripts/dx-a-runner.mjs --profile). Synthetic data only.
//   node --test scripts/address-book-route-db.test.mjs
// Every case reads the rows back from customer_address and customer.metadata; no case trusts the route's answer alone.
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { after, before, test } from 'node:test'
import { backend, connect, fixture } from './c6-fixtures.mjs'

const secret = () => Buffer.from(process.env.MERQLOOM_C1_BINDING_SECRET ?? process.env.C6_BINDING_SECRET, 'hex')
const hex = () => randomBytes(32).toString('hex')
const A = 'auth0|synthetic-book-a', B = 'auth0|synthetic-book-b'
const EMAIL_A = 'synthetic-book-a@example.test', EMAIL_B = 'synthetic-book-b@example.test'
const addr = (n, extra = {}) => ({ line1: `${n} Test Road`, line2: '', city: 'Test City', province: 'NCR', postal: '1000', phone: '', ...extra })
const profileFull = { firstName: 'Synthetic', lastName: 'Shopper', phone: '', work: 'none', company: '', address: { line1: '900 Profile Road', line2: '', city: 'Test City', province: 'NCR', postal: '1000' } }
const profileCleared = { firstName: '', lastName: '', phone: '', work: 'none', company: '', address: null }

function assertion(changes) {
  const facts = fixture()
  const payload = 'v1.' + Buffer.from(JSON.stringify({ iss: 'https://buyer.example.test/', aud: 'merqloom:buyer',
    store: facts.storeId, channel: facts.channelId, nonce: hex(), exp: Math.floor(Date.now() / 1000) + 45, ...changes })).toString('base64url')
  return `Merqloom-Buyer ${payload}.${createHmac('sha256', secret()).update(payload).digest('hex')}`
}
async function post(path, header, body = '{}') {
  const response = await fetch(backend + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: header },
    body, signal: AbortSignal.timeout(30000) })
  const text = await response.text()
  return { status: response.status, text, body: (() => { try { return JSON.parse(text) } catch { return null } })(), cache: response.headers.get('cache-control') }
}
const book = (sub, changes) => post('/internal/buyer/addresses', assertion({ sub, ...changes }))
const list = sub => book(sub, { purpose: 'addresses' })
const add = (sub, address, makeDefault = false) => book(sub, { purpose: 'address-add', makeDefault, address })
const edit = (sub, id, address) => book(sub, { purpose: 'address-edit', id, address })
const del = (sub, id) => book(sub, { purpose: 'address-delete', id })
const makeDefault = (sub, id) => book(sub, { purpose: 'address-default', id })
const profileUpdate = (sub, profile) => post('/internal/buyer/profile', assertion({ sub, purpose: 'profile-update', profile }))
const profileRead = sub => post('/internal/buyer/profile', assertion({ sub, purpose: 'profile' }))
async function bind(sub, email) {
  const answer = await post('/internal/buyer/session', assertion({ sub, purpose: 'resolve', session: hex(), email }))
  assert.equal(answer.status, 200, `binding ${sub} answered ${answer.status}`)
  return answer.body.customerId
}
const deny = result => { assert.equal(result.status, 404, 'the one deny answer'); assert.equal(JSON.parse(result.text).code, 'BUYER_BINDING_UNAVAILABLE') }

// The database is the judge: the rows for one customer, read natively.
const rows = async customer => (await db.query(`select id, address_1, metadata, deleted_at, created_at from customer_address
  where customer_id = $1 order by created_at, id`, [customer])).rows
const marked = async customer => (await rows(customer)).filter(row => row.metadata?.merqloom_profile === true && !row.deleted_at)
const snapshot = async customer => JSON.stringify((await rows(customer)).map(row => [row.id, row.address_1, row.metadata, row.deleted_at]))

let db, customerA, customerB
before(async () => {
  db = await connect()
  customerA = await bind(A, EMAIL_A)
  customerB = await bind(B, EMAIL_B)
})
after(async () => { await db?.end() })

test('setup: two synthetic buyers are bound to distinct customers; the book starts empty for each', async () => {
  assert.notEqual(customerA, customerB)
  const result = await list(A)
  assert.equal(result.status, 200)
  assert.deepEqual(result.body, { addresses: [] })
  assert.equal(result.cache, 'private, no-store')
  assert.equal((await rows(customerA)).length, 0)
})

test('add: the first address is the default; the DB row carries the marker', async () => {
  const result = await add(A, addr(101))
  assert.equal(result.status, 200)
  assert.equal(result.body.addresses.length, 1)
  assert.equal(result.body.addresses[0].default, true)
  const stored = await rows(customerA)
  assert.equal(stored.length, 1)
  assert.equal(stored[0].metadata.merqloom_profile, true, 'the DB marker is set on the first address')
})

test('isolation: B lists none of A\'s addresses, and a B write never changes A', async () => {
  assert.deepEqual((await list(B)).body, { addresses: [] })
  const aBefore = await snapshot(customerA)
  await add(B, addr(201))
  assert.equal(await snapshot(customerA), aBefore, 'A\'s rows are unchanged by B')
  assert.equal((await rows(customerB)).length, 1)
})

test('isolation: B cannot edit, delete or set default on A\'s address id; the answer is 404 and A\'s row is unchanged', async () => {
  const aId = (await rows(customerA))[0].id
  const aBefore = await snapshot(customerA)
  deny(await edit(B, aId, addr(999)))
  deny(await del(B, aId))
  deny(await makeDefault(B, aId))
  assert.equal(await snapshot(customerA), aBefore, 'A\'s row is unchanged after B\'s three refused writes')
})

test('tampered: a tampered assertion answers 404 and writes nothing', async () => {
  const before = await snapshot(customerA)
  const good = assertion({ sub: A, purpose: 'address-add', makeDefault: false, address: addr(102) })
  const tampered = good.slice(0, -1) + (good.endsWith('0') ? '1' : '0')
  deny(await post('/internal/buyer/addresses', tampered))
  assert.equal(await snapshot(customerA), before, 'the tampered add wrote nothing')
})

test('expired and over-window assertions answer 404 and write nothing', async () => {
  const before = await snapshot(customerA)
  const now = Math.floor(Date.now() / 1000)
  deny(await post('/internal/buyer/addresses', assertion({ sub: A, purpose: 'address-add', makeDefault: false, address: addr(103), exp: now - 1 })))
  deny(await post('/internal/buyer/addresses', assertion({ sub: A, purpose: 'address-add', makeDefault: false, address: addr(104), exp: now + 61 })))
  assert.equal(await snapshot(customerA), before, 'neither expired nor future assertion wrote anything')
})

test('replay: the same signed add works once; the second use is 404 and writes nothing', async () => {
  const header = assertion({ sub: A, purpose: 'address-add', makeDefault: false, address: addr(105) })
  const first = await post('/internal/buyer/addresses', header)
  assert.equal(first.status, 200)
  const count = (await rows(customerA)).length
  deny(await post('/internal/buyer/addresses', header))
  assert.equal((await rows(customerA)).length, count, 'the replay added nothing')
})

test('the 11th address is refused: the book holds 10 rows and the 11th answers 404', async () => {
  for (let n = (await rows(customerA)).length; n < 10; n++) {
    assert.equal((await add(A, addr(110 + n))).status, 200, `add ${n + 1}`)
  }
  assert.equal((await rows(customerA)).length, 10)
  const before = await snapshot(customerA)
  deny(await add(A, addr(120)))
  assert.equal(await snapshot(customerA), before, 'the 11th wrote nothing')
})

test('default invariants: exactly one marked address exists after the adds and a set default', async () => {
  const target = (await rows(customerA))[4].id
  assert.equal((await makeDefault(A, target)).status, 200)
  const flagged = await marked(customerA)
  assert.equal(flagged.length, 1, 'exactly one marked row in the DB')
  assert.equal(flagged[0].id, target, 'the marked row is the chosen one')
})

test('profile-marker: after set default, the profile route reads the same address', async () => {
  const chosen = await marked(customerA)
  const profile = await profileRead(A)
  assert.equal(profile.status, 200)
  assert.equal(profile.body.profile.address.line1, chosen[0].address_1, 'the profile address is the book default')
})

test('the default cannot be deleted: 404 and the row stays', async () => {
  const chosen = (await marked(customerA))[0]
  const before = await snapshot(customerA)
  deny(await del(A, chosen.id))
  assert.equal(await snapshot(customerA), before)
})

test('list-over-cap: a book of more than 10 stored rows still lists with 200; only adds are refused', async () => {
  await db.query(`insert into customer_address (id, customer_id, address_1, address_2, city, province, postal_code, country_code, metadata, created_at, updated_at)
    select 'caddr_synth_' || n, $1, 'Extra Road ' || n, '', 'Test City', 'NCR', '1000', 'ph', '{}'::jsonb, now(), now() from generate_series(1, 3) n`, [customerA])
  const result = await list(A)
  assert.equal(result.status, 200, 'a list over 10 still answers')
  assert.equal(result.body.addresses.length, (await rows(customerA)).filter(row => !row.deleted_at).length)
  deny(await add(A, addr(130)))
})

test('profile-cleared-two: the profile clears its address with two book addresses; the list shows one default and set default marks exactly one', async () => {
  const sub = 'auth0|synthetic-book-c'
  const c = await bind(sub, 'synthetic-book-c@example.test')
  await add(sub, addr(301))
  await add(sub, addr(302))
  await add(sub, addr(303))
  assert.equal((await profileUpdate(sub, profileFull)).status, 200)
  assert.equal((await profileUpdate(sub, profileCleared)).status, 200)
  assert.equal((await marked(c)).length, 0, 'the profile clear removed the marked address')
  const listed = await list(sub)
  assert.equal(listed.status, 200)
  assert.equal(listed.body.addresses.filter(item => item.default).length, 1, 'exactly one reported default')
  const other = listed.body.addresses.find(item => !item.default).id
  assert.equal((await makeDefault(sub, other)).status, 200, 'set default works after the clear')
  assert.equal((await marked(c)).length, 1, 'exactly one marked row after set default')
})
