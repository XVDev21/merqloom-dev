import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { promisify } from 'node:util'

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

async function request(key, path, body) {
  const response = await fetch(new URL(`/store/${path}`, process.env.MQ203A_PROOF_ORIGIN), {
    headers: { 'x-publishable-api-key': key, 'content-type': 'application/json' },
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(25000),
  })
  return { status: response.status, data: await response.json() }
}

async function prepare(key, id) {
  const address = { first_name: 'Proof', last_name: 'Shopper', address_1: '1 Fictional Street', city: 'Makati', postal_code: '1200', country_code: 'ph' }
  assert.equal((await request(key, `carts/${id}`, { email: 'routing-proof@example.test', shipping_address: address, billing_address: address })).status, 200)
  const { data: { shipping_options: options } } = await request(key, `shipping-options?cart_id=${id}`)
  const shipping = options.find(option => option.name === 'Simulated supplier shipping')
  assert.ok(shipping, 'supplier channel exposes its native shipping option')
  assert.ok(!options.some(option => option.name === 'Simulated shipping'), 'direct shipping option is outside the supplier channel')
  assert.equal((await request(key, `carts/${id}/shipping-methods`, { option_id: shipping.id })).status, 200)
  const collection = await request(key, 'payment-collections', { cart_id: id })
  assert.equal(collection.status, 200)
  const payment = await request(key, `payment-collections/${collection.data.payment_collection.id}/payment-sessions`, { provider_id: 'pp_system_default' })
  assert.equal(payment.status, 200)
}

async function completeWithoutResponse(key, id) {
  let dispatched
  const proxy = createServer((_incoming, response) => {
    dispatched = request(key, `carts/${id}/complete`, {})
    void dispatched.then(() => response.destroy(), error => response.destroy(error))
  })
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  try {
    await assert.rejects(fetch(`http://127.0.0.1:${proxy.address().port}/complete`, { method: 'POST', signal: AbortSignal.timeout(30000) }))
    assert.ok(dispatched, 'the completion reached the native backend')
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
    await check()
  } finally {
    await db.query('select pg_advisory_unlock(2030301)')
    const result = await importing
    await db.query('drop trigger mq203a_hold_observation on supplier_observation')
    await db.query('drop function mq203a_hold_observation()')
    assert.ok(result.ok, 'the held import completed when released')
  }
}

// Opt-in negative probe for the decision gate. The normal proof checks the
// earlier overlap where the import is already running at cart validation.
async function probeImportAfterValidation(db, complete) {
  await db.query(`create function mq203a_hold_order() returns trigger language plpgsql as $$
    begin perform pg_advisory_xact_lock(2030302); return new; end $$`)
  await db.query('create trigger mq203a_hold_order before insert on "order" for each row execute function mq203a_hold_order()')
  await db.query('select pg_advisory_lock(2030302)')
  const completing = complete()
  void completing.catch(() => {})
  try {
    await awaitPendingLock(db, 2030302)
    await withImportPending(db, async () => {
      await db.query('select pg_advisory_unlock(2030302)')
      const result = await completing
      assert.equal(result.status, 400, 'an import starting after checkout validation must still prevent placement')
    }, 'routing-late-overlap')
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
    env: { ...process.env, MQ203A_FIXTURE_ACTION: 'complete', MQ203A_CART_ID: cartId },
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
  } finally {
    if (worker.exitCode === null && worker.signalCode === null) worker.kill('SIGKILL')
    await exited
    await db.query('select pg_advisory_unlock(2030303)')
    await db.query('drop trigger mq203a_hold_authorization on payment_session')
    await db.query('drop function mq203a_hold_authorization()')
  }
}

