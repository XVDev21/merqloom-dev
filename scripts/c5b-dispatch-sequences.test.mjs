// C5b-0-T dispatch sequences (docs/handoffs/C5B-0-PAYMENT-DISPATCH.md, sequences 1 to 15). Runs only inside the worker that
// scripts/c5b-runner.mjs starts, against a booted backend on the disposable mq_c5b database, one C5B_GROUP per freshly reset
// database. Sequence 16 is the C5b-0-S api stage and the regression commands; sequence 17 is the runner's leak check.
// Events are signed with the C4-0 simulator helper. Outcomes are read from the native and dispatch rows. Holds and injected
// failures are database triggers on this disposable database only.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { after, before, describe, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

const group = process.env.C5B_GROUP
const only = name => ({ skip:group === name ? false : `runs in the C5b runner's ${name} group`, concurrency:false })
const origin = process.env.MQ203A_PROOF_ORIGIN
const notVerified = 'PAYMENT_NOT_VERIFIED'

if (group) {
  const { signEvent, eventBody, SIGNATURE_HEADER } = await import('./payment-proof-sim.mjs')
  const { Client } = createRequire(new URL('../apps/storefront/package.json', import.meta.url))('pg')
  const fixture = () => JSON.parse(readFileSync(process.env.C5B_FIXTURE, 'utf8'))
  const mark = value => appendFileSync('/run/c5b/markers.txt', value + '\n')
  let db, admin

  before(async () => {
    db = new Client({ connectionString:process.env.DATABASE_URL })
    await db.connect()
    const { owner } = JSON.parse(readFileSync('/run/c5b/operators.json', 'utf8'))
    const login = await call('/auth/user/emailpass', { email:owner.email, password:owner.password })
    assert.equal(login.status, 200, 'owner login')
    admin = login.data.token
  })
  after(async () => { await db?.end() })

  async function call(path, body, headers = {}) {
    const response = await fetch(origin + path, { method:body === undefined ? 'GET' : 'POST',
      headers:{ 'content-type':'application/json', ...headers }, body:body === undefined ? undefined : JSON.stringify(body),
      signal:AbortSignal.timeout(30000) })
    const text = await response.text()
    let data = null
    try { data = JSON.parse(text) } catch { /* reported by the status check */ }
    return { status:response.status, text, data }
  }
  const asAdmin = async (path, body) => {
    const answer = await call(path, body, { authorization:'Bearer ' + admin })
    assert.equal(answer.status, 200, `${path} answered ${answer.status} ${answer.text.slice(0, 200)}`)
    return answer.data
  }

  const rows = async (sql, values = []) => (await db.query(sql, values)).rows
  async function until(what, read, wanted = Boolean, limit = 60000) {
    const end = Date.now() + limit
    let seen
    while (Date.now() < end) {
      seen = await read()
      if (wanted(seen)) return seen
      await delay(250)
    }
    assert.fail(`${what} not reached in ${limit} ms; last saw ${JSON.stringify(seen)}`)
  }

  // A buyer's supplier-channel cart with one line, shipping and a payment session, not yet completed.
  async function openCart(providerId = fixture().providerId) {
    const { publishableKey, regionId, channelId, variantId, shippingOptionName, customerEmail, customerPassword } = fixture()
    const key = { 'x-publishable-api-key':publishableKey }
    const login = await call('/auth/customer/emailpass', { email:customerEmail, password:customerPassword })
    assert.equal(login.status, 200, 'buyer sign-in')
    const headers = { ...key, authorization:'Bearer ' + login.data.token }
    const store = async (path, body) => {
      const answer = await call('/store/' + path, body, headers)
      assert.equal(answer.status, 200, `${path} answered ${answer.status} ${answer.text.slice(0, 200)}`)
      return answer.data
    }
    const { cart } = await store('carts', { region_id:regionId, sales_channel_id:channelId })
    await store(`carts/${cart.id}/line-items`, { variant_id:variantId, quantity:1 })
    const address = { first_name:'Proof', last_name:'Shopper', address_1:'1 Fictional Street', city:'Makati', postal_code:'1200', country_code:'ph' }
    await store(`carts/${cart.id}`, { email:'c5b-proof@example.test', shipping_address:address, billing_address:address })
    const { shipping_options:options } = await store(`shipping-options?cart_id=${cart.id}`)
    const option = options.find(item => item.name === shippingOptionName)
    assert.ok(option, 'the supplier shipping option is offered')
    await store(`carts/${cart.id}/shipping-methods`, { option_id:option.id })
    const { payment_collection:collection } = await store('payment-collections', { cart_id:cart.id })
    await store(`payment-collections/${collection.id}/payment-sessions`, { provider_id:providerId })
    const [session] = await rows(`select id, amount::text as amount, currency_code as currency from payment_session
      where payment_collection_id = $1 and provider_id = $2 and deleted_at is null`, [collection.id, providerId])
    assert.ok(session, 'the cart has a payment session')
    return { cartId:cart.id, session, headers }
  }
  const orderOf = async cartId => (await rows('select order_id from order_cart where cart_id = $1 and deleted_at is null', [cartId]))[0]?.order_id
  async function complete(cart) {
    const answer = await call(`/store/supplier-proof/carts/${cart.cartId}/complete`, {}, cart.headers)
    assert.equal(answer.status, 200, `completion answered ${answer.status} ${answer.text.slice(0, 200)}`)
    assert.equal(answer.data.type, 'order')
    return { ...cart, orderId:answer.data.order.id }
  }
  const openOrder = async providerId => complete(await openCart(providerId))

  async function send(cart, type, id = 'c5bmk_' + randomBytes(8).toString('hex')) {
    const signed = signEvent(readFileSync(process.env.MERQLOOM_C4_SIM_KEY_FILE, 'utf8').trim(), eventBody({ id, type:'payment.' + type,
      sessionId:cart.session.id, amount:cart.session.amount, currency:cart.session.currency.toUpperCase() }), Math.floor(Date.now() / 1000))
    mark(signed.headers[SIGNATURE_HEADER].split('v1=')[1])
    const response = await fetch(origin + '/hooks/payment/mq-sim_mq-sim', { method:'POST', headers:signed.headers, body:signed.rawBody })
    assert.equal(response.status, 200)
    return id
  }
  const decision = id => until('a ledger decision for the event',
    async () => (await rows('select decision, code, deliveries from payment_proof_event where id = $1', [id]))[0])

  const native = async cart => (await rows(`select
    (select count(*)::int from payment where payment_session_id = $1 and deleted_at is null) as payments,
    (select count(*)::int from capture c join payment p on p.id = c.payment_id where p.payment_session_id = $1 and c.deleted_at is null) as captures,
    (select count(*)::int from refund r join payment p on p.id = r.payment_id where p.payment_session_id = $1 and r.deleted_at is null) as refunds`,
    [cart.session.id]))[0]
  const applied = (cart, wanted) => until('native rows ' + JSON.stringify(wanted), () => native(cart),
    seen => Object.entries(wanted).every(([name, count]) => seen[name] === count))
  const paymentOf = async cart => (await rows('select id, amount::text as amount from payment where payment_session_id = $1 and deleted_at is null',
    [cart.session.id]))[0]
  // An authorized event, then the operator's native capture or refund.
  async function authorize(cart) {
    await send(cart, 'authorized')
    await applied(cart, { payments:1 })
    return cart
  }
  const capture = async (cart, amount) => asAdmin(`/admin/payments/${(await paymentOf(cart)).id}/capture`, amount === undefined ? {} : { amount })
  const refund = async (cart, share = 1) => {
    const payment = await paymentOf(cart)
    return asAdmin(`/admin/payments/${payment.id}/refund`, { amount:Number(payment.amount) * share })
  }

  const requests = orderId => rows(`select request_key, status, attempts, error_code, fulfillment_id, receipt_reference
    from supplier_proof_dispatch where order_id = $1`, [orderId])
  const attempts = key => rows('select number, outcome from supplier_proof_dispatch_attempt where request_key = $1 order by number', [key])
  const settled = (orderId, status) => until(`a ${status} request`, async () => (await requests(orderId))[0], seen => seen?.status === status)

  // The worker actions of the MQ-203 fixture, each in its own process with this process's flags.
  const exec = (action, settings = {}) => new Promise(resolve => execFile('pnpm',
    ['--dir', 'apps/backend', 'exec', 'medusa', 'exec', './src/scripts/mq203a-routing-fixture.ts'],
    { env:{ ...process.env, ...settings, MQ203A_FIXTURE_ACTION:action }, encoding:'utf8', timeout:150000, maxBuffer:16 * 1024 ** 2 },
    (error, stdout, stderr) => resolve({ ok:!error, output:(stdout + stderr).slice(-600) })))
  // A failed worker action reports the order's request, attempt and operation rows as they stand, because the worker's own
  // error text is hidden by Medusa's safe logger and the output tail alone cannot say what state the failure left.
  async function run(action, settings) {
    const result = await exec(action, settings)
    if (result.ok) return
    const orderId = settings?.MQ203B_PROOF_ORDER_ID
    const state = orderId ? await snapshot(orderId).catch(error => `snapshot failed: ${error.message}`) : 'no order id'
    assert.fail(`${action} failed: ${result.output}\nstate: ${state}`)
  }
  const snapshot = async orderId => JSON.stringify({
    requests: await requests(orderId),
    attempts: await rows(`select request_key, number, outcome from supplier_proof_dispatch_attempt
      where request_key in (select request_key from supplier_proof_dispatch where order_id = $1) order by request_key, number`, [orderId]),
    operations: await rows('select kind, target from supplier_proof_operation'),
  })
  const dispatch = (orderId, expect, failure, settings) => run('dispatch', { MQ203B_PROOF_ORDER_ID:orderId, MQ203B_EXPECT_STATE:expect,
    ...(failure && { MQ203B_DISPATCH_FAILURE:failure }), ...settings })

  // No request, however the worker is asked: directly, by the event subscriber and by three reconciliation calls.
  async function noRequest(orderId) {
    await dispatch(orderId, 'waiting,blocked')
    await run('dispatch-event', { MQ203B_PROOF_ORDER_ID:orderId })
    for (let tick = 0; tick < 3; tick++) await run('dispatch-scan')
    assert.deepEqual(await requests(orderId), [], 'no request row')
  }
  async function sentOnce(orderId) {
    const request = await settled(orderId, 'accepted')
    assert.equal((await requests(orderId)).length, 1, 'exactly one request')
    assert.deepEqual(await attempts(request.request_key), [{ number:1, outcome:'acknowledged' }], 'sent and acknowledged once')
    return request
  }

  // Hold the worker at a row change: the trigger waits on an advisory lock this connection holds.
  async function holdWhen(condition, during) {
    const marker = 5050000 + Math.floor(Math.random() * 100000)
    await db.query(`create function c5b_hold() returns trigger language plpgsql as $$
      begin perform pg_advisory_xact_lock(${marker}); return new; end $$`)
    await db.query(`create trigger c5b_hold before update on supplier_proof_dispatch for each row when (${condition}) execute function c5b_hold()`)
    await db.query('select pg_advisory_lock($1)', [marker])
    let held = true
    const release = async () => { if (held) { held = false; await db.query('select pg_advisory_unlock($1)', [marker]) } }
    const reached = () => until('the worker at the held row change', async () => (await rows(
      "select 1 from pg_locks where locktype = 'advisory' and objid = $1 and not granted", [marker])).length > 0)
    try { return await during({ reached, release }) }
    finally {
      await release()
      await db.query('drop trigger c5b_hold on supplier_proof_dispatch')
      await db.query('drop function c5b_hold()')
    }
  }
  const atClaim = 'old.lease_token is null and new.lease_token is not null'

  describe('payment before dispatch', only('payment'), () => {
    test('1: completed, then captured: no request until captured, then exactly one', async () => {
      const order = await openOrder()
      await noRequest(order.orderId)
      await send(order, 'captured')
      await applied(order, { captures:1 })
      await sentOnce(order.orderId)
    })
    test('2: completed with no event: no request after three reconciliation calls', async () => {
      const order = await openOrder()
      await noRequest(order.orderId)
      assert.deepEqual(await native(order), { payments:0, captures:0, refunds:0 })
    })
    test('3: authorized only: no request; after an operator capture, one', async () => {
      const order = await authorize(await openOrder())
      await noRequest(order.orderId)
      await capture(order)
      await sentOnce(order.orderId)
    })
    test('4: a partial capture below the session amount: no request', async () => {
      const order = await authorize(await openOrder())
      await capture(order, Number(order.session.amount) / 2)
      await applied(order, { captures:1 })
      await noRequest(order.orderId)
    })
    test('5: failed, then captured: one request', async () => {
      const order = await openOrder()
      const failed = await send(order, 'failed')
      assert.equal((await decision(failed)).decision, 'accepted')
      await noRequest(order.orderId)
      await send(order, 'captured')
      await sentOnce(order.orderId)
    })
  })

  // Sequence 6 keeps its own database, so a fence it left could not be mistaken for another test's result.
  describe('an event before completion', only('webhook-first'), () => {
    test('6: an early capture is refunded natively, the later completion is refused with no order, and checkout stays open (P-d)', async () => {
      const cart = await openCart()
      const id = await send(cart, 'captured')
      assert.equal((await decision(id)).decision, 'accepted')
      await applied(cart, { payments:1, captures:1, refunds:1 }) // Medusa's compensation of the refused webhook completion
      assert.equal(await orderOf(cart.cartId), undefined, 'no order from the event')
      const answer = await call(`/store/supplier-proof/carts/${cart.cartId}/complete`, {}, cart.headers)
      const fences = (await rows('select kind from supplier_proof_operation')).map(row => row.kind)
      console.log(`PROVE P-d buyer completion after the refund: ${JSON.stringify({ status:answer.status,
        orderLinked:Boolean(await orderOf(cart.cartId)), fences, native:await native(cart) })}`)
      assert.ok(answer.status >= 400 && answer.status < 500, `completion answered ${answer.status}`)
      assert.equal(await orderOf(cart.cartId), undefined, 'refused before any order')
      assert.deepEqual(fences, [], 'no lasting fence')
      assert.equal((await rows('select count(*)::int as n from supplier_proof_dispatch'))[0].n, 0, 'no request')
      const next = await openOrder() // the next supplier checkout on the same database
      await send(next, 'captured')
      await sentOnce(next.orderId)
    })
  })

  describe('order and event order', only('ordering'), () => {
    test('7: cancelled before capture: no request, and later events are refused', async () => {
      const order = await authorize(await openOrder())
      await asAdmin(`/admin/orders/${order.orderId}/cancel`, {})
      for (const type of ['captured', 'authorized']) {
        const late = await send(order, type)
        const seen = await decision(late)
        assert.deepEqual([seen.decision, seen.code], ['refused', 'INVALID_TRANSITION'], type)
      }
      await noRequest(order.orderId)
      assert.equal((await native(order)).captures, 0)
    })
    test("13: another provider's order gets no request row, captured or not", async () => {
      const order = await openOrder(fixture().otherProviderId)
      await noRequest(order.orderId)
      await capture(order)
      await noRequest(order.orderId)
    })
    test('14: duplicate and concurrent captures with the subscriber, order.placed and reconciliation: one request', async () => {
      const order = await openOrder()
      const id = 'c5bmk_' + randomBytes(8).toString('hex')
      await Promise.all([send(order, 'captured', id), send(order, 'captured', id), send(order, 'captured')])
      await Promise.all([exec('dispatch-scan'), exec('dispatch-event', { MQ203B_PROOF_ORDER_ID:order.orderId })])
      await applied(order, { payments:1, captures:1 })
      await run('dispatch-scan')
      await sentOnce(order.orderId)
    })
  })

  describe('changes around the send', only('holds'), () => {
    test('9: a refund after allocation and before the send stores failed, and nothing is sent', async () => {
      const order = await openOrder()
      await holdWhen(atClaim, async ({ reached, release }) => {
        await send(order, 'captured')
        await reached()
        await refund(order)
        await release()
        const request = await settled(order.orderId, 'failed')
        assert.equal(request.error_code, notVerified)
        assert.ok(request.fulfillment_id, 'the refund came after the allocation')
        assert.deepEqual(await attempts(request.request_key), [], 'zero attempt rows')
      })
    })
    test('11: a refund after the acknowledgement, before accept(), is still accepted', async () => {
      const order = await openOrder()
      // Fail accept()'s write once, so the acknowledgement is committed and the request stays pending.
      await db.query(`create function c5b_reject() returns trigger language plpgsql as $$ begin raise exception 'c5b injected failure'; end $$`)
      await db.query(`create trigger c5b_reject before update on supplier_proof_dispatch for each row
        when (new.status = 'accepted') execute function c5b_reject()`)
      let request
      try {
        await send(order, 'captured')
        request = await until('a committed acknowledgement', async () => (await requests(order.orderId))[0],
          seen => seen?.status === 'pending' && seen.attempts === 1)
        assert.deepEqual(await attempts(request.request_key), [{ number:1, outcome:'acknowledged' }])
      } finally {
        await db.query('drop trigger c5b_reject on supplier_proof_dispatch')
        await db.query('drop function c5b_reject()')
      }
      await refund(order)
      // The interrupted worker's lease is made due instead of waiting for it, as the MQ-203 suite does.
      await db.query(`update supplier_proof_dispatch set lease_until = clock_timestamp() - interval '1 second', next_attempt_at = clock_timestamp()
        where order_id = $1 and lease_token is not null`, [order.orderId])
      await run('dispatch-scan')
      await sentOnce(order.orderId)
    })
    for (const status of ['pending', 'failed']) {
      test(`12: a ${status} refund row still dispatches, as intended`, async () => {
        const order = await openOrder()
        await holdWhen(atClaim, async ({ reached, release }) => {
          await send(order, 'captured')
          await reached()
          // The admin route cannot leave a refund unfinished, and a finished one also lowers the order total, so only the
          // unfinished row is written.
          const payment = await paymentOf(order)
          await db.query('insert into refund (id, payment_id, amount, raw_amount, status) values ($1, $2, $3, $4, $5)',
            ['ref_c5b' + randomBytes(8).toString('hex'), payment.id, payment.amount, { value:payment.amount, precision:20 }, status])
          await release()
          await sentOnce(order.orderId)
        })
      })
    }
    test('15: fulfillment cancelled, then order cancelled (P-c, observed and recorded)', async () => {
      const order = await openOrder()
      const seen = async label => {
        const [request] = await requests(order.orderId)
        const [fulfillment] = await rows('select canceled_at is not null as canceled from fulfillment where id = $1', [request.fulfillment_id])
        const items = await rows(`select fulfilled_quantity::text as fulfilled from order_item where order_id = $1 and deleted_at is null
          order by version desc limit 1`, [order.orderId])
        const reservations = await rows(`select r.quantity::text as quantity from reservation_item r join order_item i on i.item_id = r.line_item_id
          where i.order_id = $1 and i.deleted_at is null and r.deleted_at is null`, [order.orderId])
        const levels = await rows(`select stocked_quantity::text as stocked, reserved_quantity::text as reserved from inventory_level
          where location_id = (select location_id from fulfillment where id = $1) and deleted_at is null`, [request.fulfillment_id])
        console.log(`PROVE P-c ${label}: ${JSON.stringify({ request:{ status:request.status, error:request.error_code }, fulfillment, items, reservations, levels })}`)
        return request
      }
      await holdWhen(atClaim, async ({ reached, release }) => {
        await send(order, 'captured')
        await reached()
        const [{ fulfillment_id:fulfillmentId }] = await requests(order.orderId)
        await asAdmin(`/admin/orders/${order.orderId}/fulfillments/${fulfillmentId}/cancel`, { no_notification:true })
        await seen('after the fulfillment cancel, before the send')
        await release()
        await delay(5000)
        const request = await seen('after the worker resumed')
        assert.deepEqual(await attempts(request.request_key), [], 'a cancelled fulfillment is never sent')
      })
      const cancel = await call(`/admin/orders/${order.orderId}/cancel`, {}, { authorization:'Bearer ' + admin })
      console.log(`PROVE P-c order cancel answered ${cancel.status}`)
      await seen('after the order cancel')
    })
  })

  // Sequences 8 and 10 need a capture that dispatches nothing. Medusa 2.23 runs subscribers in server mode too, so instead the test
  // holds the supplier's ownership row: the dispatch gate refuses every attempt while it exists. Dispatch is then driven from the fixture.
  async function fenced(during) {
    const id = randomUUID()
    await db.query("insert into supplier_proof_operation (id, supplier_id, kind, target) values ($1, $2, 'dispatch', $3)", [id, fixture().supplierId, id])
    try { await during() }
    finally {
      await delay(5000) // the capture subscriber runs after the request that captured has answered
      await db.query('delete from supplier_proof_operation where id = $1', [id])
    }
  }

  // Sequence 10 sends twice itself, and the one-minute reconciliation job must not send in between. A held ownership row would
  // refuse the test's own dispatch too, so until the returned function runs, the database refuses a new owner row and a claim
  // from every connection except a worker started with PGAPPNAME set to this name.
  const ownWorker = 'c5b-own-worker'
  async function dispatchOnlyFromOwnWorker() {
    await db.query(`create function c5b_own_worker() returns trigger language plpgsql as $$
      begin if current_setting('application_name') <> '${ownWorker}' then raise exception 'c5b dispatch held'; end if; return new; end $$`)
    await db.query(`create trigger c5b_own_owner before insert on supplier_proof_operation for each row
      when (new.kind = 'dispatch') execute function c5b_own_worker()`)
    await db.query(`create trigger c5b_own_claim before update on supplier_proof_dispatch for each row
      when (${atClaim}) execute function c5b_own_worker()`)
    return async () => {
      await db.query('drop trigger c5b_own_owner on supplier_proof_operation')
      await db.query('drop trigger c5b_own_claim on supplier_proof_dispatch')
      await db.query('drop function c5b_own_worker()')
    }
  }

  describe('refunds with nothing triggering', only('fenced'), () => {
    for (const [name, share] of [['full', 1], ['partial', 0.5]]) {
      test(`8: a ${name} refund before allocation: no request row`, async () => {
        const order = await authorize(await openOrder())
        await fenced(async () => {
          await capture(order)
          await refund(order, share)
        })
        assert.deepEqual(await requests(order.orderId), [], 'nothing allocated while held')
        await noRequest(order.orderId)
      })
    }
    test('10: a refund between a transient failure and the retry stores failed', async () => {
      const order = await authorize(await openOrder())
      let lift
      await fenced(async () => {
        await capture(order)
        lift = await dispatchOnlyFromOwnWorker() // before the fence is released
      })
      try {
        const own = { PGAPPNAME:ownWorker }
        assert.deepEqual(await requests(order.orderId), [])
        await dispatch(order.orderId, 'pending', 'transient', own)
        const [first] = await requests(order.orderId)
        assert.deepEqual(await attempts(first.request_key), [{ number:1, outcome:'retryable' }])
        await refund(order)
        await db.query('update supplier_proof_dispatch set next_attempt_at = clock_timestamp() where order_id = $1', [order.orderId])
        await dispatch(order.orderId, 'failed', undefined, own)
        const [request] = await requests(order.orderId)
        assert.deepEqual([request.status, request.error_code], ['failed', notVerified])
        assert.equal((await attempts(request.request_key)).length, 1, 'no further send')
      } finally { await lift() }
    })
  })
}
