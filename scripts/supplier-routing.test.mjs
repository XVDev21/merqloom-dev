import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { createOperator } from './native-admin-test-helper.mjs'
import { completionProof, completionProofHeader } from './checkout-completion-test-helper.mjs'
import { disposableOwnerFile } from './supplier-test-owner.mjs'

process.env.TS_NODE_PROJECT = new URL('../apps/backend/tsconfig.json', import.meta.url).pathname
const backendRequire = createRequire(new URL('../apps/backend/package.json', import.meta.url))
backendRequire('ts-node/register/transpile-only')
const { proofDatabase, requireProofDatabase, requireProofOrigin } = backendRequire('./src/modules/supplier/routing-proof-target.ts')
const { Client } = createRequire(new URL('../apps/storefront/package.json', import.meta.url))('pg')
const fixtureArgs = ['--dir', 'apps/backend', 'exec', 'medusa', 'exec', './src/scripts/mq203a-routing-fixture.ts']
const asyncExec = promisify(execFile)
const importEnv = (key, quantity) => ({ MQ203A_FIXTURE_ACTION: 'import', MQ203A_IMPORT_KEY: key, MQ203A_IMPORT_QUANTITY: quantity })

test('routing preflight rejects unsafe settings without connecting', () => {
  const url = 'postgres://fixture:invalid@127.0.0.1:5432/mq203a_proof'
  const retained = url.replace('/mq203a_proof', '/merqloom')
  const verified = { MERQLOOM_MQ203A_DISPOSABLE: 'yes', MERQLOOM_SUPPLIER_ROUTING_PROOF: 'true', MQ203A_PROOF_DATABASE_URL: url, DATABASE_URL: url }
  assert.equal(requireProofDatabase(verified).pathname, '/mq203a_proof')
  assert.throws(() => requireProofDatabase({ ...verified, MERQLOOM_SUPPLIER_ROUTING_PROOF: undefined }), /proof mode/)
  assert.throws(() => requireProofDatabase({ ...verified, MQ203A_PROOF_DATABASE_URL: undefined }), /URLs explicitly/)
  assert.throws(() => requireProofDatabase({ ...verified, DATABASE_URL: retained }), /URLs must match/)
  assert.throws(() => requireProofDatabase({ ...verified, DATABASE_URL: retained, MQ203A_PROOF_DATABASE_URL: retained }), /dedicated/)
  assert.throws(() => requireProofOrigin(undefined), /API origin explicitly/)
  assert.throws(() => requireProofOrigin('http://127.0.0.1:19000/other'), /loopback endpoint/)
})

function fixture(action, env = {}) {
  execFileSync('pnpm', fixtureArgs, {
    env: { ...process.env, ...env, MQ203A_FIXTURE_ACTION: action }, timeout: 60000, stdio: 'inherit',
  })
}

async function send(key, path, body, token, extraHeaders) {
  const response = await fetch(new URL(path, process.env.MQ203A_PROOF_ORIGIN), {
    headers: { 'x-publishable-api-key': key, 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...extraHeaders },
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(25000),
  })
  return { status: response.status, data: await response.json() }
}

const request = (key, path, body, token) => send(key, `/store/${path}`, body, token)
const complete = (key, id, token) => request(key, `supplier-proof/carts/${id}/complete`, {}, token)
const completeDirect = (key, id, token) => send(key, `/store/carts/${id}/complete`, {}, token, {
  [completionProofHeader]:completionProof(process.env.MERQLOOM_CHECKOUT_SECRET, id, key),
})

async function readBuyerOrders(key, path, headers = {}) {
  const response = await fetch(new URL(`/store/orders${path}`, process.env.MQ203A_PROOF_ORIGIN), {
    headers:{'x-publishable-api-key':key, ...headers}, signal:AbortSignal.timeout(25000),
  })
  return {status:response.status, cache:response.headers.get('cache-control'), data:await response.json()}
}

const orderDetail = (key, id, headers, query = '') => readBuyerOrders(key, `/${id}${query}`, headers)
const bearer = token => ({authorization:`Bearer ${token}`})
const unavailableOrder = {status:404, cache:'private, no-store', data:{error:{code:'ORDER_UNAVAILABLE'}}}

async function shopper(key, name) {
  const email = `routing-${name}@example.test`
  const credentials = { email, password: 'synthetic-proof-local-only' }
  const signUp = await send(key, '/auth/customer/emailpass/register', credentials)
  assert.equal(signUp.status, 200)
  assert.equal((await request(key, 'customers', { email, first_name: 'Proof', last_name: 'Shopper' }, signUp.data.token)).status, 200)
  const signIn = await send(key, '/auth/customer/emailpass', credentials)
  assert.equal(signIn.status, 200)
  assert.ok(signIn.data.token)
  return signIn.data.token
}

async function prepare(key, id, {optionName = 'Simulated supplier shipping', token} = {}) {
  const address = { first_name: 'Proof', last_name: 'Shopper', address_1: '1 Fictional Street', city: 'Makati', postal_code: '1200', country_code: 'ph' }
  assert.equal((await request(key, `carts/${id}`, { email: 'routing-proof@example.test', shipping_address: address, billing_address: address }, token)).status, 200)
  const { data: { shipping_options: options } } = await request(key, `shipping-options?cart_id=${id}`, undefined, token)
  const shipping = options.find(option => option.name === optionName)
  assert.ok(shipping, 'the channel exposes its native shipping option')
  if (optionName === 'Simulated supplier shipping') {
    assert.ok(!options.some(option => option.name === 'Simulated shipping'), 'direct shipping option is outside the supplier channel')
  }
  assert.equal((await request(key, `carts/${id}/shipping-methods`, { option_id: shipping.id }, token)).status, 200)
  const collection = await request(key, 'payment-collections', { cart_id: id }, token)
  assert.equal(collection.status, 200)
  const payment = await request(key, `payment-collections/${collection.data.payment_collection.id}/payment-sessions`, { provider_id: 'pp_system_default' }, token)
  assert.equal(payment.status, 200)
}

async function loseWriteResponse(write) {
  let dispatched
  const proxy = createServer((_incoming, response) => {
    dispatched = write()
    void dispatched.then(() => response.destroy(), error => response.destroy(error))
  })
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  try {
    await assert.rejects(fetch(`http://127.0.0.1:${proxy.address().port}/`, { method: 'POST', signal: AbortSignal.timeout(30000) }))
    assert.ok(dispatched, 'the write reached the backend')
    return await dispatched
  } finally {
    proxy.close()
    await once(proxy, 'close')
  }
}

async function awaitPendingLock(db, marker) {
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    const { rows } = await db.query("select 1 from pg_locks where locktype='advisory' and objid=$1 and not granted", [marker])
    if (rows.length) return
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  assert.fail('the disposable operation did not reach its checkpoint')
}

