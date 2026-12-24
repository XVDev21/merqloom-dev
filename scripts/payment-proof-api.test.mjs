import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test } from 'node:test'

// C4-0-S (docs/handoffs/C4-0-PAYMENT-STATES.md, A1 to A11).
//
// Stage `unit` (the default, no C4_STAGE) is offline: the simulator helper only, no stack, no network, no clock.
// The stack stages run under scripts/c4-runner.mjs with C4_STAGE set and are added below the unit section. They never run on the owner host.
const stage = process.env.C4_STAGE ?? 'unit'

if (stage === 'unit') {
  const sim = () => import('./payment-proof-sim.mjs')
  const key = 'ab'.repeat(32)
  const body = {id:'evt_unit_1', type:'payment.authorized', sessionId:'payses_unit', amount:'25.00', currency:'USD', occurredAt:'2026-12-24T00:00:00.000Z'}

  test('signEvent signs "<t>.<rawBody>" with HMAC-SHA256 over the key bytes and returns the exact bytes to post (A8)', async () => {
    const { signEvent } = await sim()
    const signed = signEvent(key, body, 1766534400)
    assert.equal(typeof signed.rawBody, 'string')
    assert.deepEqual(JSON.parse(signed.rawBody), body)
    assert.deepEqual(Object.keys(JSON.parse(signed.rawBody)), ['id', 'type', 'sessionId', 'amount', 'currency', 'occurredAt'], 'the six fields in wire order')
    const expected = createHmac('sha256', Buffer.from(key, 'hex')).update(`1766534400.${signed.rawBody}`).digest('hex')
    assert.deepEqual(signed.headers, {'merqloom-sim-signature':`t=1766534400,v1=${expected}`, 'content-type':'application/json'})
  })

  test('the signature is deterministic, and any change to the key, the time or the body changes it', async () => {
    const { signEvent } = await sim()
    const base = signEvent(key, body, 1766534400)
    assert.deepEqual(signEvent(key, body, 1766534400), base)
    const sig = signed => signed.headers['merqloom-sim-signature']
    assert.notEqual(sig(signEvent('cd'.repeat(32), body, 1766534400)), sig(base))
    assert.notEqual(sig(signEvent(key, body, 1766534401)), sig(base))
    assert.notEqual(sig(signEvent(key, {...body, amount:'25.01'}, 1766534400)), sig(base))
  })

  test('a string body is signed exactly as given, so tests can post a body the simulator would never write', async () => {
    const { signEvent } = await sim()
    const raw = '{"id":"evt_x",  "extra":1}'
    const signed = signEvent(key, raw, 1766534400)
    assert.equal(signed.rawBody, raw)
    assert.match(signed.headers['merqloom-sim-signature'], /^t=1766534400,v1=[0-9a-f]{64}$/)
    assert.equal(signed.headers['merqloom-sim-signature'].split('v1=')[1],
      createHmac('sha256', Buffer.from(key, 'hex')).update(`1766534400.${raw}`).digest('hex'))
  })

  test('a malformed key or time is a programming error, never a silent weak signature', async () => {
    const { signEvent } = await sim()
    for (const bad of ['', 'ab'.repeat(31), 'zz'.repeat(32), 'ab'.repeat(33), Buffer.alloc(32), null, undefined, 7]) {
      assert.throws(() => signEvent(bad, body, 1766534400), TypeError, String(bad))
    }
    for (const bad of [1.5, -1, '1766534400', NaN, Infinity, null, undefined]) {
      assert.throws(() => signEvent(key, body, bad), TypeError, String(bad))
    }
    assert.throws(() => signEvent(key, null, 1766534400), TypeError)
    assert.throws(() => signEvent(key, 7, 1766534400), TypeError)
  })

  test('the accepted event types are exactly the three of A1, and eventBody builds the strict six-field body', async () => {
    const { EVENT_TYPES, eventBody } = await sim()
    assert.deepEqual([...EVENT_TYPES], ['payment.authorized', 'payment.captured', 'payment.failed'])
    const made = eventBody({id:'evt_2', type:'payment.captured', sessionId:'payses_2', amount:'10.50', currency:'USD'})
    assert.deepEqual(Object.keys(made), ['id', 'type', 'sessionId', 'amount', 'currency', 'occurredAt'])
    assert.match(made.occurredAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)
    assert.equal(eventBody({id:'a', type:'payment.failed', sessionId:'s', amount:'1', currency:'USD', occurredAt:'2026-01-01T00:00:00.000Z'}).occurredAt, '2026-01-01T00:00:00.000Z')
    assert.throws(() => eventBody({id:'a', type:'payment.canceled', sessionId:'s', amount:'1', currency:'USD'}), TypeError, 'payment.canceled is not a simulator event')
    assert.throws(() => eventBody({id:'a', type:'payment.captured', sessionId:'s', amount:25, currency:'USD'}), TypeError, 'amounts are decimal strings (A4)')
    assert.throws(() => eventBody({id:'a', type:'payment.captured', sessionId:'s', amount:'1,5', currency:'USD'}), TypeError)
  })
}

