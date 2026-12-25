// DX-O against the real backend and database: who may read which order. Runs only inside the disposable worker that
// scripts/dx-a-runner.mjs --orders starts, with synthetic accounts and orders.
//   node --test scripts/dx-o-orders.api.test.mjs              the access rules
//   node scripts/dx-o-orders.api.test.mjs seed <email> <n>    n orders for that bound buyer and one for somebody else
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { after, before, test } from 'node:test'
import { backend, connect, fixture } from './c6-fixtures.mjs'
import { createOperator } from './native-admin-test-helper.mjs'

const secret = () => Buffer.from(process.env.MERQLOOM_C1_BINDING_SECRET ?? process.env.C6_BINDING_SECRET, 'hex')
const hex = () => randomBytes(32).toString('hex')

function sign(changes, key = secret()) {
  const facts = fixture()
  const payload = 'v1.' + Buffer.from(JSON.stringify({ iss:'https://buyer.example.test/', aud:'merqloom:buyer',
    store:facts.storeId, channel:facts.channelId, nonce:hex(), exp:Math.floor(Date.now() / 1000) + 45, ...changes })).toString('base64url')
  return `Merqloom-Buyer ${payload}.${createHmac('sha256', key).update(payload).digest('hex')}`
}

async function send(path, authorization, body = {}, headers = {}) {
  const response = await fetch(backend + path, { method:'POST', headers:{ 'content-type':'application/json',
    ...(authorization ? { authorization } : {}), ...headers }, body:JSON.stringify(body), signal:AbortSignal.timeout(30000) })
  const text = await response.text()
  return { status:response.status, text, body:(() => { try { return JSON.parse(text) } catch { return null } })(),
    cache:response.headers.get('cache-control') }
}
const orders = (sub, offset = 0) => send('/internal/buyer/orders', sign({ sub, purpose:'orders', offset }))
const one = (sub, order) => send('/internal/buyer/orders', sign({ sub, purpose:'order', order }))

// The same step a sign-in takes: the only thing that creates a binding.
async function bind(sub, email) {
  const answer = await send('/internal/buyer/session', sign({ sub, purpose:'resolve', session:hex(), email }))
  assert.equal(answer.status, 200, 'binding answered ' + answer.status)
  return answer.body.customerId
}

async function operator(db) {
  const email = `dxo-operator-${randomBytes(6).toString('hex')}@example.test`, password = randomBytes(24).toString('hex')
  await createOperator(db, backend, email, password)
  const answer = await send('/auth/user/emailpass', undefined, { email, password })
  return { authorization:'Bearer ' + answer.body.token }
}

// Native orders for one customer, made as the operator makes them: a draft, then converted.
async function place(db, admin, customer, count) {
  const row = async sql => (await db.query(sql)).rows[0].id
  const region = await row("select id from region where currency_code = 'php' and deleted_at is null limit 1")
  const variant = await row(`select v.id from product_variant v join product p on p.id = v.product_id
    where p.handle = 'desk-tray' and v.deleted_at is null limit 1`)
  const option = await row('select id from shipping_option where deleted_at is null order by id limit 1')
  const post = async (path, body) => {
    const answer = await send(path, admin.authorization, body)
    assert.equal(answer.status, 200, `${path} answered ${answer.status} ${answer.text.slice(0, 200)}`)
    return answer.body
  }
  const placed = []
  for (let index = 0; index < count; index++) {
    const { draft_order:draft } = await post('/admin/draft-orders', { region_id:region, sales_channel_id:fixture().channelId,
      customer_id:customer, email:'dxo-order@example.test', items:[{ variant_id:variant, quantity:1, unit_price:450 }],
      shipping_methods:[{ name:'Synthetic shipping', shipping_option_id:option, amount:0 }] })
    placed.push((await post(`/admin/draft-orders/${draft.id}/convert-to-order`, {})).order.id)
  }
  return placed
}

