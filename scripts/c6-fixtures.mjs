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
    save({ storeId:store.id, channelId:store.channel, defaultKey:key.token, supplierLocationId:location.rows[0]?.id })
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
    const store = (path, body) => ok('/store/' + path, body, headers)
    const { cart } = await store('carts', { region_id:facts.regionId, sales_channel_id:facts.channelId })
    await store(`carts/${cart.id}/line-items`, { variant_id:facts.variantId, quantity })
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
    return { buyer:view, merchant }
  }

  return { facts, users, db, call, ok, rows, until, admin, adminToken, buyerHeaders, openCart, tryComplete, complete, openOrder,
    signed, deliver, send, native, captured, paymentOf, refund, requests, attempts, settled, counts, ship, buyerView,
    merchantView, bothSay, close:() => db.end() }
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const action = process.argv[2]
  const run = action === 'operators' ? operators : action === 'public' ? publicFacts : null
  if (!run) { console.error('Usage: node scripts/c6-fixtures.mjs operators|public'); process.exit(1) }
  run().catch(error => { console.error(error.message); process.exitCode = 1 })
}
