import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { createRequire } from 'node:module'
import { test } from 'node:test'

// C4-0-S (docs/handoffs/C4-0-PAYMENT-STATES.md, A1 to A11).
//
// Stage `unit` (the default, no C4_STAGE) is offline: the simulator helper only, no stack, no network, no clock.
// The stack stages run under scripts/c4-runner.mjs with C4_STAGE set and are added below the unit section. They never run on the owner host.
const stage = process.env.C4_STAGE ?? 'unit'

process.env.TS_NODE_PROJECT = new URL('../apps/backend/tsconfig.json', import.meta.url).pathname
const require = createRequire(new URL('../apps/backend/package.json', import.meta.url))
require('ts-node/register/transpile-only')
// Loaded per call so a missing module fails each case on its own.
const rules = () => require('./src/modules/payment-proof/rules.ts')
// Module scope, because the unit and the stack stages both use them.
const sim = () => import('./payment-proof-sim.mjs')

if (stage === 'unit') {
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

  // --- Pure rules (A1 to A5, A10, A11) ---------------------------------------------------------------------------------------
  const sigKey = 'ab'.repeat(32)
  const goodBody = () => ({id:'evt_1', type:'payment.authorized', sessionId:'payses_1', amount:'25.00', currency:'USD', occurredAt:'2026-12-24T00:00:00.000Z'})

  test('the signature header value is exactly t=<digits>,v1=<64 hex> and nothing else', async () => {
    const { parseSignatureHeader } = rules()
    assert.deepEqual(parseSignatureHeader(`t=1766534400,v1=${'a'.repeat(64)}`), {t:1766534400, v1:'a'.repeat(64)})
    for (const bad of [undefined, null, 7, '', 't=1,v1=ab', `t=,v1=${'a'.repeat(64)}`, `t=1.5,v1=${'a'.repeat(64)}`, `t=-1,v1=${'a'.repeat(64)}`,
      `v1=${'a'.repeat(64)},t=1`, `t=1,v1=${'A'.repeat(64)}`, `t=1,v1=${'a'.repeat(64)},v0=x`, `t=1, v1=${'a'.repeat(64)}`, ` t=1,v1=${'a'.repeat(64)}`,
      `t=99999999999999999999,v1=${'a'.repeat(64)}`, `t=1,v1=${'a'.repeat(63)}`, `t=1,v1=${'a'.repeat(65)}`]) {
      assert.equal(parseSignatureHeader(bad), null, String(bad))
    }
  })

  test('a signature verifies only for the same key, time and exact bytes, and agrees with the simulator helper', async () => {
    const { verifySignature } = rules()
    const { signEvent } = await sim()
    const signed = signEvent(sigKey, goodBody(), 1766534400)
    const v1 = signed.headers['merqloom-sim-signature'].split('v1=')[1]
    assert.equal(verifySignature(sigKey, 1766534400, signed.rawBody, v1), true)
    assert.equal(verifySignature('cd'.repeat(32), 1766534400, signed.rawBody, v1), false)
    assert.equal(verifySignature(sigKey, 1766534401, signed.rawBody, v1), false)
    assert.equal(verifySignature(sigKey, 1766534400, signed.rawBody + ' ', v1), false)
    assert.equal(verifySignature(sigKey, 1766534400, signed.rawBody, 'f'.repeat(64)), false)
    assert.equal(verifySignature(sigKey, 1766534400, signed.rawBody, 'zz'), false, 'a malformed value is false, never a throw')
  })

  test('the event body has exactly the six fields, each strictly shaped (A10)', async () => {
    const { parseEventBody } = rules()
    const ok = parseEventBody(JSON.stringify(goodBody()))
    assert.deepEqual(ok, {ok:true, event:goodBody()})
    for (const type of ['payment.authorized', 'payment.captured', 'payment.failed']) assert.equal(parseEventBody(JSON.stringify({...goodBody(), type})).ok, true, type)
    const bad = [
      'not json', '[]', 'null', '7', '{}', JSON.stringify({...goodBody(), extra:1}), JSON.stringify({...goodBody(), type:'payment.canceled'}),
      JSON.stringify({...goodBody(), type:'payment.refunded'}), JSON.stringify({...goodBody(), id:''}), JSON.stringify({...goodBody(), id:'x'.repeat(129)}),
      JSON.stringify({...goodBody(), id:'bad id'}), JSON.stringify({...goodBody(), sessionId:'a b'}), JSON.stringify({...goodBody(), amount:25}),
      JSON.stringify({...goodBody(), amount:'25,00'}), JSON.stringify({...goodBody(), amount:'-1'}), JSON.stringify({...goodBody(), amount:'1.1234567'}),
      JSON.stringify({...goodBody(), amount:''}), JSON.stringify({...goodBody(), currency:'US'}), JSON.stringify({...goodBody(), currency:'USDX'}),
      JSON.stringify({...goodBody(), currency:5}), JSON.stringify({...goodBody(), occurredAt:'yesterday'}), JSON.stringify({...goodBody(), occurredAt:7}),
    ]
    for (const raw of bad) assert.equal(parseEventBody(raw).ok, false, raw)
    const dropped = goodBody(); delete dropped.currency
    assert.equal(parseEventBody(JSON.stringify(dropped)).ok, false, 'a missing field')
  })

  test('amounts compare as exact decimals and currencies ignore case (A4)', async () => {
    const { decimalEquals, currencyEquals } = rules()
    for (const [a, b] of [['25.00', '25'], ['25', 25], ['25.50', '25.5'], ['0.10', '0.1'], ['0', '0.00'], ['1234567.123456', '1234567.123456'], [25, '25.000000']]) {
      assert.equal(decimalEquals(a, b), true, `${a} ${b}`)
    }
    for (const [a, b] of [['25.00', '25.01'], ['25', '250'], ['0.1', '0.10001'], ['1', '-1'], ['abc', '1'], ['1', ''], [null, '1'], ['25', undefined]]) {
      assert.equal(decimalEquals(a, b), false, `${a} ${b}`)
    }
    assert.equal(decimalEquals('0.1', 0.1 + 0.2 - 0.2), false, 'no float rescue: 0.1 + 0.2 - 0.2 is not exactly 0.1')
    assert.equal(currencyEquals('USD', 'usd'), true)
    assert.equal(currencyEquals('USD', 'PHP'), false)
    assert.equal(currencyEquals('USD', undefined), false)
  })

  test('the signature time is within 300 seconds of the database time, in both directions (A3)', async () => {
    const { timestampFresh } = rules()
    assert.equal(timestampFresh(1000, 1000), true)
    assert.equal(timestampFresh(700, 1000), true, '300 s old is accepted')
    assert.equal(timestampFresh(699, 1000), false)
    assert.equal(timestampFresh(1300, 1000), true, '300 s ahead is accepted')
    assert.equal(timestampFresh(1301, 1000), false, 'the future is refused too')
  })

  test('a replay changes nothing unless the earlier delivery failed and has settled for more than 30 seconds (A3, A11)', async () => {
    const { decideReplay } = rules()
    const base = {digestMatches:true, firstDecision:'accepted', effectShown:false, secondsSinceLast:31}
    assert.equal(decideReplay(base), 'repeat', 'accepted, no effect, settled: the same action again')
    assert.equal(decideReplay({...base, secondsSinceLast:30}), 'not_supported', 'exactly 30 s is still inside the window')
    assert.equal(decideReplay({...base, secondsSinceLast:0}), 'not_supported', 'a concurrent duplicate runs nothing')
    assert.equal(decideReplay({...base, effectShown:true}), 'not_supported', 'the effect is already native')
    assert.equal(decideReplay({...base, firstDecision:'refused'}), 'not_supported')
    assert.equal(decideReplay({...base, digestMatches:false}), 'conflict', 'same id, other bytes')
    assert.equal(decideReplay({...base, digestMatches:false, firstDecision:'refused'}), 'conflict')
  })

  test('the provider answers from the strongest accepted event, and a failed event never beats it (A2, A11)', async () => {
    const { strongestAcceptedEvent } = rules()
    assert.equal(strongestAcceptedEvent([]), null)
    assert.equal(strongestAcceptedEvent(['payment.failed']), null, 'failed is not an authorization')
    assert.equal(strongestAcceptedEvent(['payment.authorized']), 'authorized')
    assert.equal(strongestAcceptedEvent(['payment.failed', 'payment.authorized']), 'authorized')
    assert.equal(strongestAcceptedEvent(['payment.authorized', 'payment.captured', 'payment.failed']), 'captured')
    assert.equal(strongestAcceptedEvent(['payment.captured', 'payment.authorized']), 'captured', 'order never matters')
  })

  const facts = (over = {}) => ({orderCanceled:false, paymentCanceled:false, collectionCanceled:false, paymentExists:false, captured:'0', refunded:'0',
    acceptedStrong:false, acceptedFailed:false, ...over})

  test('the state table of A5, in precedence order', async () => {
    const { derivePaymentState } = rules()
    const state = over => derivePaymentState(facts(over))
    assert.deepEqual(state(), {state:'pending', partiallyRefunded:false}, 'nothing at all')
    assert.deepEqual(state({acceptedFailed:true}), {state:'failed', partiallyRefunded:false})
    assert.deepEqual(state({acceptedFailed:true, acceptedStrong:true}), {state:'pending', partiallyRefunded:false}, 'an accepted authorization beats failed even before the cart completes')
    assert.deepEqual(state({acceptedFailed:true, paymentExists:true}), {state:'verified', partiallyRefunded:false})
    assert.deepEqual(state({paymentExists:true}), {state:'verified', partiallyRefunded:false})
    assert.deepEqual(state({paymentExists:true, captured:'25'}), {state:'verified', partiallyRefunded:false})
    assert.deepEqual(state({paymentExists:true, captured:'25', refunded:'10'}), {state:'verified', partiallyRefunded:true})
    assert.deepEqual(state({paymentExists:true, captured:'25', refunded:'25'}), {state:'refunded', partiallyRefunded:false})
    assert.deepEqual(state({paymentExists:true, captured:'25.00', refunded:'25'}), {state:'refunded', partiallyRefunded:false}, 'exact decimals')
    assert.deepEqual(state({paymentExists:true, captured:'25', refunded:'30'}), {state:'refunded', partiallyRefunded:false}, 'never less than refunded')
    assert.deepEqual(state({paymentExists:true, refunded:'0', captured:'0'}), {state:'verified', partiallyRefunded:false}, 'an authorization with no capture is not refunded')
    for (const cancel of [{orderCanceled:true}, {paymentCanceled:true}, {collectionCanceled:true}]) {
      assert.deepEqual(state({...cancel, paymentExists:true}), {state:'cancelled', partiallyRefunded:false}, JSON.stringify(cancel))
      assert.deepEqual(state({...cancel, acceptedFailed:true}), {state:'cancelled', partiallyRefunded:false}, 'cancelled beats failed')
    }
    assert.equal(state({orderCanceled:true, paymentExists:true, captured:'25'}).state, 'verified', 'a captured payment is not cancelled')
    assert.equal(state({orderCanceled:true, paymentExists:true, captured:'25', refunded:'25'}).state, 'refunded', 'a native cancel that refunded a capture is refunded')
  })

  test('a late authorized or captured event is refused once the session is cancelled (A10)', async () => {
    const { transitionRefused } = rules()
    for (const type of ['payment.authorized', 'payment.captured']) {
      assert.equal(transitionRefused(type, {cancelled:true}), true, type)
      assert.equal(transitionRefused(type, {cancelled:false}), false, type)
    }
    assert.equal(transitionRefused('payment.failed', {cancelled:true}), false, 'failed is recorded either way and changes nothing')
  })

  test('one shared marker check answers from the database, caches only a positive answer and retries a failure (A12)', async () => {
    const { createMarkerCheck, MARKER_SQL } = require('./src/modules/payment-proof/gate.ts')
    assert.match(MARKER_SQL, /pg_db_role_setting/)
    assert.match(MARKER_SQL, /setrole = 0/)
    const answers = [[{ok:false}], [{ok:false}], [{ok:true}]]
    let calls = 0
    const check = createMarkerCheck(async (sql, params) => { calls += 1; assert.ok(params.includes('merqloom.c4_payment=enabled')); return answers.shift() })
    assert.equal(await check(), false, 'absent marker')
    assert.equal(await check(), false, 'a negative answer is asked again')
    assert.equal(await check(), true)
    assert.equal(await check(), true)
    assert.equal(calls, 3, 'a positive answer is cached for the life of the process')
    const failing = createMarkerCheck(async () => { throw new Error('connection lost') })
    assert.equal(await failing(), false, 'a failed query is never a yes')
    let tried = 0
    const recovering = createMarkerCheck(async () => { tried += 1; if (tried === 1) throw new Error('x'); return [{ok:true}] })
    assert.equal(await recovering(), false)
    assert.equal(await recovering(), true, 'the failure was retried')
    assert.equal(await createMarkerCheck(async () => [])(), false, 'no row is a no')
    assert.equal(await createMarkerCheck(async () => [{ok:'true'}])(), false, 'only boolean true counts')
  })

  // Medusa's module manager (MikroORM) inlines `?` values into the SQL itself, so an array binding becomes `any('a', 'b')` or
  // `any('a')`, which is invalid. The owner route's knex connection accepts arrays, so only the provider path broke. Every statement
  // must therefore use scalar placeholders only (found by the first runner pass: real sessions never reached the ledger).
  test('no ledger statement passes an array binding, so it runs the same through the module manager and knex', async () => {
    const ledger = require('./src/modules/payment-proof/ledger.ts')
    const seen = []
    const query = async (sql, params = []) => {
      seen.push({sql, params})
      if (/from payment_session s join payment_collection c/.test(sql)) return [{id:'payses_1', amount:'25', currency:'usd', collection_id:'paycol_1', collection_canceled:false}]
      if (/from payment where payment_session_id/.test(sql)) return [{id:'pay_1', cancelled:false}]
      if (/sum\(amount\)/.test(sql)) return [{total:'0'}]
      return []
    }
    await ledger.sessionFacts(query, 'payses_1')
    await ledger.nativeFacts(query, ['payses_1', 'payses_2'], ['paycol_1', 'paycol_2'])
    await ledger.nativeFacts(query, ['payses_1'], ['paycol_1'])
    await ledger.eventsOf(query, ['payses_1', 'payses_2'])
    await ledger.eventsOf(query, ['payses_1'])
    await ledger.sessionsOfOrder(query, 'order_1')
    await ledger.sessionOnly(query, 'payses_1')
    await ledger.strongestForSession(query, 'payses_1')
    assert.ok(seen.length >= 12, `statements seen: ${seen.length}`)
    for (const { sql, params } of seen) {
      assert.ok(!params.some(Array.isArray), `an array binding in: ${sql.replace(/\s+/g, ' ').slice(0, 120)}`)
      assert.ok(!/any\s*\(\s*\?/i.test(sql), `any(?) in: ${sql.replace(/\s+/g, ' ').slice(0, 120)}`)
      assert.equal((sql.match(/(?<!\\)\?/g) ?? []).length, params.length, `one value per placeholder in: ${sql.replace(/\s+/g, ' ').slice(0, 120)}`)
    }
  })

  // Each stack stage must load and fail only inside a named test, never at file load. A helper defined inside the unit block once left
  // `sim` undefined in the other stages (found by the runner's red run). With no stack and no key file the stages fail at the fixture
  // with a TypeError, which is fine here; a ReferenceError or a failure outside any test is the defect this guards.
  test('every stack stage loads: no undefined helper at file load', async () => {
    const { spawnSync } = await import('node:child_process')
    for (const stack of ['api', 'api-concurrency', 'unmarked']) {
      const run = spawnSync(process.execPath, ['--test', new URL(import.meta.url).pathname], {
        env:{PATH:process.env.PATH, C4_STAGE:stack, C4_BACKEND_URL:'http://127.0.0.1:1', MERQLOOM_C4_SIM_KEY_FILE:'/nonexistent/key', MERQLOOM_C4_OWNER_FILE:'/nonexistent/owner'},
        encoding:'utf8', timeout:60000,
      })
      const output = `${run.stdout}\n${run.stderr}`
      assert.ok(!/ReferenceError/.test(output), `${stack}: ${(/ReferenceError[^\n]*/.exec(output) ?? [''])[0]}`)
      assert.match(output, /# Subtest: /, `${stack}: at least one named test ran`)
      assert.ok(!/Error: .*\n.*at file:\/\/.*payment-proof-api\.test\.mjs:\d+:\d+\)?\s*\n.*ModuleEvaluation/.test(output), `${stack}: a failure at file load`)
    }
  })

  test('the ledger digest is the sha256 of the signed raw body, and nothing else', async () => {
    const { digestOf } = rules()
    assert.equal(digestOf('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    assert.notEqual(digestOf('abc'), digestOf('abc '))
  })
}


// Stages `api` and `api-concurrency`: run by scripts/c4-runner.mjs against a gate-on backend on the disposable mq_c4 stack (A8).
// The worker environment carries MERQLOOM_C4_PAYMENT_PROOF=yes, MERQLOOM_C4_SIM_KEY_FILE and MERQLOOM_C4_OWNER_FILE, because every
// Medusa CLI boot against mq_c4 (including `medusa user --invite` inside createOperator) constructs the provider, and a boot
// without the flag disables the provider row (C4-0-PAYMENT-API.md, operational limits).
//
// These stages seed their own fixture and use sessions that never complete into an order (no shipping setup): `captured` events
// still authorize and capture natively through Medusa's autocapture branch, so payment, capture and refund rows are real. The
// order-side cases (cancelled, late events after cancellation, redirect-only completion) are the sequence suite's (C4-0-T).
if (stage === 'api' || stage === 'api-concurrency' || stage === 'unmarked') {
  const { readFile, writeFile } = await import('node:fs/promises')
  const { randomBytes } = await import('node:crypto')
  const { createOperator } = await import('./native-admin-test-helper.mjs')
  const { signEvent, eventBody } = await sim()
  const pg = createRequire(new URL('../apps/storefront/package.json', import.meta.url))('pg')
  const backend = process.env.C4_BACKEND_URL ?? 'http://127.0.0.1:19000'
  const databaseUrl = process.env.C4_DATABASE_URL ?? process.env.DATABASE_URL
  const PROVIDER = 'pp_mq-sim_mq-sim'
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  const sql = async (text, values = []) => { const db = new pg.Client({connectionString:databaseUrl}); await db.connect(); try { return (await db.query(text, values)).rows } finally { await db.end() } }
  const call = async (method, path, {token, body, headers = {}, raw} = {}) => {
    const response = await fetch(`${backend}${path}`, {method, headers:{...(raw === undefined ? {'content-type':'application/json'} : {}), ...(token ? {authorization:`Bearer ${token}`} : {}), ...headers},
      body:raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body)})
    const text = await response.text()
    return {status:response.status, text, headers:response.headers, json:(() => { try { return JSON.parse(text) } catch { return null } })()}
  }
  const waitFor = async (check, what, limitMs = 40000) => {
    for (let waited = 0; waited < limitMs; waited += 500) { const value = await check(); if (value) return value; await sleep(500) }
    assert.fail(`timed out waiting for ${what}`)
  }
  // Marker event ids make the runner's leak check meaningful: no event id of this suite may appear in any log.
  const eventId = () => `c4mk_${randomBytes(6).toString('hex')}`
  const now = () => Math.floor(Date.now() / 1000)

  let setup
  // The runner runs `api` and then `api-concurrency` against one database with no reset between them, so every unique value
  // in the fixture (product handle comes from the title, region and channel names) carries a per-process suffix.
  const run = randomBytes(4).toString('hex')
  const fixture = () => setup ??= (async () => {
    const key = (await readFile(process.env.MERQLOOM_C4_SIM_KEY_FILE, 'utf8')).trim()
    const db = new pg.Client({connectionString:databaseUrl}); await db.connect()
    const email = `c4-api-owner-${randomBytes(3).toString('hex')}@example.test`
    const token = await createOperator(db, backend, email, `Api-${randomBytes(6).toString('hex')}-pw`)
    const [{ id:userId }] = (await db.query('select id from "user" where email=$1', [email])).rows
    const [{ id:storeId }] = (await db.query('select id from store where deleted_at is null limit 1')).rows
    await db.end()
    const ok = (response, what) => assert.ok(response.status >= 200 && response.status < 300, `${what}: ${response.status} ${String(response.json?.type)} ${String(response.json?.message).slice(0, 200)}`)
    const channel = await call('POST', '/admin/sales-channels', {token, body:{name:`C4 api channel ${run}`}}); ok(channel, 'channel')
    const publishable = await call('POST', '/admin/api-keys', {token, body:{title:`c4 api ${run}`, type:'publishable'}}); ok(publishable, 'api key')
    ok(await call('POST', `/admin/api-keys/${publishable.json.api_key.id}/sales-channels`, {token, body:{add:[channel.json.sales_channel.id]}}), 'key channel')
    const region = await call('POST', '/admin/regions', {token, body:{name:`C4 api region ${run}`, currency_code:'usd', payment_providers:[PROVIDER]}}); ok(region, 'region')
    const product = await call('POST', '/admin/products', {token, body:{title:`C4 api product ${run}`, status:'published', options:[{title:'Size', values:['One']}],
      sales_channels:[{id:channel.json.sales_channel.id}], variants:[{title:'One', options:{Size:'One'}, manage_inventory:false, prices:[{amount:25, currency_code:'usd'}]}]}}); ok(product, 'product')
    await writeFile(process.env.MERQLOOM_C4_OWNER_FILE, JSON.stringify({ownerId:userId, storeId, adminOrigin:backend, channelIds:[channel.json.sales_channel.id], sources:[], permissions:['read']}))
    const storeHeaders = {'x-publishable-api-key':publishable.json.api_key.token}
    return {key, token, userId, storeId, storeHeaders, regionId:region.json.region.id, channelId:channel.json.sales_channel.id, variantId:product.json.product.variants[0].id, ok}
  })()

  // A fresh cart through to an mq-sim session, with no shipping step: the session is real, the order does not exist.
  const newSession = async () => {
    const f = await fixture()
    const cart = await call('POST', '/store/carts', {headers:f.storeHeaders, body:{region_id:f.regionId, sales_channel_id:f.channelId}}); f.ok(cart, 'cart')
    f.ok(await call('POST', `/store/carts/${cart.json.cart.id}/line-items`, {headers:f.storeHeaders, body:{variant_id:f.variantId, quantity:1}}), 'line item')
    const collection = await call('POST', '/store/payment-collections', {headers:f.storeHeaders, body:{cart_id:cart.json.cart.id}}); f.ok(collection, 'collection')
    const session = await call('POST', `/store/payment-collections/${collection.json.payment_collection.id}/payment-sessions`, {headers:f.storeHeaders, body:{provider_id:PROVIDER}}); f.ok(session, 'session')
    return {sessionId:session.json.payment_collection.payment_sessions[0].id, collectionId:collection.json.payment_collection.id}
  }
  const send = async (event, {key, t = now(), header, raw} = {}) => {
    const f = await fixture()
    const signed = signEvent(key ?? f.key, raw ?? event, t)
    return call('POST', '/hooks/payment/mq-sim_mq-sim', {raw:signed.rawBody, headers:header === undefined ? signed.headers : {'content-type':'application/json', ...(header ? {'merqloom-sim-signature':header} : {})}})
  }
  const body = (sessionId, type, over = {}) => eventBody({id:eventId(), type, sessionId, amount:'25.00', currency:'USD', ...over})
  const counts = async () => (await sql(`select (select count(*)::int from payment) as payments, (select count(*)::int from capture) as captures, (select count(*)::int from refund) as refunds`))[0]
  const ledger = async id => (await sql('select * from payment_proof_event where id=$1', [id]))[0]
  const refusals = async code => (await sql('select count(*)::int as n from payment_proof_refusal where code=$1', [code]))[0].n
  const state = async sessionId => (await call('GET', `/admin/payment-proof/sessions/${sessionId}`, {token:(await fixture()).token}))
  const paymentOf = async sessionId => (await sql('select id from payment where payment_session_id=$1', [sessionId]))[0]?.id

  if (stage === 'unmarked') {
    // A12: the flag is on and the database marker is absent (so the migration never ran). The provider is registered, which cannot be
    // avoided at config time, and the native webhook answers 200, but everything behind it must be inert.
    test('without the marker the provider and the routes are inert (A12)', {timeout:300000}, async () => {
      const f = await fixture()
      const { sessionId } = await newSession()
      const before = await counts().catch(() => null)
      assert.equal((await sql("select to_regclass('public.payment_proof_event') as t"))[0].t, null, 'the ledger table does not exist')
      const unmarkedState = async () => (await sql('select (select count(*)::int from payment) as payments, (select count(*)::int from capture) as captures, (select count(*)::int from refund) as refunds, (select count(*)::int from payment_session where status = $1) as authorized', ['authorized']))[0]
      const start = await unmarkedState()
      assert.equal((await send(body(sessionId, 'payment.captured'))).status, 200, 'the native route answers 200')
      assert.equal((await send(body(sessionId, 'payment.authorized'), {key:'cd'.repeat(32)})).status, 200)
      await sleep(9000)
      assert.deepEqual(await unmarkedState(), start, 'no native payment, capture, refund or authorized session was created')
      assert.equal((await sql("select to_regclass('public.payment_proof_event') as t"))[0].t, null, 'and nothing was created for the ledger')
      for (const [path, token] of [[`/admin/payment-proof/sessions/${sessionId}`, f.token], [`/admin/payment-proof/orders/order_x`, f.token], [`/admin/payment-proof/sessions/${sessionId}`, undefined]]) {
        const answer = await call('GET', path, {token})
        assert.deepEqual([answer.status, answer.text, answer.headers.get('cache-control')], [404, '', 'private, no-store'], `${path} ${token ? 'with' : 'without'} a token`)
      }
      void before
    })
  }

  if (stage === 'api') {
    test('owner reads: unauthenticated is 401, a non-owner and a missing owner file are a fixed 403, the owner reads, and every answer is no-store', {timeout:300000}, async () => {
      const f = await fixture()
      const { sessionId } = await newSession()
      const guest = await call('GET', `/admin/payment-proof/sessions/${sessionId}`)
      assert.equal(guest.status, 401, guest.text)
      assert.equal(guest.headers.get('cache-control'), 'private, no-store')
      const mine = await call('GET', `/admin/payment-proof/sessions/${sessionId}`, {token:f.token})
      assert.equal(mine.status, 200, mine.text)
      assert.deepEqual(mine.json, {state:'pending', partiallyRefunded:false, events:[]})
      assert.equal(mine.headers.get('cache-control'), 'private, no-store')
      const original = await readFile(process.env.MERQLOOM_C4_OWNER_FILE, 'utf8')
      try {
        await writeFile(process.env.MERQLOOM_C4_OWNER_FILE, JSON.stringify({...JSON.parse(original), ownerId:'user_someone_else'}))
        const other = await call('GET', `/admin/payment-proof/sessions/${sessionId}`, {token:f.token})
        assert.deepEqual([other.status, other.json], [403, {error:{code:'PAYMENT_PROOF_FORBIDDEN'}}], 'read per request: the change took effect with no restart')
        await writeFile(process.env.MERQLOOM_C4_OWNER_FILE, '{not json')
        assert.equal((await call('GET', `/admin/payment-proof/sessions/${sessionId}`, {token:f.token})).status, 403, 'a malformed owner file fails closed')
      } finally { await writeFile(process.env.MERQLOOM_C4_OWNER_FILE, original) }
      assert.equal((await call('GET', '/admin/payment-proof/sessions/payses_does_not_exist', {token:f.token})).status, 404)
      assert.equal((await call('GET', '/admin/payment-proof/orders/order_does_not_exist', {token:f.token})).status, 404)
      assert.equal((await call('GET', '/admin/payment-proof/sessions/bad%20id', {token:f.token})).status, 404)
    })

    test('pre-signature refusals store a code and a time and nothing from the request, and change no native payment row (A3)', {timeout:300000}, async () => {
      const { sessionId } = await newSession()
      const before = await counts()
      const markers = {bad:eventId(), stale:eventId(), future:eventId(), malformed:eventId(), unsigned:eventId()}
      // One case at a time, each waited for on its own, so a failure names the case that never recorded and the counts seen (numbers only).
      // Wrong key, missing header, malformed header and an extra field in a valid JSON body (strict body): BAD_SIGNATURE.
      // A valid signature over an old and over a future time: STALE_SIGNATURE. The provider judges the time after Medusa's 5 s webhook delay,
      // so a signature only just outside the 300 s window can be inside it by then (+301 became +296); stay well outside, at 360 s.
      const cases = [
        ['wrong key', 'BAD_SIGNATURE', () => send(body(sessionId, 'payment.authorized', {id:markers.bad}), {key:'cd'.repeat(32)})],
        ['missing header', 'BAD_SIGNATURE', () => send(body(sessionId, 'payment.authorized', {id:markers.unsigned}), {header:''})],
        ['malformed header', 'BAD_SIGNATURE', () => send(body(sessionId, 'payment.authorized', {id:markers.malformed}), {header:'t=abc,v1=zz'})],
        ['extra field', 'BAD_SIGNATURE', () => send(null, {raw:JSON.stringify({...body(sessionId, 'payment.authorized'), extra:1})})],
        ['old timestamp', 'STALE_SIGNATURE', () => send(body(sessionId, 'payment.authorized', {id:markers.stale}), {t:now() - 360})],
        ['future timestamp', 'STALE_SIGNATURE', () => send(body(sessionId, 'payment.authorized', {id:markers.future}), {t:now() + 360})],
      ]
      for (const [name, code, run] of cases) {
        const start = await refusals(code)
        assert.equal((await run()).status, 200, `${name}: the native route answers 200`)
        let seen = 0
        for (let waited = 0; waited < 20000; waited += 500) { seen = (await refusals(code)) - start; if (seen >= 1) break; await sleep(500) }
        assert.equal(seen, 1, `${name}: expected one new ${code} row, saw ${seen} (BAD_SIGNATURE total ${await refusals('BAD_SIGNATURE')}, STALE_SIGNATURE total ${await refusals('STALE_SIGNATURE')})`)
      }
      // A body that is not JSON never reaches the provider: Medusa's own body parser answers 400 first. Nothing is stored for it.
      const before400 = [await refusals('BAD_SIGNATURE'), await refusals('STALE_SIGNATURE')]
      assert.equal((await send(null, {raw:'not json at all'})).status, 400)
      await sleep(7000)
      assert.deepEqual([await refusals('BAD_SIGNATURE'), await refusals('STALE_SIGNATURE')], before400, 'the non-JSON body stored nothing')
      assert.deepEqual(await counts(), before, 'a refusal changes no native payment, capture or refund row')
      for (const id of Object.values(markers)) assert.equal((await ledger(id)), undefined, 'no event id is claimed before the signature is proven')
      const columns = (await sql("select column_name from information_schema.columns where table_name='payment_proof_refusal' order by 1")).map(row => row.column_name)
      assert.deepEqual(columns, ['code', 'created_at', 'deleted_at', 'id', 'received_at', 'updated_at'], 'the table holds nothing from a request')
      assert.deepEqual((await state(sessionId)).json, {state:'pending', partiallyRefunded:false, events:[]})
    })

    test('a signature well inside the 300 s window is accepted in both directions, despite the 5 s webhook delay (A3)', {timeout:300000}, async () => {
      for (const offset of [-240, 240]) {
        const { sessionId } = await newSession()
        const event = body(sessionId, 'payment.failed')
        assert.equal((await send(event, {t:now() + offset})).status, 200)
        const row = await waitFor(() => ledger(event.id), `the ledger row at ${offset} s`)
        assert.deepEqual([row.decision, row.code], ['accepted', null], `${offset} s is inside the window`)
      }
    })

    test('post-signature refusals claim the id with their code: unknown session, amount, currency and a conflicting repeat (A3)', {timeout:300000}, async () => {
      const { sessionId } = await newSession()
      const before = await counts()
      const unknown = body('payses_unknown_session', 'payment.captured')
      const amount = body(sessionId, 'payment.captured', {amount:'25.01'})
      const currency = body(sessionId, 'payment.captured', {currency:'PHP'})
      for (const event of [unknown, amount, currency]) assert.equal((await send(event)).status, 200)
      for (const [event, code] of [[unknown, 'UNKNOWN_SESSION'], [amount, 'AMOUNT_MISMATCH'], [currency, 'CURRENCY_MISMATCH']]) {
        const row = await waitFor(() => ledger(event.id), `the ledger row for ${code}`)
        assert.deepEqual([row.decision, row.code, row.deliveries], ['refused', code, 1])
        assert.match(row.digest, /^[0-9a-f]{64}$/)
      }
      assert.deepEqual(await counts(), before, 'no payment was created by a refused event')
      // A lower-case currency equals the session's (case-insensitive) and 25 equals 25.00 (exact decimals).
      const lower = body(sessionId, 'payment.authorized', {currency:'usd', amount:'25'})
      assert.equal((await send(lower)).status, 200)
      assert.deepEqual([(await waitFor(() => ledger(lower.id), 'the lower-case currency row')).decision], ['accepted'])
      // Same id, other bytes: the first row is untouched and the conflict is recorded as a refusal.
      const conflicts = await refusals('IDEMPOTENCY_CONFLICT')
      assert.equal((await send({...lower, amount:'25.00'})).status, 200)
      await waitFor(async () => (await refusals('IDEMPOTENCY_CONFLICT')) === conflicts + 1, 'the idempotency conflict refusal')
      const first = await ledger(lower.id)
      assert.deepEqual([first.decision, first.amount, first.currency, first.deliveries], ['accepted', '25', 'usd', 2], 'the conflicting repeat counted as a delivery, never replaced the row')
    })

    test('a captured event authorizes and captures natively once, its replays change nothing, and the owner route reports verified (A1, A3)', {timeout:300000}, async () => {
      const { sessionId } = await newSession()
      const before = await counts()
      const event = body(sessionId, 'payment.captured')
      assert.equal((await send(event)).status, 200)
      await waitFor(() => paymentOf(sessionId), 'the native payment')
      await waitFor(async () => (await state(sessionId)).json?.state === 'verified', 'the verified state')
      const after = await counts()
      assert.deepEqual([after.payments - before.payments, after.captures - before.captures, after.refunds - before.refunds], [1, 1, 0])
      const [{ amount }] = await sql('select amount::text as amount from capture where payment_id=$1', [await paymentOf(sessionId)])
      assert.equal(Number(amount), 25, 'the capture is the session amount')
      // A redelivery with the effect already native runs nothing, however late.
      for (let i = 0; i < 2; i++) assert.equal((await send(event)).status, 200)
      await waitFor(async () => (await ledger(event.id)).deliveries === 3, 'three deliveries recorded')
      await sleep(7000)
      assert.deepEqual(await counts(), after, 'replays create no second payment or capture')
      const read = (await state(sessionId)).json
      assert.deepEqual(read.events.map(item => [item.id, item.type, item.decision, item.code, item.deliveries]), [[event.id, 'payment.captured', 'accepted', null, 3]])
      assert.ok(read.events[0].firstReceivedAt <= read.events[0].lastReceivedAt)
    })

    test('a failed event is recorded and an accepted authorization or capture always wins over it, whatever the order (A5, A11)', {timeout:300000}, async () => {
      const first = await newSession()
      const failed = body(first.sessionId, 'payment.failed')
      assert.equal((await send(failed)).status, 200)
      await waitFor(() => ledger(failed.id), 'the failed event row')
      await waitFor(async () => (await state(first.sessionId)).json?.state === 'failed', 'the failed state')
      // A capture after the failure: the session becomes verified, and a later failed event changes nothing.
      const captured = body(first.sessionId, 'payment.captured')
      assert.equal((await send(captured)).status, 200)
      await waitFor(async () => (await state(first.sessionId)).json?.state === 'verified', 'verified after the capture')
      const lateFailed = body(first.sessionId, 'payment.failed')
      assert.equal((await send(lateFailed)).status, 200)
      await waitFor(() => ledger(lateFailed.id), 'the late failed row')
      await sleep(7000)
      assert.equal((await state(first.sessionId)).json.state, 'verified', 'a late failed changes nothing')
      assert.equal((await sql('select count(*)::int as n from payment where payment_session_id=$1', [first.sessionId]))[0].n, 1)
      // An accepted authorization is stronger than failed even before any payment exists (the cart is not completed here).
      const second = await newSession()
      for (const type of ['payment.authorized', 'payment.failed']) assert.equal((await send(body(second.sessionId, type))).status, 200)
      await waitFor(async () => (await state(second.sessionId)).json?.events.length === 2, 'both events recorded')
      assert.equal((await state(second.sessionId)).json.state, 'pending', 'authorized beats failed in either order')
    })

    test('nothing the owner route or the ledger returns holds key material, a signature or a body (A8)', {timeout:300000}, async () => {
      const f = await fixture()
      const { sessionId } = await newSession()
      const event = body(sessionId, 'payment.authorized')
      const signed = signEvent(f.key, event, now())
      assert.equal((await send(event)).status, 200)
      await waitFor(() => ledger(event.id), 'the ledger row')
      const read = await state(sessionId)
      const dump = JSON.stringify({read:read.json, event:await sql('select * from payment_proof_event'), refusals:await sql('select * from payment_proof_refusal')})
      const signature = signed.headers['merqloom-sim-signature'].split('v1=')[1]
      for (const secret of [f.key, Buffer.from(f.key, 'hex').toString('base64'), signature]) assert.ok(!dump.includes(secret), 'no key, signature or hex digest of either appears')
      assert.ok(!dump.includes(signed.rawBody), 'no raw body is stored')
      assert.deepEqual(Object.keys(read.json.events[0]).sort(), ['code', 'decision', 'deliveries', 'firstReceivedAt', 'id', 'lastReceivedAt', 'type'])
    })
  }

  if (stage === 'api-concurrency') {
    test('concurrent deliveries of one captured event run the workflow at most once (A11)', {timeout:600000}, async () => {
      const { sessionId } = await newSession()
      const before = await counts()
      const event = body(sessionId, 'payment.captured')
      const answers = await Promise.all(Array.from({length:6}, () => send(event)))
      assert.ok(answers.every(answer => answer.status === 200))
      await waitFor(async () => (await ledger(event.id))?.deliveries === 6, 'six deliveries recorded')
      await waitFor(() => paymentOf(sessionId), 'the native payment')
      await sleep(8000)
      const after = await counts()
      assert.deepEqual([after.payments - before.payments, after.captures - before.captures], [1, 1], 'exactly one native payment and capture')
      assert.equal((await state(sessionId)).json.state, 'verified')
    })

    test('concurrent distinct events for one session still create one payment and one capture (A1)', {timeout:600000}, async () => {
      const { sessionId } = await newSession()
      const before = await counts()
      const events = [body(sessionId, 'payment.captured'), body(sessionId, 'payment.captured'), body(sessionId, 'payment.authorized'), body(sessionId, 'payment.failed')]
      await Promise.all(events.map(event => send(event)))
      for (const event of events) await waitFor(() => ledger(event.id), `the ledger row of ${event.type}`)
      await waitFor(() => paymentOf(sessionId), 'the native payment')
      await sleep(8000)
      const after = await counts()
      assert.deepEqual([after.payments - before.payments, after.captures - before.captures], [1, 1], 'one payment and one capture whatever the arrival order')
      assert.equal((await state(sessionId)).json.state, 'verified')
      const rows = await sql('select decision, code from payment_proof_event where session_id=$1', [sessionId])
      assert.equal(rows.length, 4)
      assert.ok(rows.every(row => row.decision === 'accepted' && row.code === null))
    })

    test('concurrent refusals and accepted events interleave without losing a ledger row or touching native rows', {timeout:600000}, async () => {
      const { sessionId } = await newSession()
      const before = await counts()
      const refused = Array.from({length:4}, () => body(sessionId, 'payment.captured', {amount:'1.00'}))
      const unsigned = Array.from({length:4}, () => body(sessionId, 'payment.captured'))
      await Promise.all([...refused.map(event => send(event)), ...unsigned.map(event => send(event, {key:'cd'.repeat(32)}))])
      for (const event of refused) assert.deepEqual([(await waitFor(() => ledger(event.id), 'a refused row')).decision], ['refused'])
      await sleep(7000)
      assert.deepEqual(await counts(), before)
      for (const event of unsigned) assert.equal(await ledger(event.id), undefined)
    })
  }
}
