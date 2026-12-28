import assert from 'node:assert/strict'
import { createHmac, createHash, randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import nodePath from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { completionProof, completionProofHeader } from './checkout-completion-test-helper.mjs'

const require = createRequire(new URL('../apps/storefront/package.json', import.meta.url))
const { Client } = require('pg')
const origin = 'http://127.0.0.1:9000'
const issuer = 'https://buyer.example.test/'
const path = '/internal/buyer/session'

const matrix = process.env.C1_TRANSFER_INTERRUPTION === 'matrix'

test('private buyer binding handles identity, replay, concurrency and recovery', { timeout: 60_000, skip: matrix }, async () => {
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
    if (process.env.MERQLOOM_C1_CART_TRANSFER_PROOF === 'yes' && process.env.MERQLOOM_SUPPLIER_ROUTING_PROOF === 'true') {
      const [region] = await query("select id,currency_code from region where deleted_at is null")
      const [before] = await query('select count(*)::int from guest_transfer_intent')
      const response = await request('/internal/buyer/transfer', make('combined', {
        purpose: 'transfer', cart: 'cart_synthetic', region: region.id, currency: region.currency_code,
        intent: ref(), email: undefined,
      }))
      assert.equal(response.status, 404)
      assert.deepEqual((await query('select count(*)::int from guest_transfer_intent'))[0], before)
      console.log('C1_INCOMPATIBLE_PROFILES_REJECTED')
      return
    }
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
    if (process.env.MERQLOOM_C1_CART_TRANSFER_PROOF === 'yes') {
      const [keyRow] = await query("select token from api_key where type='publishable' and deleted_at is null and revoked_at is null")
      const [region] = await query("select id,currency_code from region where deleted_at is null")
      const [variant] = await query("select id from product_variant where sku='MQ-DIRECT-TRAY' and deleted_at is null")
      const headers = { 'x-publishable-api-key': keyRow.token, 'content-type': 'application/json' }
      const native = (route, body, method = 'POST') => fetch(origin + '/store/' + route, {
        method, headers, ...(body && { body: JSON.stringify(body) }),
      })
      const makeCart = async () => {
        const response = await native('carts', { region_id: region.id, items: [{ variant_id: variant.id, quantity: 1 }] })
        assert.equal(response.status, 200)
        return (await response.json()).cart
      }
      const cart = await makeCart()
      const nativeCredentials = { email: email('native'), password: 'NativeFixture!' + seed }
      const nativeRegistration = await request('/auth/customer/emailpass/register', undefined, nativeCredentials)
      assert.equal(nativeRegistration.status, 200)
      const registered = await fetch(origin + '/store/customers', { method: 'POST',
        headers: { ...headers, authorization: 'Bearer ' + (await nativeRegistration.json()).token },
        body: JSON.stringify({ email: nativeCredentials.email }),
      })
      assert.equal(registered.status, 200)
      const nativeLogin = await request('/auth/customer/emailpass', undefined, nativeCredentials)
      assert.equal(nativeLogin.status, 200)
      const ownerBeforeNative = (await query('select customer_id from cart where id=$1', [cart.id]))[0]
      const rejectedNative = await fetch(origin + '/store/carts/' + cart.id + '/customer', { method: 'POST',
        headers: { ...headers, authorization: 'Bearer ' + (await nativeLogin.json()).token }, body: '{}',
      })
      assert.ok(rejectedNative.status >= 400 && rejectedNative.status < 500)
      assert.deepEqual((await query('select customer_id from cart where id=$1', [cart.id]))[0], ownerBeforeNative)
      const session = ref()
      const intent = ref()
      const claim = (subject = 'a', changes = {}) => {
        const claims = { iss: issuer, sub: seed + '|' + subject, aud: 'merqloom:buyer', purpose: 'transfer',
          store: store.id, channel: store.default_sales_channel_id, session, nonce: ref(), exp: Math.floor(Date.now() / 1000) + 55,
          cart: cart.id, region: region.id, currency: region.currency_code, intent, ...changes }
        const payload = 'v1.' + Buffer.from(JSON.stringify(claims)).toString('base64url')
        return request('/internal/buyer/transfer', 'Merqloom-Buyer ' + payload + '.' + createHmac('sha256', key).update(payload).digest('hex'))
      }
      assert.equal((await claim('a', { exp: 0 })).status, 404)
      assert.equal((await claim('a', { currency: region.currency_code === 'php' ? 'usd' : 'php' })).status, 404)
      const [stock] = await query(`select l.id,l.stocked_quantity from inventory_level l
        join product_variant_inventory_item vi on vi.inventory_item_id=l.inventory_item_id where vi.variant_id=$1`, [variant.id])
      await query('update inventory_level set stocked_quantity=0 where id=$1', [stock.id])
      try { assert.equal((await claim()).status, 404) }
      finally { await query('update inventory_level set stocked_quantity=$1 where id=$2', [stock.stocked_quantity, stock.id]) }
      assert.equal((await query('select count(*)::int from guest_transfer_intent where cart_id=$1', [cart.id]))[0].count, 0)
      const [before] = await query('select customer_id from cart where id=$1', [cart.id])
      const responses = await Promise.all([claim(), claim('A', { intent: ref() }), claim()])
      assert.ok(responses.every(response => [200, 404].includes(response.status)))
      const [owner] = await query('select customer_id from cart where id=$1', [cart.id])
      assert.notEqual(owner.customer_id, before.customer_id)
      const [record] = await query('select id,customer_id,completed_at from guest_transfer_intent where cart_id=$1', [cart.id])
      assert.equal(record.customer_id, owner.customer_id)
      const winner = record.id === intent ? 'a' : 'A'
      const replayed = await claim(winner, { intent: record.id })
      assert.equal(replayed.status, 200)
      assert.deepEqual(await replayed.json(), { state: 'adopted', requiresReview: true })
      const nativeReview = await native('carts/' + cart.id, undefined, 'GET')
      assert.equal(nativeReview.status, 200)
      const after = (await nativeReview.json()).cart
      assert.deepEqual([after.currency_code, after.item_subtotal], [cart.currency_code, cart.item_subtotal])
      assert.deepEqual(after.items.map(item => [item.variant_id, item.quantity]), cart.items.map(item => [item.variant_id, item.quantity]))
      assert.equal((await claim(winner, { intent: record.id, session: ref() })).status, 404)
      const [line] = await query('select id,quantity from cart_line_item where cart_id=$1 and deleted_at is null', [cart.id])
      for (const blocked of [
        await native('carts/' + cart.id + '/line-items', { variant_id: variant.id, quantity: 1 }),
        await native('carts/' + cart.id + '/line-items/' + line.id, undefined, 'DELETE'),
        await native('payment-collections', { cart_id: cart.id }),
        await native('carts/' + cart.id + '/promotions', { promo_codes: ['SYNTHETIC'] }),
        await native('carts/' + cart.id + '/taxes', {}),
      ]) assert.ok(blocked.status >= 400)
      assert.deepEqual((await query('select id,quantity from cart_line_item where cart_id=$1 and deleted_at is null', [cart.id]))[0], line)
      assert.equal((await query('select count(*)::int from cart_payment_collection where cart_id=$1', [cart.id]))[0].count, 0)
      const conflictingCart = await makeCart()
      assert.equal((await claim(winner, { cart: conflictingCart.id, intent: ref() })).status, 409)
      await query('update buyer_binding set revoked_at=now() where customer_id=$1', [record.customer_id])
      assert.equal((await claim(winner, { intent: record.id })).status, 404)
    }
    assert.equal((await query('select count(*)::int from "order"'))[0].count, 0)
  } finally { await db.end() }
})