async function withImportPending(db, check, key = 'routing-overlap') {
  await db.query(`create function mq203a_hold_observation() returns trigger language plpgsql as $$
    begin perform pg_advisory_xact_lock(2030301); return new; end $$`)
  await db.query('create trigger mq203a_hold_observation before insert on supplier_observation for each row execute function mq203a_hold_observation()')
  await db.query('select pg_advisory_lock(2030301)')
  const importing = asyncExec('pnpm', fixtureArgs, {
    env: { ...process.env, ...importEnv(key, '2') }, timeout: 60000,
  }).then(() => ({ ok: true }), () => ({ ok: false }))
  try {
    await awaitPendingLock(db, 2030301)
    const { rows: [run] } = await db.query('select id from supplier_import_run where idempotency_key=$1', [key])
    await check(run.id)
  } finally {
    await db.query('select pg_advisory_unlock(2030301)')
    const result = await importing
    await db.query('drop trigger mq203a_hold_observation on supplier_observation')
    await db.query('drop function mq203a_hold_observation()')
    assert.ok(result.ok, 'the held import completed when released')
  }
}

async function withOrderPending(db, start, check) {
  await db.query(`create function mq203a_hold_order() returns trigger language plpgsql as $$
    begin perform pg_advisory_xact_lock(2030302); return new; end $$`)
  await db.query('create trigger mq203a_hold_order before insert on "order" for each row execute function mq203a_hold_order()')
  await db.query('select pg_advisory_lock(2030302)')
  const completing = start()
  void completing.catch(() => {})
  try {
    await awaitPendingLock(db, 2030302)
    await check()
    await db.query('select pg_advisory_unlock(2030302)')
    return await completing
  } finally {
    await db.query('select pg_advisory_unlock(2030302)')
    await completing.catch(() => {})
    await db.query('drop trigger mq203a_hold_order on "order"')
    await db.query('drop function mq203a_hold_order()')
  }
}

async function probeInterruptedCompletion(db, cartId, retry) {
  // Authorization runs after the order, link, cart completion and reservation commit.
  await db.query(`create function mq203a_hold_authorization() returns trigger language plpgsql as $$
    begin perform pg_advisory_xact_lock(2030303); return new; end $$`)
  await db.query(`create trigger mq203a_hold_authorization before update of status on payment_session
    for each row when (new.status = 'authorized') execute function mq203a_hold_authorization()`)
  await db.query('select pg_advisory_lock(2030303)')
  const worker = spawn(process.execPath, ['node_modules/@medusajs/cli/cli.js', ...fixtureArgs.slice(-2)], {
    cwd: new URL('../apps/backend/', import.meta.url),
    env: { ...process.env, MQ203A_FIXTURE_ACTION: 'coordinate-complete', MQ203A_CART_ID: cartId },
    stdio: 'inherit',
  })
  const exited = once(worker, 'exit')
  try {
    const checkpoint = await Promise.race([awaitPendingLock(db, 2030303).then(() => 'held'), exited.then(() => 'exited')])
    assert.equal(checkpoint, 'held', 'the checkout worker reached native payment authorization')
    const orderState = () => db.query(`select c.completed_at is not null as completed,
      l.order_id, ps.status, ps.provider_id,
      (select count(*)::int from payment p where p.payment_session_id=ps.id and p.deleted_at is null) as payments,
      (select coalesce(sum(r.quantity), 0)::int from reservation_item r
       join order_item oi on oi.item_id=r.line_item_id
       where oi.order_id=l.order_id and oi.deleted_at is null and r.deleted_at is null) as reserved
      from cart c join order_cart l on l.cart_id=c.id
      join order_payment_collection pc on pc.order_id=l.order_id
      join payment_session ps on ps.payment_collection_id=pc.payment_collection_id
      where c.id=$1 and l.deleted_at is null and pc.deleted_at is null and ps.deleted_at is null`, [cartId]).then(result => result.rows)
    const partial = await orderState()
    assert.equal(partial.length, 1)
    assert.equal(partial[0].completed, true, 'Medusa committed the cart flag and order link before authorization')
    assert.equal(partial[0].status, 'pending')
    assert.equal(partial[0].provider_id, 'pp_system_default')
    assert.equal(partial[0].payments, 0)
    assert.equal(partial[0].reserved, 1)
    worker.kill('SIGKILL')
    assert.deepEqual(await exited, [null, 'SIGKILL'])
    const response = await retry()
    assert.equal(response.status, 409, 'a second worker must treat the linked but unauthorized order as uncertain')
    assert.deepEqual(await orderState(), partial, 'retry neither clears the reservation nor creates another order or payment')
    console.log('Interrupted authorization: independent worker returned conflict and retained the single linked order and reservation.')
    return partial[0].order_id
  } finally {
    if (worker.exitCode === null && worker.signalCode === null) worker.kill('SIGKILL')
    await exited
    await db.query('select pg_advisory_unlock(2030303)')
    await db.query('drop trigger mq203a_hold_authorization on payment_session')
    await db.query('drop function mq203a_hold_authorization()')
  }
}

function recover(kind, target) {
  execFileSync('pnpm', [...fixtureArgs.slice(0, -1), './src/scripts/recover-supplier-proof.ts'], {
    env: { ...process.env, MQ203A_PROOF_WORKERS_QUIESCED: 'yes', MQ203A_RECOVERY_KIND: kind, MQ203A_RECOVERY_TARGET: target },
    timeout: 60000, stdio: 'inherit',
  })
}

const dispatchEnabled = process.env.MERQLOOM_SUPPLIER_DISPATCH_PROOF === 'true'
const dispatch = (id, state = 'accepted', failure) => fixture('dispatch', {
  MQ203B_PROOF_ORDER_ID: id, MQ203B_EXPECT_STATE: state, MQ203B_DISPATCH_FAILURE: failure,
})

async function interruptDispatch(db, { action, order, marker, before, table, predicate }, check) {
  await db.query(`create function mq203b_pause() returns trigger language plpgsql as $$
    begin perform pg_advisory_xact_lock(${marker}); return new; end $$`)
  await db.query(`create trigger mq203b_pause before ${before} on ${table}
    for each row ${predicate ? `when (${predicate})` : ''} execute function mq203b_pause()`)
  await db.query('select pg_advisory_lock($1)', [marker])
  const worker = spawn(process.execPath, ['node_modules/@medusajs/cli/cli.js', ...fixtureArgs.slice(-2)], {
    cwd: new URL('../apps/backend/', import.meta.url),
    env: { ...process.env, MQ203A_FIXTURE_ACTION: action, MQ203B_SCAN_FIRST: 'yes', MQ203B_PROOF_ORDER_ID: order },
    stdio: 'inherit',
  })
  const exited = once(worker, 'exit')
  try {
    const checkpoint = await Promise.race([awaitPendingLock(db, marker).then(() => 'held'), exited.then(() => 'exited')])
    assert.equal(checkpoint, 'held', 'dispatch worker reached its restart checkpoint')
    await check()
    worker.kill('SIGKILL')
    assert.deepEqual(await exited, [null, 'SIGKILL'])
  } finally {
    if (worker.exitCode === null && worker.signalCode === null) worker.kill('SIGKILL')
    await exited
    await db.query('select pg_advisory_unlock($1)', [marker])
    await db.query(`drop trigger mq203b_pause on ${table}`)
    await db.query('drop function mq203b_pause()')
  }
}