// Stage `probe` (A6, A1, A11): runs once against a gate-on backend on the disposable mq_c4 stack, in the runner's worker. It proves
// what the provider can read and write from where Medusa builds it, and records the webhook delay and retry behaviour. It prints one
// A6_RESULT line with booleans, counts and timings only: no key material and no row contents.
if (stage === 'probe') {
  const { createRequire } = await import('node:module')
  const { createOperator } = await import('./native-admin-test-helper.mjs')
  const pg = createRequire(new URL('../apps/storefront/package.json', import.meta.url))('pg')
  const backend = process.env.C4_BACKEND_URL ?? 'http://127.0.0.1:19000'
  const databaseUrl = process.env.C4_DATABASE_URL ?? process.env.DATABASE_URL
  const PROVIDER = 'pp_mq-sim_mq-sim'
  const sql = async (text, values = []) => { const db = new pg.Client({connectionString:databaseUrl}); await db.connect(); try { return (await db.query(text, values)).rows } finally { await db.end() } }
  const json = async (method, path, token, body, headers = {}) => {
    const response = await fetch(`${backend}${path}`, {method, headers:{'content-type':'application/json', ...(token ? {authorization:`Bearer ${token}`} : {}), ...headers}, body:body === undefined ? undefined : JSON.stringify(body)})
    const text = await response.text()
    return {status:response.status, text, json:(() => { try { return JSON.parse(text) } catch { return null } })()}
  }
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

  test('A6: the provider reads the ledger, session, collection, order and database time, and writes the ledger', {timeout:240000}, async () => {
    const db = new pg.Client({connectionString:databaseUrl}); await db.connect()
    // Ids and flags only: what Medusa's boot left in the provider table before this stage touched anything.
    console.log(`A6_PROVIDERS_AT_START ${JSON.stringify((await db.query('select id, is_enabled from payment_provider order by id')).rows)}`)
    const token = await createOperator(db, backend, 'c4-probe-operator@example.test', `Probe-${Date.now()}-pw`)
    await db.end()
    // A non-2xx answer names Medusa's own fixed `type` and `message` (framework strings, no secrets), and for a region also the
    // provider rows Medusa knows (ids and flags only), so a setup failure states its cause instead of a bare status.
    const ok = async (response, what) => {
      if (response.status >= 200 && response.status < 300) return
      const detail = response.json && typeof response.json === 'object' ? ` type=${String(response.json.type).slice(0, 80)} message=${String(response.json.message).slice(0, 300)}` : ' (not JSON)'
      const providers = what === 'region' ? ` payment_provider=${JSON.stringify(await sql('select id, is_enabled from payment_provider order by id'))}` : ''
      assert.fail(`${what}: ${response.status}${detail}${providers}`)
    }
    const channel = await json('POST', '/admin/sales-channels', token, {name:'C4 probe channel'}); await ok(channel, 'channel')
    const key = await json('POST', '/admin/api-keys', token, {title:'c4 probe', type:'publishable'}); await ok(key, 'api key')
    await ok(await json('POST', `/admin/api-keys/${key.json.api_key.id}/sales-channels`, token, {add:[channel.json.sales_channel.id]}), 'key channel')
    const region = await json('POST', '/admin/regions', token, {name:'C4 probe region', currency_code:'usd', payment_providers:[PROVIDER]}); await ok(region, 'region')
    const product = await json('POST', '/admin/products', token, {title:'C4 probe product', status:'published',
      options:[{title:'Size', values:['One']}], sales_channels:[{id:channel.json.sales_channel.id}],
      variants:[{title:'One', options:{Size:'One'}, manage_inventory:false, prices:[{amount:25, currency_code:'usd'}]}]}); await ok(product, 'product')
    const storeHeaders = {'x-publishable-api-key':key.json.api_key.token}
    const cart = await json('POST', '/store/carts', undefined, {region_id:region.json.region.id, sales_channel_id:channel.json.sales_channel.id}, storeHeaders); await ok(cart, 'cart')
    await ok(await json('POST', `/store/carts/${cart.json.cart.id}/line-items`, undefined, {variant_id:product.json.product.variants[0].id, quantity:1}, storeHeaders), 'line item')
    const collection = await json('POST', '/store/payment-collections', undefined, {cart_id:cart.json.cart.id}, storeHeaders); await ok(collection, 'collection')
    const session = await json('POST', `/store/payment-collections/${collection.json.payment_collection.id}/payment-sessions`, undefined, {provider_id:PROVIDER}, storeHeaders); await ok(session, 'session')
    const sessionId = session.json.payment_collection.payment_sessions[0].id

    const [stored] = await sql('select data->\'a6\' as a6 from payment_session where id = $1', [sessionId])
    const initiate = stored.a6
    const failedInitiate = Object.entries(initiate.reads).filter(([, read]) => !read.ok).map(([name, read]) => `${name}:${read.error}`)

    // Webhook path: how long the route waits (A11), what the provider can read there, and how a throwing provider is retried (A1).
    const [{ now:t0 }] = await sql('select now() as now')
    const hook = await json('POST', '/hooks/payment/mq-sim_mq-sim', undefined, {sessionId, probe:'delay'})
    assert.equal(hook.status, 200, hook.text)
    let rows = []
    for (let waited = 0; waited < 20000 && rows.length === 0; waited += 250) {
      await sleep(250)
      rows = await sql('select code, received_at from payment_proof_refusal where received_at >= $1 order by received_at', [t0])
    }
    assert.equal(rows.length, 1, 'the webhook reached the provider exactly once')
    const delayMs = Date.parse(rows[0].received_at) - Date.parse(t0)

    const [{ now:t1 }] = await sql('select now() as now')
    assert.equal((await json('POST', '/hooks/payment/mq-sim_mq-sim', undefined, {sessionId, probe:'PROBE_THROW'})).status, 200)
    await sleep(Math.min(120000, Math.max(30000, delayMs * 6 + 20000)))
    const throwing = await sql('select received_at from payment_proof_refusal where received_at >= $1 order by received_at', [t1])

    const result = {
      initiate:{via:initiate.via, keys:initiate.keys, readsOk:Object.entries(initiate.reads).filter(([, read]) => read.ok).map(([name]) => name), readsFailed:failedInitiate},
      webhookRead:{allReadsOk:rows[0].code === 'BAD_SIGNATURE'},
      webhookDelayMs:delayMs, webhookDelaySeesOption:delayMs < 4000,
      throwing:{invocations:throwing.length, gapsMs:throwing.slice(1).map((row, i) => Date.parse(row.received_at) - Date.parse(throwing[i].received_at))},
    }
    console.log(`A6_RESULT ${JSON.stringify(result)}`)
    assert.deepEqual(failedInitiate, [], 'every probe read worked from initiatePayment')
    assert.ok(initiate.via, 'the provider found a way to read the database')
    assert.equal(rows[0].code, 'BAD_SIGNATURE', 'every probe read worked from the webhook path')
  })
}
