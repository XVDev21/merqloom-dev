// C4-0-T gate stages and sequence suite (docs/handoffs/C4-0-PAYMENT-STATES.md). Runs only inside the worker that
// scripts/c4-runner.mjs starts, which sets C4_STAGE: closed | gate-off | migration | sequences.
// The sequence cases use the C4-0-S simulator helper and assert through the owner routes and native rows. The ledger tables are
// read directly only for refusals that have no session (A7) and for the leak assertions.
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, test, before, after } from 'node:test'

const stage = process.env.C4_WORKER === 'yes' ? process.env.C4_STAGE : undefined
const only = (name, expect) => ({ skip:stage === name && (!expect || process.env.C4_EXPECT === expect) ? false
  : `runs in the C4 runner's ${name}${expect ? ' ' + expect : ''} stage` })
const backend = 'http://127.0.0.1:19000'
const fixture = () => JSON.parse(readFileSync('/tmp/c4-fixture.json', 'utf8'))

async function store(path, body, headers = {}) {
  const answer = await fetch(backend + path, { method:body === undefined ? 'GET' : 'POST',
    headers:{ 'content-type':'application/json', 'x-publishable-api-key':fixture().publishableKey, ...headers },
    body:body === undefined ? undefined : JSON.stringify(body) })
  const result = await answer.json().catch(() => null)
  assert.equal(answer.status, 200, `${path} answered ${answer.status} ${result?.message ?? ''}`)
  return result
}

// The native completion, with the proof the storefront would send (api/store/carts/completion-access.ts).
function complete(cartId) {
  const expiry = Math.floor(Date.now() / 1000) + 60
  const mac = createHmac('sha256', Buffer.from(process.env.MERQLOOM_CHECKOUT_SECRET, 'hex'))
    .update(`merqloom:store:complete:v1\n${cartId}\n${fixture().publishableKey}\n${expiry}`).digest('hex')
  return store(`/store/carts/${cartId}/complete`, {}, { 'x-merqloom-checkout-proof':`${expiry}.${mac}` })
}

// A native checkout up to a payment session for the given provider.
async function session(provider) {
  const { regionId, variantId, shippingOptionId } = fixture()
  const { cart } = await store('/store/carts', { region_id:regionId, email:'c4-buyer@c4.example.test',
    shipping_address:{ first_name:'Synthetic', last_name:'Buyer', address_1:'1 Proof Street', city:'Proof', country_code:'us', postal_code:'00000' } })
  await store(`/store/carts/${cart.id}/line-items`, { variant_id:variantId, quantity:1 })
  await store(`/store/carts/${cart.id}/shipping-methods`, { option_id:shippingOptionId })
  const { payment_collection:collection } = await store('/store/payment-collections', { cart_id:cart.id })
  const { payment_collection:ready } = await store(`/store/payment-collections/${collection.id}/payment-sessions`, { provider_id:provider })
  return { cartId:cart.id, collection:ready, session:ready.payment_sessions.find(item => item.provider_id === provider) }
}

test('gate off: the simulator webhook is the native unknown-provider answer', only('closed', 'off'), async () => {
  const answer = await fetch(backend + '/hooks/payment/mq-sim_mq-sim', { method:'POST', headers:{ 'content-type':'application/json' }, body:'{}' })
  assert.equal(answer.status, 400)
  assert.equal(await answer.text(), 'Webhook Error: Payment provider pp_mq-sim_mq-sim is not configured')
})

test('gate off: the owner routes are an empty private 404 before authentication', only('closed'), async () => {
  for (const path of ['/admin/payment-proof/orders/order_none', '/admin/payment-proof/sessions/payses_none']) {
    const answer = await fetch(backend + path)
    assert.equal(answer.status, 404, path)
    assert.equal(await answer.text(), '', path)
    assert.match(answer.headers.get('cache-control') ?? '', /private/, path)
    assert.match(answer.headers.get('cache-control') ?? '', /no-store/, path)
  }
})

