import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createOperator } from './native-admin-test-helper.mjs'

const dir = '/run/mq302'
const api = 'http://127.0.0.1:19001'
const directEmail = 'mq302-guest@example.test'
const buyerEmail = 'mq302-buyer@example.test'
const { DATABASE_URL, MQ203A_PROOF_DATABASE_URL, MERQLOOM_CHECKOUT_SECRET } = process.env
assert.equal(process.env.MQ302_DISPOSABLE, 'yes', 'verify the unpublished disposable stack first')
assert.equal(process.env.MERQLOOM_MQ203A_DISPOSABLE, 'yes')
assert.equal(process.env.MERQLOOM_SUPPLIER_ROUTING_PROOF, 'true')
assert.equal(process.env.MQ203A_PROOF_ORIGIN, api)
assert.ok(DATABASE_URL && DATABASE_URL === MQ203A_PROOF_DATABASE_URL)
const target = new URL(DATABASE_URL)
assert.equal(target.hostname, 'postgres')
assert.equal(target.pathname, '/mq203a_proof')

const { Client } = createRequire(new URL('../apps/storefront/package.json', import.meta.url))('pg')
const db = new Client({ connectionString: DATABASE_URL })
const one = async (sql, values = []) => {
  const { rows } = await db.query(sql, values)
  assert.equal(rows.length, 1)
  return rows[0]
}
const saved = (name) => JSON.parse(readFileSync(`${dir}/${name}.json`, 'utf8'))
const save = (name, data) => writeFileSync(`${dir}/${name}.json`, JSON.stringify(data), { mode: 0o600, flag: 'wx' })
const credentials = (email) => ({ email, password: randomBytes(24).toString('base64url') })
const post = async (path, data, headers = {}) => {
  const result = await fetch(api + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(data),
  })
  assert.equal(result.status, 200, 'the synthetic Medusa request must succeed')
  return result
}

async function prepare() {
  const before = await one(`select
    (select count(*)::int from "order") as orders,
    (select count(*)::int from supplier_import_run) as imports,
    (select count(*)::int from supplier_proof_dispatch) as requests`)
  assert.deepEqual(before, { orders: 0, imports: 0, requests: 0 })
  assert.match(MERQLOOM_CHECKOUT_SECRET ?? '', /^[a-f0-9]{64}$/)
  const admin = credentials('mq302-owner@example.test')
  const buyer = credentials(buyerEmail)
  const { id: storeId } = await one('select id from store where deleted_at is null')
  const { id: channel } = await one("select id from sales_channel where name='MQ-203a supplier routing proof' and deleted_at is null")
  const { id: supplierId } = await one("select id from supplier where code='fictional-north' and deleted_at is null")
  const { id: locationId } = await one("select id from stock_location where name='Fictional North supplier stock' and deleted_at is null")
  const { token: directKey } = await one("select token from api_key where title='Default Publishable API Key' and deleted_at is null")
  const { token: supplierKey } = await one("select token from api_key where title='MQ-203a supplier proof key' and deleted_at is null")
  assert.ok(directKey && supplierKey && directKey !== supplierKey)
  await createOperator(db, api, admin.email, admin.password)
  const { id: ownerId } = await one('select id from "user" where email=$1 and deleted_at is null', [admin.email])
  const { token } = await (await post('/auth/customer/emailpass/register', buyer)).json()
  assert.ok(token)
  await (await post('/store/customers', { email: buyer.email, first_name: 'Demo', last_name: 'Buyer' },
    { authorization: `Bearer ${token}`, 'x-publishable-api-key': supplierKey })).body?.cancel()
  save('owner', { ownerId, storeId, adminOrigin: api, channelIds: [channel], sources: [{ supplierId, locationId }], permissions: ['read', 'import'] })
  save('actors', { admin, buyer })
  const env = {
    MEDUSA_BACKEND_URL: api, MEDUSA_PUBLISHABLE_KEY: directKey, MERQLOOM_SUPPLIER_BUYER_KEY: supplierKey,
    MERQLOOM_CHECKOUT_MODE: 'simulation', MERQLOOM_MQ203A_DISPOSABLE: 'yes', MERQLOOM_SUPPLIER_BUYER_PROOF: 'true', MERQLOOM_LOOPBACK_HTTP: 'true',
    MERQLOOM_REDIS_URL: 'redis://redis:6379', MERQLOOM_CHECKOUT_SECRET,
  }
  writeFileSync(`${dir}/storefront.env`, Object.entries(env).map(([key, value]) => `${key}=${value}\n`).join(''), { mode: 0o600, flag: 'wx' })
  console.log(JSON.stringify({ fresh: before, syntheticActors: 2, distinctStoreKeys: true }))
}

