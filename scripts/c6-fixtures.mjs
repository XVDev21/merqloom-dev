// C6-T disposable fixtures (docs/handoffs/C6-JOURNEYS.md, D6). Everything here runs only inside the worker that
// scripts/c6-runner.mjs starts, against throwaway databases with synthetic data. Existing fixtures are called unchanged; the two
// texts below that the C5b-0 runner keeps inside itself are copied here because it does not export them.
//   node scripts/c6-fixtures.mjs operators   profile B: two native Admin users, the owner binding files and one buyer
//   node scripts/c6-fixtures.mjs public      profiles A and C: the store facts the storefront needs
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

export const backend = 'http://127.0.0.1:19001'
export const fixturePath = '/tmp/c6-fixture.json'
export const operatorsPath = '/run/c6/operators.json'
export const markersPath = '/run/c6/markers.txt'
export const fixture = () => JSON.parse(readFileSync(fixturePath, 'utf8'))
const storePackage = new URL('../apps/storefront/package.json', import.meta.url)

export async function connect(url = process.env.DATABASE_URL) {
  const { Client } = createRequire(storePackage)('pg')
  const db = new Client({ connectionString:url })
  await db.connect()
  return db
}

const save = value => writeFileSync(fixturePath, JSON.stringify(value), { mode:0o600 })
const secretValue = () => {
  const value = randomBytes(20).toString('hex')
  appendFileSync(markersPath, value + '\n')
  return value
}

async function publicFacts() {
  const previous = (() => { try { return fixture() } catch { return {} } })()
  const db = await connect()
  try {
    const one = async sql => {
      const { rows } = await db.query(sql)
      assert.equal(rows.length, 1, sql)
      return rows[0]
    }
    const store = await one('select id, default_sales_channel_id as channel from store where deleted_at is null')
    const key = await one(`select token from api_key where title = 'Default Publishable API Key' and type = 'publishable'
      and revoked_at is null and deleted_at is null`)
    const location = await db.query(`select id from stock_location where name = 'Fictional North supplier stock' and deleted_at is null`)
    save({ ...previous, storeId:store.id, channelId:store.channel, defaultKey:key.token, supplierLocationId:location.rows[0]?.id })
  } finally { await db.end() }
}

async function operators() {
  const { createOperator } = await import('./native-admin-test-helper.mjs')
  await publicFacts()
  const base = fixture()
  const seeded = JSON.parse(readFileSync('/tmp/c5b-fixture.json', 'utf8'))
  const db = await connect()
  const users = {}
  try {
    for (const role of ['owner', 'other']) {
      const email = `c6-${role}-${randomBytes(6).toString('hex')}@c6.example.test`
      const password = secretValue()
      await createOperator(db, backend, email, password)
      const { rows:[user] } = await db.query('select id from "user" where email=$1 and deleted_at is null', [email])
      users[role] = { id:user.id, email, password }
    }
  } finally { await db.end() }
  writeFileSync(operatorsPath, JSON.stringify(users), { mode:0o600 })
  // The two bindings name the same owner: C4-0 payment reads, and the supplier grant that imports stock and retries.
  const owner = { ownerId:users.owner.id, storeId:base.storeId, adminOrigin:backend, channelIds:[seeded.channelId] }
  writeFileSync('/run/c6/owner.json', JSON.stringify({ ...owner, sources:[], permissions:['read'] }), { mode:0o600 })
  writeFileSync('/run/c6/supplier-owner.json', JSON.stringify({ ...owner,
    sources:[{ supplierId:seeded.supplierId, locationId:base.supplierLocationId }],
    permissions:['read', 'import', 'retry'] }), { mode:0o600 })

  const buyers = []
  for (const role of ['buyer', 'other']) {
    const email = `c6-${role}-${randomBytes(6).toString('hex')}@c6.example.test`
    const password = secretValue()
    const call = async (path, body, headers = {}) => {
      const answer = await fetch(backend + path, { method:'POST', headers:{ 'content-type':'application/json',
        'x-publishable-api-key':seeded.publishableKey, ...headers }, body:JSON.stringify(body) })
      assert.equal(answer.status, 200, `${path} answered ${answer.status}`)
      return answer.json()
    }
    const registered = await call('/auth/customer/emailpass/register', { email, password })
    await call('/store/customers', { email, first_name:'Synthetic', last_name:'Buyer' },
      { authorization:'Bearer ' + registered.token })
    buyers.push({ email, password })
  }
  save({ ...base, ...seeded, supplierLocationId:base.supplierLocationId, buyer:buyers[0], otherBuyer:buyers[1] })
}