// A12: config time cannot read the database marker, so with the flag and no marker the provider is registered but inert.
test('flag without the marker: the webhook is answered and nothing is authorized', only('closed', 'unmarked'), async () => {
  const { Client } = createRequire(new URL('../apps/storefront/package.json', import.meta.url))('pg')
  const db = new Client({ connectionString:process.env.DATABASE_URL })
  await db.connect()
  try {
    const noTables = async () => assert.deepEqual((await db.query(
      "select table_name from information_schema.tables where table_name like 'payment\\_proof\\_%'")).rows, [])
    const { cartId, session:chosen } = await session('pp_mq-sim_mq-sim')
    const native = async () => (await db.query(`select (select count(*)::int from payment) as payments,
      (select status from payment_session where id = $1) as status`, [chosen.id])).rows[0]
    await noTables()
    const before = await native()
    assert.notEqual(before.status, 'authorized')
    // A genuine captured event where the helper exists, so inertness is not just a parse failure.
    let request = { headers:{ 'content-type':'application/json' }, rawBody:'{}' }
    if (existsSync(new URL('./payment-proof-sim.mjs', import.meta.url))) {
      const sim = await import('./payment-proof-sim.mjs')
      const id = 'evt_c4_unmarked_' + randomBytes(6).toString('hex')
      request = sim.signEvent(readFileSync(process.env.MERQLOOM_C4_SIM_KEY_FILE, 'utf8').trim(), sim.eventBody({ id, type:'payment.captured',
        sessionId:chosen.id, amount:String(chosen.amount), currency:chosen.currency_code }), Math.floor(Date.now() / 1000))
      appendFileSync('/run/c4/markers.txt', id + '\n' + request.headers[sim.SIGNATURE_HEADER].split('v1=')[1] + '\n')
    }
    const answer = await fetch(backend + '/hooks/payment/mq-sim_mq-sim', { method:'POST', headers:request.headers, body:request.rawBody })
    assert.equal(answer.status, 200)
    await new Promise(resolve => setTimeout(resolve, 8000)) // past the 5 s webhook delay
    assert.deepEqual(await native(), before)
    // Asks the provider to authorize. The inert provider may refuse the completion with a 400, which authorizes nothing either.
    await complete(cartId).catch(error => { if (!/answered 400/.test(error.message)) throw error })
    const after = await native()
    assert.equal(after.payments, before.payments)
    assert.notEqual(after.status, 'authorized')
    await noTables()
  } finally { await db.end() }
})

// Compared before and after the migration, without ids or times.
test('gate off: a system-default checkout is the same as on a fresh install', only('gate-off'), async () => {
  const { cartId, collection, session:chosen } = await session('pp_system_default')
  const done = await complete(cartId)
  assert.equal(done.type, 'order')
  const { regions } = await store('/store/regions?fields=id,currency_code,*payment_providers')
  // Held as JSON in both runs, so an absent field compares the same before and after.
  const seen = {
    providers:regions.map(region => [region.currency_code, region.payment_providers.map(item => item.id).sort()]).sort(),
    session:[chosen.provider_id, chosen.status, chosen.amount, chosen.currency_code],
    collection:[collection.amount, collection.currency_code],
    order:[done.order.status, done.order.payment_status, done.order.total, done.order.currency_code],
  }
  const observed = JSON.parse(JSON.stringify(seen))
  const path = '/tmp/c4-gate-off.json'
  if (existsSync(path)) assert.deepEqual(observed, JSON.parse(readFileSync(path, 'utf8')))
  else writeFileSync(path, JSON.stringify(observed))
})

test('the ledger tables exist only after the marked migration', only('migration'), async () => {
  const { Client } = createRequire(new URL('../apps/storefront/package.json', import.meta.url))('pg')
  const db = new Client({ connectionString:process.env.DATABASE_URL })
  await db.connect()
  try {
    for (const table of ['payment_proof_event', 'payment_proof_refusal']) {
      const { rows } = await db.query('select to_regclass($1) as found', ['public.' + table])
      assert.equal(Boolean(rows[0].found), process.env.C4_EXPECT === 'present', table)
    }
  } finally { await db.end() }
})

