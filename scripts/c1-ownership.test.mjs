import assert from 'node:assert/strict'
import { createHmac, createHash, randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { completionProof, completionProofHeader } from './checkout-completion-test-helper.mjs'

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
    const interruption = process.env.C1_TRANSFER_INTERRUPTION
    if (interruption) {
      assert.equal(process.env.MERQLOOM_C1_CART_TRANSFER_PROOF, 'yes')
      assert.ok(['hold', 'recover'].includes(interruption))
      const fixtureId = process.env.C1_TRANSFER_CASE
      assert.match(fixtureId ?? '', /^[a-f0-9]$/)
      const intent = fixtureId.repeat(64)
      const fixedSession = 'd'.repeat(64)
      const left = 'interrupt-left-' + fixtureId
      const right = 'interrupt-right-' + fixtureId
      const transfer = (cart, region, currency, subject = left) => request('/internal/buyer/transfer',
        make('unused', { sub: subject, purpose: 'transfer', cart, region, currency, session: fixedSession, intent, email: undefined }))
      let cart
      let region
      if (interruption === 'hold') {
        await resolved(await send(make('unused', { sub: left, email: left + '@example.test' })))
        await resolved(await send(make('unused', { sub: right, email: right + '@example.test' })))
        const [keyRow] = await query("select token from api_key where type='publishable' and deleted_at is null and revoked_at is null")
        const [selectedRegion] = await query("select id,currency_code from region where deleted_at is null")
        region = selectedRegion
        const [variant] = await query("select id from product_variant where sku='MQ-DIRECT-TRAY' and deleted_at is null")
        const response = await fetch(origin+'/store/carts', { method: 'POST',
          headers: { 'x-publishable-api-key': keyRow.token, 'content-type': 'application/json' },
          body: JSON.stringify({ region_id: region.id, items: [{ variant_id: variant.id, quantity: 1 }] }) })
        assert.equal(response.status, 200)
        cart = (await response.json()).cart.id
        await query(`create function c1_transfer_pause() returns trigger language plpgsql as $$
          begin
            if new.id = repeat('${fixtureId}',64) and old.completed_at is null and new.completed_at is not null then
              perform pg_advisory_xact_lock(612180002);
            end if;
            return new;
          end $$`)
        await query(`create trigger c1_transfer_pause before update on guest_transfer_intent
          for each row execute function c1_transfer_pause()`)
        const first = transfer(cart, region.id, region.currency_code).catch(() => null)
        let reached = false
        for (let attempt = 0; attempt < 80; attempt++) {
          const [state] = await query(`select c.customer_id=t.customer_id as written, t.completed_at
            from guest_transfer_intent t join cart c on c.id=t.cart_id where t.id=$1 and t.admitted_at is not null`, [intent])
          if (state?.written && !state.completed_at) { reached = true; break }
          await delay(50)
        }
        assert.ok(reached)
        const late = await fetch(origin + '/store/carts/' + cart + '/line-items', {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-publishable-api-key': keyRow.token },
          body: JSON.stringify({ variant_id: variant.id, quantity: 1 }),
        })
        assert.ok(late.status >= 400)
        assert.equal((await query('select quantity::int from cart_line_item where cart_id=$1 and deleted_at is null', [cart]))[0].quantity, 1)
        console.log('C1_LATE_MUTATION_FENCED')
        await first
        assert.fail('worker should be interrupted before reply')
      }
      const [pending] = await query(`select t.*, c.customer_id as owner from guest_transfer_intent t
        join cart c on c.id=t.cart_id where t.id=$1`, [intent])
      assert.ok(pending.admitted_at)
      assert.equal(pending.completed_at, null)
      assert.equal(pending.customer_id, pending.owner)
      const [keyRow] = await query("select token from api_key where type='publishable' and deleted_at is null and revoked_at is null")
      const blocked = await fetch(origin + '/store/carts/' + pending.cart_id + '/complete', {
        method: 'POST', body: '{}', headers: {
          'content-type': 'application/json', 'x-publishable-api-key': keyRow.token,
          [completionProofHeader]: completionProof(process.env.MERQLOOM_CHECKOUT_SECRET, pending.cart_id, keyRow.token),
        },
      })
      assert.equal(blocked.status, 404)
      assert.equal((await query('select count(*)::int from order_cart where cart_id=$1', [pending.cart_id]))[0].count, 0)
      await query('drop trigger c1_transfer_pause on guest_transfer_intent')
      await query('drop function c1_transfer_pause()')
      assert.equal((await transfer(pending.cart_id, pending.region_id, pending.currency, right)).status, 404)
      const recovered = await transfer(pending.cart_id, pending.region_id, pending.currency)
      assert.equal(recovered.status, 200)
      assert.deepEqual(await recovered.json(), { state: 'adopted', requiresReview: true })
      const [saved] = await query('select customer_id,completed_at from guest_transfer_intent where id=$1', [intent])
      assert.equal(saved.customer_id, pending.owner)
      assert.ok(saved.completed_at)
      console.log('C1_WORKER_INTERRUPTION_RECOVERED')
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
      assert.equal((await claim(winner, { cart: conflictingCart.id, intent: ref() })).status, 404)
      await query('update buyer_binding set revoked_at=now() where customer_id=$1', [record.customer_id])
      assert.equal((await claim(winner, { intent: record.id })).status, 404)
    }
    assert.equal((await query('select count(*)::int from "order"'))[0].count, 0)
  } finally { await db.end() }
})