async function verifyDispatch(db, { t, one, firstOrder, firstReceipt, secondOrder, newOrder, replay, staleObservation, readOrder }) {
  const journal = id => db.query(`select request_key, digest, fulfillment_id, status, attempts, receipt_reference,
    lease_token, next_attempt_at > clock_timestamp() as waiting from supplier_proof_dispatch where order_id=$1`, [id])
    .then(r => r.rows)
  const supplierAttempts = key => db.query(`select number, outcome, receipt->>'reference' as reference, digest
    from supplier_proof_dispatch_attempt where request_key=$1 order by number`, [key]).then(r => r.rows)
  const assertNative = async (id, fulfillmentId) => {
    const native = await one(`select f.id, f.shipped_at, f.delivered_at, f.canceled_at,
       (select count(*)::int from fulfillment_label l where l.fulfillment_id=f.id and l.deleted_at is null) as labels
       from order_fulfillment ofl join fulfillment f on f.id=ofl.fulfillment_id
       where ofl.order_id=$1 and ofl.deleted_at is null and f.deleted_at is null`, [id])
    assert.deepEqual(native, { id: fulfillmentId, shipped_at: null, delivered_at: null, canceled_at: null, labels: 0 })
  }
  const makeDue = id => db.query("update supplier_proof_dispatch set lease_until=clock_timestamp()-interval '1 second' where order_id=$1", [id])

  assert.deepEqual(await journal(firstOrder), [], 'native completion with dispatch disabled produced a missed event')
  await staleObservation(async () => {
    dispatch(firstOrder, 'blocked')
    assert.deepEqual(await journal(firstOrder), [], 'expired observation creates no dispatch intent')
  })
  const payment = await one(`select p.id from order_payment_collection c join payment p on p.payment_collection_id=c.payment_collection_id
    where c.order_id=$1 and c.deleted_at is null and p.deleted_at is null`, [firstOrder])
  await db.query('update payment set amount=amount+1 where id=$1', [payment.id])
  try {
    dispatch(firstOrder, 'blocked')
    assert.deepEqual(await journal(firstOrder), [], 'mismatched native payment creates no dispatch intent')
  } finally {
    await db.query('update payment set amount=amount-1 where id=$1', [payment.id])
  }

  let beforeSend
  await interruptDispatch(db, { action: 'dispatch-scan', order: firstOrder, marker: 2030311,
    before: 'insert', table: 'supplier_proof_dispatch_attempt' }, async () => {
    beforeSend = (await journal(firstOrder))[0]
    assert.ok(beforeSend.lease_token && beforeSend.fulfillment_id)
    assert.equal(beforeSend.status, 'pending')
    assert.equal(beforeSend.attempts, 0)
    assert.deepEqual(await supplierAttempts(beforeSend.request_key), [])
    await assertNative(firstOrder, beforeSend.fulfillment_id)
  })
  dispatch(firstOrder, 'pending')
  assert.deepEqual(await supplierAttempts(beforeSend.request_key), [], 'a second worker cannot use a current lease')
  const afterAllocation = await replay(firstOrder)
  await makeDue(firstOrder)
  dispatch(firstOrder)
  const [sent] = await journal(firstOrder)
  assert.equal(sent.status, 'accepted')
  assert.equal(sent.request_key, beforeSend.request_key)
  assert.equal(sent.fulfillment_id, beforeSend.fulfillment_id)
  assert.equal(sent.attempts, 1)
  assert.match(sent.receipt_reference, /^MOCK-[a-f0-9]{64}$/)
  await assertNative(firstOrder, sent.fulfillment_id)
  assert.equal((await readOrder(firstOrder)).data.order.status, 'preparing', 'mock acknowledgement does not imply shipment')
  console.log('Dispatch restarted before send and reused the reconciled native fulfillment and intent.')

  let afterAck
  let acknowledgement
  await interruptDispatch(db, { action: 'dispatch', order: secondOrder, marker: 2030312, before: 'update',
    table: 'supplier_proof_dispatch', predicate: "new.status = 'accepted'" }, async () => {
    afterAck = (await journal(secondOrder))[0]
    assert.equal(afterAck.status, 'pending')
    assert.equal(afterAck.attempts, 1)
    assert.equal(afterAck.receipt_reference, null)
    acknowledgement = (await supplierAttempts(afterAck.request_key))[0]
    assert.equal(acknowledgement.outcome, 'acknowledged')
    assert.equal(acknowledgement.digest, afterAck.digest)
    await assertNative(secondOrder, afterAck.fulfillment_id)
  })
  await makeDue(secondOrder)
  fixture('dispatch-event', { MQ203B_PROOF_ORDER_ID: secondOrder })
  fixture('dispatch-event', { MQ203B_PROOF_ORDER_ID: secondOrder })
  const [accepted] = await journal(secondOrder)
  assert.equal(accepted.status, 'accepted')
  assert.equal(accepted.receipt_reference, acknowledgement.reference)
  assert.equal(accepted.fulfillment_id, afterAck.fulfillment_id)
  assert.deepEqual(await supplierAttempts(accepted.request_key), [acknowledgement])
  await assertNative(secondOrder, accepted.fulfillment_id)
  console.log('Dispatch restarted after acknowledgement and duplicate delivery reused one receipt without shipment.')

  const retryOrder = await newOrder()
  for (const attempt of [1, 2, 3]) {
    dispatch(retryOrder, attempt < 3 ? 'pending' : 'failed', 'transient')
    const [failed] = await journal(retryOrder)
    assert.equal(failed.attempts, attempt)
    assert.equal(failed.receipt_reference, null)
    if (attempt < 3) {
      assert.equal(failed.waiting, true)
      await db.query('update supplier_proof_dispatch set next_attempt_at=clock_timestamp() where order_id=$1', [retryOrder])
    }
  }
  const [failed] = await journal(retryOrder)
  dispatch(retryOrder, 'failed')
  assert.equal((await journal(retryOrder))[0].attempts, 3)
  assert.deepEqual((await supplierAttempts(failed.request_key)).map(row => row.outcome), ['retryable', 'retryable', 'retryable'])
  await assertNative(retryOrder, failed.fulfillment_id)
  const rejectedOrder = await newOrder()
  dispatch(rejectedOrder, 'failed', 'permanent')
  const [rejected] = await journal(rejectedOrder)
  assert.equal(rejected.attempts, 1)
  assert.equal((await supplierAttempts(rejected.request_key))[0].outcome, 'rejected')
  await assertNative(rejectedOrder, rejected.fulfillment_id)
  console.log('Dispatch retry backoff, three-attempt exhaustion and terminal supplier rejection verified.')

  await t.test('allocated checkout replays its receipt even after stock observation expiry', async () => {
    const recordedAttempts = await supplierAttempts(sent.request_key)
    await staleObservation(async () => {
      const expiredReplay = await replay(firstOrder)
      assert.equal(expiredReplay.status, 200, 'a verified, allocated order keeps its receipt after expiry')
      assert.deepEqual(expiredReplay.data, firstReceipt)
    })
    assert.deepEqual(afterAllocation, { status: 200, data: firstReceipt }, 'receipt is available before mock acknowledgement')
    await db.query('update supplier_proof_dispatch set fulfillment_id=null where order_id=$1', [firstOrder])
    try {
      assert.equal((await replay(firstOrder)).status, 409, 'an incomplete allocation cannot authorize receipt replay')
    } finally {
      await db.query('update supplier_proof_dispatch set fulfillment_id=$2 where order_id=$1', [firstOrder, sent.fulfillment_id])
    }
    const owner = await one(`insert into supplier_proof_operation (supplier_id, id, kind, target)
      select supplier_id, gen_random_uuid(), 'dispatch', order_id from supplier_proof_dispatch where order_id=$1 returning id`, [firstOrder])
    try {
      assert.equal((await replay(firstOrder)).status, 409, 'an unresolved owner still fences an allocated order')
      assert.equal((await db.query('select 1 from supplier_proof_operation where id=$1', [owner.id])).rowCount, 1)
    } finally {
      await db.query('delete from supplier_proof_operation where id=$1', [owner.id])
    }
    assert.deepEqual(await journal(firstOrder), [sent])
    assert.deepEqual(await supplierAttempts(sent.request_key), recordedAttempts)
    await assertNative(firstOrder, sent.fulfillment_id)
  })

  await t.test('reconciliation advances past a full blocked batch, then revisits it', async () => {
    const pageSize = 24
    const candidates = []
    for (let index = 0; index <= pageSize; index++) candidates.push(await newOrder())
    candidates.sort()
    const blocked = candidates.slice(0, pageSize)
    const missed = candidates[pageSize]
    const shiftPayments = (orders, amount) => db.query(`update payment p set amount=p.amount+$2
      from order_payment_collection c where p.payment_collection_id=c.payment_collection_id
      and c.order_id=any($1::text[]) and c.deleted_at is null and p.deleted_at is null`, [orders, amount])
    assert.equal((await shiftPayments(blocked, 1)).rowCount, pageSize)
    try {
      fixture('dispatch-scan')
      assert.deepEqual(await journal(missed), [], 'the first tick inspects only its bounded batch')
      const newer = await newOrder()
      fixture('dispatch-scan')
      assert.equal((await journal(missed))[0]?.status, 'accepted', 'a fresh worker must reach the later missed order')
      assert.deepEqual(await journal(newer), [], 'new arrivals cannot extend an in-progress scan cycle')
      assert.equal((await db.query('select 1 from supplier_proof_dispatch where order_id=any($1::text[])', [blocked])).rowCount, 0)
      const restored = blocked.slice(0, 1)
      await shiftPayments(restored, -1)
      try {
        fixture('dispatch-scan')
        const reconsidered = (await journal(restored[0]))[0]
        assert.equal(reconsidered?.status, 'accepted', 'the next cycle reconsiders restored eligibility')
        await assertNative(restored[0], reconsidered.fulfillment_id)
        assert.deepEqual(await journal(newer), [], 'a wrapped page still respects the per-tick limit')
        fixture('dispatch-scan')
        assert.equal((await journal(newer))[0]?.status, 'accepted', 'a new arrival progresses in the next cycle')
      } finally {
        await shiftPayments(restored, 1)
      }
    } finally {
      await shiftPayments(blocked, -1)
    }
  })

  if (process.env.MERQLOOM_SUPPLIER_MERCHANT_RETRY_PROOF === 'true') {
    await t.test('merchant retry audits one action per attempt and preserves the native allocation', async () => {
      const order = await newOrder()
      dispatch(order, 'pending', 'transient')
      const [before] = await journal(order)
      const origin = process.env.MQ203A_PROOF_ORIGIN
      const {set:setOwner, remove:removeOwner} = disposableOwnerFile('mq204-proof-owner.json')
      const email = 'mq204-owner@example.test'
      const user = await createOperator(db, origin, email, 'mq204-disposable-synthetic-password')
      const binding = {
        ownerId:(await one('select id from "user" where email=$1', [email])).id,
        storeId:(await one('select id from store where deleted_at is null')).id,
        adminOrigin:origin,
        channelIds:[(await one('select sales_channel_id from "order" where id=$1', [order])).sales_channel_id],
        sources:[await one(`select supplier_id as "supplierId", payload->>'locationId' as "locationId"
          from supplier_proof_dispatch where order_id=$1`, [order])],
        permissions:['read','retry'],
      }
      const detail = id => send('', `/admin/supplier/requests/${id}`, undefined, user)
      const retry = (id, idempotencyKey, attempt = 1, token = user) => send('', `/admin/supplier/requests/${id}/retry`, {idempotencyKey, attempt}, token)
      const due = () => db.query('update supplier_proof_dispatch set next_attempt_at=clock_timestamp() where order_id=$1', [order])
      const audit = () => db.query('select actor_id, attempt, reason, outcome from supplier_proof_merchant_retry where request_key=$1 order by attempt', [before.request_key]).then(r => r.rows)
      setOwner(binding)
      try {
        assert.equal((await retry(order, 'merchant-1', 1, '')).status, 401)
        await db.query("update supplier_proof_dispatch set next_attempt_at=clock_timestamp()+interval '30 seconds' where order_id=$1", [order])
        assert.equal((await retry(order, 'merchant-1')).status, 409, 'cooldown gates retry')
        await due()
        setOwner({...binding, permissions:['read']})
        assert.equal((await retry(order, 'merchant-1')).status, 403)
        setOwner({...binding, channelIds:['sc_foreign']})
        const unknown = await detail('order_unknown')
        assert.equal(unknown.status, 404)
        assert.deepEqual(await detail(order), unknown, 'foreign orders match unknown orders')
        assert.equal((await retry(order, 'merchant-1')).status, 404)
        const foreignList = await send('', '/admin/supplier/overview', undefined, user)
        assert.deepEqual(foreignList.data.requests, [])
        setOwner(binding)
        await db.query(`insert into order_cart (id,order_id,cart_id)
          select gen_random_uuid()::text,$2,cart_id from order_cart where order_id=$1 and deleted_at is null`, [order, secondOrder])
        try {
          assert.deepEqual(await detail(order), unknown, 'a reverse link to a second order makes ownership ambiguous')
          assert.equal((await retry(order, 'merchant-1')).status, 404)
        } finally {
          await db.query(`delete from order_cart where order_id=$2 and cart_id in
            (select cart_id from order_cart where order_id=$1 and deleted_at is null)`, [order, secondOrder])
        }
        await db.query('update supplier_proof_dispatch set fulfillment_id=null where order_id=$1', [order])
        try {
          const response = await detail(order)
          assert.equal(response.status, 200)
          assert.equal(response.data.request.status, 'reconcile')
          assert.equal((await retry(order, 'merchant-1')).status, 409)
        } finally {
          await db.query('update supplier_proof_dispatch set fulfillment_id=$2 where order_id=$1', [order, before.fulfillment_id])
        }
        await staleObservation(async () => assert.equal((await retry(order, 'merchant-1')).status, 409))
        await db.query("update supplier_proof_dispatch set lease_token=gen_random_uuid(), lease_until=clock_timestamp()-interval '1 second' where order_id=$1", [order])
        try {
          assert.equal((await retry(order, 'merchant-1')).status, 409, 'an expired lease still requires worker reconciliation')
        } finally {
          await db.query('update supplier_proof_dispatch set lease_token=null, lease_until=null where order_id=$1', [order])
        }
        await db.query("update supplier_proof_dispatch set payload=payload || '{\"private\":\"MQ204_PRIVATE_PAYLOAD_SENTINEL\"}' where order_id=$1", [order])
        const scoped = await detail(order)
        assert.equal(scoped.status, 200)
        assert.equal(scoped.data.request.canRetry, true)
        assert.doesNotMatch(JSON.stringify(scoped), /MQ204_PRIVATE|lease|digest|reservation|cartId|requestKey|receipt_reference/)
        const lost = await loseWriteResponse(() => retry(order, 'merchant-1'))
        assert.equal(lost.status, 202)
        assert.equal(lost.data.attempt, 1)
        await db.query('begin')
        try {
          await db.query('select pg_advisory_xact_lock(hashtext($1),hashtext($2))', ['supplier_proof_operation', binding.sources[0].supplierId])
          const duplicates = await Promise.all([retry(order, 'merchant-1'), retry(order, 'merchant-1'), retry(order, 'different')])
          assert.deepEqual(duplicates.slice(0, 2), [lost, lost], 'a committed receipt remains replayable during supplier contention')
          assert.equal(duplicates[2].status, 409, 'a different key still needs the supplier gate')
        } finally {
          await db.query('rollback')
        }
        const firstAudit = {actor_id:binding.ownerId, attempt:1, reason:'TRANSIENT_TRANSPORT', outcome:'queued'}
        assert.deepEqual(await audit(), [firstAudit])
        assert.deepEqual(await supplierAttempts(before.request_key).then(items => items.map(row => row.outcome)), ['retryable'])
        assert.equal((await detail(order)).data.request.status, 'retry_queued')

        dispatch(order, 'pending', 'transient')
        await due()
        const next = (await detail(order)).data.request
        assert.equal(next.attempts, 2)
        assert.equal(next.canRetry, true)
        assert.deepEqual(await retry(order, 'merchant-1'), lost, 'a duplicate replays the original action after attempt changes')
        assert.equal((await retry(order, 'merchant-1', 2)).status, 409, 'the same key cannot authorize a changed intent')
        assert.equal((await retry(order, 'delayed', 1)).status, 409, 'a stale click cannot queue a later attempt')
        assert.deepEqual(await audit(), [firstAudit])
        const contenders = await Promise.all([retry(order, 'merchant-2', 2), retry(order, 'merchant-2', 2)])
        assert.ok(contenders.every(result => [202,409].includes(result.status)))
        const second = contenders.find(result => result.status === 202)
        assert.ok(second, 'a current intent queues one action even when its deliveries race')
        assert.equal(second.data.attempt, 2)
        assert.deepEqual(await audit(), [firstAudit, {...firstAudit, attempt:2}])
        assert.equal((await journal(order))[0].attempts, 2, 'queueing does not count as an attempt')
        for (let tick = 0; tick < 4 && (await journal(order))[0].status !== 'accepted'; tick++) {
          fixture('dispatch-scan')
        }
        const [after] = await journal(order)
        assert.equal(after.request_key, before.request_key)
        assert.equal(after.fulfillment_id, before.fulfillment_id)
        assert.equal(after.attempts, 3)
        assert.equal(after.status, 'accepted')
        assert.deepEqual((await supplierAttempts(after.request_key)).map(row => row.outcome), ['retryable', 'retryable', 'acknowledged'])
        assert.equal((await retry(order, 'merchant-new', 2)).status, 409)
        await assertNative(order, after.fulfillment_id)
      } finally {
        removeOwner()
      }
    })
  }
}