// Preloaded into the proof server only: records released events and confirms the active lock provider.
const serverProbe = `
const fs = require('node:fs')
const { createRequire } = require('node:module')
const app = createRequire(process.cwd() + '/package.json')
const from = (entry, name, file) => {
  const inner = createRequire(app.resolve(entry)).resolve(name)
  const loaded = require(require('node:path').join(require('node:path').dirname(inner), file))
  return loaded.default || Object.values(loaded)[0]
}
const log = line => fs.appendFileSync(process.env.C1_PROBE_LOG, line + '\\n')
const Bus = from('@medusajs/medusa/event-bus-local', '@medusajs/event-bus-local', 'services/event-bus-local.js')
const release = Bus.prototype.releaseGroupedEvents
Bus.prototype.releaseGroupedEvents = async function (group) {
  for (const event of this.groupedEventsMap_.get(group) || []) log(event.name + ' ' + event.data?.id)
  return release.call(this, group)
}
const Lock = from('@medusajs/medusa/locking', '@medusajs/locking', 'providers/in-memory.js')
const acquire = Lock.prototype.acquire
Lock.prototype.acquire = async function (...input) {
  log('lock in-memory')
  return acquire.apply(this, input)
}
`

// Each hold is a BEFORE UPDATE trigger that waits on an advisory lock owned by the test.
const holds = {
  claim: ['guest_transfer_intent', cart => `new.cart_id = '${cart}' and old.admitted_at is null and new.admitted_at is not null`],
  admit: ['cart', cart => `new.id = '${cart}' and new.customer_id is distinct from old.customer_id`],
  owner: ['cart_line_item', cart => `new.cart_id = '${cart}'`],
  refreshed: ['guest_transfer_intent', cart => `new.cart_id = '${cart}' and old.refreshed_at is null and new.refreshed_at is not null`],
  finalize: ['guest_transfer_intent', cart => `new.cart_id = '${cart}' and old.completed_at is null and new.completed_at is not null`],
}
const barrier = 612190001

