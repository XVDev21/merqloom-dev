import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'

// C5-S (docs/handoffs/C5-MAPPING.md, A1 to A7 and the C5 START clarifications).
//
// Stage `unit` (the default, no C5_STAGE) is offline: pure rules only, no stack, no network, no clock.
// The stack stages run under scripts/c5-runner.mjs with C5_STAGE set (closed, gate-off, migration, api) and are added below
// the unit section. They never run on the owner host.
const stage = process.env.C5_STAGE ?? 'unit'

process.env.TS_NODE_PROJECT = new URL('../apps/backend/tsconfig.json', import.meta.url).pathname
const require = createRequire(new URL('../apps/backend/package.json', import.meta.url))
require('ts-node/register/transpile-only')
// Loaded per call so a missing module fails each case on its own.
const rules = () => require('./src/modules/supplier-review/rules.ts')

if (stage === 'unit') {
  const draft = (over = {}) => ({supplierId:'sup_1', externalSku:'EXT-1', variantId:'variant_1', idempotencyKey:'11111111-1111-4111-8111-111111111111', ...over})

  test('a draft body is strict: every field is checked and no extra key is allowed', () => {
    const { parseDraft } = rules()
    assert.deepEqual(parseDraft(draft()), {ok:true, value:{supplierId:'sup_1', externalSku:'EXT-1', variantId:'variant_1',
      idempotencyKey:'11111111-1111-4111-8111-111111111111'}})
    assert.deepEqual(parseDraft(draft({cost:{amount:500, currency:'USD'}})).value.cost, {amount:500, currency:'USD'})
    assert.deepEqual(parseDraft(draft({cost:{amount:0, currency:'PHP'}})).value.cost, {amount:0, currency:'PHP'})
    for (const bad of [null, [], 'x', {}, draft({extra:1}), draft({supplierId:''}), draft({supplierId:'a b'}), draft({externalSku:''}),
      draft({externalSku:'bad sku'}), draft({externalSku:'-lead'}), draft({externalSku:'x'.repeat(129)}), draft({variantId:7}),
      draft({idempotencyKey:''}), draft({idempotencyKey:'has space'}), draft({idempotencyKey:'x'.repeat(129)}),
      draft({cost:null}), draft({cost:{}}), draft({cost:{amount:5}}), draft({cost:{currency:'USD'}}), draft({cost:{amount:5, currency:'USD', x:1}}),
      draft({cost:{amount:-1, currency:'USD'}}), draft({cost:{amount:1.5, currency:'USD'}}), draft({cost:{amount:'5', currency:'USD'}}),
      draft({cost:{amount:Number.MAX_SAFE_INTEGER + 1, currency:'USD'}}), draft({cost:{amount:5, currency:'usd'}}),
      draft({cost:{amount:5, currency:'US'}}), draft({cost:{amount:5, currency:5}})]) {
      assert.deepEqual(parseDraft(bad), {ok:false, code:'INVALID_REQUEST'}, JSON.stringify(bad))
    }
  })

  // Opus review F1 and F2. These guard the source because the clock behaviour itself is only observable on the stack.
  const source = async name => (await import('node:fs/promises')).readFile(new URL(`../apps/backend/src/modules/supplier-review/${name}`, import.meta.url), 'utf8')

  test('F1: the observation time reaches the freshness decision as the stored string, never through a Date', async () => {
    const text = await source('exception-read.ts')
    assert.match(text, /observedAt:\s*observation\.observed_at\b/)
    assert.doesNotMatch(text, /new Date\(observation\.observed_at\)/)
  })

  test('F2: review timestamps come from the database clock, not the application clock', async () => {
    const text = await source('store.ts')
    assert.doesNotMatch(text, /new Date\(\)/)
    for (const column of ['cost_updated_at', 'approved_at', 'retired_at']) assert.match(text, new RegExp(`${column}:\\s*trx\\.fn\\.now\\(\\)`), column)
  })

  test('a currency outside the closed USD and PHP list is its own error, and only when the rest is valid', () => {
    const { parseDraft, parseCost } = rules()
    for (const currency of ['EUR', 'JPY', 'XXX']) {
      assert.deepEqual(parseDraft(draft({cost:{amount:5, currency}})), {ok:false, code:'UNSUPPORTED_CURRENCY'}, currency)
      assert.deepEqual(parseCost({revision:1, cost:{amount:5, currency}}), {ok:false, code:'UNSUPPORTED_CURRENCY'}, currency)
    }
    assert.deepEqual(parseDraft(draft({extra:1, cost:{amount:5, currency:'EUR'}})), {ok:false, code:'INVALID_REQUEST'})
  })

  test('adopt, approve, cost and retire bodies are strict', () => {
    const { parseAdopt, parseApprove, parseCost, parseRetire } = rules()
    assert.deepEqual(parseAdopt({idempotencyKey:'abc-123_DEF'}), {ok:true, value:{idempotencyKey:'abc-123_DEF'}})
    assert.deepEqual(parseApprove({revision:3}), {ok:true, value:{revision:3}})
    assert.deepEqual(parseCost({revision:2, cost:{amount:1250, currency:'USD'}}), {ok:true, value:{revision:2, cost:{amount:1250, currency:'USD'}}})
    for (const reason of ['supplier-discontinued', 'wrong-sku', 'replaced', 'merchant-request']) {
      assert.deepEqual(parseRetire({revision:1, reason}), {ok:true, value:{revision:1, reason}})
    }
    for (const [parse, bad] of [
      ['parseAdopt', {}], ['parseAdopt', {idempotencyKey:'k', extra:1}], ['parseAdopt', null],
      ['parseApprove', {}], ['parseApprove', {revision:0}], ['parseApprove', {revision:-1}], ['parseApprove', {revision:1.5}],
      ['parseApprove', {revision:'1'}], ['parseApprove', {revision:2147483648}], ['parseApprove', {revision:1, extra:1}],
      ['parseCost', {revision:1}], ['parseCost', {cost:{amount:1, currency:'USD'}}], ['parseCost', {revision:1, cost:null}],
      ['parseRetire', {revision:1}], ['parseRetire', {revision:1, reason:'other'}], ['parseRetire', {reason:'replaced'}],
    ]) assert.deepEqual(rules()[parse](bad), {ok:false, code:'INVALID_REQUEST'}, `${parse} ${JSON.stringify(bad)}`)
  })

  test('route identifiers and list queries are checked', () => {
    const { parseId, parseListQuery } = rules()
    assert.equal(parseId('smrev_01ABC'), 'smrev_01ABC')
    assert.equal(parseId('smap_01ABC'), 'smap_01ABC')
    for (const bad of ['', 'a b', 'a/b', '../x', 'x'.repeat(129), undefined, 7]) assert.equal(parseId(bad), null, String(bad))
    assert.deepEqual(parseListQuery({}), {ok:true, value:{status:null, supplier:null, offset:0}})
    assert.deepEqual(parseListQuery({status:'draft', supplier:'sup_1', offset:'100'}), {ok:true, value:{status:'draft', supplier:'sup_1', offset:100}})
    for (const status of ['legacy', 'draft', 'approved', 'retired']) assert.equal(parseListQuery({status}).value.status, status)
    for (const bad of [{status:'open'}, {status:['draft']}, {supplier:'a b'}, {offset:'-1'}, {offset:'1.5'}, {offset:'abc'}, {offset:'99999999999'}, {offset:['1']}, {extra:'1'}]) {
      assert.deepEqual(parseListQuery(bad), {ok:false, code:'INVALID_REQUEST'}, JSON.stringify(bad))
    }
  })

  test('a review ID and a base mapping ID are told apart by prefix', () => {
    const { idKind } = rules()
    assert.equal(idKind('smrev_01H'), 'review')
    assert.equal(idKind('smap_01H'), 'base')
    for (const other of ['sup_1', 'smrevx', 'smapx', 'SMREV_1', '']) assert.equal(idKind(other), null, other)
  })

  test('a decimal price converts to minor units by string arithmetic, or is invalid, never rounded', () => {
    const { usdMinorFromMajor } = rules()
    const cases = [
      ['19.99', 1999], ['19.9', 1990], ['20', 2000], ['0', 0], ['0.00', 0], ['0.01', 1], ['5.00', 500], ['19.990000', 1999],
      ['1234567.89', 123456789], [19.99, 1999], [5, 500], [0.1, 10], [1.15, 115], [4.35, 435],
      ['19.995', 'invalid'], ['0.001', 'invalid'], ['-1', 'invalid'], ['-0.01', 'invalid'], ['1e3', 'invalid'], ['abc', 'invalid'], ['', 'invalid'],
      ['1.', 'invalid'], ['.5', 'invalid'], [' 5', 'invalid'], [Number.NaN, 'invalid'], [Number.POSITIVE_INFINITY, 'invalid'], [1e21, 'invalid'],
      [1.005, 'invalid'], [{}, 'invalid'], [true, 'invalid'], ['90071992547409.93', 'invalid'],
      [null, null], [undefined, null],
    ]
    for (const [input, expected] of cases) assert.equal(usdMinorFromMajor(input), expected, String(input))
  })

  test('the request digest ignores key order, and distinguishes any value', () => {
    const { requestDigest } = rules()
    const a = requestDigest('draft', {supplierId:'s', externalSku:'k', variantId:'v', cost:{amount:5, currency:'USD'}})
    assert.match(a, /^[0-9a-f]{64}$/)
    assert.equal(requestDigest('draft', {cost:{currency:'USD', amount:5}, variantId:'v', externalSku:'k', supplierId:'s'}), a)
    assert.notEqual(requestDigest('draft', {supplierId:'s', externalSku:'k', variantId:'v', cost:{amount:6, currency:'USD'}}), a)
    assert.notEqual(requestDigest('adopt', {supplierId:'s', externalSku:'k', variantId:'v', cost:{amount:5, currency:'USD'}}), a)
    assert.equal(requestDigest('draft', {supplierId:'s', cost:undefined}), requestDigest('draft', {supplierId:'s'}))
    assert.notEqual(requestDigest('draft', {supplierId:'s', cost:null}), requestDigest('draft', {supplierId:'s'}))
  })

  test('every error code has one fixed HTTP status and nothing else', () => {
    const { ReviewError, ERROR_STATUS } = rules()
    assert.deepEqual(ERROR_STATUS, {
      INVALID_REQUEST:400, UNSUPPORTED_CURRENCY:400, SUPPLIER_MAPPING_NOT_FOUND:404,
      REVISION_CONFLICT:409, INVALID_STATE:409, VARIANT_ALREADY_MAPPED:409, SUPPLIER_SKU_RESERVED:409, COST_REQUIRED:409,
      VARIANT_UNAVAILABLE:409, IDEMPOTENCY_CONFLICT:409, EXCEPTIONS_UNAVAILABLE:500, SUPPLIER_UNAVAILABLE:503,
    })
    const error = new ReviewError('REVISION_CONFLICT', {id:'smrev_1'})
    assert.equal(error.status, 409)
    assert.deepEqual(error.mapping, {id:'smrev_1'})
    assert.equal(error.message, 'REVISION_CONFLICT')
    assert.equal(new ReviewError('INVALID_STATE').mapping, undefined)
  })

  test('the state machine allows exactly the A3 transitions', () => {
    const { allowed } = rules()
    const table = {
      draft:{approve:true, cost:true, retire:true, adopt:false},
      approved:{approve:false, cost:true, retire:true, adopt:false},
      retired:{approve:false, cost:false, retire:false, adopt:false},
    }
    for (const [status, actions] of Object.entries(table)) for (const [action, expected] of Object.entries(actions)) {
      assert.equal(allowed(status, action), expected, `${status} ${action}`)
    }
    assert.equal(allowed('legacy', 'adopt'), true)
    for (const action of ['approve', 'cost', 'retire']) assert.equal(allowed('legacy', action), false, `legacy ${action}`)
    assert.equal(allowed('draft', 'nope'), false)
    assert.equal(allowed('weird', 'cost'), false)
  })

  test('a cost change that repeats the stored cost is not a change', () => {
    const { sameCost } = rules()
    assert.equal(sameCost({amount:500, currency:'USD'}, {amount:500, currency:'USD'}), true)
    assert.equal(sameCost({amount:500, currency:'USD'}, {amount:501, currency:'USD'}), false)
    assert.equal(sameCost({amount:500, currency:'USD'}, {amount:500, currency:'PHP'}), false)
    assert.equal(sameCost(null, {amount:0, currency:'USD'}), false)
  })

  test('a wire view never carries a user ID, a database field or a stored body', () => {
    const { mappingView } = rules()
    const row = {id:'smrev_1', status:'approved', origin:'review', revision:3, supplier_id:'sup_1', supplier_code:'fictional-north', external_sku:'EXT-1',
      variant_id:'variant_1', product_id:'prod_1', variant_sku:'VAR-1', variant_title:'Variant', cost_amount:'1250', cost_currency:'USD',
      created_at:new Date('2026-12-24T01:02:03.456Z'), approved_at:new Date('2026-12-24T02:00:00.000Z'), retired_at:null, retire_reason:null,
      drafted_by:'user_secret', approved_by:'user_secret', retired_by:null, digest:'x'.repeat(64), deleted_at:null}
    const view = mappingView(row, {linked:true})
    assert.deepEqual(view, {id:'smrev_1', status:'approved', origin:'review', revision:3, supplierId:'sup_1', supplierCode:'fictional-north',
      externalSku:'EXT-1', variant:{id:'variant_1', productId:'prod_1', sku:'VAR-1', title:'Variant'}, linked:true,
      cost:{amount:1250, currency:'USD'}, createdAt:'2026-12-24T01:02:03.456Z', approvedAt:'2026-12-24T02:00:00.000Z', retiredAt:null, retireReason:null})
    assert.doesNotMatch(JSON.stringify(view), /user_secret|deleted_at|digest|drafted_by/)
    // Draft and retired rows have no link value; a missing variant row is null, not a throw.
    assert.equal(mappingView({...row, status:'draft', approved_at:null}, {linked:true}).linked, null)
    assert.equal(mappingView({...row, status:'retired', retired_at:new Date('2026-12-24T03:00:00.000Z'), retire_reason:'replaced'}, {linked:false}).linked, null)
    assert.equal(mappingView({...row, variant_sku:null, variant_title:null, product_id:null}, {linked:false}).variant.sku, null)
    assert.equal(mappingView({...row, variant_id:null}, {linked:false}).variant, null)
    assert.equal(mappingView({...row, cost_amount:null, cost_currency:null}, {linked:true}).cost, null)
  })

  test('a legacy view has no revision and no review fields', () => {
    const { legacyView } = rules()
    const view = legacyView({id:'smap_1', supplier_id:'sup_1', supplier_code:'fictional-north', external_sku:'POUCH-NATURAL', created_at:new Date('2026-11-28T00:00:00.000Z'),
      variant_id:'variant_1', product_id:'prod_1', variant_sku:'MQ-SUPPLIER-POUCH', variant_title:'Pouch'})
    assert.deepEqual(view, {id:'smap_1', status:'legacy', origin:'legacy-import', revision:null, supplierId:'sup_1', supplierCode:'fictional-north',
      externalSku:'POUCH-NATURAL', variant:{id:'variant_1', productId:'prod_1', sku:'MQ-SUPPLIER-POUCH', title:'Pouch'}, linked:null, cost:null,
      createdAt:'2026-11-28T00:00:00.000Z', approvedAt:null, retiredAt:null, retireReason:null})
    assert.equal(legacyView({id:'smap_1', supplier_id:'s', supplier_code:'c', external_sku:'k', created_at:new Date('2026-11-28T00:00:00.000Z'), variant_id:null}).variant, null)
  })
}

