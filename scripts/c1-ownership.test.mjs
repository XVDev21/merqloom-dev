import assert from 'node:assert/strict'
import { createHmac, createHash, randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(new URL('../apps/storefront/package.json', import.meta.url))
const { Client } = require('pg')
const origin = 'http://127.0.0.1:9000'
const issuer = 'https://buyer.example.test/'
const path = '/internal/buyer/session'

test('private buyer binding handles identity, replay, concurrency and recovery', { timeout: 60_000 }, async () => {
  assert.equal(process.env.MERQLOOM_C1_BINDING_PROOF, 'yes')
  assert.equal(process.env.DATABASE_URL, process.env.MERQLOOM_C1_BINDING_DATABASE_URL)
  assert.equal(process.env.MERQLOOM_C1_BINDING_ISSUER, issuer)
  const db = new Client({ connectionString: process.env.DATABASE_URL })
  await db.connect()
  const query = async (sql, fields) => (await db.query(sql, fields)).rows
  try {
    const [database] = await query("select current_database() as name, current_setting('merqloom.c1_buyer_binding',true) as proof")
    assert.match(database.name, /^c1_buyer_binding_(fresh|upgrade)$/)
    assert.equal(database.proof, 'enabled')
    const [store] = await query('select id,default_sales_channel_id from store where deleted_at is null')
    assert.equal(store.id, process.env.MERQLOOM_C1_BINDING_STORE)
    assert.equal(store.default_sales_channel_id, process.env.MERQLOOM_C1_BINDING_CHANNEL)
    const key = Buffer.from(process.env.MERQLOOM_C1_BINDING_SECRET, 'hex')
    assert.equal(key.length, 32)
    const seed = randomBytes(6).toString('hex')
    const ref = () => randomBytes(32).toString('hex')
    const email = label => label + '-' + seed + '@example.test'
    const make = (label, changes = {}, signing = key) => {
      const claims = {
        iss: issuer, sub: seed + '|' + label, aud: 'merqloom:buyer', purpose: 'resolve',
        store: store.id, channel: store.default_sales_channel_id, session: ref(), nonce: ref(),
        exp: Math.floor(Date.now() / 1000) + 55, email: email(label), ...changes,
      }
      const payload = 'v1.' + Buffer.from(JSON.stringify(claims)).toString('base64url')
      return 'Merqloom-Buyer ' + payload + '.' + createHmac('sha256', signing).update(payload).digest('hex')
    }
    const request = (route, authorization, body = {}) => fetch(origin + route, {
      method: 'POST', headers: { 'content-type': 'application/json', ...(authorization && { authorization }) },
      body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
    })
    const send = header => request(path, header)
    const denied = async response => {
      assert.equal(response.status, 404)
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
      assert.deepEqual(await response.json(), { code: 'BUYER_BINDING_UNAVAILABLE' })
    }
    const resolved = async response => {
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
      const result = await response.json()
      assert.deepEqual(Object.keys(result), ['customerId'])
      assert.match(result.customerId, /^cus_/)
      return result.customerId
    }
    const counts = async () => (await query(`select
      (select count(*)::int from buyer_binding) as bindings,
      (select count(*)::int from buyer_binding_nonce) as nonces,
      (select count(*)::int from customer) as customers`))[0]
    const before = await counts()
    await denied(await send())
    for (const invalid of [
      { iss: 'https://other.example.test/' }, { aud: 'merchant' }, { purpose: 'transfer' }, { exp: 0 },
      { channel: 'sc_different' }, { store: 'store_different' }, { session: 'invalid' }, { role: 'admin' },
      { exp: Math.floor(Date.now() / 1000) + 600 },
    ]) await denied(await send(make('a', invalid)))
    await denied(await send(make('a', {}, randomBytes(32))))
    assert.deepEqual(await counts(), before)

    const registration = await request('/auth/merchant_applicant/merchant-emailpass/register', undefined,
      { email: email('a'), password: 'FixturePassword!' + seed })
    assert.equal(registration.status, 200)
    const applicantToken = 'Bearer ' + (await registration.json()).token
    const applicant = await request('/merchant/applicant', applicantToken)
    assert.equal(applicant.status, 200)
    await denied(await send(applicantToken))

    const replay = make('a')
    const original = await resolved(await send(replay))
    await denied(await send(replay))
    assert.equal(await resolved(await send(make('a'))), original)
    await denied(await send(make('b', { email: email('a').toUpperCase() })))
    await denied(await send(make('A', { email: email('a') })))
    const distinct = await resolved(await send(make('A', { email: email('distinct') })))
    assert.ok(distinct !== original, 'case-sensitive subjects remain separate')
    const fakeCustomerAuth = await request('/merchant/applicant', make('a'))
    assert.equal(fakeCustomerAuth.status, 401)

    const concurrent = await Promise.all(Array.from({ length: 8 }, () => send(make('concurrent'))))
    const accepted = []
    for (const response of concurrent) {
      if (response.status === 200) accepted.push(await resolved(response))
      else await denied(response)
    }
    assert.ok(accepted.length > 0)
    const repeated = await resolved(await send(make('concurrent')))
    assert.ok(accepted.every(value => value === repeated))
    const [nativeCount] = await query('select count(*)::int from customer where lower(email)=$1 and deleted_at is null', [email('concurrent')])
    assert.equal(nativeCount.count, 1)

    const shared = email('shared')
    const conflicting = await Promise.all(['left', 'right'].map(subject => send(make(subject, { email: shared }))))
    let winners = 0
    for (const response of conflicting) {
      if (response.status === 200) {
        await resolved(response)
        winners++
      } else await denied(response)
    }
    assert.equal(winners, 1)
    const [sharedCount] = await query('select count(*)::int from customer where email=$1 and deleted_at is null', [shared])
    assert.equal(sharedCount.count, 1)

    // Recreate the persisted boundary after native commit and before local finalization.
    await query('update buyer_binding set customer_id=null where customer_id=$1', [original])
    assert.equal(await resolved(await send(make('a'))), original)
    const [afterRecovery] = await query('select count(*)::int from customer where lower(email)=$1 and deleted_at is null', [email('a')])
    assert.equal(afterRecovery.count, 1)

    const missingId = 'bby_fixture_' + seed
    const contactHash = createHash('sha256').update(missingId + '\n' + email('missing')).digest('hex')
    await query('insert into buyer_binding(id,store_id,issuer,subject,contact_digest) values ($1,$2,$3,$4,$5)',
      [missingId, store.id, issuer, seed + '|missing', contactHash])
    const countsBeforeMissing = await counts()
    await denied(await send(make('missing')))
    assert.equal((await counts()).customers, countsBeforeMissing.customers)

    const existing = await resolved(await send(make('revoked')))
    await query('update buyer_binding set revoked_at=now() where customer_id=$1', [existing])
    await denied(await send(make('revoked')))
    assert.equal((await query('select customer_id from buyer_binding where customer_id=$1', [existing])).length, 1)
    assert.equal((await query('select count(*)::int from "order"'))[0].count, 0)
  } finally { await db.end() }
})