test('transfer survives interruption, revocation and refresh failure', { timeout: 420_000, skip: !matrix }, async t => {
  assert.equal(process.env.MERQLOOM_C1_CART_TRANSFER_PROOF, 'yes')
  assert.equal(process.env.DATABASE_URL, process.env.MERQLOOM_C1_BINDING_DATABASE_URL)
  const db = new Client({ connectionString: process.env.DATABASE_URL })
  const locker = new Client({ connectionString: process.env.DATABASE_URL })
  await db.connect()
  await locker.connect()
  const query = async (sql, fields) => (await db.query(sql, fields)).rows
  const [database] = await query("select current_database() as name, current_setting('merqloom.c1_buyer_binding',true) as proof")
  assert.match(database.name, /^c1_buyer_binding_(fresh|upgrade)$/)
  assert.equal(database.proof, 'enabled')

  const work = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'c1-matrix-'))
  const probeFile = nodePath.join(work, 'probe.cjs')
  const probeLog = nodePath.join(work, 'probe.log')
  fs.writeFileSync(probeFile, serverProbe)
  fs.writeFileSync(probeLog, '')
  const probed = () => fs.readFileSync(probeLog, 'utf8').split('\n')
  const events = cart => probed().filter(line => line === 'cart.customer_transferred ' + cart).length

  let server
  const healthy = () => fetch(origin + '/health').then(response => response.ok, () => false)
  const stop = async () => {
    if (!server) return
    const exited = new Promise(resolve => server.once('exit', resolve))
    if (server.exitCode === null && server.signalCode === null) { server.kill('SIGKILL'); await exited }
    server = undefined
  }
  const start = async () => {
    await stop()
    assert.equal(await healthy(), false, 'no other backend may serve the proof port')
    server = spawn(process.execPath, ['--require', probeFile, 'node_modules/@medusajs/cli/cli.js', 'start', '--host', '127.0.0.1', '--port', '9000'], {
      cwd: nodePath.resolve('apps/backend'), env: { ...process.env, C1_PROBE_LOG: probeLog }, stdio: 'ignore',
    })
    for (let attempt = 0; attempt < 600; attempt++) {
      if (await healthy()) return
      assert.equal(server.exitCode, null, 'backend exited during start')
      await delay(100)
    }
    assert.fail('backend did not become ready')
  }

  const key = Buffer.from(process.env.MERQLOOM_C1_BINDING_SECRET, 'hex')
  const ref = () => randomBytes(32).toString('hex')
  const seed = randomBytes(6).toString('hex')
  const sign = claims => {
    const payload = 'v1.' + Buffer.from(JSON.stringify({ iss: issuer, aud: 'merqloom:buyer', nonce: ref(),
      exp: Math.floor(Date.now() / 1000) + 55, ...claims })).toString('base64url')
    return 'Merqloom-Buyer ' + payload + '.' + createHmac('sha256', key).update(payload).digest('hex')
  }
  const post = (route, headers, body) => fetch(origin + route, { method: 'POST',
    headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(40_000) })

  const [store] = await query('select id,default_sales_channel_id from store where deleted_at is null')
  const [region] = await query('select id,currency_code from region where deleted_at is null')
  const [publishable] = await query("select token from api_key where type='publishable' and deleted_at is null and revoked_at is null")
  const [variant] = await query("select id from product_variant where sku='MQ-DIRECT-TRAY' and deleted_at is null")
  const [price] = await query(`select p.id, p.amount, p.raw_amount from price p
    join product_variant_price_set s on s.price_set_id=p.price_set_id
    where s.variant_id=$1 and p.currency_code=$2 and p.deleted_at is null`, [variant.id, region.currency_code])
  const moved = Number(price.amount) + 25
  const setPrice = (amount, raw) => query('update price set amount=$1, raw_amount=$2 where id=$3', [amount, raw, price.id])
  const movePrice = amount => setPrice(amount, { value: String(amount), precision: 20 })

  await query('create table if not exists c1_owner_audit (cart_id text, customer_id text)')
  await query(`create or replace function c1_owner_audit() returns trigger language plpgsql as $$
    begin insert into c1_owner_audit values (new.id, new.customer_id); return new; end $$`)
  await query('drop trigger if exists c1_owner_audit on cart')
  await query(`create trigger c1_owner_audit after update on cart for each row
    when (new.customer_id is distinct from old.customer_id) execute function c1_owner_audit()`)

  const hold = async (point, cart) => {
    const [table, condition] = holds[point]
    await locker.query('select pg_advisory_lock($1)', [barrier])
    await query(`create or replace function c1_hold() returns trigger language plpgsql as $$
      begin if ${condition(cart)} then perform pg_advisory_xact_lock(${barrier}); end if; return new; end $$`)
    await query(`create trigger c1_hold before update on ${table} for each row execute function c1_hold()`)
    return table
  }
  const blocked = async (event = 'advisory') => (await query(`select pid from pg_stat_activity
    where datname=current_database() and wait_event_type='Lock' and wait_event=$1`, [event])).map(row => row.pid)
  const waiting = async event => {
    for (let attempt = 0; attempt < 200; attempt++) {
      if ((await blocked(event)).length) return
      await delay(50)
    }
    assert.fail('hold was not reached')
  }
  const reached = () => waiting('advisory')
  const unhold = async () => {
    await locker.query('select pg_advisory_unlock_all()')
    for (const table of ['guest_transfer_intent', 'cart', 'cart_line_item']) {
      await query(`drop trigger if exists c1_hold on ${table}`)
      await query(`drop trigger if exists c1_fail on ${table}`)
    }
  }
  // Kill the worker while the barrier is held, then end its statement so nothing commits afterwards.
  const interrupt = async () => {
    await stop()
    for (const pid of await blocked()) await query('select pg_terminate_backend($1)', [pid])
    for (let attempt = 0; attempt < 100 && (await blocked()).length; attempt++) await delay(50)
    await unhold()
  }
  const failRefresh = async cart => {
    await query(`create or replace function c1_fail() returns trigger language plpgsql as $$
      begin if new.cart_id = '${cart}' then raise exception 'synthetic refresh failure'; end if; return new; end $$`)
    await query('create trigger c1_fail before update on cart_line_item for each row execute function c1_fail()')
  }

  let number = 0
  const prepare = async () => {
    await movePrice(Number(price.amount))
    const buyers = []
    for (const side of ['left', 'right']) {
      const sub = seed + '|' + side + ++number
      const response = await post('/internal/buyer/session', { authorization: sign({ sub, purpose: 'resolve',
        store: store.id, channel: store.default_sales_channel_id, session: ref(), email: sub.replace('|', '-') + '@example.test' }) }, {})
      assert.equal(response.status, 200)
      buyers.push({ sub, id: (await response.json()).customerId })
    }
    const response = await post('/store/carts', { 'x-publishable-api-key': publishable.token },
      { region_id: region.id, items: [{ variant_id: variant.id, quantity: 2 }] })
    assert.equal(response.status, 200)
    const cart = (await response.json()).cart.id
    await movePrice(moved)
    const session = ref()
    const intent = ref()
    const context = { cart, buyer: buyers[0], other: buyers[1], session, intent }
    context.transfer = (changes = {}) => post('/internal/buyer/transfer', { authorization: sign({
      sub: buyers[0].sub, purpose: 'transfer', store: store.id, channel: store.default_sales_channel_id, session, intent,
      cart, region: region.id, currency: region.currency_code, ...changes }) }, {})
    context.lineIds = await lineIds(cart)
    return context
  }
  const lineIds = async cart => (await query('select id from cart_line_item where cart_id=$1 and deleted_at is null order by id', [cart])).map(row => row.id)
  const state = async context => {
    const [intent] = await query('select * from guest_transfer_intent where cart_id=$1', [context.cart])
    const [cart] = await query('select customer_id from cart where id=$1', [context.cart])
    const lines = await query('select quantity::int as quantity, unit_price::float as price from cart_line_item where cart_id=$1 and deleted_at is null', [context.cart])
    const [writes] = await query('select count(*)::int from c1_owner_audit where cart_id=$1 and customer_id=$2', [context.cart, context.buyer.id])
    return { intent, owner: cart.customer_id, owned: cart.customer_id === context.buyer.id, lines, writes: writes.count }
  }
  const adopted = async response => {
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { state: 'adopted', requiresReview: true })
  }
  const denied = async response => {
    assert.equal(response.status, 404)
    assert.deepEqual(await response.json(), { code: 'BUYER_TRANSFER_UNAVAILABLE' })
  }
  const unresolved = async (context, reason) => {
    const { intent } = await state(context)
    assert.equal(intent.unresolved_reason, reason)
    assert.ok(intent.unresolved_at)
    assert.equal(intent.completed_at, null)
  }
  const revoke = context => query('update buyer_binding set revoked_at=now() where customer_id=$1', [context.buyer.id])

  // Cart edits, completion, the other buyer and another browser stay shut out, without touching the intent.
  const fenced = async context => {
    const before = await state(context)
    const headers = { 'x-publishable-api-key': publishable.token }
    const late = await post('/store/carts/' + context.cart + '/line-items', headers, { variant_id: variant.id, quantity: 1 })
    assert.ok(late.status >= 400 && late.status < 500)
    const complete = await post('/store/carts/' + context.cart + '/complete', { ...headers,
      [completionProofHeader]: completionProof(process.env.MERQLOOM_CHECKOUT_SECRET, context.cart, publishable.token) }, {})
    assert.equal(complete.status, 404)
    assert.equal((await query('select count(*)::int from order_cart where cart_id=$1', [context.cart]))[0].count, 0)
    await denied(await context.transfer({ sub: context.other.sub }))
    await denied(await context.transfer({ session: ref() }))
    assert.deepEqual(await state(context), before)
  }
  const refreshedTerms = current => assert.deepEqual(current.lines, [{ quantity: 2, price: moved }])

  const scenario = (name, run) => t.test(name, async () => {
    try {
      await start()
      await run(await prepare())
    } finally {
      await stop()
      await unhold()
      await movePrice(Number(price.amount)).catch(() => {})
      await setPrice(price.amount, price.raw_amount)
    }
  })

  // Starts a transfer and freezes it at the point.
  const freeze = async (context, point) => {
    await hold(point, context.cart)
    context.reply = context.transfer().catch(() => null)
    await reached()
  }
  const crashAt = async (context, point) => {
    await freeze(context, point)
    await interrupt()
    await context.reply
    await start()
  }

  const expected = {
    claim: { before: { admitted: false, owned: false, refreshed: false } },
    admit: { before: { admitted: true, owned: false, refreshed: false }, reason: 'owner-unconfirmed' },
    owner: { before: { admitted: true, owned: true, refreshed: false } },
    refreshed: { before: { admitted: true, owned: true, refreshed: false } },
    finalize: { before: { admitted: true, owned: true, refreshed: true } },
  }
  try {
    for (const [point, outcome] of Object.entries(expected)) {
      await scenario('worker killed at ' + point, async context => {
        await crashAt(context, point)
        const stopped = await state(context)
        assert.deepEqual({ admitted: Boolean(stopped.intent.admitted_at), owned: stopped.owned,
          refreshed: Boolean(stopped.intent.refreshed_at) }, outcome.before)
        assert.equal(stopped.intent.completed_at, null)
        await fenced(context)
        if (outcome.reason) {
          await denied(await context.transfer())
          await unresolved(context, outcome.reason)
          await denied(await context.transfer())
          assert.equal((await state(context)).writes, 0)
        } else {
          await adopted(await context.transfer())
          const done = await state(context)
          refreshedTerms(done)
          assert.ok(done.intent.completed_at && done.intent.refreshed_at && done.intent.terms_digest)
          assert.equal(done.owned, true)
          assert.equal(done.writes, 1)
          if (point === 'claim') assert.notEqual(done.intent.execution_digest, stopped.intent.execution_digest)
          await adopted(await context.transfer())
          assert.deepEqual(await state(context), done)
        }
        assert.deepEqual(await lineIds(context.cart), context.lineIds)
        await delay(200)
        // A killed worker never released its grouped event, and recovery does not invent one.
        assert.equal(events(context.cart), point === 'claim' ? 1 : 0)
        await fenced(context)
      })
    }

    await scenario('lost response after completion replays without effects', async context => {
      await adopted(await context.transfer())
      await delay(200)
      const done = await state(context)
      assert.equal(events(context.cart), 1)
      await start()
      await adopted(await context.transfer())
      await delay(200)
      assert.deepEqual(await state(context), done)
      assert.equal(events(context.cart), 1)
      await fenced(context)
      await revoke(context)
      await denied(await context.transfer())
      assert.deepEqual(await state(context), done)
    })

    for (const point of ['claim', 'admit', 'owner', 'refreshed']) {
      await scenario('buyer revoked while the live worker is held at ' + point, async context => {
        await freeze(context, point)
        await revoke(context)
        await unhold()
        await denied(await context.reply)
        await unresolved(context, 'revoked')
        const stopped = await state(context)
        assert.ok(stopped.writes <= 1)
        await start()
        await denied(await context.transfer())
        assert.deepEqual(await state(context), stopped)
      })
    }

    await scenario('revocation during finalization is ordered after it', async context => {
      await freeze(context, 'finalize')
      await locker.query("set lock_timeout='500ms'")
      await assert.rejects(locker.query('update buyer_binding set revoked_at=now() where customer_id=$1', [context.buyer.id]))
      await locker.query('set lock_timeout=0')
      await unhold()
      await adopted(await context.reply)
      await revoke(context)
      await denied(await context.transfer())
    })

    for (const point of ['claim', 'admit', 'owner', 'refreshed', 'finalize']) {
      await scenario('buyer revoked after the worker dies at ' + point, async context => {
        await crashAt(context, point)
        const stopped = await state(context)
        await revoke(context)
        await denied(await context.transfer())
        await unresolved(context, 'revoked')
        const after = await state(context)
        assert.deepEqual([after.owner, after.lines, after.writes], [stopped.owner, stopped.lines, stopped.writes])
        await denied(await context.transfer())
        assert.deepEqual(await state(context), after)
      })
    }

    await scenario('a capability rotated during a stalled admission is not admitted', async context => {
      // Pause the claim as it inserts, then queue a table lock that stops admission at its stock read,
      // which is after it has read the intent and before it updates it.
      await locker.query('select pg_advisory_lock($1)', [barrier])
      await query(`create or replace function c1_hold() returns trigger language plpgsql as $$
        begin if new.cart_id = '${context.cart}' then perform pg_advisory_xact_lock(${barrier}); end if; return new; end $$`)
      await query('create trigger c1_hold before insert on guest_transfer_intent for each row execute function c1_hold()')
      const blocker = new Client({ connectionString: process.env.DATABASE_URL })
      await blocker.connect()
      try {
        const reply = context.transfer()
        await reached()
        await blocker.query('begin')
        const locked = blocker.query('lock table inventory_level in access exclusive mode')
        await waiting('relation')
        await locker.query('select pg_advisory_unlock_all()')
        await locked
        await waiting('relation')
        // The same change a later claim makes when it rotates an unadmitted capability.
        await query('update guest_transfer_intent set execution_digest=$1 where cart_id=$2',
          [createHash('sha256').update(ref()).digest('hex'), context.cart])
        await blocker.query('commit')
        await denied(await reply)
      } finally {
        await blocker.end()
      }
      const stale = await state(context)
      assert.equal(stale.intent.admitted_at, null)
      assert.equal(stale.intent.unresolved_reason, null)
      assert.equal(stale.writes, 0)
      assert.equal(events(context.cart), 0)
      await unhold()
      await adopted(await context.transfer())
      assert.equal((await state(context)).writes, 1)
    })

    await scenario('refresh failure during transfer is compensated and unresolved', async context => {
      await failRefresh(context.cart)
      await denied(await context.transfer())
      await unhold()
      await unresolved(context, 'native-transfer-failed')
      const stopped = await state(context)
      assert.equal(stopped.owned, false, 'the native workflow reverts its own owner write')
      assert.equal(events(context.cart), 0)
      await start()
      await denied(await context.transfer())
      assert.deepEqual(await state(context), stopped)
      await fenced(context)
    })

    await scenario('refresh failure during recovery stays owned and unresolved', async context => {
      await crashAt(context, 'owner')
      await failRefresh(context.cart)
      await denied(await context.transfer())
      await unhold()
      await unresolved(context, 'refresh-failed')
      const stopped = await state(context)
      assert.equal(stopped.owned, true)
      await denied(await context.transfer())
      assert.deepEqual(await state(context), stopped)
      await fenced(context)
    })

    await scenario('terms that moved after the refresh evidence are not published', async context => {
      await crashAt(context, 'finalize')
      await movePrice(moved + 25)
      await denied(await context.transfer())
      await unresolved(context, 'terms-mismatch')
    })

    // An account cart is a guest cart from the native API that the fixture then assigns to the buyer.
    const accountCart = async (buyer, items = 1) => {
      const response = await post('/store/carts', { 'x-publishable-api-key': publishable.token },
        { region_id: region.id, ...(items && { items: [{ variant_id: variant.id, quantity: items }] }) })
      assert.equal(response.status, 200)
      const id = (await response.json()).cart.id
      await query('update cart set customer_id=$1 where id=$2', [buyer.id, id])
      return id
    }
    // Every row a transfer could touch, for the candidate and the account carts.
    const persisted = async context => ({
      intents: await query('select * from guest_transfer_intent where binding_id in (select id from buyer_binding where customer_id=any($1)) order by id',
        [[context.buyer.id, context.other.id]]),
      carts: await query('select * from cart where id=$1 or customer_id=any($2) order by id', [context.cart, [context.buyer.id, context.other.id]]),
      lines: await query(`select l.* from cart_line_item l join cart c on c.id=l.cart_id
        where c.id=$1 or c.customer_id=any($2) order by l.id`, [context.cart, [context.buyer.id, context.other.id]]),
    })
    const conflicted = async response => {
      assert.equal(response.status, 409)
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
      assert.equal(await response.text(), '{"code":"BUYER_CART_CONFLICT"}')
    }
    const unchanged = async (context, run) => {
      const before = await persisted(context)
      await run()
      await delay(200)
      assert.deepEqual(await persisted(context), before)
      assert.equal(events(context.cart), 0)
    }

    for (const [kind, items] of [['an empty', 0], ['a filled', 1]]) {
      await scenario('conflict signal with ' + kind + ' account cart writes nothing', async context => {
        const owned = await accountCart(context.buyer, items)
        const nonce = ref()
        await unchanged(context, async () => {
          await conflicted(await context.transfer({ nonce }))
          await denied(await context.transfer({ nonce }))
          await conflicted(await context.transfer())
        })
        assert.equal((await state(context)).intent, undefined)
        // A deleted cart, or one in another sales channel, is not an open account cart here.
        await query(items ? "update cart set sales_channel_id='sc_elsewhere' where id=$1"
          : 'update cart set deleted_at=now() where id=$1', [owned])
        await adopted(await context.transfer())
        assert.equal((await state(context)).writes, 1)
      })
    }

    await scenario('other denials stay neutral while a conflict exists', async context => {
      const owned = await accountCart(context.buyer)
      await accountCart(context.buyer)
      await accountCart(context.other)
      const otherRegionCurrency = region.currency_code === 'php' ? 'usd' : 'php'
      await unchanged(context, async () => {
        for (const changes of [
          { sub: context.buyer.sub + '-unbound' }, { currency: otherRegionCurrency }, { region: 'reg_different' },
          { channel: 'sc_different' }, { store: 'store_different' }, { exp: 0 }, { cart: 'cart_different' },
          // The buyer's own account cart.
          { cart: owned, intent: ref() },
        ]) await denied(await context.transfer(changes))
        // F4-R1: a cart that belongs to another registered account is answered as such to the storefront, writing nothing.
        const foreign = await context.transfer({ sub: context.other.sub, cart: owned, intent: ref() })
        assert.equal(foreign.status, 409)
        assert.equal(foreign.headers.get('cache-control'), 'private, no-store')
        assert.deepEqual(await foreign.json(), { code: 'BUYER_CART_FOREIGN' })
        await query('update cart set completed_at=now() where id=$1', [context.cart])
        await denied(await context.transfer())
        await query('update cart set completed_at=null where id=$1', [context.cart])
        await revoke(context)
        await denied(await context.transfer())
        await query('update buyer_binding set revoked_at=null where customer_id=$1', [context.buyer.id])
      })
    })

    await scenario('a claimed intent reports conflict without rotating, and stays neutral when its lines changed', async context => {
      await crashAt(context, 'claim')
      await accountCart(context.buyer)
      await accountCart(context.other)
      await unchanged(context, async () => {
        await conflicted(await context.transfer())
        await denied(await context.transfer({ sub: context.other.sub }))
      })
      await query('update cart_line_item set quantity=3 where cart_id=$1', [context.cart])
      await unchanged(context, async () => denied(await context.transfer()))
    })

    for (const [point, after] of [['admit', 'unresolved'], ['owner', 'completed']]) {
      await scenario('an intent admitted at ' + point + ' never reports conflict', async context => {
        await crashAt(context, point)
        await accountCart(context.buyer)
        const response = await context.transfer()
        if (after === 'completed') {
          await adopted(response)
          await adopted(await context.transfer())
        } else await denied(response)
        if (after === 'unresolved') await denied(await context.transfer())
        const current = await state(context)
        assert.ok(after === 'completed' ? current.intent.completed_at : current.intent.unresolved_at)
      })
    }

    assert.ok(probed().includes('lock in-memory'), 'the in-memory lock provider served the proof')
  } finally {
    await stop()
    await unhold()
    await query('drop trigger if exists c1_owner_audit on cart')
    await query('drop function if exists c1_owner_audit()')
    await query('drop table if exists c1_owner_audit')
    await query('drop function if exists c1_hold()')
    await query('drop function if exists c1_fail()')
    await locker.end()
    await db.end()
  }
})