if (process.argv[2] === 'seed') {
  const [email, count] = process.argv.slice(3)
  const db = await connect()
  try {
    const { rows:[customer] } = await db.query('select id from customer where email = $1 and deleted_at is null', [email])
    assert.ok(customer, 'the buyer has signed in, so a customer is bound')
    const admin = await operator(db)
    const mine = await place(db, admin, customer.id, Number(count))
    const other = await place(db, admin, await bind('dxo|bystander-' + hex().slice(0, 8), `dxo-bystander-${hex().slice(0, 8)}@example.test`), 1)
    console.log('SEEDED ' + JSON.stringify({ newest:mine.at(-1), other:other[0] }))
  } finally { await db.end() }
} else {
  let db
  const run = hex().slice(0, 8)
  const a = 'dxo|a-' + run, b = 'dxo|b-' + run
  const mine = [], theirs = []
  before(async () => {
    db = await connect()
    const admin = await operator(db)
    mine.push(...await place(db, admin, await bind(a, `dxo-a-${run}@example.test`), 11))
    theirs.push(...await place(db, admin, await bind(b, `dxo-b-${run}@example.test`), 1))
  })
  after(() => db?.end())

  const denied = (answer, label) => {
    assert.equal(answer.status, 404, label)
    assert.deepEqual(answer.body, { code:'BUYER_BINDING_UNAVAILABLE' }, label)
    assert.equal(answer.cache, 'private, no-store', label)
  }

  test('a buyer lists only their own orders, ten at a time, newest first', async () => {
    const first = await orders(a), second = await orders(a, 10), other = await orders(b)
    assert.equal(first.status, 200)
    assert.equal(first.cache, 'private, no-store')
    assert.deepEqual([first.body.count, first.body.limit, first.body.orders.length], [11, 10, 10])
    assert.deepEqual([...first.body.orders, ...second.body.orders].map(order => order.id), [...mine].reverse())
    assert.deepEqual(other.body.orders.map(order => order.id), theirs)
    for (const order of first.body.orders) {
      assert.deepEqual(Object.keys(order).sort(), ['created_at', 'currency_code', 'display_id', 'id', 'state', 'status', 'total'])
    }
  })

  test("another buyer's order and a missing order are answered alike", async () => {
    const own = await one(a, mine[0])
    assert.equal(own.status, 200)
    assert.equal(own.body.order.id, mine[0])
    const foreign = await one(a, theirs[0]), missing = await one(a, 'order_01DXOMISSING')
    denied(foreign, "another buyer's order")
    denied(missing, 'a missing order')
    assert.equal(foreign.text, missing.text)
  })

  test('a tampered, expired, replayed or borrowed assertion reads nothing', async () => {
    const now = Math.floor(Date.now() / 1000)
    const good = sign({ sub:a, purpose:'orders', offset:0 })
    const theirsSigned = sign({ sub:b, purpose:'orders', offset:0 })
    denied(await send('/internal/buyer/orders', theirsSigned.slice(0, theirsSigned.lastIndexOf('.')) + good.slice(good.lastIndexOf('.'))), 'tampered')
    denied(await send('/internal/buyer/orders', sign({ sub:a, purpose:'orders', offset:0 }, randomBytes(32))), 'another key')
    denied(await send('/internal/buyer/orders', sign({ sub:a, purpose:'orders', offset:0, exp:now - 1 })), 'expired')
    denied(await send('/internal/buyer/orders', sign({ sub:a, purpose:'orders', offset:0, exp:now + 600 })), 'valid too long')
    denied(await send('/internal/buyer/orders', undefined), 'unsigned')
    denied(await send('/internal/buyer/orders', sign({ sub:a, purpose:'resolve', session:hex(), email:'x@example.test' })), 'the sign-in purpose')
    assert.equal((await send('/internal/buyer/orders', good)).status, 200)
    denied(await send('/internal/buyer/orders', good), 'the same assertion again')
    denied(await send('/internal/buyer/orders', sign({ sub:a, purpose:'orders', offset:0 }), { pad:' '.repeat(2048) }), 'an oversized body')
  })

  test('an unknown subject reads nothing and creates nothing', async () => {
    const count = async () => (await db.query('select (select count(*) from buyer_binding) as bindings, (select count(*) from customer) as customers')).rows[0]
    const before_ = await count()
    denied(await orders('dxo|nobody-' + run), 'an unknown subject')
    denied(await one('dxo|nobody-' + run, mine[0]), 'an unknown subject, one order')
    assert.deepEqual(await count(), before_)
  })

  test('a revoked binding reads nothing', async () => {
    await db.query('update buyer_binding set revoked_at = now() where subject = $1', [b])
    denied(await orders(b), 'revoked list')
    denied(await one(b, theirs[0]), 'revoked order')
    assert.equal((await orders(a)).status, 200, 'the other buyer is unaffected')
  })
}