test('native supplier routing preserves the direct channel and rejects unsafe cart mutations', { timeout: 420000 }, async t => {
  const target = requireProofDatabase(process.env)
  requireProofOrigin(process.env.MQ203A_PROOF_ORIGIN)
  const db = new Client({ connectionString: target.href })
  await db.connect()
  const one = async (sql, params = []) => {
    const { rows } = await db.query(sql, params)
    assert.equal(rows.length, 1)
    return rows[0]
  }
  const variant = sku => one('select id from product_variant where sku=$1 and deleted_at is null', [sku])
  const key = title => one('select token from api_key where title=$1 and deleted_at is null and revoked_at is null', [title])
  const levels = () => db.query(`select v.sku, s.name, i.stocked_quantity::int as stocked, i.reserved_quantity::int as reserved
    from inventory_level i join stock_location s on s.id=i.location_id
    join product_variant_inventory_item l on l.inventory_item_id=i.inventory_item_id
    join product_variant v on v.id=l.variant_id
    where i.deleted_at is null and l.deleted_at is null and v.sku in ('MQ-DIRECT-TRAY','MQ-SUPPLIER-POUCH') order by v.sku,s.name`).then(result => result.rows)
  const linked = id => db.query('select order_id from order_cart where cart_id=$1 and deleted_at is null', [id]).then(result => result.rows)
  try {
    assert.equal((await one('select current_database() as database')).database, proofDatabase)
    const proof = await db.query("select id from sales_channel where name='MQ-203a supplier routing proof' and deleted_at is null")
    assert.equal(proof.rowCount, 0, 'start with a database without the routing proof topology')
    const { token: directKey } = await key('Default Publishable API Key')
    const { id: pouch } = await variant('MQ-SUPPLIER-POUCH')
    const { id: tray } = await variant('MQ-DIRECT-TRAY')
    const { id: region } = await one("select id from region where currency_code='php' and deleted_at is null")
    const apiRegions = await request(directKey, 'regions')
    assert.equal(apiRegions.status, 200, 'the disposable database key is recognized by the selected API')
    assert.ok(apiRegions.data.regions.some(entry => entry.id === region), 'the selected API serves the disposable region')
    fixture('init-operation')
    fixture('import', importEnv('routing-initial', '2'))
    const create = (publishableKey, items = [], token) => request(publishableKey, 'carts', { region_id: region, items }, token)
    const add = (publishableKey, cart, variant_id, quantity = 1) => request(publishableKey, `carts/${cart}/line-items`, { variant_id, quantity })
    const direct = await create(directKey)
    assert.equal(direct.status, 200)
    assert.equal((await add(directKey, direct.data.cart.id, pouch)).status, 400, 'supplier stock is off the default channel')
    assert.equal((await add(directKey, direct.data.cart.id, tray)).status, 200)
    console.log('Baseline: imported supplier stock cannot be added on the default channel; direct stock can.')
    if (process.env.MQ203A_BASELINE_ONLY === 'yes') return

    fixture('link')
    const { token: supplierKey } = await key('MQ-203a supplier proof key')
    const availability = (key, quantity) => request(key, `supplier-proof/availability?variant_id=${pouch}&quantity=${quantity}`)
    assert.deepEqual(await availability(supplierKey, 1), {status:200,data:{available:true}})
    assert.deepEqual(await availability(supplierKey, 3), {status:200,data:{available:false}})
    assert.deepEqual(await availability(directKey, 1), {status:200,data:{available:false}})
    const owner = await shopper(supplierKey, 'owner')
    const other = await shopper(supplierKey, 'other')
    const supplier = await create(supplierKey, [{ variant_id: pouch, quantity: 1 }], owner)
    assert.equal(supplier.status, 200, 'isolated supplier stock provides one native cart line')
    const supplierId = supplier.data.cart.id
    const supplierChannel = supplier.data.cart.sales_channel_id
    assert.ok(supplierChannel && supplierChannel !== direct.data.cart.sales_channel_id)
    const supplierLine = [{ variant_id: pouch, quantity: 1 }]
    const directWithSupplierChannel = await request(directKey, 'carts', { region_id: region, sales_channel_id: supplierChannel, items: supplierLine })
    assert.ok(directWithSupplierChannel.status >= 400 && directWithSupplierChannel.status < 500)
    assert.equal((await add(supplierKey, supplierId, tray)).status, 400, 'supplier cart rejects adding a direct item')
    assert.equal((await add(directKey, direct.data.cart.id, pouch)).status, 400, 'direct cart rejects adding a supplier item')
    assert.equal((await create(supplierKey, [{ variant_id: pouch, quantity: 1 }, { variant_id: tray, quantity: 1 }])).status, 400)
    assert.equal((await request(directKey, `carts/${direct.data.cart.id}`, { sales_channel_id: supplierChannel })).status, 400)
    assert.equal((await request(supplierKey, `carts/${supplierId}`, { sales_channel_id: direct.data.cart.sales_channel_id })).status, 400)
    assert.equal((await add(supplierKey, supplierId, pouch, 2)).status, 400, 'the new quantity includes existing lines')

    await prepare(supplierKey, supplierId)
    assert.equal((await request(supplierKey, `carts/${supplierId}/complete`, {}, owner)).status, 404,
      'a native customer token does not authorize the direct server completion route')
    assert.equal((await completeDirect(directKey, supplierId, owner)).status, 404,
      'a signed direct request cannot use a cart outside that key’s channel')
    assert.equal((await completeDirect(supplierKey, supplierId, owner)).status, 409,
      'native supplier completion requires a durable coordinator')
    fixture('complete', { MQ203A_CART_ID: supplierId })
    assert.equal((await complete(supplierKey, supplierId)).status, 401)
    assert.equal((await complete(supplierKey, supplierId, other)).status, 404)
    assert.equal((await complete(directKey, supplierId, owner)).status, 404)
    const transfer = await request(supplierKey, `carts/${supplierId}/customer`, {}, other)
    assert.ok(transfer.status >= 400 && transfer.status < 500, 'another customer cannot take the proof cart')
    assert.deepEqual(await linked(supplierId), [], 'uncoordinated and unauthorized paths created no order')
    const submit = id => complete(supplierKey, id, owner)
    await withImportPending(db, async runId => {
      assert.equal((await submit(supplierId)).status, 409, 'an uncommitted import holds supplier ownership')
      fixture('reconcile', { MQ202_RUN_ID: runId, MQ203A_EXPECT_BUSY: 'yes' })
      assert.deepEqual(await linked(supplierId), [], 'competing checkout and reconciliation created no order')
    })
    const observed = await one('select id, run_id, mapping_id, observed_at from supplier_observation where deleted_at is null order by created_at desc limit 1')
    await db.query("update supplier_import_run set status='reconciliation' where id=$1", [observed.run_id])
    try {
      assert.equal((await create(supplierKey, supplierLine)).status, 400, 'open reconciliation rejects a supplier line')
    } finally {
      await db.query("update supplier_import_run set status='succeeded' where id=$1", [observed.run_id])
    }
    const orphanedRun = 'sirun_koordinationproof'
    await db.query(`insert into supplier_import_run (id, supplier_id, idempotency_key, payload_hash, status)
      select $1,supplier_id,'routing-reconcile','synthetic','reconciliation' from supplier_import_run where id=$2`, [orphanedRun, observed.run_id])
    assert.equal((await submit(supplierId)).status, 400, 'an unresolved journal blocks placement without a live owner')
    fixture('reconcile', { MQ202_RUN_ID: orphanedRun })
    assert.equal((await one('select status from supplier_import_run where id=$1', [orphanedRun])).status, 'rejected')
    await db.query("update supplier_mapping set external_sku='UNAPPROVED-PROOF-SKU' where id=$1", [observed.mapping_id])
    try {
      assert.equal((await create(supplierKey, supplierLine)).status, 400, 'an unsupported supplier mapping is ineligible')
    } finally {
      await db.query("update supplier_mapping set external_sku='POUCH-NATURAL' where id=$1", [observed.mapping_id])
    }
    const expire = () => db.query("update supplier_observation set observed_at=now()-interval '16 minutes' where id=$1", [observed.id])
    const restore = () => db.query('update supplier_observation set observed_at=$2 where id=$1', [observed.id, observed.observed_at])
    await expire()
    try {
      const stale = await create(supplierKey, [{ variant_id: pouch, quantity: 1 }])
      assert.equal(stale.status, 400, 'native cart creation rejects stale supplier stock')
      assert.equal((await add(supplierKey, supplierId, pouch)).status, 400, 'native add rejects stale supplier stock')
      const line = supplier.data.cart.items[0]
      assert.equal((await request(supplierKey, `carts/${supplierId}/line-items/${line.id}`, { quantity: 2 })).status, 400, 'native update rejects stale supplier stock')
      assert.equal((await submit(supplierId)).status, 400, 'freshness can expire after review')
      assert.deepEqual(await linked(supplierId), [], 'blocked stale checkout created no order')
    } finally {
      await restore()
    }

    const session = await one(`select ps.id from cart_payment_collection c
      join payment_session ps on ps.payment_collection_id=c.payment_collection_id
      where c.cart_id=$1 and c.deleted_at is null and ps.deleted_at is null`, [supplierId])
    await db.query('update payment_session set amount=amount+1 where id=$1', [session.id])
    try {
      assert.equal((await submit(supplierId)).status, 400, 'mismatched payment is rejected before placement')
      assert.deepEqual(await linked(supplierId), [])
    } finally { await db.query('update payment_session set amount=amount-1 where id=$1', [session.id]) }

    const before = await levels()
    const placed = await withOrderPending(db, () => loseWriteResponse(() => submit(supplierId)), async () => {
      fixture('import', { ...importEnv('routing-late-overlap', '2'), MQ203A_EXPECT_BUSY: 'yes' })
      fixture('reconcile', { MQ202_RUN_ID: observed.run_id, MQ203A_EXPECT_BUSY: 'yes' })
      assert.equal((await db.query("select 1 from supplier_import_run where idempotency_key='routing-late-overlap'")).rowCount, 0)
    })
    assert.equal(placed.status, 200)
    assert.equal(placed.data.type, 'order')
    if (dispatchEnabled) {
      const proofDispatchJournal = await one("select to_regclass('public.supplier_proof_dispatch') is not null as present")
      assert.equal(proofDispatchJournal.present, true, 'verified supplier orders require a durable dispatch journal in the proof database')
    }
    assert.equal(placed.data.order.currency_code, 'php')
    assert.equal(Number(placed.data.order.total), 330)
    assert.equal(Number(placed.data.order.item_subtotal), 320)
    assert.equal(Number(placed.data.order.shipping_total), 10)
    assert.equal(Number(placed.data.order.tax_total), 0)
    assert.deepEqual(Object.keys(placed.data.order).sort(),
      ['currency_code','display_id','id','item_subtotal','items','shipping_total','tax_total','total'])
    const [line] = placed.data.order.items
    assert.deepEqual(Object.keys(line).sort(), ['quantity','title','total','variant_title'])
    assert.equal(Number(line.quantity), 1)
    assert.equal(Number(line.total), 320)
    const order = placed.data.order.id
    assert.deepEqual(await linked(supplierId), [{ order_id: order }])
    const readOrder = id => orderDetail(supplierKey, id, bearer(owner))
    await t.test('native buyer order reads require the owner and configured sales channel', async () => {
      const detail = await readOrder(order)
      assert.equal(detail.status, 200)
      assert.equal(detail.cache, 'private, no-store')
      assert.deepEqual(Object.keys(detail.data.order).sort(), ['currency_code','display_id','id','state','status','total'])
      assert.equal(detail.data.order.id, order)
      assert.equal(detail.data.order.status, 'placed')
      assert.equal(detail.data.order.currency_code, 'php')
      assert.equal(Number(detail.data.order.total), 330)
      assert.deepEqual(await orderDetail(supplierKey, order, bearer(owner), '?fields=%2Bemail,%2Bshipping_address.*'), detail)
      const session = await fetch(new URL('/auth/session', process.env.MQ203A_PROOF_ORIGIN), {
        method:'POST', headers:bearer(owner), signal:AbortSignal.timeout(25000),
      })
      assert.equal(session.status, 200)
      const cookie = session.headers.get('set-cookie')?.split(';')[0]
      assert.ok(cookie)
      assert.deepEqual(await orderDetail(supplierKey, order, {cookie}), detail)
      const denied = await Promise.all([
        orderDetail(supplierKey, order),
        orderDetail(supplierKey, order, bearer(other)),
        orderDetail(supplierKey, order, bearer('invalid-session-token')),
        orderDetail(directKey, order, bearer(owner)),
        orderDetail(supplierKey, 'order_Unknown', bearer(owner)),
        orderDetail(supplierKey, `${order}/`, bearer(other)),
      ])
      assert.deepEqual(denied, Array(denied.length).fill(unavailableOrder))

      const query = `?id=${order}&limit=1&fields=%2Bemail,%2Bshipping_address.*`
      const list = (key, shopper, suffix = '') => readBuyerOrders(key, `${query}${suffix}`, bearer(shopper))
      const ownerList = await list(supplierKey, owner)
      assert.equal(ownerList.status, 200)
      assert.equal(ownerList.cache, 'private, no-store')
      assert.deepEqual(Object.keys(ownerList.data.orders[0] ?? {}).sort(), Object.keys(detail.data.order).sort())
      assert.deepEqual(ownerList.data, {orders:[detail.data.order], count:1, offset:0, limit:1})
      const privateList = (count = 0, offset = 0) => ({
        status:200, cache:'private, no-store', data:{orders:[], count, offset, limit:1},
      })
      for (const result of [await list(directKey, owner), await list(supplierKey, other)]) {
        assert.equal(result.data.count, 0)
        assert.deepEqual(result, privateList())
      }
      assert.deepEqual(await list(supplierKey, owner, '&offset=1'), privateList(1, 1))
      const unsignedList = await readBuyerOrders(supplierKey, query)
      assert.equal(unsignedList.status, 401)
      assert.equal(unsignedList.cache, 'private, no-store')

      const changes = () => one('select count(*)::int as n from order_change where order_id=$1', [order])
      const beforeTransfer = await changes()
      for (const action of ['request','cancel','accept','decline']) {
        const body = action === 'accept' || action === 'decline' ? {token:'synthetic-invalid-transfer-token'} : {}
        const transfer = await request(supplierKey, `orders/${order}/transfer/${action}`, body, other)
        assert.equal(transfer.status, 404)
        assert.deepEqual(transfer.data, unavailableOrder.data)
      }
      assert.deepEqual(await changes(), beforeTransfer, 'an unauthorized transfer entry point causes no change')
    })
    const reserved = await one(`select r.quantity::int as quantity, s.name from reservation_item r
      join stock_location s on s.id=r.location_id join order_item oi on oi.item_id=r.line_item_id
      where oi.order_id=$1 and r.deleted_at is null and oi.deleted_at is null`, [order])
    assert.deepEqual(reserved, { quantity: 1, name: 'Fictional North supplier stock' })
    const authorized = await one(`select ps.status, ps.provider_id from order_payment_collection ol
      join payment_session ps on ps.payment_collection_id=ol.payment_collection_id
      where ol.order_id=$1 and ol.deleted_at is null and ps.deleted_at is null`, [order])
    assert.deepEqual(authorized, { status: 'authorized', provider_id: 'pp_system_default' })
    const paid = await one('select id, amount::numeric::text, currency_code from payment where payment_session_id=$1 and deleted_at is null', [session.id])
    assert.equal(Number(paid.amount), Number(placed.data.order.total))
    assert.equal(paid.currency_code, 'php')
    await db.query("update payment set currency_code='usd' where id=$1", [paid.id])
    try {
      assert.equal((await submit(supplierId)).status, 409, 'payment currency mismatch blocks replay')
    } finally { await db.query("update payment set currency_code='php' where id=$1", [paid.id]) }
    await expire()
    try {
      const replay = await submit(supplierId)
      assert.equal(replay.status, 200)
      assert.equal(replay.data.order.id, order, 'lost response recovers the existing order after expiry')
      assert.deepEqual(await linked(supplierId), [{ order_id: order }])
    } finally { await restore() }

    const pending = []
    for (let attempt = 0; attempt < 2; attempt++) {
      const cart = await create(supplierKey, supplierLine, owner)
      assert.equal(cart.status, 200)
      pending.push(cart.data.cart.id)
      await prepare(supplierKey, cart.data.cart.id)
    }
    const contenders = await Promise.all(pending.map(submit))
    assert.equal(contenders.filter(entry => entry.status === 200 && entry.data.type === 'order').length, 1)
    assert.ok(contenders.every(entry => entry.status < 500))
    const after = await levels()
    assert.deepEqual(after.filter(row => row.sku === 'MQ-DIRECT-TRAY'), before.filter(row => row.sku === 'MQ-DIRECT-TRAY'))
    assert.deepEqual(after.find(row => row.name === 'Fictional North supplier stock'), {
      sku: 'MQ-SUPPLIER-POUCH', name: 'Fictional North supplier stock', stocked: 2, reserved: 2,
    })
    console.log('Supplier reservation location, simulated payment, replay after expiry and concurrent last-unit result verified.')
    if (process.env.MQ203A_INTERRUPTION_PROBE === 'yes') {
      fixture('import', importEnv('routing-expiry', '4'))
      const expiring = await create(supplierKey, supplierLine, owner)
      assert.equal(expiring.status, 200)
      const expiringId = expiring.data.cart.id
      await prepare(supplierKey, expiringId)
      const recent = await one('select id, observed_at from supplier_observation where deleted_at is null order by created_at desc limit 1')
      const expiry = Date.now() + 6500
      const threshold = Number(process.env.SUPPLIER_FRESHNESS_MS ?? 15 * 60 * 1000)
      await db.query('update supplier_observation set observed_at=$1 where id=$2', [new Date(expiry - threshold).toISOString(), recent.id])
      try {
        const expired = await withOrderPending(db, () => submit(expiringId), async () => delay(Math.max(0, expiry - Date.now()) + 100))
        assert.equal(expired.status, 409, 'expiry during native completion cannot return a successful order')
        const [{ order_id: expiredOrder }] = await linked(expiringId)
        const expiredPayment = await one(`select p.id from order_payment_collection op
          join payment p on p.payment_collection_id=op.payment_collection_id
          where op.order_id=$1 and op.deleted_at is null and p.deleted_at is null`, [expiredOrder])
        const expiredState = () => one(`select o.status, p.canceled_at, (select id from supplier_proof_operation where target=$2) as owner
          from "order" o cross join payment p where o.id=$1 and p.id=$3`, [expiredOrder, expiringId, expiredPayment.id])
        await db.query('update payment set captured_at=now() where id=$1', [expiredPayment.id])
        try {
          const beforeRecovery = await expiredState()
          assert.ok(beforeRecovery.owner)
          assert.throws(() => recover('checkout', expiringId), 'captured payment requires manual investigation')
          assert.deepEqual(await expiredState(), beforeRecovery)
        } finally { await db.query('update payment set captured_at=null where id=$1', [expiredPayment.id]) }
        recover('checkout', expiringId)
        assert.equal((await one('select status from "order" where id=$1', [expiredOrder])).status, 'canceled')
      } finally {
        await db.query('update supplier_observation set observed_at=$1 where id=$2', [recent.observed_at, recent.id])
      }
      fixture('import', importEnv('routing-worker-interruption', '4'))
      const cart = await create(supplierKey, supplierLine, owner)
      assert.equal(cart.status, 200)
      const id = cart.data.cart.id
      await prepare(supplierKey, id)
      const stalled = await probeInterruptedCompletion(db, id, () => submit(id))
      if (dispatchEnabled) {
        dispatch(stalled, 'blocked')
        const untouched = await one('select count(*)::int as requests from supplier_proof_dispatch where order_id=$1', [stalled])
        assert.equal(untouched.requests, 0, 'unresolved checkout owner and partial payment fence dispatch')
      }
      fixture('import', { ...importEnv('routing-during-recovery', '3'), MQ203A_EXPECT_BUSY: 'yes' })
      const stalledSession = await one(`select ps.id from cart_payment_collection cp
        join payment_session ps on ps.payment_collection_id=cp.payment_collection_id
        where cp.cart_id=$1 and cp.deleted_at is null and ps.deleted_at is null`, [id])
      const recoveryState = () => one(`select o.status,
        (select id from supplier_proof_operation where kind='checkout' and target=$2) as owner,
        (select count(*)::int from reservation_item r join order_item oi on oi.item_id=r.line_item_id
         where oi.order_id=o.id and r.deleted_at is null and oi.deleted_at is null) as reservations
        from "order" o where o.id=$1`, [stalled, id])
      await db.query('update payment_session set amount=amount+1 where id=$1', [stalledSession.id])
      try {
        const beforeRecovery = await recoveryState()
        assert.ok(beforeRecovery.owner && beforeRecovery.reservations === 1)
        assert.throws(() => recover('checkout', id), 'operator must leave a mismatched order and its reservation untouched')
        assert.deepEqual(await recoveryState(), beforeRecovery)
      } finally {
        await db.query('update payment_session set amount=amount-1 where id=$1', [stalledSession.id])
      }
      await db.query(`create function mq203a_keep_owner() returns trigger language plpgsql as $$
        begin raise exception 'Proof interrupted before ownership release'; end $$`)
      await db.query('create trigger mq203a_keep_owner before delete on supplier_proof_operation for each row execute function mq203a_keep_owner()')
      try {
        const originalOwner = (await recoveryState()).owner
        assert.throws(() => recover('checkout', id), 'simulate loss of the final ownership release')
        assert.deepEqual(await recoveryState(), { status: 'canceled', owner: originalOwner, reservations: 0 })
      } finally {
        await db.query('drop trigger mq203a_keep_owner on supplier_proof_operation')
        await db.query('drop function mq203a_keep_owner()')
      }
      recover('checkout', id)
      assert.deepEqual(await linked(id), [{ order_id: stalled }], 'native recovery preserves one linked order')
      assert.equal((await one('select status from "order" where id=$1', [stalled])).status, 'canceled')
      assert.equal((await submit(id)).status, 409, 'canceled cart cannot reorder by replay')
      assert.equal((await db.query('select 1 from supplier_proof_operation')).rowCount, 0)
      if (dispatchEnabled) {
        dispatch(stalled, 'blocked')
        assert.equal((await db.query('select 1 from supplier_proof_dispatch where order_id=$1', [stalled])).rowCount, 0)
      }
    }
    if (dispatchEnabled) {
      fixture('import', importEnv('routing-dispatch-fresh', '40'))
      await verifyDispatch(db, {
        t, one, firstOrder: order, firstReceipt: placed.data, readOrder,
        secondOrder: contenders.find(result => result.data.type === 'order').data.order.id,
        replay: async id => submit((await one('select cart_id from order_cart where order_id=$1 and deleted_at is null', [id])).cart_id),
        newOrder: async () => {
          const draft = await create(supplierKey, supplierLine, owner)
          assert.equal(draft.status, 200)
          await prepare(supplierKey, draft.data.cart.id)
          const result = await submit(draft.data.cart.id)
          assert.equal(result.status, 200)
          return result.data.order.id
        },
        staleObservation: async check => {
          const latest = await one('select id, observed_at from supplier_observation order by created_at desc limit 1')
          await db.query('update supplier_observation set observed_at=$1 where id=$2', [new Date(Date.now() - 3600000).toISOString(), latest.id])
          try { await check() } finally {
            await db.query('update supplier_observation set observed_at=$1 where id=$2', [latest.observed_at, latest.id])
          }
        },
      })
    }
    await t.test('buyer detail distinguishes partial shipment from full native shipment', async () => {
      const checkout = await create(directKey, [{variant_id:tray, quantity:2}], owner)
      assert.equal(checkout.status, 200)
      const cart = checkout.data.cart.id
      await prepare(directKey, cart, {optionName:'Simulated shipping', token:owner})
      fixture('validate-direct-channel', {MQ203A_CART_ID:cart, MQ203A_EXPECT_DIRECT_CHANNEL:supplierChannel})
      assert.deepEqual(await linked(cart), [], 'a channel change at workflow entry creates no order')
      const placed = await completeDirect(directKey, cart, owner)
      assert.equal(placed.status, 200)
      assert.equal(placed.data.type, 'order')
      const [{order_id:orderId}] = await linked(cart)
      const detail = () => orderDetail(directKey, orderId, bearer(owner))
      assert.equal((await detail()).data.order.status, 'placed')
      const admin = await createOperator(db, process.env.MQ203A_PROOF_ORIGIN,
        'buyer-status-operator@example.test', 'disposable-buyer-status-synthetic-password')
      const path = `/admin/orders/${orderId}`
      const {data} = await send('', path, undefined, admin)
      const item = data.order.items[0].id
      const {id:location} = await one("select id from stock_location where name='Demo warehouse' and deleted_at is null")
      for (const expected of ['partially_shipped','shipped']) {
        const items = [{id:item,quantity:1}]
        const created = await send('', path+'/fulfillments', {items,location_id:location,no_notification:true}, admin)
        assert.equal(created.status, 200)
        const {id:fulfillment} = await one(`select f.id from order_fulfillment l join fulfillment f on f.id=l.fulfillment_id
          where l.order_id=$1 and l.deleted_at is null and f.deleted_at is null and f.shipped_at is null`, [orderId])
        const shipment = await send('', path+`/fulfillments/${fulfillment}/shipments`,
          {items,labels:[],no_notification:true}, admin)
        assert.equal(shipment.status, 200)
        const status = await detail()
        assert.equal(status.status, 200)
        assert.equal(status.data.order.status, expected)
        assert.deepEqual(Object.keys(status.data.order).sort(), ['currency_code','display_id','id','state','status','total'])
        const list = await readBuyerOrders(directKey, `?id=${orderId}`, bearer(owner))
        assert.equal(list.status, 200)
        assert.equal(list.data.orders[0]?.status, expected)
      }
    })
  } finally {
    await db.end()
  }
})