test('native supplier routing preserves the direct channel and rejects unsafe cart mutations', { timeout: 180000 }, async () => {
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
    fixture('import', importEnv('routing-initial', '2'))
    const create = (publishableKey, items = []) => request(publishableKey, 'carts', { region_id: region, items })
    const add = (publishableKey, cart, variant_id, quantity = 1) => request(publishableKey, `carts/${cart}/line-items`, { variant_id, quantity })
    const direct = await create(directKey)
    assert.equal(direct.status, 200)
    assert.equal((await add(directKey, direct.data.cart.id, pouch)).status, 400, 'supplier stock is off the default channel')
    assert.equal((await add(directKey, direct.data.cart.id, tray)).status, 200)
    console.log('Baseline: imported supplier stock cannot be added on the default channel; direct stock can.')
    if (process.env.MQ203A_BASELINE_ONLY === 'yes') return

    fixture('link')
    const { token: supplierKey } = await key('MQ-203a supplier proof key')
    const supplier = await create(supplierKey, [{ variant_id: pouch, quantity: 1 }])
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
    await withImportPending(db, async () => {
      assert.equal((await request(supplierKey, `carts/${supplierId}/complete`, {})).status, 400, 'an uncommitted import blocks placement')
      assert.deepEqual(await linked(supplierId), [])
    })
    if (process.env.MQ203A_LATE_IMPORT_PROBE === 'yes') {
      await probeImportAfterValidation(db, () => request(supplierKey, `carts/${supplierId}/complete`, {}))
    }
    const observed = await one('select id, run_id, mapping_id, observed_at from supplier_observation where deleted_at is null order by created_at desc limit 1')
    await db.query("update supplier_import_run set status='reconciliation' where id=$1", [observed.run_id])
    try {
      assert.equal((await create(supplierKey, supplierLine)).status, 400, 'open reconciliation rejects a supplier line')
    } finally {
      await db.query("update supplier_import_run set status='succeeded' where id=$1", [observed.run_id])
    }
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
      assert.equal((await request(supplierKey, `carts/${supplierId}/complete`, {})).status, 400, 'freshness can expire after review')
      assert.deepEqual(await linked(supplierId), [], 'blocked stale checkout created no order')
    } finally {
      await restore()
    }

    const before = await levels()
    const placed = await completeWithoutResponse(supplierKey, supplierId)
    assert.equal(placed.status, 200)
    assert.equal(placed.data.type, 'order')
    const order = placed.data.order.id
    assert.deepEqual(await linked(supplierId), [{ order_id: order }])
    const reserved = await one(`select r.quantity::int as quantity, s.name from reservation_item r
      join stock_location s on s.id=r.location_id join order_item oi on oi.item_id=r.line_item_id
      where oi.order_id=$1 and r.deleted_at is null and oi.deleted_at is null`, [order])
    assert.deepEqual(reserved, { quantity: 1, name: 'Fictional North supplier stock' })
    const authorized = await one(`select ps.status, ps.provider_id from order_payment_collection ol
      join payment_session ps on ps.payment_collection_id=ol.payment_collection_id
      where ol.order_id=$1 and ol.deleted_at is null and ps.deleted_at is null`, [order])
    assert.deepEqual(authorized, { status: 'authorized', provider_id: 'pp_system_default' })
    await expire()
    try {
      const replay = await request(supplierKey, `carts/${supplierId}/complete`, {})
      assert.equal(replay.status, 200)
      assert.equal(replay.data.order.id, order, 'lost response recovers the existing order after expiry')
      assert.deepEqual(await linked(supplierId), [{ order_id: order }])
    } finally { await restore() }

    const pending = []
    for (let attempt = 0; attempt < 2; attempt++) {
      const cart = await create(supplierKey, [{ variant_id: pouch, quantity: 1 }])
      assert.equal(cart.status, 200)
      pending.push(cart.data.cart.id)
      await prepare(supplierKey, cart.data.cart.id)
    }
    const contenders = await Promise.all(pending.map(id => request(supplierKey, `carts/${id}/complete`, {})))
    assert.equal(contenders.filter(entry => entry.status === 200 && entry.data.type === 'order').length, 1)
    assert.ok(contenders.every(entry => entry.status < 500))
    const after = await levels()
    assert.deepEqual(after.filter(row => row.sku === 'MQ-DIRECT-TRAY'), before.filter(row => row.sku === 'MQ-DIRECT-TRAY'))
    assert.deepEqual(after.find(row => row.name === 'Fictional North supplier stock'), {
      sku: 'MQ-SUPPLIER-POUCH', name: 'Fictional North supplier stock', stocked: 2, reserved: 2,
    })
    console.log('Supplier reservation location, simulated payment, replay after expiry and concurrent last-unit result verified.')
    if (process.env.MQ203A_INTERRUPTION_PROBE === 'yes') {
      fixture('import', importEnv('routing-worker-interruption', '3'))
      const cart = await create(supplierKey, supplierLine)
      assert.equal(cart.status, 200)
      const id = cart.data.cart.id
      await prepare(supplierKey, id)
      await probeInterruptedCompletion(db, id, () => request(supplierKey, `carts/${id}/complete`, {}))
    }
  } finally {
    await db.end()
  }
})