describe('sequences', only('sequences'), () => {
  const provider = 'pp_mq-sim_mq-sim'
  let sim, db, key, tokens
  const signatures = []
  const responses = []

  before(async () => {
    sim = await import('./payment-proof-sim.mjs')
    const { Client } = createRequire(new URL('../apps/storefront/package.json', import.meta.url))('pg')
    db = new Client({ connectionString:process.env.DATABASE_URL })
    await db.connect()
    key = readFileSync(process.env.MERQLOOM_C4_SIM_KEY_FILE, 'utf8').trim()
    const operators = JSON.parse(readFileSync('/run/c4/operators.json', 'utf8'))
    tokens = {}
    for (const role of ['owner', 'other']) {
      const answer = await fetch(backend + '/auth/user/emailpass', { method:'POST', headers:{ 'content-type':'application/json' },
        body:JSON.stringify({ email:operators[role].email, password:operators[role].password }) })
      assert.equal(answer.status, 200, role + ' login')
      tokens[role] = (await answer.json()).token
    }
  })
  after(async () => { await db?.end() })

  const now = () => Math.floor(Date.now() / 1000)
  const eventId = () => 'evt_c4_' + randomBytes(9).toString('hex')
  const rows = async (text, values) => (await db.query(text, values)).rows
  const mark = value => appendFileSync('/run/c4/markers.txt', value + '\n')

  async function admin(path, body, role = 'owner') {
    const answer = await fetch(backend + path, { method:body === undefined ? 'GET' : 'POST',
      headers:{ authorization:'Bearer ' + tokens[role], 'content-type':'application/json' },
      body:body === undefined ? undefined : JSON.stringify(body) })
    const text = await answer.text()
    return { status:answer.status, text, json:text ? JSON.parse(text) : null }
  }
  async function view(kind, id) {
    const answer = await admin(`/admin/payment-proof/${kind}/${id}`)
    assert.equal(answer.status, 200, `owner read of ${kind} answered ${answer.status}`)
    responses.push(answer.text)
    return answer.json
  }

  // A fresh cart with an mq-sim session, and the body fields an event for it needs.
  async function open() {
    const chosen = await session(provider)
    return { ...chosen, fields:{ sessionId:chosen.session.id, amount:String(chosen.session.amount), currency:chosen.session.currency_code } }
  }
  const body = (opened, type, over = {}) => sim.eventBody({ id:eventId(), type:'payment.' + type, ...opened.fields, ...over })

  async function send(payload, { t = now(), signingKey = key, tamper } = {}) {
    const signed = sim.signEvent(signingKey, payload, t)
    const signature = signed.headers[sim.SIGNATURE_HEADER].split('v1=')[1]
    signatures.push(signature)
    mark(signature)
    if (typeof payload === 'object') mark(payload.id)
    const answer = await fetch(backend + '/hooks/payment/mq-sim_mq-sim', { method:'POST', headers:signed.headers,
      body:tamper ? tamper(signed.rawBody) : signed.rawBody })
    assert.equal(answer.status, 200, 'the webhook route answers 200 before anything is checked')
    return payload
  }

  // Processing is asynchronous: poll with a deadline longer than the delay and any retry.
  async function until(what, read, wanted, deadline = 45000) {
    const end = Date.now() + deadline
    let seen
    while (Date.now() < end) {
      seen = await read()
      if (wanted(seen)) return seen
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    assert.fail(`${what} not reached in ${deadline} ms; last saw ${JSON.stringify(seen)}`)
  }

  const native = async sessionId => (await rows(`select
    (select count(*)::int from payment where payment_session_id = $1 and deleted_at is null) as payments,
    (select count(*)::int from capture c join payment p on p.id = c.payment_id where p.payment_session_id = $1 and c.deleted_at is null) as captures,
    (select count(*)::int from refund r join payment p on p.id = r.payment_id where p.payment_session_id = $1 and r.deleted_at is null) as refunds`,
    [sessionId]))[0]
  const orderOf = async cartId => (await rows('select order_id from order_cart where cart_id = $1 and deleted_at is null', [cartId]))[0]?.order_id
  const payment = async sessionId => (await rows('select id, amount from payment where payment_session_id = $1 and deleted_at is null', [sessionId]))[0]
  const refusals = async code => (await rows('select count(*)::int as count from payment_proof_refusal where code = $1', [code]))[0].count
  const event = async (opened, id) => (await view('sessions', opened.session.id)).events.find(item => item.id === id)

  const state = (opened, wanted) => until('state ' + wanted, () => view('sessions', opened.session.id), seen => seen.state === wanted)
  const decided = (opened, sent, decision, code, deliveries = 1) => until(`${decision} ${code ?? ''}`, () => event(opened, sent.id),
    seen => seen?.decision === decision && (code === undefined || seen.code === code) && seen.deliveries >= deliveries)
  const applied = (opened, wanted) => until('native rows ' + JSON.stringify(wanted), () => native(opened.session.id),
    seen => Object.entries(wanted).every(([name, count]) => seen[name] === count))

  // One capture, one payment, one order, and the owner reports it by order too.
  async function verified(opened) {
    await applied(opened, { payments:1, captures:1 })
    await state(opened, 'verified')
    const order = await until('an order', () => orderOf(opened.cartId), Boolean)
    assert.equal((await view('orders', order)).state, 'verified')
    return order
  }

  test('a completion with no event is pending and creates no payment', async () => {
    const opened = await open()
    const done = await complete(opened.cartId)
    console.log(`PROVE completion without an event answered type=${done.type}, order=${Boolean(await orderOf(opened.cartId))}`)
    assert.deepEqual(await native(opened.session.id), { payments:0, captures:0, refunds:0 })
    assert.equal((await view('sessions', opened.session.id)).state, 'pending')
  })

  for (const [name, order] of [
    ['authorized then captured', ['authorized', 'captured']],
    ['captured then authorized', ['captured', 'authorized']],
    ['authorized twice then captured twice', ['authorized', 'authorized', 'captured', 'captured']],
    ['captured twice then authorized', ['captured', 'captured', 'authorized']],
  ]) {
    test(`in sequence: ${name}`, async () => {
      const opened = await open()
      const events = {}
      const seen = {}
      for (const type of order) {
        events[type] ??= body(opened, type)
        seen[type] = (seen[type] ?? 0) + 1
        await send(events[type])
        await decided(opened, events[type], 'accepted', undefined, seen[type])
        await applied(opened, { payments:1 })
      }
      await verified(opened)
      assert.deepEqual(await native(opened.session.id), { payments:1, captures:1, refunds:0 })
    })

    test(`at once: ${name}`, async () => {
      const opened = await open()
      const events = {}
      await Promise.all(order.map(type => send(events[type] ??= body(opened, type))))
      for (const type of Object.keys(events)) await decided(opened, events[type], 'accepted', undefined, order.filter(item => item === type).length)
      await verified(opened)
      assert.deepEqual(await native(opened.session.id), { payments:1, captures:1, refunds:0 })
    })
  }

  test('a failed event alone is failed; any accepted authorization or capture wins over it', async () => {
    const opened = await open()
    const failed = await send(body(opened, 'failed'))
    await decided(opened, failed, 'accepted')
    await state(opened, 'failed')
    await send(body(opened, 'authorized'))
    await applied(opened, { payments:1 })
    await state(opened, 'verified')
    const late = await send(body(opened, 'failed'))
    await decided(opened, late, 'accepted')
    assert.equal((await view('sessions', opened.session.id)).state, 'verified')
  })

  test('a redelivery of an applied event changes nothing; the same id with another body is a conflict', async () => {
    const opened = await open()
    const captured = await send(body(opened, 'captured'))
    await verified(opened)
    await send(captured)
    await decided(opened, captured, 'accepted', undefined, 2)
    const before = await refusals('IDEMPOTENCY_CONFLICT')
    await send({ ...captured, occurredAt:new Date(Date.now() - 1000).toISOString() })
    await until('a recorded conflict', () => refusals('IDEMPOTENCY_CONFLICT'), count => count === before + 1)
    assert.deepEqual(await native(opened.session.id), { payments:1, captures:1, refunds:0 })
  })

  for (const [name, code, over] of [
    ['another amount', 'AMOUNT_MISMATCH', opened => ({ amount:String(Number(opened.fields.amount) + 1) })],
    ['another currency', 'CURRENCY_MISMATCH', () => ({ currency:'php' })],
  ]) {
    test(`refused and untouched: ${name}`, async () => {
      const opened = await open()
      const sent = await send(body(opened, 'captured', over(opened)))
      await decided(opened, sent, 'refused', code)
      assert.deepEqual(await native(opened.session.id), { payments:0, captures:0, refunds:0 })
      assert.equal((await view('sessions', opened.session.id)).state, 'pending')
    })
  }

  test('refused and recorded: an unknown session', async () => {
    const opened = await open()
    const sent = await send(body(opened, 'captured', { sessionId:'payses_c4unknown' + randomBytes(6).toString('hex') }))
    const [row] = await until('the ledger row', () => rows('select decision, code from payment_proof_event where id = $1', [sent.id]), seen => seen.length === 1)
    assert.deepEqual([row.decision, row.code], ['refused', 'UNKNOWN_SESSION'])
    assert.deepEqual(await native(opened.session.id), { payments:0, captures:0, refunds:0 })
  })

  for (const [name, code, how] of [
    ['a signature from another key', 'BAD_SIGNATURE', () => ({ signingKey:randomBytes(32).toString('hex') })],
    ['a body changed after signing', 'BAD_SIGNATURE', () => ({ tamper:raw => raw.replace('payment.captured', 'payment.authorized') })],
    ['a timestamp 360 s old', 'STALE_SIGNATURE', () => ({ t:now() - 360 })],
    ['a timestamp 360 s ahead', 'STALE_SIGNATURE', () => ({ t:now() + 360 })],
  ]) {
    test(`refused without claiming the id: ${name}`, async () => {
      const opened = await open()
      const payload = body(opened, 'captured')
      const before = await refusals(code)
      await send(payload, how())
      await until('a recorded refusal', () => refusals(code), count => count === before + 1)
      assert.equal(await event(opened, payload.id), undefined)
      assert.deepEqual(await native(opened.session.id), { payments:0, captures:0, refunds:0 })
      // The genuine event with the same id is still accepted, 240 s inside the window.
      await send(payload, { t:now() - 240 })
      await verified(opened)
    })
  }

  test('refused: a seventh body field, and a canceled event', async () => {
    const opened = await open()
    const extra = { ...body(opened, 'captured'), note:'x' }
    const canceled = JSON.stringify({ ...body(opened, 'captured'), type:'payment.canceled' })
    const before = await refusals('BAD_SIGNATURE')
    await send(extra)
    await send(canceled)
    await until('two recorded refusals', () => refusals('BAD_SIGNATURE'), count => count === before + 2)
    assert.deepEqual(await native(opened.session.id), { payments:0, captures:0, refunds:0 })
  })

  test('an operator capture after an authorization event is verified', async () => {
    const opened = await open()
    await send(body(opened, 'authorized'))
    await applied(opened, { payments:1, captures:0 })
    const answer = await admin(`/admin/payments/${(await payment(opened.session.id)).id}/capture`, {})
    assert.equal(answer.status, 200, answer.text)
    await verified(opened)
  })

  for (const [name, part, expected] of [['a full refund', 1, ['refunded', false]], ['a partial refund', 0.5, ['verified', true]]]) {
    test(name, async () => {
      const opened = await open()
      await send(body(opened, 'captured'))
      await verified(opened)
      const taken = await payment(opened.session.id)
      const answer = await admin(`/admin/payments/${taken.id}/refund`, { amount:Number(taken.amount) * part })
      assert.equal(answer.status, 200, answer.text)
      const seen = await state(opened, expected[0])
      assert.equal(seen.partiallyRefunded, expected[1])
      assert.equal((await orderOf(opened.cartId)) !== undefined, true, 'the refund is on a completed order')
      // A5: only succeeded refunds count. The admin route cannot leave one unfinished, so the synthetic row is set directly.
      for (const status of ['pending', 'failed']) {
        const changed = await db.query('update refund set status = $1 where payment_id = $2', [status, taken.id])
        assert.equal(changed.rowCount, 1)
        const counted = await view('sessions', opened.session.id)
        assert.deepEqual([counted.state, counted.partiallyRefunded], ['verified', false], `a ${status} refund counts as nothing`)
      }
    })
  }

  test('after a cancellation, late events are refused and create no payment row', async () => {
    const opened = await open()
    await send(body(opened, 'authorized'))
    await applied(opened, { payments:1, captures:0 })
    const order = await until('an order', () => orderOf(opened.cartId), Boolean)
    const answer = await admin(`/admin/orders/${order}/cancel`, {})
    assert.equal(answer.status, 200, answer.text)
    await state(opened, 'cancelled')
    for (const type of ['captured', 'authorized']) {
      const late = await send(body(opened, type))
      await decided(opened, late, 'refused', 'INVALID_TRANSITION')
    }
    assert.deepEqual(await native(opened.session.id), { payments:1, captures:0, refunds:0 })
  })

  // Only reachable if completion without an event creates an order (A2, prove).
  test('a cancelled pending order takes no payment from a late event', async t => {
    const opened = await open()
    await complete(opened.cartId)
    const order = await orderOf(opened.cartId)
    if (!order) return t.skip('completion without an event creates no order, so there is no pending order to cancel')
    assert.equal((await admin(`/admin/orders/${order}/cancel`, {})).status, 200)
    for (const type of ['captured', 'authorized']) {
      const late = await send(body(opened, type))
      await decided(opened, late, 'refused', 'INVALID_TRANSITION')
    }
    assert.deepEqual(await native(opened.session.id), { payments:0, captures:0, refunds:0 })
    assert.equal((await view('orders', order)).state, 'cancelled')
  })

  test('the owner routes answer only the configured owner', async () => {
    assert.equal((await admin('/admin/payment-proof/orders/order_c4unknown')).status, 404)
    assert.equal((await admin('/admin/payment-proof/orders/order_c4unknown', undefined, 'other')).status, 403)
    assert.equal((await fetch(backend + '/admin/payment-proof/orders/order_c4unknown')).status, 401)
  })

  // Event ids are the ledger's keys, so they are checked against the logs only (the runner's leak check).
  test('no key and no signature reaches an owner response or the ledger', async () => {
    const dump = JSON.stringify([await rows('select * from payment_proof_event'), await rows('select * from payment_proof_refusal')])
    const forms = [key, Buffer.from(key, 'hex').toString('base64'), ...signatures]
    assert.ok(signatures.length > 10 && responses.length > 10)
    for (const text of [dump, responses.join('\n')]) assert.equal(forms.some(value => text.includes(value)), false)
  })
})