// --- Stack stages (scripts/c5-runner.mjs) ------------------------------------------------------------------------------------
// Inside the disposable worker only: the backend is on 127.0.0.1:19000, DATABASE_URL names the `mq_c5` database, and
// /tmp/c5-fixture.json describes the synthetic catalog. Every synthetic cost, SKU and key is appended to /tmp/c5-markers.txt so the
// runner's leak check can prove none reached a log. The owner binding file is rewritten per request, so a test can change it freely.
const stackStages = ['closed', 'gate-off', 'migration', 'api', 'api-concurrency']
if (stackStages.includes(stage)) {
  const { appendFileSync, readFileSync, renameSync, rmSync, writeFileSync } = await import('node:fs')
  const { randomBytes, randomUUID } = await import('node:crypto')
  const { createOperator } = await import('./native-admin-test-helper.mjs')
  const pg = createRequire(new URL('../apps/storefront/package.json', import.meta.url))('pg')
  const base = 'http://127.0.0.1:19000'
  const bindingPath = process.env.MERQLOOM_SUPPLIER_OWNER_FILE
  assert.equal(process.env.C5_WORKER, 'yes', 'the C5 stack stages run only in the disposable worker')
  assert.match(process.env.DATABASE_URL ?? '', /\/mq_c5(\?|$)/, 'the C5 stack stages run only on the mq_c5 database')
  assert.ok(bindingPath && bindingPath.startsWith('/tmp/c5-binding/'), 'use the disposable owner binding')

  const fixture = () => JSON.parse(readFileSync('/tmp/c5-fixture.json', 'utf8'))
  const mark = value => { appendFileSync('/tmp/c5-markers.txt', `${value}\n`); return value }
  const connect = async () => { const db = new pg.Client({connectionString:process.env.DATABASE_URL}); await db.connect(); return db }
  const sql = async (text, values = []) => { const db = await connect(); try { return (await db.query(text, values)).rows } finally { await db.end() } }
  const setBinding = (ownerId, permissions) => {
    const f = fixture(), next = `${bindingPath}.next`
    writeFileSync(next, JSON.stringify({ownerId, storeId:f.store, adminOrigin:'http://127.0.0.1:19100', channelIds:[f.channel],
      sources:[{supplierId:f.suppliers.north.id, locationId:f.suppliers.north.locationId}], permissions}), {mode:0o600})
    renameSync(next, bindingPath)
  }
  const clearBinding = () => rmSync(bindingPath, {force:true})
  const operator = async () => {
    const db = await connect()
    try {
      const email = mark(`c5-api-${randomBytes(6).toString('hex')}@c5.example.test`), password = randomBytes(20).toString('hex')
      const token = await createOperator(db, base, email, password)
      const { rows:[user] } = await db.query('select id from "user" where email=$1 and deleted_at is null', [email])
      return {token, id:user.id}
    } finally { await db.end() }
  }
  const call = async (token, method, path, body, extra = {}) => {
    const answer = await fetch(`${base}/admin/supplier/${path}`, {method, redirect:'manual',
      headers:{...(body !== undefined && {'content-type':'application/json'}), ...(token && {authorization:`Bearer ${token}`}), ...extra},
      ...(body !== undefined && {body:typeof body === 'string' ? body : JSON.stringify(body)})})
    const text = await answer.text()
    let json = null
    try { json = text ? JSON.parse(text) : null } catch { /* an empty or non-JSON body stays null */ }
    return {status:answer.status, json, text, headers:answer.headers}
  }
  const expectError = (answer, status, code) => {
    assert.equal(answer.status, status, answer.text)
    assert.equal(answer.json?.error?.code, code, answer.text)
    assert.equal(answer.headers.get('cache-control'), 'private, no-store')
  }
  const key = () => mark(randomUUID())
  const CSV = 'external_sku,variant_sku,quantity,observed_at\n'
  const minutesAgo = minutes => new Date(Date.now() - minutes * 60000).toISOString()

  if (stage === 'closed') {
    // Gate off, or flag on without the database marker: every C5 route is an empty private 404 before authentication.
    test('every C5 route is an empty private 404 with no gate, with and without a bound operator', {timeout:300000}, async () => {
      const bound = await operator()
      const routes = [['GET', 'mappings'], ['GET', 'mappings?status=draft'], ['GET', 'mappings/smrev_x'], ['POST', 'mappings'],
        ['POST', 'mappings/smap_x/adopt'], ['POST', 'mappings/smrev_x/approve'], ['POST', 'mappings/smrev_x/cost'],
        ['POST', 'mappings/smrev_x/retire'], ['GET', 'exceptions']]
      try {
        for (const permissions of [null, ['read', 'import', 'retry', 'map']]) {
          if (permissions) setBinding(bound.id, permissions); else clearBinding()
          for (const token of [null, bound.token]) for (const [method, path] of routes) {
            const answer = await call(token, method, path, method === 'POST' ? {} : undefined)
            assert.equal(answer.status, 404, `${method} ${path}`)
            assert.equal(answer.text, '', `${method} ${path} must have an empty body`)
            assert.match(answer.headers.get('cache-control') ?? '', /no-store/)
          }
        }
      } finally { clearBinding() }
    })
  }

  if (stage === 'gate-off') {
    // The MQ-202 import is unchanged, byte for byte, whether the C5 gate is absent, half-open or (after the migration) closed again.
    test('the MQ-202 import answers exactly as before and never mentions C5', {timeout:300000}, async () => {
      const f = fixture(), bound = await operator()
      setBinding(bound.id, ['read', 'import'])
      const mappingsBefore = (await sql('select count(*)::int as n from supplier_mapping'))[0].n
      try {
        const send = csv => call(bound.token, 'POST', 'imports', {supplierId:f.suppliers.north.id, idempotencyKey:key(), csv})
        const empty = await send(CSV)
        assert.equal(empty.status, 200, empty.text)
        assert.deepEqual(Object.keys(empty.json).sort(), ['run'])
        assert.deepEqual(Object.keys(empty.json.run).sort(), ['appliedCount', 'completedAt', 'id', 'rowCount', 'startedAt', 'status'])
        assert.deepEqual([empty.json.run.status, empty.json.run.rowCount, empty.json.run.appliedCount], ['succeeded', 0, 0])
        // The single-pair pin: a different external SKU or variant SKU is refused before any mapping or stock write.
        const pinned = await send(`${CSV}C5-EXT-LEGACY,C5-LEGACY,3,${minutesAgo(1)}\n`)
        assert.equal(pinned.status, 422, pinned.text)
        assert.deepEqual(Object.keys(pinned.json), ['run'])
        assert.deepEqual(pinned.json.run.error, {code:'VARIANT_UNAVAILABLE', row:2})
        assert.equal(pinned.json.run.status, 'rejected')
        const header = await send('wrong,header\n')
        assert.equal(header.status, 422)
        assert.deepEqual(header.json.run.error, {code:'INVALID_HEADER', row:1})
        const replayKey = key(), first = await call(bound.token, 'POST', 'imports', {supplierId:f.suppliers.north.id, idempotencyKey:replayKey, csv:CSV})
        const replay = await call(bound.token, 'POST', 'imports', {supplierId:f.suppliers.north.id, idempotencyKey:replayKey, csv:CSV})
        assert.deepEqual(replay.json, first.json)
        assert.equal(first.text.includes('skipped'), false)
        assert.equal((await sql('select count(*)::int as n from supplier_mapping'))[0].n, mappingsBefore, 'the pinned import creates no mapping')
      } finally { clearBinding() }
    })
  }

  if (stage === 'migration') {
    const tables = ['supplier_mapping_review', 'supplier_mapping_request', 'supplier_mapping_audit', 'supplier_import_skipped']
    const expect = process.env.C5_EXPECT
    test(`the review tables are ${expect}`, {timeout:120000}, async () => {
      assert.ok(['absent', 'present'].includes(expect), 'C5_EXPECT must be absent or present')
      const found = (await sql('select table_name from information_schema.tables where table_name = any($1) and table_schema = $2', [tables, 'public'])).map(row => row.table_name).sort()
      assert.deepEqual(found, expect === 'present' ? [...tables].sort() : [])
      // The base supplier tables are untouched either way.
      const columns = (await sql("select column_name from information_schema.columns where table_name='supplier_mapping' order by column_name")).map(row => row.column_name)
      assert.deepEqual(columns, ['created_at', 'deleted_at', 'external_sku', 'id', 'supplier_id', 'updated_at'])
      const index = await sql("select indexdef from pg_indexes where indexname='IDX_supplier_mapping_supplier_sku'")
      assert.equal(index.length, 1)
      assert.doesNotMatch(index[0].indexdef, /WHERE/i, 'MQ-201 soft-delete reservation of (supplier, SKU) stays')
    })
    if (expect === 'present') {
      test('the database enforces the review invariants', {timeout:120000}, async () => {
        const f = fixture(), variant = f.variants['C5-PRICED-B'].id, db = await connect()
        const row = (id, status, variantId, sku, extra = {}) => ({id, supplier_id:f.suppliers.north.id, external_sku:sku, variant_id:variantId, status, origin:'review', ...extra})
        const insert = async values => {
          const names = Object.keys(values)
          await db.query(`insert into supplier_mapping_review (${names.join(',')}) values (${names.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(values))
        }
        const rejected = async (values, code) => {
          await db.query('savepoint s')
          await assert.rejects(insert(values), {code})
          await db.query('rollback to savepoint s')
        }
        try {
          await db.query('begin')
          await insert(row('smrev_t1', 'draft', variant, 'C5-INV-1', {drafted_by:'user_t'}))
          await rejected(row('smrev_t2', 'draft', variant, 'C5-INV-2', {drafted_by:'user_t'}), '23505')       // one active row per variant
          await rejected(row('smrev_t3', 'draft', f.variants['C5-CHEAP'].id, 'C5-INV-1', {drafted_by:'user_t'}), '23505') // one per (supplier, SKU)
          await rejected(row('smrev_t4', 'approved', f.variants['C5-CHEAP'].id, 'C5-INV-4', {drafted_by:'user_t'}), '23514') // approved needs cost, mapping, actor, time
          await rejected(row('smrev_t5', 'retired', f.variants['C5-CHEAP'].id, 'C5-INV-5', {drafted_by:'user_t'}), '23514')  // retired needs time, reason, actor
          await rejected(row('smrev_t6', 'draft', f.variants['C5-CHEAP'].id, 'C5-INV-6', {drafted_by:'user_t', cost_amount:5}), '23514') // cost and currency together
          await rejected(row('smrev_t7', 'draft', f.variants['C5-CHEAP'].id, 'C5-INV-7', {drafted_by:'user_t', cost_amount:-1, cost_currency:'USD'}), '23514')
          await rejected(row('smrev_t8', 'draft', f.variants['C5-CHEAP'].id, 'C5-INV-8', {drafted_by:'user_t', cost_amount:1, cost_currency:'usd'}), '23514')
          await rejected(row('smrev_t9', 'draft', f.variants['C5-CHEAP'].id, 'C5-INV-9', {drafted_by:'user_t', revision:0}), '23514')
          await db.query("update supplier_mapping_review set status='retired', retired_at=now(), retired_by='user_t', retire_reason='replaced' where id='smrev_t1'")
          await insert(row('smrev_t10', 'draft', variant, 'C5-INV-1', {drafted_by:'user_t'})) // a retired row frees both keys
        } finally { await db.query('rollback'); await db.end() }
      })
    }
  }

  if (stage === 'api' || stage === 'api-concurrency') {
    const f = fixture(), north = f.suppliers.north.id
    const ctx = {}
    const prepare = async () => {
      if (ctx.ready) return ctx
      ctx.bound = await operator()
      ctx.unbound = await operator()
      setBinding(ctx.bound.id, ['read', 'import', 'retry', 'map'])
      ctx.ready = true
      return ctx
    }
    const T = async () => (await prepare()).bound.token
    const draft = async (over = {}, token) => call(token ?? await T(), 'POST', 'mappings',
      {supplierId:north, externalSku:'C5-EXT-A', variantId:f.variants['C5-PRICED-A'].id, idempotencyKey:key(), ...over})
    const act = async (id, action, body, token) => call(token ?? await T(), 'POST', `mappings/${id}/${action}`, body)
    const get = async (id, token) => call(token ?? await T(), 'GET', `mappings/${id}`)
    const kindsOf = async ref => (await call(await T(), 'GET', 'exceptions')).json.exceptions.filter(item => item.mappingRef === ref).map(item => item.kind)
    const stock = async (rows, token) => call(token ?? await T(), 'POST', 'imports', {supplierId:north, idempotencyKey:key(),
      csv:CSV + rows.map(([sku, variantSku, quantity, ageMinutes = 0.2]) => `${sku},${variantSku},${quantity},${minutesAgo(ageMinutes)}\n`).join('')})
    const level = async variantSku => (await sql(`select l.stocked_quantity from inventory_level l join product_variant_inventory_item vi on vi.inventory_item_id = l.inventory_item_id
      join product_variant v on v.id = vi.variant_id where v.sku=$1 and l.location_id=$2 and l.deleted_at is null`, [variantSku, f.suppliers.north.locationId]))[0]?.stocked_quantity
    const reviewRows = async () => sql('select id, status, revision, mapping_id from supplier_mapping_review order by created_at')

    test.after(() => { clearBinding() })

    if (stage === 'api') {
      test('authority: only the bound operator with the right capability can read or write, and nothing is written otherwise', {timeout:600000}, async () => {
        const { bound, unbound } = await prepare()
        const before = (await reviewRows()).length
        for (const [method, path, body] of [['GET', 'mappings'], ['GET', 'exceptions'], ['POST', 'mappings', {}]]) {
          const guest = await call(null, method, path, body)
          assert.equal(guest.status, 401, guest.text)
          assert.equal(guest.headers.get('cache-control'), 'private, no-store')
        }
        // A customer principal is not an Admin user.
        const customer = await fetch(`${base}/auth/customer/emailpass/register`, {method:'POST', headers:{'content-type':'application/json'},
          body:JSON.stringify({email:mark(`c5-customer-${randomBytes(5).toString('hex')}@c5.example.test`), password:randomBytes(16).toString('hex')})})
        const customerToken = (await customer.json()).token
        assert.ok([401, 403].includes((await call(customerToken, 'GET', 'mappings')).status))
        assert.ok([401, 403].includes((await call(customerToken, 'POST', 'mappings', {})).status))
        // An authenticated Admin that is not the bound owner is refused.
        expectError(await call(unbound.token, 'GET', 'mappings'), 403, 'SUPPLIER_FORBIDDEN')
        expectError(await call(unbound.token, 'POST', 'mappings', {}), 403, 'SUPPLIER_FORBIDDEN')
        // Read-only: reads work and say so; every write is refused.
        setBinding(bound.id, ['read'])
        const list = await call(bound.token, 'GET', 'mappings')
        assert.equal(list.status, 200, list.text)
        assert.equal(list.json.canMap, false)
        expectError(await draft({}, bound.token), 403, 'SUPPLIER_FORBIDDEN')
        expectError(await act('smrev_x', 'approve', {revision:1}, bound.token), 403, 'SUPPLIER_FORBIDDEN')
        // A binding without `read` cannot map either.
        setBinding(bound.id, ['map'])
        expectError(await call(bound.token, 'GET', 'mappings'), 403, 'SUPPLIER_FORBIDDEN')
        // A cookie-carrying write must come from the configured Admin origin.
        setBinding(bound.id, ['read', 'import', 'retry', 'map'])
        const crossOrigin = await call(bound.token, 'POST', 'mappings', {}, {cookie:'connect.sid=x', origin:'http://evil.example.test'})
        assert.ok([401, 403].includes(crossOrigin.status), crossOrigin.text)
        assert.equal((await reviewRows()).length, before, 'refused requests write nothing')
        assert.equal((await call(bound.token, 'GET', 'mappings')).json.canMap, true)
      })

      test('a legacy row is listed as legacy, and adoption makes it a draft that old links still resolve', {timeout:300000}, async () => {
        const listed = await call(await T(), 'GET', 'mappings?status=legacy')
        assert.equal(listed.status, 200, listed.text)
        assert.deepEqual(listed.json.mappings.map(item => item.externalSku), ['C5-EXT-LEGACY'])
        const legacy = listed.json.mappings[0]
        assert.deepEqual([legacy.id, legacy.status, legacy.origin, legacy.revision, legacy.linked, legacy.cost], [f.legacy.mappingId, 'legacy', 'legacy-import', null, null, null])
        assert.equal(legacy.variant.sku, 'C5-LEGACY')
        assert.deepEqual(await kindsOf(f.legacy.mappingId), ['LEGACY_UNREVIEWED'])
        expectError(await act(f.legacy.mappingId, 'approve', {revision:1}), 409, 'INVALID_STATE')
        const adoptKey = key(), adopted = await act(f.legacy.mappingId, 'adopt', {idempotencyKey:adoptKey})
        assert.equal(adopted.status, 200, adopted.text)
        const view = adopted.json.mapping
        assert.match(view.id, /^smrev_/)
        assert.deepEqual([view.status, view.origin, view.revision, view.linked, view.externalSku], ['draft', 'legacy-import', 1, null, 'C5-EXT-LEGACY'])
        assert.deepEqual((await act(f.legacy.mappingId, 'adopt', {idempotencyKey:adoptKey})).json, adopted.json, 'a replay returns the original result')
        assert.equal((await reviewRows()).filter(row => row.mapping_id === f.legacy.mappingId).length, 1)
        const old = await get(f.legacy.mappingId)
        assert.deepEqual([old.status, old.json.mapping.id, old.json.canMap], [200, view.id, true])
        assert.deepEqual((await kindsOf(view.id)).sort(), ['COST_MISSING', 'DRAFT_WAITING'])
        expectError(await act(f.legacy.mappingId, 'adopt', {idempotencyKey:key()}), 409, 'INVALID_STATE')
        expectError(await act('smap_does_not_exist', 'adopt', {idempotencyKey:key()}), 404, 'SUPPLIER_MAPPING_NOT_FOUND')
        ctx.legacyReview = view
      })

      test('a draft is created, costed and approved only through exact revisions, and approval creates the base row and link', {timeout:300000}, async () => {
        const created = await draft()
        assert.equal(created.status, 200, created.text)
        const view = created.json.mapping, id = view.id
        assert.deepEqual([view.status, view.origin, view.revision, view.cost, view.linked, view.supplierCode], ['draft', 'review', 1, null, null, 'fictional-north'])
        assert.equal(view.variant.sku, 'C5-PRICED-A')
        assert.equal((await sql('select count(*)::int as n from supplier_mapping where external_sku=$1', ['C5-EXT-A']))[0].n, 0, 'a draft creates no base row')
        const approveFirst = await act(id, 'approve', {revision:1})
        expectError(approveFirst, 409, 'COST_REQUIRED')
        assert.equal(approveFirst.json.mapping.id, id, 'a conflict carries the current mapping')
        expectError(await act(id, 'cost', {revision:1, cost:{amount:5, currency:'EUR'}}), 400, 'UNSUPPORTED_CURRENCY')
        expectError(await act(id, 'cost', {revision:1, cost:{amount:1.5, currency:'USD'}}), 400, 'INVALID_REQUEST')
        const costed = await act(id, 'cost', {revision:1, cost:{amount:mark(1234501), currency:'USD'}})
        assert.equal(costed.status, 200, costed.text)
        assert.deepEqual([costed.json.mapping.revision, costed.json.mapping.cost], [2, {amount:1234501, currency:'USD'}])
        const same = await act(id, 'cost', {revision:2, cost:{amount:1234501, currency:'USD'}})
        assert.equal(same.json.mapping.revision, 2, 'repeating the stored cost changes nothing')
        const stale = await act(id, 'approve', {revision:1})
        expectError(stale, 409, 'REVISION_CONFLICT')
        assert.equal(stale.json.mapping.revision, 2)
        const approved = await act(id, 'approve', {revision:2})
        assert.equal(approved.status, 200, approved.text)
        assert.deepEqual([approved.json.mapping.status, approved.json.mapping.revision, approved.json.mapping.linked], ['approved', 3, true])
        const base = await sql('select m.id, m.supplier_id from supplier_mapping m where m.external_sku=$1 and m.deleted_at is null', ['C5-EXT-A'])
        assert.equal(base.length, 1)
        const links = await sql('select product_variant_id from product_product_variant_supplier_supplier_mapping where supplier_mapping_id=$1 and deleted_at is null', [base[0].id])
        assert.deepEqual(links.map(link => link.product_variant_id), [f.variants['C5-PRICED-A'].id])
        assert.equal((await sql('select mapping_id from supplier_mapping_review where id=$1', [id]))[0].mapping_id, base[0].id)
        expectError(await act(id, 'approve', {revision:3}), 409, 'INVALID_STATE')
        expectError(await act(id, 'approve', {revision:2}), 409, 'REVISION_CONFLICT')
        const audit = await sql('select action, from_revision, to_revision, actor_id from supplier_mapping_audit where review_id=$1 order by created_at', [id])
        assert.deepEqual(audit.map(item => [item.action, item.from_revision, item.to_revision]), [['draft', null, 1], ['cost', 1, 2], ['approve', 2, 3]])
        assert.ok(audit.every(item => item.actor_id === ctx.bound.id), 'the actor is the authenticated user, never the body')
        ctx.a = approved.json.mapping
      })

      test('collisions answer fixed codes, and idempotent replays return the original', {timeout:300000}, async () => {
        const sameKey = key(), body = {externalSku:'C5-EXT-B', variantId:f.variants['C5-PRICED-B'].id, idempotencyKey:sameKey}
        const first = await draft(body)
        assert.equal(first.status, 200, first.text)
        assert.deepEqual((await draft(body)).json, first.json, 'a replay returns the original result')
        expectError(await draft({...body, externalSku:'C5-EXT-B2'}), 409, 'IDEMPOTENCY_CONFLICT')
        expectError(await draft({externalSku:'C5-EXT-B3', variantId:f.variants['C5-PRICED-B'].id}), 409, 'VARIANT_ALREADY_MAPPED')
        expectError(await draft({externalSku:'C5-EXT-B', variantId:f.variants['C5-CHEAP'].id}), 409, 'SUPPLIER_SKU_RESERVED')
        expectError(await draft({externalSku:'C5-EXT-A', variantId:f.variants['C5-CHEAP'].id}), 409, 'SUPPLIER_SKU_RESERVED') // held by the approved base row
        expectError(await draft({externalSku:'C5-EXT-D', variantId:f.variants['C5-DRAFT'].id}), 409, 'VARIANT_UNAVAILABLE')
        expectError(await draft({externalSku:'C5-EXT-D', variantId:'variant_does_not_exist'}), 409, 'VARIANT_UNAVAILABLE')
        expectError(await draft({supplierId:f.suppliers.south.id}), 404, 'SUPPLIER_MAPPING_NOT_FOUND')
        expectError(await draft({supplierId:'sup_does_not_exist'}), 404, 'SUPPLIER_MAPPING_NOT_FOUND')
        expectError(await call(await T(), 'POST', 'mappings', '{bad json'), 400, 'INVALID_REQUEST')
        expectError(await draft({externalSku:'bad sku'}), 400, 'INVALID_REQUEST')
        expectError(await get('smrev_does_not_exist'), 404, 'SUPPLIER_MAPPING_NOT_FOUND')
        expectError(await get('not an id'), 404, 'SUPPLIER_MAPPING_NOT_FOUND')
        // Another supplier's row is invisible: the collision is still refused, but its mapping is never returned.
        await sql(`insert into supplier_mapping_review (id, supplier_id, external_sku, variant_id, status, origin, drafted_by)
          values ('smrev_south_probe', $1, 'C5-SOUTH-EXT', $2, 'draft', 'review', 'user_probe')`, [f.suppliers.south.id, f.variants['C5-SOUTH'].id])
        const foreign = await draft({externalSku:'C5-EXT-S', variantId:f.variants['C5-SOUTH'].id})
        expectError(foreign, 409, 'VARIANT_ALREADY_MAPPED')
        assert.equal('mapping' in foreign.json, false, 'a collision outside the grant carries no mapping')
        expectError(await get('smrev_south_probe'), 404, 'SUPPLIER_MAPPING_NOT_FOUND')
        assert.equal((await call(await T(), 'GET', 'mappings')).json.mappings.some(item => item.id === 'smrev_south_probe'), false)
        await sql("delete from supplier_mapping_review where id='smrev_south_probe'")
        ctx.b = first.json.mapping
      })

      test('listing is newest first in pages of 50 and filters by status and supplier', {timeout:300000}, async () => {
        const all = await call(await T(), 'GET', 'mappings')
        assert.equal(all.status, 200, all.text)
        assert.deepEqual(Object.keys(all.json).sort(), ['canMap', 'mappings', 'nextOffset'])
        assert.equal(all.json.nextOffset, null)
        const stamps = all.json.mappings.map(item => item.createdAt)
        assert.deepEqual([...stamps].sort().reverse(), stamps)
        assert.deepEqual((await call(await T(), 'GET', 'mappings?status=approved')).json.mappings.map(item => item.id), [ctx.a.id])
        assert.deepEqual((await call(await T(), 'GET', `mappings?supplier=${f.suppliers.south.id}`)).json.mappings, [], 'another supplier has no rows in scope')
        for (const bad of ['status=open', 'offset=-1', 'offset=abc', 'extra=1', 'supplier=a%20b']) expectError(await call(await T(), 'GET', `mappings?${bad}`), 400, 'INVALID_REQUEST')
        // 60 synthetic drafts exercise the page size; they are removed again.
        const variants = Object.values(f.variants).map(variant => variant.id)
        await sql(`insert into supplier_mapping_review (id, supplier_id, external_sku, variant_id, status, origin, drafted_by, created_at)
          select 'smrev_page_' || n, $1, 'C5-PAGE-' || n, 'variant_page_' || n, 'draft', 'review', 'user_page', now() - (n || ' seconds')::interval from generate_series(1, 60) n`, [north])
        try {
          const first = await call(await T(), 'GET', 'mappings')
          assert.equal(first.json.mappings.length, 50)
          assert.equal(first.json.nextOffset, 50)
          const second = await call(await T(), 'GET', 'mappings?offset=50')
          assert.equal(second.json.mappings.length, all.json.mappings.length + 60 - 50)
          assert.equal(second.json.nextOffset, null)
          assert.equal(new Set([...first.json.mappings, ...second.json.mappings].map(item => item.id)).size, all.json.mappings.length + 60)
          void variants
        } finally { await sql("delete from supplier_mapping_review where id like 'smrev_page_%'") }
      })

      test('exceptions are recomputed from real state, oldest first, and clear when the cause is fixed', {timeout:300000}, async () => {
        const first = await call(await T(), 'GET', 'exceptions')
        assert.equal(first.status, 200, first.text)
        assert.match(first.json.asOf, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/)
        assert.ok(first.json.exceptions.every(item => item.ageSeconds >= 0 && item.owner === 'operator' && typeof item.blocking === 'boolean'))
        const ages = first.json.exceptions.map(item => item.ageFrom)
        assert.deepEqual([...ages].sort(), ages, 'oldest first')
        assert.deepEqual(first.json.exceptions.find(item => item.mappingRef === ctx.a.id && item.kind === 'STOCK_UNKNOWN').reference,
          {supplierCode:'fictional-north', externalSku:'C5-EXT-A', variantSku:'C5-PRICED-A'})
        // 25.00 USD against a 12345.01 cost is at or below cost (advisory); a PHP cost is never compared.
        assert.deepEqual((await kindsOf(ctx.a.id)).sort(), ['PRICE_AT_OR_BELOW_COST', 'STOCK_UNKNOWN'])
        assert.equal(first.json.exceptions.find(item => item.kind === 'PRICE_AT_OR_BELOW_COST').blocking, false)
        const phpCost = await act(ctx.a.id, 'cost', {revision:3, cost:{amount:2500, currency:'PHP'}})
        assert.equal(phpCost.json.mapping.revision, 4)
        assert.deepEqual((await kindsOf(ctx.a.id)).sort(), ['COST_CURRENCY_DIFFERS', 'STOCK_UNKNOWN'])
        const usdCost = await act(ctx.a.id, 'cost', {revision:4, cost:{amount:2000, currency:'USD'}}) // below the 25.00 price
        assert.deepEqual(await kindsOf(ctx.a.id), ['STOCK_UNKNOWN'])
        assert.equal(usdCost.json.mapping.revision, 5)
        // A fresh import of the approved mapping clears the stock kind; the price kind comes back when the cost reaches the price.
        const imported = await stock([['C5-EXT-A', 'C5-PRICED-A', 7]])
        assert.equal(imported.status, 200, imported.text)
        assert.equal(Number(await level('C5-PRICED-A')), 7)
        assert.deepEqual(await kindsOf(ctx.a.id), [])
        await act(ctx.a.id, 'cost', {revision:5, cost:{amount:2500, currency:'USD'}})
        assert.deepEqual(await kindsOf(ctx.a.id), ['PRICE_AT_OR_BELOW_COST'])
        await act(ctx.a.id, 'cost', {revision:6, cost:{amount:2000, currency:'USD'}})
        assert.deepEqual(await kindsOf(ctx.a.id), [])
        // Zero stock from real stack state. Observations only move forward, so the age boundaries use first observations below.
        assert.equal((await stock([['C5-EXT-A', 'C5-PRICED-A', 0]])).status, 200)
        assert.deepEqual(await kindsOf(ctx.a.id), ['OUT_OF_STOCK'])
        assert.deepEqual((await kindsOf(ctx.b.id)).sort(), ['COST_MISSING', 'DRAFT_WAITING'])
      })

      test('a variant without a USD price is its own exception', {timeout:300000}, async () => {
        const made = await draft({externalSku:'C5-EXT-N', variantId:f.variants['C5-NO-USD'].id, cost:{amount:mark(7777701), currency:'USD'}})
        assert.equal(made.status, 200, made.text)
        const approved = await act(made.json.mapping.id, 'approve', {revision:1})
        assert.equal(approved.status, 200, approved.text)
        assert.deepEqual((await kindsOf(made.json.mapping.id)).sort(), ['PRICE_MISSING_USD', 'STOCK_UNKNOWN'])
        assert.equal((await stock([['C5-EXT-N', 'C5-NO-USD', 4, 30]])).status, 200)
        assert.deepEqual((await kindsOf(made.json.mapping.id)).sort(), ['PRICE_MISSING_USD', 'STOCK_STALE'], 'thirty minutes is stale')
        const cheap = await draft({externalSku:'C5-EXT-C', variantId:f.variants['C5-CHEAP'].id, cost:{amount:500, currency:'USD'}})
        assert.equal((await act(cheap.json.mapping.id, 'approve', {revision:1})).status, 200)
        assert.deepEqual((await kindsOf(cheap.json.mapping.id)).sort(), ['PRICE_AT_OR_BELOW_COST', 'STOCK_UNKNOWN'], 'USD 5.00 equals a 500 cost')
        assert.equal((await stock([['C5-EXT-C', 'C5-CHEAP', 4, 14]])).status, 200)
        assert.deepEqual(await kindsOf(cheap.json.mapping.id), ['PRICE_AT_OR_BELOW_COST'], 'just under fifteen minutes is fresh')
        ctx.n = made.json.mapping
        ctx.c = cheap.json.mapping
      })

      test('the queue and the selling decision agree on the fifteen-minute boundary with sub-millisecond observations (F1)', {timeout:600000}, async () => {
        // The stored observation is a text column holding the exact UTC string; both sides must read it unchanged. The sweep puts
        // observations from the boundary outward by sub-millisecond steps, so some land within a millisecond of it whatever the latency.
        const { decideFreshness } = require('./src/modules/supplier/freshness.ts')
        const token = await T()
        const seen = new Set()
        const [{ mapping_id:baseId }] = await sql('select mapping_id from supplier_mapping_review where id=$1', [ctx.c.id])
        for (let micros = 0; micros <= 150000; micros += 1700 + (micros % 7)) {
          await sql(`update supplier_observation set observed_at = to_char((now() - interval '15 minutes' + $1 * interval '1 microsecond') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
            where mapping_id = $2`, [micros, baseId])
          const read = await call(token, 'GET', 'exceptions')
          assert.equal(read.status, 200, read.text)
          const [row] = await sql('select o.observed_at, o.quantity from supplier_observation o where o.mapping_id=$1 limit 1', [baseId])
          assert.match(row.observed_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/, 'microsecond fraction kept in storage')
          const decision = decideFreshness({mappingLinked:true, latestRefresh:'succeeded', now:new Date(read.json.asOf),
            observation:{quantity:Number(row.quantity), observedAt:row.observed_at}})
          const queued = read.json.exceptions.filter(item => item.mappingRef === ctx.c.id).map(item => item.kind)
          const queueStale = queued.includes('STOCK_STALE')
          assert.equal(queueStale, decision.reason === 'STALE', `micros=${micros} asOf=${read.json.asOf} observed=${row.observed_at} queue=${queued} decision=${decision.reason}`)
          seen.add(queueStale)
        }
        assert.deepEqual([...seen].sort(), [false, true], 'the sweep crossed the boundary, so both sides were exercised')
        // Leave a fresh observation for later cases.
        await sql(`update supplier_observation set observed_at = to_char((now() - interval '1 minute') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') where mapping_id = $1`, [baseId])
      })

      test('under the gate the import writes stock only for approved mappings and reports the rest', {timeout:300000}, async () => {
        const before = {mappings:(await sql('select count(*)::int as n from supplier_mapping'))[0].n, level:await level('C5-PRICED-B')}
        const mixed = await call(await T(), 'POST', 'imports', {supplierId:north, idempotencyKey:key(), csv:CSV +
          `C5-EXT-A,C5-PRICED-A,9,${minutesAgo(0.2)}\n` +      // approved: written (the pin is lifted)
          `C5-EXT-NOPE,C5-DRAFT,5,${minutesAgo(0.2)}\n` +     // no review and no base row (variant SKUs must be distinct in a file)
          `C5-EXT-B,C5-PRICED-B,5,${minutesAgo(0.2)}\n` +      // a draft
          `C5-EXT-LEGACY,C5-LEGACY,5,${minutesAgo(0.2)}\n`})   // a legacy-adopted draft
        assert.equal(mixed.status, 200, mixed.text)
        assert.deepEqual(mixed.json.skipped, [{row:3, code:'UNMAPPED'}, {row:4, code:'NOT_APPROVED'}, {row:5, code:'NOT_APPROVED'}])
        assert.deepEqual([mixed.json.run.rowCount, mixed.json.run.appliedCount, mixed.json.run.status], [4, 1, 'succeeded'])
        assert.equal(Number(await level('C5-PRICED-A')), 9)
        assert.equal(await level('C5-PRICED-B'), before.level, 'a skipped row never writes stock')
        assert.equal((await sql('select count(*)::int as n from supplier_mapping'))[0].n, before.mappings, 'a skipped row never creates a mapping')
        assert.equal((await sql("select count(*)::int as n from supplier_mapping where external_sku='C5-EXT-NOPE'"))[0].n, 0)
        // The skipped list is stored with the run, so an idempotent replay returns it again.
        const replayKey = key(), body = {supplierId:north, idempotencyKey:replayKey, csv:CSV + `C5-EXT-NOPE,C5-PRICED-B,5,${minutesAgo(0.2)}\n`}
        const run = await call(await T(), 'POST', 'imports', body)
        assert.deepEqual(run.json.skipped, [{row:2, code:'UNMAPPED'}])
        assert.deepEqual((await call(await T(), 'POST', 'imports', body)).json, run.json)
        // A row that only skips succeeds with nothing applied; a malformed file still fails exactly as before.
        assert.deepEqual([run.status, run.json.run.appliedCount, run.json.run.rowCount], [200, 0, 1])
        const malformed = await call(await T(), 'POST', 'imports', {supplierId:north, idempotencyKey:key(), csv:'wrong,header\n'})
        assert.deepEqual([malformed.status, malformed.json.run.error.code, malformed.json.skipped], [422, 'INVALID_HEADER', []])
        // The variant SKU of an approved row must be the approved variant.
        const wrong = await call(await T(), 'POST', 'imports', {supplierId:north, idempotencyKey:key(), csv:CSV + `C5-EXT-A,C5-PRICED-B,5,${minutesAgo(0.2)}\n`})
        assert.equal(wrong.status, 422, wrong.text)
        assert.equal(wrong.json.run.error.code, 'MAPPING_CONFLICT')
        assert.equal(Number(await level('C5-PRICED-A')), 9, 'a refused row writes nothing')
      })

      test('retire dismisses the link, keeps the SKU reserved, frees the variant, and a retired mapping stops receiving stock', {timeout:300000}, async () => {
        expectError(await act(ctx.a.id, 'retire', {revision:1, reason:'replaced'}), 409, 'REVISION_CONFLICT')
        expectError(await act(ctx.a.id, 'retire', {revision:6, reason:'other'}), 400, 'INVALID_REQUEST')
        const current = (await get(ctx.a.id)).json.mapping
        const retired = await act(ctx.a.id, 'retire', {revision:current.revision, reason:'wrong-sku'})
        assert.equal(retired.status, 200, retired.text)
        assert.deepEqual([retired.json.mapping.status, retired.json.mapping.linked, retired.json.mapping.retireReason], ['retired', null, 'wrong-sku'])
        const base = await sql("select id from supplier_mapping where external_sku='C5-EXT-A' and deleted_at is null")
        assert.equal(base.length, 1, 'the base row stays so the SKU stays reserved')
        assert.equal((await sql('select count(*)::int as n from product_product_variant_supplier_supplier_mapping where supplier_mapping_id=$1 and deleted_at is null', [base[0].id]))[0].n, 0)
        assert.deepEqual(await kindsOf(ctx.a.id), [], 'a retired mapping has no exceptions')
        expectError(await act(ctx.a.id, 'retire', {revision:retired.json.mapping.revision, reason:'replaced'}), 409, 'INVALID_STATE')
        expectError(await act(ctx.a.id, 'cost', {revision:retired.json.mapping.revision, cost:{amount:1, currency:'USD'}}), 409, 'INVALID_STATE')
        expectError(await draft({externalSku:'C5-EXT-A', variantId:f.variants['C5-PRICED-A'].id}), 409, 'SUPPLIER_SKU_RESERVED')
        const skipped = await stock([['C5-EXT-A', 'C5-PRICED-A', 3]])
        assert.deepEqual(skipped.json.skipped, [{row:2, code:'NOT_APPROVED'}])
        assert.equal(Number(await level('C5-PRICED-A')), 9, 'a retired mapping no longer receives stock')
        // The variant is free for a replacement under a new supplier SKU, which approves and becomes eligible on its own.
        const replacement = await draft({externalSku:'C5-EXT-A2', variantId:f.variants['C5-PRICED-A'].id, cost:{amount:1800, currency:'USD'}})
        assert.equal(replacement.status, 200, replacement.text)
        const approved = await act(replacement.json.mapping.id, 'approve', {revision:1})
        assert.equal(approved.status, 200, approved.text)
        assert.equal(approved.json.mapping.linked, true)
        assert.deepEqual((await stock([['C5-EXT-A2', 'C5-PRICED-A', 6]])).json.skipped, [])
        assert.deepEqual(await kindsOf(replacement.json.mapping.id), [])
        // A wrong draft never reached the base table, so retiring it frees its SKU.
        expectError(await draft({externalSku:'C5-EXT-W', variantId:f.variants['C5-DRAFT'].id}), 409, 'VARIANT_UNAVAILABLE')
        expectError(await act(ctx.b.id, 'retire', {revision:2, reason:'wrong-sku'}), 409, 'REVISION_CONFLICT')
        assert.equal((await act(ctx.b.id, 'retire', {revision:1, reason:'wrong-sku'})).status, 200)
        assert.equal((await draft({externalSku:'C5-EXT-B', variantId:f.variants['C5-PRICED-B'].id, cost:{amount:3000, currency:'USD'}})).status, 200, 'a retired draft frees its SKU')
      })

      test('approval recovers from a failure after the base row was created, and refuses a row it cannot prove is its own', {timeout:300000}, async () => {
        const variant = f.variants['C5-CHEAP'].id, other = f.variants['C5-PRICED-B'].id
        // The base row and link a failed approval would have left behind: no review row references it.
        const orphan = async (sku, variantId) => {
          const id = `smap_orphan_${randomBytes(4).toString('hex')}`
          await sql('insert into supplier_mapping (id, supplier_id, external_sku, created_at, updated_at) values ($1, $2, $3, now(), now())', [id, north, sku])
          await sql(`insert into product_product_variant_supplier_supplier_mapping (id, product_variant_id, supplier_mapping_id, created_at, updated_at)
            values ($1, $2, $3, now(), now())`, [`${id}_l`, variantId, id])
          return id
        }
        // C5-CHEAP already has an approved mapping from the previous tests; retire it to free the variant.
        const cheap = (await get(ctx.c.id)).json.mapping
        assert.equal((await act(ctx.c.id, 'retire', {revision:cheap.revision, reason:'replaced'})).status, 200)
        const claimable = await orphan('C5-EXT-R1', variant)
        const d1 = await draft({externalSku:'C5-EXT-R1', variantId:variant, cost:{amount:300, currency:'USD'}})
        // The variant already carries the orphan's native link, so a plain draft is refused (the variant check comes first).
        expectError(d1, 409, 'VARIANT_ALREADY_MAPPED')
        await sql('delete from product_product_variant_supplier_supplier_mapping where supplier_mapping_id=$1', [claimable])
        await sql('delete from supplier_mapping where id=$1', [claimable])
        const d2 = await draft({externalSku:'C5-EXT-R1', variantId:variant, cost:{amount:300, currency:'USD'}})
        assert.equal(d2.status, 200, d2.text)
        const strayId = await orphan('C5-EXT-R1', variant)  // the post-failure state: workflow done, review still a draft
        const recovered = await act(d2.json.mapping.id, 'approve', {revision:1})
        assert.equal(recovered.status, 200, `the retry claims the unclaimed base row: ${recovered.text}`)
        assert.equal((await sql('select mapping_id from supplier_mapping_review where id=$1', [d2.json.mapping.id]))[0].mapping_id, strayId)
        assert.equal((await sql("select count(*)::int as n from supplier_mapping where external_sku='C5-EXT-R1' and deleted_at is null"))[0].n, 1, 'claimed once, never duplicated')
        assert.equal(recovered.json.mapping.linked, true)
        // A base row linked to a different variant, or already referenced by a review, is not claimable.
        const retiredNoUsd = (await get(ctx.n.id)).json.mapping
        assert.equal((await act(ctx.n.id, 'retire', {revision:retiredNoUsd.revision, reason:'replaced'})).status, 200)
        const d3 = await draft({externalSku:'C5-EXT-R2', variantId:f.variants['C5-NO-USD'].id, cost:{amount:300, currency:'USD'}})
        assert.equal(d3.status, 200, d3.text)
        const strayR2 = await orphan('C5-EXT-R2', other)  // linked to a different variant: it cannot be this review's row
        expectError(await act(d3.json.mapping.id, 'approve', {revision:1}), 409, 'SUPPLIER_SKU_RESERVED')
        assert.equal((await get(d3.json.mapping.id)).json.mapping.status, 'draft', 'a refused approval changes nothing')
        // Remove the R2 orphan so later stages find every variant free of unreviewed native links.
        await sql('delete from product_product_variant_supplier_supplier_mapping where supplier_mapping_id=$1', [strayR2])
        await sql('delete from supplier_mapping where id=$1', [strayR2])
        // A link that was dismissed after approval is reported, and a retry of the retirement completes it.
        const baseId = (await sql('select mapping_id from supplier_mapping_review where id=$1', [d2.json.mapping.id]))[0].mapping_id
        await sql('update product_product_variant_supplier_supplier_mapping set deleted_at=now() where supplier_mapping_id=$1', [baseId])
        const unfinished = (await get(d2.json.mapping.id)).json.mapping
        assert.deepEqual([unfinished.status, unfinished.linked], ['approved', false])
        assert.ok((await kindsOf(d2.json.mapping.id)).includes('MAPPING_UNAVAILABLE'))
        const finished = await act(d2.json.mapping.id, 'retire', {revision:unfinished.revision, reason:'replaced'})
        assert.equal(finished.status, 200, finished.text)
        assert.equal(finished.json.mapping.status, 'retired')
      })

      test('errors and logs carry no cost, SKU, key, SQL or binding content', {timeout:300000}, async () => {
        const probes = [await draft({externalSku:'bad sku'}), await draft({externalSku:'C5-EXT-A', variantId:'variant_does_not_exist'}),
          await call(await T(), 'POST', 'mappings', '{"supplierId":'), await get('smrev_nope'), await act('smrev_nope', 'cost', {revision:1, cost:{amount:7777702, currency:'USD'}})]
        mark('7777702')
        for (const answer of probes) {
          assert.doesNotMatch(answer.text, /select |insert |update |pg_|stack|at \/|node_modules|owner\.json|adminOrigin|7777702/i, answer.text)
          assert.equal(answer.headers.get('cache-control'), 'private, no-store')
        }
      })
    }

    if (stage === 'api-concurrency') {
      test('concurrent drafts, approvals and replays resolve to exactly one winner', {timeout:600000}, async () => {
        const fresh = id => (async () => (await call(await T(), 'GET', `mappings/${id}`)).json.mapping)()
        void fresh
        const both = (...calls) => Promise.all(calls)
        // Start clean: retire whatever the producer suite left active, so every variant is free again.
        for (const status of ['draft', 'approved']) {
          for (const item of (await call(await T(), 'GET', `mappings?status=${status}`)).json.mappings) {
            assert.equal((await act(item.id, 'retire', {revision:item.revision, reason:'replaced'})).status, 200)
          }
        }
        // Precondition: no variant the race uses carries an active native link, so a leftover fails here and not inside a race.
        for (const sku of ['C5-PRICED-A', 'C5-PRICED-B', 'C5-CHEAP', 'C5-NO-USD']) {
          const linked = await sql('select count(*)::int as n from product_product_variant_supplier_supplier_mapping where product_variant_id=$1 and deleted_at is null', [f.variants[sku].id])
          assert.equal(linked[0].n, 0, `${sku} must have no active native link before the race`)
        }
        // Two drafts for the same variant (different SKUs): exactly one row.
        const variant = f.variants['C5-PRICED-B'].id
        const sameVariant = await both(draft({externalSku:'C5-CON-V1', variantId:variant}), draft({externalSku:'C5-CON-V2', variantId:variant}))
        assert.deepEqual(sameVariant.map(answer => answer.status).sort(), [200, 409], sameVariant.map(answer => answer.text).join(' '))
        assert.equal(sameVariant.find(answer => answer.status === 409).json.error.code, 'VARIANT_ALREADY_MAPPED')
        assert.equal((await sql("select count(*)::int as n from supplier_mapping_review where variant_id=$1 and status in ('draft','approved')", [variant]))[0].n, 1)
        // Two drafts for the same SKU (different variants): exactly one row.
        const sku = await both(draft({externalSku:'C5-CON-S', variantId:f.variants['C5-CHEAP'].id}), draft({externalSku:'C5-CON-S', variantId:f.variants['C5-NO-USD'].id}))
        assert.deepEqual(sku.map(answer => answer.status).sort(), [200, 409], sku.map(answer => answer.text).join(' '))
        assert.equal(sku.find(answer => answer.status === 409).json.error.code, 'SUPPLIER_SKU_RESERVED')
        // The same key and body, twice at once: one row, the same result.
        const repeated = {externalSku:'C5-CON-K', variantId:f.variants['C5-PRICED-A'].id, idempotencyKey:key()}
        const keyed = await both(draft(repeated), draft(repeated))
        assert.deepEqual(keyed.map(answer => answer.status), [200, 200], keyed.map(answer => answer.text).join(' '))
        assert.equal(keyed[0].json.mapping.id, keyed[1].json.mapping.id)
        // Two approvals with the same revision: one approval, one conflict, and exactly one base row.
        const winner = sameVariant.find(answer => answer.status === 200).json.mapping
        await act(winner.id, 'cost', {revision:1, cost:{amount:1000, currency:'USD'}})
        const approvals = await both(act(winner.id, 'approve', {revision:2}), act(winner.id, 'approve', {revision:2}))
        assert.deepEqual(approvals.map(answer => answer.status).sort(), [200, 409], approvals.map(answer => answer.text).join(' '))
        assert.equal(approvals.find(answer => answer.status === 409).json.error.code, 'REVISION_CONFLICT')
        assert.equal((await sql('select count(*)::int as n from supplier_mapping where external_sku=$1 and deleted_at is null', [winner.externalSku]))[0].n, 1)
        // An approval racing a retirement of the same revision: one of them wins, the other conflicts, and the data stays consistent.
        const current = (await call(await T(), 'GET', `mappings/${winner.id}`)).json.mapping
        const race = await both(act(winner.id, 'retire', {revision:current.revision, reason:'replaced'}), act(winner.id, 'cost', {revision:current.revision, cost:{amount:1100, currency:'USD'}}))
        assert.equal(race.filter(answer => answer.status === 200).length, 1, race.map(answer => answer.text).join(' '))
        const final = (await call(await T(), 'GET', `mappings/${winner.id}`)).json.mapping
        const links = await sql('select count(*)::int as n from product_product_variant_supplier_supplier_mapping l join supplier_mapping m on m.id=l.supplier_mapping_id where m.external_sku=$1 and l.deleted_at is null', [winner.externalSku])
        assert.equal(links[0].n, final.status === 'retired' ? 0 : 1)
      })
    }
  }
}