// The API client the C6 suites share. It drives profile B as c5b-runner does: a supplier-channel cart, a C4-0 simulator session,
// the supplier completion route and signed events. Reads of native rows are for assertions; no test writes business rows.
export async function harness() {
  const { signEvent, eventBody, SIGNATURE_HEADER } = await import('./payment-proof-sim.mjs')
  const facts = fixture()
  const users = JSON.parse(readFileSync(operatorsPath, 'utf8'))
  const db = await connect()
  const mark = value => appendFileSync(markersPath, value + '\n')

  async function call(path, body, headers = {}, method = body === undefined ? 'GET' : 'POST') {
    const response = await fetch(backend + path, { method, headers:{ 'content-type':'application/json', ...headers },
      body:body === undefined ? undefined : JSON.stringify(body), signal:AbortSignal.timeout(30000) })
    const text = await response.text()
    let data = null
    try { data = JSON.parse(text) } catch { /* reported by the caller's status check */ }
    return { status:response.status, text, data, cache:response.headers.get('cache-control') ?? '' }
  }
  const ok = async (path, body, headers) => {
    const answer = await call(path, body, headers)
    assert.equal(answer.status, 200, `${path.split('?')[0]} answered ${answer.status} ${answer.text.slice(0, 200)}`)
    return answer.data
  }
  const rows = async (sql, values = []) => (await db.query(sql, values)).rows
  async function until(what, read, wanted = Boolean, limit = 60000) {
    const end = Date.now() + limit
    let seen
    while (Date.now() < end) {
      seen = await read()
      if (wanted(seen)) return seen
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    assert.fail(`${what} not reached in ${limit} ms; last saw ${JSON.stringify(seen)}`)
  }

  const adminToken = async role => {
    const { email, password } = users[role]
    return { authorization:'Bearer ' + (await ok('/auth/user/emailpass', { email, password })).token }
  }
  const admin = await adminToken('owner')
  const buyerHeaders = async (who = facts.buyer) => ({ 'x-publishable-api-key':facts.publishableKey,
    authorization:'Bearer ' + (await ok('/auth/customer/emailpass', { email:who.email, password:who.password })).token })

  // A buyer's cart with one supplier line, shipping and a simulator session, not yet completed.
  async function openCart(headers, quantity = 1) {
    const { cart } = await ok('/store/carts', { region_id:facts.regionId, sales_channel_id:facts.channelId }, headers)
    await ok(`/store/carts/${cart.id}/line-items`, { variant_id:facts.variantId, quantity }, headers)
    return prepare(headers, cart.id)
  }
  async function prepare(headers, cartId) {
    const store = (path, body) => ok('/store/' + path, body, headers)
    const cart = { id:cartId }
    const address = { first_name:'Proof', last_name:'Shopper', address_1:'1 Fictional Street', city:'Makati',
      postal_code:'1200', country_code:'ph' }
    await store(`carts/${cart.id}`, { email:'c6-proof@example.test', shipping_address:address, billing_address:address })
    const { shipping_options:options } = await store(`shipping-options?cart_id=${cart.id}`)
    const option = options.find(item => item.name === facts.shippingOptionName)
    assert.ok(option, 'the supplier shipping option is offered')
    await store(`carts/${cart.id}/shipping-methods`, { option_id:option.id })
    const { payment_collection:collection } = await store('payment-collections', { cart_id:cart.id })
    await store(`payment-collections/${collection.id}/payment-sessions`, { provider_id:facts.providerId })
    const [session] = await rows(`select id, amount::text as amount, currency_code as currency from payment_session
      where payment_collection_id = $1 and provider_id = $2 and deleted_at is null`, [collection.id, facts.providerId])
    assert.ok(session, 'the cart has a payment session')
    return { cartId:cart.id, session, headers }
  }
  const tryComplete = cart => call(`/store/supplier-proof/carts/${cart.cartId}/complete`, {}, cart.headers)
  async function complete(cart) {
    const answer = await tryComplete(cart)
    assert.equal(answer.status, 200, `completion answered ${answer.status} ${answer.text.slice(0, 200)}`)
    assert.equal(answer.data.type, 'order')
    return { ...cart, orderId:answer.data.order.id }
  }
  const openOrder = async (headers, quantity) => complete(await openCart(headers, quantity))

  // One signed event; `repeat` returns the exact bytes so a replay is the same request.
  function signed(cart, type) {
    const event = signEvent(readFileSync(process.env.MERQLOOM_C4_SIM_KEY_FILE, 'utf8').trim(), eventBody({
      id:'c6mk_' + randomBytes(8).toString('hex'), type:'payment.' + type, sessionId:cart.session.id,
      amount:cart.session.amount, currency:cart.session.currency.toUpperCase() }), Math.floor(Date.now() / 1000))
    mark(event.headers[SIGNATURE_HEADER].split('v1=')[1])
    return event
  }
  async function deliver(event) {
    const response = await fetch(backend + '/hooks/payment/mq-sim_mq-sim', { method:'POST', headers:event.headers, body:event.rawBody })
    assert.equal(response.status, 200)
  }
  const send = async (cart, type) => { const event = signed(cart, type); await deliver(event); return event }

  const native = async cart => (await rows(`select
    (select count(*)::int from payment where payment_session_id = $1 and deleted_at is null) as payments,
    (select count(*)::int from capture c join payment p on p.id = c.payment_id where p.payment_session_id = $1 and c.deleted_at is null) as captures`,
  [cart.session.id]))[0]
  const captured = cart => until('one native capture', () => native(cart), seen => seen.captures === 1)
  const paymentOf = async cart => (await rows(`select id, amount::text as amount from payment
    where payment_session_id = $1 and deleted_at is null`, [cart.session.id]))[0]
  const refund = async (cart, share = 1) => {
    const payment = await paymentOf(cart)
    return ok(`/admin/payments/${payment.id}/refund`, { amount:Number(payment.amount) * share }, admin)
  }

  const requests = orderId => rows(`select request_key, status, attempts, error_code, fulfillment_id, receipt_reference
    from supplier_proof_dispatch where order_id = $1`, [orderId])
  const attempts = key => rows('select number, outcome from supplier_proof_dispatch_attempt where request_key = $1 order by number', [key])
  const settled = (orderId, status, limit) => until(`a ${status} request`, async () => (await requests(orderId))[0],
    seen => seen?.status === status, limit)
  const counts = async orderIdOrCart => (await rows(`select
    (select count(*)::int from supplier_proof_dispatch where order_id = $1) as requests,
    (select count(*)::int from order_fulfillment where order_id = $1 and deleted_at is null) as fulfillments,
    (select count(*)::int from supplier_proof_dispatch_attempt a join supplier_proof_dispatch r using (request_key)
      where r.order_id = $1 and a.receipt is not null) as receipts`, [orderIdOrCart]))[0]

  // Ships `quantity` units of the single line, all of them by default.
  async function ship(order, quantity) {
    const { order:detail } = await ok(`/admin/orders/${order.orderId}`, undefined, admin)
    const items = [{ id:detail.items[0].id, quantity:quantity ?? detail.items[0].quantity }]
    const [{ fulfillment_id:fulfillment }] = await requests(order.orderId)
    const path = `/admin/orders/${order.orderId}/fulfillments/${fulfillment}`
    await ok(path + '/shipments', { items, labels:[], no_notification:true }, admin)
    return { delivered:() => ok(path + '/mark-as-delivered', {}, admin) }
  }

  // A paid direct order of two units, made from a draft and owned by the buyer's customer account.
  const directLocation = async () => (await rows("select id from stock_location where name = 'Demo warehouse' and deleted_at is null"))[0].id
  async function directOrder() {
    const headers = await buyerHeaders()
    const [{ id:customer }] = await rows('select id from customer where email = $1 and has_account and deleted_at is null', [facts.buyer.email])
    const [{ id:variant }] = await rows(`select v.id from product_variant v join product p on p.id = v.product_id
      where p.handle = 'desk-tray' and v.deleted_at is null limit 1`)
    const [{ id:option }] = await rows('select id from shipping_option where deleted_at is null order by id limit 1')
    const location = await directLocation()
    // The granted channel sells supplier stock only; a draft needs the direct warehouse in it too.
    await ok(`/admin/stock-locations/${location}/sales-channels`, { add:[facts.channelId] }, admin)
    const { draft_order:draft } = await ok('/admin/draft-orders', { region_id:facts.regionId, sales_channel_id:facts.channelId,
      customer_id:customer, email:'c6-direct@example.test', items:[{ variant_id:variant, quantity:2, unit_price:5 }],
      shipping_methods:[{ name:'Synthetic shipping', shipping_option_id:option, amount:0 }] }, admin)
    const { order } = await ok(`/admin/draft-orders/${draft.id}/convert-to-order`, {}, admin)
    // The order keeps its own fulfilments; supplier checkout needs the channel to hold supplier stock only again.
    await ok(`/admin/stock-locations/${location}/sales-channels`, { remove:[facts.channelId] }, admin)
    const { order:detail } = await ok(`/admin/orders/${order.id}?fields=id,total`, undefined, admin)
    const { payment_collection:collection } = await ok('/admin/payment-collections',
      { order_id:order.id, amount:Number(detail.total) }, admin)
    await ok(`/admin/payment-collections/${collection.id}/mark-as-paid`, { order_id:order.id }, admin)
    return { orderId:order.id, headers }
  }
  // Fulfils and ships one unit.
  async function directShip({ orderId }) {
    const path = `/admin/orders/${orderId}`
    const { order:detail } = await ok(path + '?fields=id,items.id', undefined, admin)
    const items = [{ id:detail.items[0].id, quantity:1 }]
    await ok(path + '/fulfillments', { items, location_id:await directLocation(), no_notification:true }, admin)
    const [{ id:fulfillment }] = await rows(`select f.id from order_fulfillment l join fulfillment f on f.id = l.fulfillment_id
      where l.order_id = $1 and f.shipped_at is null and f.deleted_at is null`, [orderId])
    await ok(`${path}/fulfillments/${fulfillment}/shipments`, { items, labels:[], no_notification:true }, admin)
  }
  // Marks the oldest shipped unit delivered.
  async function directDeliver({ orderId }) {
    const [{ id:fulfillment }] = await rows(`select f.id from order_fulfillment l join fulfillment f on f.id = l.fulfillment_id
      where l.order_id = $1 and f.shipped_at is not null and f.delivered_at is null and f.deleted_at is null
      order by f.created_at limit 1`, [orderId])
    await ok(`/admin/orders/${orderId}/fulfillments/${fulfillment}/mark-as-delivered`, {}, admin)
  }

  // The two views of one order: the buyer's read and the merchant's order list (the C6-S shapes).
  const buyerView = async order => (await ok(`/store/orders/${order.orderId}`, undefined, order.headers)).order
  const merchantView = async order => (await ok('/admin/supplier/orders?limit=50', undefined, admin))
    .orders.find(item => item.order_id === order.orderId)
  // Both views reach the same key; the buyer and merchant wording are asserted against the contract table.
  async function bothSay(order, key, wording) {
    const view = await until(`the buyer's ${key}`, () => buyerView(order), seen => seen.state?.key === key)
    const merchant = await merchantView(order)
    assert.ok(merchant, 'the order is in the merchant list')
    assert.equal(merchant.state, key)
    assert.equal(view.state.label, wording[0])
    assert.equal(merchant.label, wording[1])
    appendFileSync('/tmp/c6-states.jsonl', JSON.stringify({ orderId:order.orderId, key }) + '\n')
    return { buyer:view, merchant }
  }

  return { facts, users, db, call, ok, rows, until, admin, adminToken, buyerHeaders, openCart, tryComplete, complete, openOrder,
    prepare, signed, deliver, send, native, captured, paymentOf, refund, requests, attempts, settled, counts, ship, buyerView,
    merchantView, bothSay, directOrder, directShip, directDeliver, close:() => db.end() }
}

// Runs with medusa exec after the MQ-203 fixture has linked the supplier topology, as in scripts/c5b-runner.mjs: the demo region
// that holds `ph` becomes USD, and the supplier variant and shipping option gain USD prices beside their PHP ones.
export const supplierSeed = String.raw`
import { writeFileSync } from 'node:fs'
import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys, MedusaError } from '@medusajs/framework/utils'
import { updateProductVariantsWorkflow, updateRegionsWorkflow, updateShippingOptionsWorkflow } from '@medusajs/medusa/core-flows'

export default async function c6Seed({ container }: { container:MedusaContainer }) {
  if (process.env.C6_SEED !== 'yes') throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Disposable C6 seed only.')
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const one = async (entity: string, fields: string[], filters: Record<string, unknown>) => {
    const { data } = await query.graph({ entity, fields, filters })
    if (data.length !== 1) throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Expected one ' + entity)
    return data[0] as Record<string, any>
  }
  const variant = await one('product_variant', ['id'], { sku:'MQ-SUPPLIER-POUCH' })
  const option = await one('shipping_option', ['id'], { name:'Simulated supplier shipping' })
  const region = await one('region', ['id'], { currency_code:'php' })
  const supplier = await one('supplier', ['id'], { code:'fictional-north' })
  const channel = await one('sales_channel', ['id'], { name:'MQ-203a supplier routing proof' })
  const key = await one('api_key', ['token'], { title:'MQ-203a supplier proof key' })
  await updateProductVariantsWorkflow(container).run({ input:{ selector:{ id:variant.id },
    update:{ prices:[{ currency_code:'php', amount:320 }, { currency_code:'usd', amount:7 }] } } })
  await updateShippingOptionsWorkflow(container).run({ input:[{ id:option.id,
    prices:[{ currency_code:'php', amount:10 }, { currency_code:'usd', amount:5 }] }] })
  await updateRegionsWorkflow(container).run({ input:{ selector:{ id:region.id },
    update:{ currency_code:'usd', payment_providers:['pp_system_default', 'pp_mq-sim_mq-sim'] } } })
  writeFileSync('/tmp/c5b-fixture.json', JSON.stringify({ regionId:region.id, publishableKey:key.token,
    channelId:channel.id, variantId:variant.id, supplierId:supplier.id, shippingOptionName:'Simulated supplier shipping',
    providerId:'pp_mq-sim_mq-sim' }), { mode:0o600 })
}
`

// One step between two browser phases. Each prints what it did; none edits an order, payment or dispatch row.
const journeyPath = '/tmp/c6-journey.json'
const journey = () => { try { return JSON.parse(readFileSync(journeyPath, 'utf8')) } catch { return {} } }
const keep = values => writeFileSync(journeyPath, JSON.stringify({ ...journey(), ...values }), { mode:0o600 })

async function adminOnly() {
  const { createOperator } = await import('./native-admin-test-helper.mjs')
  const db = await connect()
  try {
    const email = `c6-admin-${randomBytes(6).toString('hex')}@c6.example.test`
    const password = secretValue()
    await createOperator(db, backend, email, password)
    writeFileSync(operatorsPath, JSON.stringify({ owner:{ email, password } }), { mode:0o600 })
  } finally { await db.end() }
}
async function adminCall(path, body) {
  const { email, password } = JSON.parse(readFileSync(operatorsPath, 'utf8')).owner
  const send = async (url, value, headers = {}) => {
    const answer = await fetch(backend + url, { method:value === undefined ? 'GET' : 'POST',
      headers:{ 'content-type':'application/json', ...headers }, body:value === undefined ? undefined : JSON.stringify(value) })
    assert.equal(answer.status, 200, `${url.split('?')[0]} answered ${answer.status}`)
    return answer.json()
  }
  const { token } = await send('/auth/user/emailpass', { email, password })
  return send(path, body, { authorization:'Bearer ' + token })
}
async function withDb(run) {
  const db = await connect()
  try { return await run(async (sql, values) => (await db.query(sql, values)).rows) } finally { await db.end() }
}
async function deleteKeys(pattern) {
  const Redis = createRequire(storePackage)('ioredis')
  const redis = new Redis(process.env.REDIS_URL)
  try {
    const keys = await redis.keys(pattern)
    assert.ok(keys.length, `no session matches ${pattern}`)
    await redis.del(...keys)
  } finally { redis.disconnect() }
}

const screenFence = 'c6000000-0000-4000-8000-000000000001'

const actions = {
  admin:adminOnly,
  // J1a step 4: the operator fulfils the newest guest order in native Admin.
  async fulfil() {
    const [order] = await withDb(rows => rows('select id from "order" order by created_at desc limit 1'))
    const [location] = await withDb(rows => rows("select id from stock_location where name = 'Demo warehouse' and deleted_at is null"))
    const { order:detail } = await adminCall(`/admin/orders/${order.id}`)
    await adminCall(`/admin/orders/${order.id}/fulfillments`, { items:detail.items.map(item => ({ id:item.id, quantity:item.quantity })),
      location_id:location.id, no_notification:true })
    keep({ orderId:order.id })
    console.log('fulfilled one guest order')
  },
  // F-a direct stock: the native level of the desk tray goes to zero before sign-in. The cart under test is the newest one.
  async drain() {
    await withDb(async rows => {
      const [{ id }] = await rows('select id from cart order by created_at desc limit 1')
      const [{ nonces }] = await rows('select count(*)::int as nonces from buyer_binding_nonce')
      await rows(`update inventory_level set stocked_quantity = 0, raw_stocked_quantity = '{"value":"0","precision":20}'
        where reserved_quantity = 0 and deleted_at is null`)
      keep({ cartId:id, nonces })
    })
    console.log('native stock set to zero')
  },
  async refused() {
    const { cartId, nonces } = journey()
    const [state] = await withDb(rows => rows(`select
      (select count(*)::int from "order") as orders,
      (select count(*)::int from guest_transfer_intent where cart_id = $1) as intents,
      (select count(*)::int from buyer_binding_nonce) as nonces,
      (select count(*)::int from cart c join customer u on u.id = c.customer_id where c.id = $1 and u.has_account) as owned`, [cartId]))
    assert.equal(state.orders, 0, 'an order exists')
    assert.equal(state.intents, 0, 'a transfer intent was written for the drained cart')
    assert.equal(state.owned, 0, 'the drained cart was adopted')
    assert.ok(state.nonces > nonces, 'the transfer was never attempted')
    console.log('adoption refused: no order, no intent, the cart still guest-owned')
  },
  // J2: the cart the storefront made is completed through the API with the simulator (labelled in the evidence).
  async complete() {
    const h = await harness()
    try {
      const headers = await h.buyerHeaders()
      const [cart] = await h.rows(`select c.id from cart c join customer u on u.id = c.customer_id
        join cart_line_item l on l.cart_id = c.id and l.deleted_at is null
        where u.email = $1 and c.completed_at is null and c.deleted_at is null order by c.created_at desc limit 1`, [h.facts.buyer.email])
      assert.ok(cart, 'the storefront made no open cart for the buyer')
      const order = await h.complete(await h.prepare(headers, cart.id))
      keep({ orderId:order.orderId, session:order.session })
      console.log('completed the storefront cart with the simulator')
    } finally { await h.close() }
  },
  // A new API order for a state no storefront journey reaches.
  async order() {
    const h = await harness()
    try {
      const order = await h.openOrder(await h.buyerHeaders())
      await h.send(order, 'captured')
      await h.captured(order)
      keep({ orderId:order.orderId, session:order.session })
      console.log('made one captured order')
    } finally { await h.close() }
  },
  // An uncaptured order, and its capture alone: a held fence also blocks completion, so the fence goes between these two.
  async open() {
    const h = await harness()
    try {
      const order = await h.openOrder(await h.buyerHeaders())
      keep({ orderId:order.orderId, session:order.session })
      console.log('made one uncaptured order')
    } finally { await h.close() }
  },
  async 'capture-unsent'() {
    const h = await harness()
    try {
      const order = journey()
      await h.send(order, 'captured')
      await h.captured(order)
      assert.deepEqual(await h.requests(order.orderId), [])
      console.log('captured; nothing sent to the supplier')
    } finally { await h.close() }
  },
  // The direct order the screenshot step walks through its states.
  async direct() {
    const h = await harness()
    try { keep({ orderId:(await h.directOrder()).orderId }); console.log('made one paid direct order') } finally { await h.close() }
  },
  async 'direct-ship'() {
    const h = await harness()
    try { await h.directShip(journey()); console.log('shipped one unit') } finally { await h.close() }
  },
  async 'direct-deliver'() {
    const h = await harness()
    try { await h.directDeliver(journey()); console.log('delivered one unit') } finally { await h.close() }
  },
  async capture() {
    const h = await harness()
    try {
      const order = journey()
      await h.send(order, 'captured')
      await h.captured(order)
      await h.settled(order.orderId, 'accepted')
      console.log('captured; the supplier accepted')
    } finally { await h.close() }
  },
  async ship() {
    const h = await harness()
    try { await h.ship(journey()); console.log('shipped') } finally { await h.close() }
  },
  async deliver() {
    const h = await harness()
    try {
      const { orderId } = journey()
      const [{ fulfillment_id:id }] = await h.requests(orderId)
      await h.ok(`/admin/orders/${orderId}/fulfillments/${id}/mark-as-delivered`, {}, h.admin)
      console.log('delivered')
    } finally { await h.close() }
  },
  // Past the 30 s threshold the late group boots with.
  'wait-late':async () => { await new Promise(resolve => setTimeout(resolve, 35000)); console.log('waited past the late threshold') },
  // The late-sending state ends when its fence is released, so the screenshot step holds one of its own around it.
  async 'hold-dispatch'() {
    const h = await harness()
    try {
      await h.db.query("insert into supplier_proof_operation (id, supplier_id, kind, target) values ($1, $2, 'dispatch', $3)",
        [screenFence, h.facts.supplierId, screenFence])
      console.log('dispatch held')
    } finally { await h.close() }
  },
  async 'release-dispatch'() {
    await withDb(rows => rows('delete from supplier_proof_operation where id = $1', [screenFence]))
    console.log('dispatch released')
  },
  'expire-buyer':async () => { await deleteKeys('merqloom:buyer:session:*'); console.log('buyer sessions deleted (simulated expiry)') },
  'expire-guest':async () => { await deleteKeys('merqloom:checkout:session:*'); console.log('guest sessions deleted (simulated expiry)') },
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const action = process.argv[2]
  const run = action === 'operators' ? operators : action === 'public' ? publicFacts : actions[action]
  if (!run) { console.error('Usage: node scripts/c6-fixtures.mjs operators|public|' + Object.keys(actions).join('|')); process.exit(1) }
  run().catch(error => { console.error(error.message); process.exitCode = 1 })
}