async function trace(stage) {
  const { rows: orders } = await db.query(`
    select o.id, o.email, o.display_id, c.cart_id, p.amount::int, p.currency_code, p.status
    from "order" o join order_cart c on c.order_id=o.id and c.deleted_at is null
    join order_payment_collection op on op.order_id=o.id and op.deleted_at is null
    join payment_collection p on p.id=op.payment_collection_id and p.deleted_at is null
    where o.deleted_at is null`)
  assert.equal(orders.length, 2)
  assert.equal(new Set(orders.map((order) => order.cart_id)).size, 2)
  assert.equal((await one('select count(*)::int as count from "order" where deleted_at is null')).count, 2)
  const direct = orders.find((order) => order.email === directEmail)
  const supplier = orders.find((order) => order.email === buyerEmail)
  assert.ok(direct && supplier)
  assert.deepEqual([direct.amount, supplier.amount], [460, 330])
  assert.ok(orders.every((order) => order.status === 'authorized' && order.currency_code === 'php'))
  const location = saved('owner').sources[0].locationId
  const stock = await one(`
    select stocked_quantity::int as stocked, reserved_quantity::int as reserved
    from inventory_level l join product_variant_inventory_item m on m.inventory_item_id=l.inventory_item_id
    join product_variant v on v.id=m.variant_id
    where v.sku='MQ-SUPPLIER-POUCH' and l.location_id=$1 and l.deleted_at is null and m.deleted_at is null`, [location])

  if (stage === 'before-dispatch') {
    assert.deepEqual(stock, { stocked: 2, reserved: 1 })
    const reservation = await one(`select r.location_id, r.quantity::int from reservation_item r
      join order_item i on i.item_id=r.line_item_id
      where i.order_id=$1 and i.deleted_at is null and r.deleted_at is null`, [supplier.id])
    assert.ok(reservation.location_id === location && reservation.quantity === 1)
    assert.equal((await one('select count(*)::int as count from supplier_proof_dispatch')).count, 0)
    save('order', supplier)
    console.log(JSON.stringify({ orders: 2, nativeCartLinks: 2, authorizedPHP: [460, 330], stock, requests: 0 }))
    return
  }

  const original = saved('order')
  assert.ok(supplier.id === original.id && supplier.cart_id === original.cart_id)
  assert.deepEqual(stock, { stocked: 1, reserved: 0 })
  const fulfillment = await one(`select f.id, (f.shipped_at is not null) as shipped, i.item_id, i.quantity::int,
    (select count(*)::int from fulfillment_label l where l.fulfillment_id=f.id and l.deleted_at is null) as labels
    from order_fulfillment ofl join fulfillment f on f.id=ofl.fulfillment_id
    join order_item i on i.order_id=ofl.order_id
    where ofl.order_id=$1 and ofl.deleted_at is null and f.deleted_at is null and i.deleted_at is null
    and i.version=(select max(version) from order_item where order_id=$1)`, [supplier.id])
  const request = await one('select status, attempts, fulfillment_id from supplier_proof_dispatch')
  assert.ok(request.status === 'accepted' && request.attempts === 1 && request.fulfillment_id === fulfillment.id)
  assert.equal(fulfillment.labels, 0)
  assert.equal(fulfillment.quantity, 1)
  if (stage === 'ship') {
    assert.equal(fulfillment.shipped, false)
    const { token } = await (await post('/auth/user/emailpass', saved('actors').admin)).json()
    await (await post(`/admin/orders/${supplier.id}/fulfillments/${fulfillment.id}/shipments`,
      { items: [{ id: fulfillment.item_id, quantity: 1 }], labels: [], no_notification: true },
      { authorization: `Bearer ${token}` })).body?.cancel()
    const record = await one('select shipped_at is not null as shipped from fulfillment where id=$1', [fulfillment.id])
    assert.equal(record.shipped, true)
  } else assert.equal(fulfillment.shipped, false)
  console.log(JSON.stringify({ sameNativeOrder: true, stock, request: 'accepted', attempts: 1, fulfillments: 1, shipped: stage === 'ship', labels: 0 }))
}

await db.connect()
try {
  assert.equal((await one('select current_database() as name')).name, 'mq203a_proof')
  const action = process.argv[2]
  if (action === 'prepare') await prepare()
  else {
    assert.ok(['before-dispatch', 'after-dispatch', 'ship'].includes(action))
    await trace(action)
  }
} finally { await db.end() }
