// C2-PUB-S · publication producer tests (docs/handoffs/C2-PUBLICATION.md, C2-PUBLICATION.json).
// Runs only inside the worker that scripts/c2-integration-runner.mjs starts on a disposable internal network.
//   (no stage)          pure checks of the shared examples and, when built, the shipped module
//   C2_PUB_STAGE=absent the database has no publication table and no migration record
//   C2_PUB_STAGE=closed every publication route is an empty 404 before authentication
//                       (C2_PUB_ROWS=<n> also asserts that n stored snapshots are preserved)
//   C2_PUB_STAGE=refuse the built configuration refuses the publication proof without its companions or elsewhere
//   C2_PUB_STAGE=api    the producer suite against the real backend with all three proofs and markers
//   C2_PUB_STAGE=fence  on a fresh install: revoke before a first publication, repeat revoke with the proof off,
//                       and a synthetic reopen of the same generation
// Every policy approval in these stages is the synthetic proof-only fixture: "Synthetic policy approval for testing only."
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const execFileAsync = promisify(execFile)
const contract = JSON.parse(readFileSync(new URL('../docs/handoffs/C2-PUBLICATION.json', import.meta.url), 'utf8'))
const origin = 'http://127.0.0.1:19000'
const paths = { overview:'/merchant/applicant/publication', detail:n => '/merchant/applicant/publication/' + n,
  public:'/store/shop-presentation', presentation:'/merchant/applicant/presentation', activation:'/merchant/applicant/activation' }
const applicantLogin = '/auth/merchant_applicant/merchant-emailpass'
const built = new URL('../apps/backend/.medusa/server/src/modules/merchant-publication/publication.js', import.meta.url)
const stage = process.env.C2_PUB_STAGE ?? ''
const requireStorefront = createRequire(new URL('../apps/storefront/package.json', import.meta.url))
const synthetic = 'Synthetic policy approval for testing only.'
const fields = ['name', 'tagline', 'introduction', 'preset']
const overviews = ['blocked', 'ready', 'published', 'edited', 'second', 'stockLapsed', 'policyLapsed', 'restored', 'history12']

// Refuses before any connection unless every selector names the disposable proof worker.
export function publicationTarget(env) {
  const url = URL.parse(env.DATABASE_URL ?? '')
  assert.ok(url && url.pathname === '/mq_c2_setup' && url.hostname === 'postgres' && url.search === '?sslmode=disable',
    'the database must be exactly the internal mq_c2_setup service')
  assert.equal(env.MERQLOOM_BOOTSTRAP_PROFILE, 'commercial')
  assert.equal(env.C2_I_WORKER, 'yes', 'run only inside the disposable worker')
  for (const name of Object.keys(env)) assert.ok(!/^PG[A-Z]+$/.test(name), `refusing ambient ${name}`)
  return url.href
}
async function connect() {
  const { Client } = requireStorefront('pg')
  const db = new Client({ connectionString:publicationTarget(process.env) })
  await db.connect()
  return db
}
const privateHeaders = response => {
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow')
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
}
const publicHeaders = response => {
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
}
async function call(path, { token, key, body, raw, method = body === undefined && raw === undefined ? 'GET' : 'POST' } = {}) {
  const payload = raw ?? (body === undefined ? undefined : JSON.stringify(body))
  const response = await fetch(origin + path, { method, redirect:'manual',
    headers:{ ...(token && { authorization:'Bearer ' + token }), ...(key && { 'x-publishable-api-key':key }),
      ...(payload !== undefined && { 'content-type':'application/json' }) },
    ...(payload !== undefined && { body:payload }) })
  const text = await response.text()
  let json
  try { json = JSON.parse(text) } catch {}
  return { status:response.status, headers:response.headers, text, json, bytes:Buffer.byteLength(text, 'utf8') }
}
const content = view => Object.fromEntries(fields.map(field => [field, view[field]]))

// ---------------------------------------------------------------------------------------------------------------
// Shared example invariants (independent of a build).
function exampleInvariants(view) {
  const { draft, live, history } = view
  assert.deepEqual(Object.keys(view), ['version', 'status', 'draft', 'liveRevision', 'live', 'differs', 'canPublish', 'canRestore', 'blockers', 'history'])
  assert.deepEqual(Object.keys(draft), ['nameRevision', 'revision', 'name', 'tagline', 'introduction', 'preset'])
  assert.equal(view.canPublish, view.blockers.length === 0)
  assert.equal(view.liveRevision, live?.number ?? 0)
  assert.deepEqual(view.differs, live ? fields.filter(field => draft[field] !== live[field]) : [])
  assert.equal(view.canRestore, live !== null && !view.blockers.includes('POLICY_UNVERIFIED'))
  const order = view.blockers.map(code => contract.blockerCodes.indexOf(code))
  assert.ok(order.every((at, index) => at >= 0 && (index === 0 || at > order[index - 1])))
  if (!live) return assert.deepEqual(history, [])
  assert.deepEqual(Object.keys(live), ['number', 'publishedAt', 'source', 'restoredFrom', ...fields])
  assert.ok(history.length >= 1 && history.length <= 10)
  history.forEach((item, index) => {
    assert.deepEqual(Object.keys(item), ['number', 'publishedAt', 'source', 'restoredFrom'])
    assert.equal(item.number, live.number - index)
    assert.match(item.publishedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)
    assert.ok(item.source === 'publish' ? item.restoredFrom === null : item.restoredFrom < item.number)
  })
  assert.deepEqual(history[0], { number:live.number, publishedAt:live.publishedAt, source:live.source, restoredFrom:live.restoredFrom })
}

test('shared examples are exact and internally consistent', () => {
  assert.deepEqual(contract.blockerCodes, ['REGION_NOT_PH_USD', 'PRODUCT_REQUIRED', 'DRAFT_ONLY', 'PRICE_MISSING_USD', 'SOURCE_NOT_DIRECT',
    'STOCK_UNMANAGED', 'STOCK_BACKORDER', 'STOCK_NO_LOCATION', 'STOCK_NONE', 'SHIPPING_NONE_PH', 'SHIPPING_PRICE_NOT_USD',
    'SHIPPING_UNVERIFIED', 'POLICY_UNVERIFIED'])
  for (const name of overviews) exampleInvariants(contract[name])
  assert.deepEqual(content(contract.restored.live), content(contract.published.live))
  assert.deepEqual(content(contract.detail.snapshot), content(contract.published.live))
  assert.deepEqual(contract.public, { version:1, ...content(contract.restored.live) })
  assert.deepEqual(contract.restored.draft, contract.second.draft)
  assert.deepEqual(contract.history12.history.map(item => item.number), [12, 11, 10, 9, 8, 7, 6, 5, 4, 3])
})

test('built module: request shapes, versions, text, readiness, comparison, consistency and the byte bound', { skip:!existsSync(built) }, () => {
  const p = createRequire(import.meta.url)(built.pathname)
  assert.deepEqual([...p.blockerCodes], contract.blockerCodes)
  for (const request of Object.values(contract.requests)) assert.deepEqual(p.parseRequest(request), request)
  const { first, restore } = contract.requests
  const invalid = [null, [], 'x', {}, { ...first, extra:1 }, (({ draftRevision, ...rest }) => rest)(first), { ...first, action:'withdraw' },
    { ...first, requestId:first.requestId.toUpperCase() }, { ...first, requestId:'c2120000-0000-1000-8000-000000000001' },
    { ...first, liveRevision:-1 }, { ...first, liveRevision:'0' }, { ...first, nameRevision:1.5 }, { ...first, draftRevision:2147483648 },
    { ...restore, number:0 }, { ...restore, nameRevision:1 }, { ...first, action:'restore' }, { ...restore, action:'publish' }]
  for (const body of invalid) assert.equal(p.parseRequest(body), null, JSON.stringify(body))
  assert.deepEqual(['1', '12', '2147483647'].map(p.parseNumber), [1, 12, 2147483647])
  for (const raw of ['0', '01', '-1', '+1', '1.0', '1e3', ' 1', '2147483648', '', 'abc', undefined]) assert.equal(p.parseNumber(raw), null)

  const live = contract.published.live
  assert.equal(p.safeContent(content(live)), true)
  for (const name of ['A', 'a'.repeat(81), ' Northlight', 'North\u200dlight', 'North\u2028light', 'e\u0301te']) {
    assert.equal(p.safeContent({ ...content(live), name }), false, JSON.stringify(name))
  }
  assert.equal(p.safeContent({ ...content(live), name:'a'.repeat(80) }), true)
  for (const [field, bad] of [['tagline', 'a\nb'], ['tagline', 'a'.repeat(121)], ['introduction', 'a'.repeat(601)], ['introduction', 'x\u2029y'],
    ['tagline', ' padded'], ['preset', 'ink']]) assert.equal(p.safeContent({ ...content(live), [field]:bad }), false, field)
  assert.equal(p.safeContent({ ...content(live), introduction:'One\n\nTwo' }), true)

  assert.deepEqual(p.differsFrom(contract.edited.draft, contract.edited.live), contract.edited.differs)
  assert.deepEqual(p.differsFrom(contract.ready.draft, null), [])
  assert.equal(p.sameContent(content(contract.restored.live), content(contract.detail.snapshot)), true)

  const catalog = overrides => ({ regionOk:true, drafts:0, published:1, eligible:1, price:null, stock:null,
    shipping:{ state:'done', reason:null }, candidates:[{ id:'variant_a', title:'Natural', amount:12, product:{ id:'p', handle:'h', title:'T' } }], ...overrides })
  const blockers = (overrides, policy = true) => p.readinessBlockers(catalog(overrides), policy)
  assert.deepEqual(blockers({}), [])
  assert.deepEqual(blockers({}, false), ['POLICY_UNVERIFIED'])
  assert.deepEqual(blockers({ regionOk:false, price:'REGION_NOT_PH_USD', shipping:null }), ['REGION_NOT_PH_USD'])
  assert.deepEqual(blockers({ regionOk:false, drafts:0, published:0, price:'REGION_NOT_PH_USD', shipping:null }, false),
    ['REGION_NOT_PH_USD', 'PRODUCT_REQUIRED', 'POLICY_UNVERIFIED'])
  assert.deepEqual(blockers({ published:0, price:'PRODUCT_REQUIRED', shipping:null }), ['PRODUCT_REQUIRED'])
  assert.deepEqual(blockers({ price:'DRAFT_ONLY', shipping:null }), ['DRAFT_ONLY'])
  assert.deepEqual(blockers({ stock:'STOCK_NONE', shipping:null }), ['STOCK_NONE'])
  assert.deepEqual(blockers({ shipping:{ state:'unknown', reason:'SHIPPING_UNVERIFIED' } }, false), ['SHIPPING_UNVERIFIED', 'POLICY_UNVERIFIED'])
  assert.deepEqual(blockers({ shipping:{ state:'blocked', reason:'SHIPPING_PRICE_NOT_USD' } }), ['SHIPPING_PRICE_NOT_USD'])
  assert.throws(() => blockers({ shipping:null }), 'missing shipping never reads as ready')
  assert.throws(() => blockers({ stock:'STOCK_REQUIRED' }), 'dependent and unknown codes are never sent')

  for (const name of overviews) assert.equal(p.overviewConsistent(contract[name]), true, name)
  const broken = [
    { ...contract.ready, canPublish:false }, { ...contract.published, liveRevision:2 }, { ...contract.edited, differs:['tagline'] },
    { ...contract.published, canRestore:false }, { ...contract.blocked, blockers:['POLICY_UNVERIFIED', 'SHIPPING_UNVERIFIED'] },
    { ...contract.second, history:[contract.second.history[1], contract.second.history[0]] }, { ...contract.ready, history:contract.second.history },
    { ...contract.restored, history:contract.restored.history.slice(1) }, { ...contract.blocked, blockers:['STOCK_REQUIRED'] },
  ]
  for (const view of broken) assert.equal(p.overviewConsistent(view), false)

  // Boundary generation: ordinary JSON.stringify output in UTF-8, measured before transport compression.
  const astral = '\u{1F331}'
  const worst = { ...contract.history12, draft:{ ...contract.history12.draft, name:'n'.repeat(80), tagline:astral.repeat(120), introduction:'"'.repeat(600) },
    live:{ ...contract.history12.live, name:'n'.repeat(80), tagline:astral.repeat(120), introduction:astral.repeat(600) },
    blockers:contract.blockerCodes.slice(0, 7) }
  assert.equal(p.fitsBound(worst), true)
  assert.ok(Buffer.byteLength(JSON.stringify(worst), 'utf8') < p.byteLimit)
  assert.equal(p.fitsBound({ text:'x'.repeat(p.byteLimit) }), false)
})

// ---------------------------------------------------------------------------------------------------------------
test('the database has no publication table and no migration record', { skip:stage !== 'absent' }, async () => {
  const db = await connect()
  try {
    const query = async text => (await db.query(text)).rows
    assert.deepEqual(await query(`select to_regclass('public.merchant_publication_snapshot') as s, to_regclass('public.merchant_publication_pointer') as p`),
      [{ s:null, p:null }])
    assert.deepEqual(await query("select name from mikro_orm_migrations where name like '%20261222000100%'"), [])
  } finally { await db.end() }
})

test('outside the verified proof every publication route is an empty 404', { skip:stage !== 'closed' }, async () => {
  publicationTarget(process.env)
  assert.equal((await fetch(origin + '/health')).status, 200, 'the probe needs a running backend')
  for (const path of [paths.overview, paths.detail(1)]) {
    for (const token of [undefined, randomBytes(24).toString('hex')]) {
      for (const request of [{ method:'GET' }, { method:'HEAD' }, { body:contract.requests.first }, { raw:'{"action":' },
        { raw:JSON.stringify({ ...contract.requests.first, pad:'a'.repeat(17_000) }) }]) {
        const response = await call(path, { token, ...request })
        assert.equal(response.status, 404, `${path} ${request.method ?? 'POST'}`)
        assert.equal(response.text, '')
        privateHeaders(response)
      }
    }
  }
  for (const method of ['GET', 'HEAD']) {
    const response = await call(paths.public, { method })
    assert.equal(response.status, 404, `public ${method}`)
    assert.equal(response.text, '')
    publicHeaders(response)
  }
  if (process.env.C2_PUB_ROWS) {
    const db = await connect()
    try {
      const [{ n }] = (await db.query('select count(*)::int as n from merchant_publication_snapshot')).rows
      assert.equal(n, Number(process.env.C2_PUB_ROWS), 'disabling the proof preserves stored snapshots')
    } finally { await db.end() }
  }
})

test('the built configuration refuses the publication proof without its companions or on another database', { skip:stage !== 'refuse' }, () => {
  publicationTarget(process.env)
  const config = new URL('../apps/backend/.medusa/server/', import.meta.url).pathname
  const load = env => {
    const merged = Object.fromEntries(Object.entries({ ...process.env, ...env }).filter(([, value]) => value !== undefined))
    try {
      execFileSync('node', ['-e', "require('./medusa-config.js')"], { cwd:config, env:merged, encoding:'utf8', stdio:['ignore', 'pipe', 'pipe'], timeout:60_000 })
      return true
    } catch (error) {
      load.last = String(error.stderr ?? '').split('\n').find(line => /Error|error/.test(line)) ?? ''
      return false
    }
  }
  const good = { DATABASE_URL:process.env.DATABASE_URL, MERQLOOM_BOOTSTRAP_PROFILE:'commercial', MERQLOOM_C2_SETUP_PROOF:'yes',
    MERQLOOM_C2_PRESENTATION_PROOF:'yes', MERQLOOM_C2_PUBLICATION_PROOF:'yes' }
  assert.equal(load(good), true, load.last)
  assert.equal(load({ ...good, MERQLOOM_C2_PUBLICATION_PROOF:undefined }), true, load.last)
  assert.equal(load({ ...good, MERQLOOM_C2_PRESENTATION_PROOF:undefined }), false)
  assert.equal(load({ ...good, MERQLOOM_C2_SETUP_PROOF:undefined }), false)
  assert.equal(load({ ...good, DATABASE_URL:process.env.DATABASE_URL.replace('/mq_c2_setup', '/merqloom') }), false)
  assert.equal(load({ ...good, MERQLOOM_BOOTSTRAP_PROFILE:'demo' }), false)
})

// ---------------------------------------------------------------------------------------------------------------
// Shared fixture for the api and fence stages: operator, applicants, assignment, name and a direct USD catalog.
async function fixture(db) {
  const query = async (text, values) => (await db.query(text, values)).rows
  const [store] = await query('select id, default_sales_channel_id as channel from store where deleted_at is null')
  const email = prefix => `${prefix}-${randomBytes(6).toString('hex')}@c2.example.test`
  const applicant = async prefix => {
    const credentials = { email:email(prefix), password:randomBytes(20).toString('hex') }
    const registered = await call(applicantLogin + '/register', { body:credentials })
    assert.equal(registered.status, 200)
    const created = await call('/merchant/applicant', { body:{}, token:registered.json.token })
    assert.equal(created.status, 200)
    const login = await call(applicantLogin, { body:credentials })
    return { id:created.json.applicant.id, token:login.json.token }
  }
  const { createOperator } = await import('./native-admin-test-helper.mjs')
  const ownerEmail = email('c2pub-owner')
  const operator = await createOperator(db, origin, ownerEmail, randomBytes(20).toString('hex'))
  const [owner] = await query('select id from "user" where email=$1 and deleted_at is null', [ownerEmail])
  const admin = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
    const response = await call(path, { method, token:operator, body })
    assert.ok(response.status >= 200 && response.status < 300, `${method} ${path} -> ${response.status} ${response.text.slice(0, 300)}`)
    return response.json
  }
  // The native operator CLI. Its environment carries no publication proof flag, so a revoke here is "proof off".
  const operate = (action, id) => execFileAsync('pnpm', ['--dir', 'apps/backend', 'exec', 'medusa', 'exec', './src/scripts/merchant-activation.ts'], {
    env:{ ...process.env, MERQLOOM_ACTIVATION_ACTION:action, MERQLOOM_ACTIVATION_APPLICANT_ID:id,
      MERQLOOM_ACTIVATION_STORE_ID:store.id, MERQLOOM_ACTIVATION_OWNER_ID:owner.id }, timeout:180_000 }).then(() => true, () => false)
  // The scoped synthetic policy value from the database itself (no JavaScript Date), as a database-level setting.
  const policyValue = async (overrides = {}) => {
    const [row] = await query(`select store_id, ((extract(epoch from assigned_at) * 1000000)::bigint)::text as us from merchant_activation`)
    const storeId = overrides.store ?? row.store_id
    const us = overrides.us ?? row.us
    assert.match(storeId, /^[A-Za-z0-9_]+$/)
    assert.match(us, /^\d+$/)
    return `attested:${storeId}:${us}`
  }
  const policy = async (value, scope = 'database') => {
    await query('alter database mq_c2_setup reset merqloom.c2_policy_fixture')
    await query('alter role postgres in database mq_c2_setup reset merqloom.c2_policy_fixture')
    if (value === null) return
    assert.match(value, /^[A-Za-z0-9_:]+$/)
    await query(scope === 'role' ? `alter role postgres in database mq_c2_setup set merqloom.c2_policy_fixture = '${value}'`
      : `alter database mq_c2_setup set merqloom.c2_policy_fixture = '${value}'`)
  }
  const [profile] = await query("select id from shipping_profile where type='default' and deleted_at is null")
  const catalog = async () => {
    const { stock_location:location } = await admin('/admin/stock-locations', { name:'C2-PUB location' })
    await admin(`/admin/stock-locations/${location.id}/sales-channels`, { add:[store.channel] })
    const { product } = await admin('/admin/products', { title:'Desk Tray', handle:'desk-tray', status:'published', metadata:{ source:'direct' },
      shipping_profile_id:profile.id, sales_channels:[{ id:store.channel }], options:[{ title:'Finish', values:['Natural', 'Walnut'] }],
      variants:[['Natural', 12.34], ['Walnut', 18.5]].map(([title, amount]) => ({ title, options:{ Finish:title }, manage_inventory:true,
        allow_backorder:false, prices:[{ currency_code:'usd', amount }] })) })
    const items = await query(`select v.id as variant, v.title, l.inventory_item_id as item from product_variant v join product_variant_inventory_item l
      on l.variant_id = v.id and l.deleted_at is null where v.product_id=$1 and v.deleted_at is null order by v.title`, [product.id])
    for (const { item } of items) await admin(`/admin/inventory-items/${item}/location-levels`, { location_id:location.id, stocked_quantity:5 })
    return { location:location.id, product:product.id, variants:Object.fromEntries(items.map(row => [row.title, row])) }
  }
  // A PH country zone with a flat USD option in the store context, on the catalog's location.
  const delivery = async location => {
    await admin(`/admin/stock-locations/${location}/fulfillment-providers`, { add:['manual_manual'] })
    const { stock_location:withSet } = await admin(`/admin/stock-locations/${location}/fulfillment-sets?fields=id,*fulfillment_sets`,
      { name:'C2-PUB delivery', type:'shipping' })
    const { fulfillment_set } = await admin(`/admin/fulfillment-sets/${withSet.fulfillment_sets[0].id}/service-zones?fields=id,*service_zones`,
      { name:'C2-PUB Philippines', geo_zones:[{ type:'country', country_code:'ph' }] })
    await admin('/admin/shipping-options', { name:'C2-PUB delivery', service_zone_id:fulfillment_set.service_zones[0].id, shipping_profile_id:profile.id,
      provider_id:'manual_manual', price_type:'flat', type:{ label:'Standard', description:'Fixture', code:'standard' },
      prices:[{ currency_code:'usd', amount:5 }],
      rules:[{ attribute:'enabled_in_store', value:'true', operator:'eq' }, { attribute:'is_return', value:'false', operator:'eq' }] })
  }
  // Queue writers one at a time behind a held lock (each waits before the next starts, so the row-lock queue order is
  // the start order), optionally change state underneath them, then release. Each waits well inside its 5 s timeout.
  const { Client } = requireStorefront('pg')
  const queued = async (lock, table, actions, change) => {
    const blocker = new Client({ connectionString:publicationTarget(process.env) })
    await blocker.connect()
    const running = []
    try {
      await blocker.query('begin')
      await blocker.query(lock)
      for (const action of actions) { running.push(action()); await waitFor(query, table, running.length) }
      await change?.(blocker)
      await blocker.query('commit')
      return await Promise.all(running)
    } finally { await blocker.end(); await Promise.allSettled(running) }
  }
  const activationRow = 'select 1 from merchant_activation for update'
  const snapshotTable = 'lock table merchant_publication_snapshot in share row exclusive mode'
  const nativeCounts = async () => (await query(`select (select count(*)::int from product where deleted_at is null) products,
    (select count(*)::int from product_variant where deleted_at is null) variants, (select count(*)::int from cart) carts,
    (select count(*)::int from cart_line_item) "lineItems", (select count(*)::int from "order") orders,
    (select count(*)::int from reservation_item) reservations, (select coalesce(sum(stocked_quantity), 0)::int from inventory_level) stocked,
    (select count(*)::int from price where deleted_at is null) prices, (select count(*)::int from merchant_presentation_draft) drafts`))[0]
  const publicationRows = async () => (await query(`select (select count(*)::int from merchant_publication_snapshot) snapshots,
    (select count(*)::int from merchant_publication_pointer) pointers`))[0]
  return { query, store, applicant, operator, owner, admin, operate, policyValue, policy, catalog, delivery, queued, activationRow, snapshotTable, nativeCounts, publicationRows }
}
const serverVersion = async query => Number((await query("select current_setting('server_version_num') as v"))[0].v)
async function waitFor(query, text, count) {
  for (let check = 0; ; check++) {
    const [{ waiting }] = await query(`select count(*)::int as waiting from pg_stat_activity
      where datname=current_database() and wait_event_type='Lock' and query ilike $1`, ['%' + text + '%'])
    if (waiting >= count) return
    assert.ok(check < 2400, `${count} statement(s) did not wait on ${text}`)
    await new Promise(resolve => setTimeout(resolve, 50))
  }
}

test('Publication v1 against the real backend', { skip:stage !== 'api', timeout:3_000_000 }, async t => {
  const db = await connect()
  try {
    const f = await fixture(db)
    const { query } = f
    const markers = await query(`select current_database() as name, array(select unnest(s.setconfig) from pg_db_role_setting s
      join pg_database d on d.oid = s.setdatabase where d.datname = current_database() and s.setrole = 0 order by 1) as settings`)
    for (const marker of ['merqloom.c2_setup=enabled', 'merqloom.c2_presentation=enabled', 'merqloom.c2_publication=enabled']) {
      assert.ok(markers[0].settings.includes(marker), marker)
    }
    assert.deepEqual(await f.publicationRows(), { snapshots:0, pointers:0 }, 'needs a fresh install')
    assert.ok(await serverVersion(query) >= 140000, 'epoch microseconds from extract() are exact only from PostgreSQL 14')
    console.log(synthetic)

    const send = async (path, options) => { const response = await call(path, options); privateHeaders(response); return response }
    const expect = async (path, token, status, expected, options = {}) => {
      const response = await send(path, { token, ...options })
      assert.equal(response.status, status, `${path}: ${response.text}`)
      if (expected !== undefined) assert.deepStrictEqual(response.json, expected, path)
      if (!options.body && !options.raw) {
        const head = await send(path, { token, method:'HEAD' })
        assert.equal(head.status, status, 'HEAD mirrors GET')
        assert.equal(head.text, '')
      }
      return response
    }
    const error = (code, blockers) => ({ version:1, code, ...(blockers && { blockers }) })
    const errorOf = code => contract.errors.find(item => item.body.code === code)
    const overview = async token => { const response = await expect(paths.overview, token, 200); return response.json }
    const write = (token, body) => send(paths.overview, { token, body })
    const a = await f.applicant('c2pub-a')
    const b = await f.applicant('c2pub-b')
    const unchangedAround = async action => {
      const before = await f.nativeCounts()
      const result = await action()
      assert.deepEqual(await f.nativeCounts(), before, 'no native commerce or draft writes')
      return result
    }

    await t.test('credentials: missing, malformed, expired, operator and customer are 401 EXPIRED', async () => {
      const jwt = claims => {
        const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
        const unsigned = encode({ alg:'HS256', typ:'JWT' }) + '.' + encode(claims)
        return unsigned + '.' + createHmac('sha256', process.env.JWT_SECRET).update(unsigned).digest('base64url')
      }
      const [identity] = await query("select id from auth_identity where app_metadata->>'merchant_applicant_id' = $1", [a.id])
      const now = Math.floor(Date.now() / 1000)
      const expired = jwt({ actor_id:a.id, actor_type:'merchant_applicant', auth_identity_id:identity.id,
        app_metadata:{ merchant_applicant_id:a.id }, iat:now - 7200, exp:now - 3600 })
      const customer = await call('/auth/customer/emailpass/register', { body:{ email:`c2pub-c-${randomBytes(4).toString('hex')}@c2.example.test`,
        password:randomBytes(20).toString('hex') } })
      assert.deepStrictEqual(errorOf('EXPIRED').body, error('EXPIRED'))
      for (const token of [undefined, 'not-a-token', expired, f.operator, customer.json.token]) {
        await expect(paths.overview, token, 401, error('EXPIRED'))
        await expect(paths.detail(1), token, 401, error('EXPIRED'))
        await expect(paths.overview, token, 401, error('EXPIRED'), { body:contract.requests.first })
      }
    })

    await t.test('waiting, unassigned and unnamed applicants receive status only and no detail or write', async () => {
      await expect(paths.overview, a.token, 200, contract.waiting)
      await expect(paths.detail(1), a.token, 403, error('UNAVAILABLE'))
      await expect(paths.overview, a.token, 403, error('UNAVAILABLE'), { body:contract.requests.first })
      assert.equal(await f.operate('assign', a.id), true)
      assert.equal(await f.operate('assign', b.id), false)
      await expect(paths.overview, a.token, 200, contract['name-required'])
      await expect(paths.overview, a.token, 403, error('UNAVAILABLE'), { body:contract.requests.first })
      await expect(paths.overview, b.token, 200, contract.waiting)
    })

    // The contract's ready state: name revision 1, draft revision 1, an eligible direct USD catalog and verified policy.
    const nameSave = async (name, revision) => {
      const response = await call(paths.activation, { token:a.token, body:{ name, revision } })
      assert.equal(response.status, 200, response.text)
    }
    const draftSave = async (body, revision) => {
      const response = await call(paths.presentation, { token:a.token, body:{ ...body, revision } })
      assert.equal(response.status, 200, response.text)
    }
    const { draft:ready } = contract.ready
    await nameSave(ready.name, 0)
    await draftSave({ tagline:ready.tagline, introduction:ready.introduction, preset:ready.preset }, 0)
    const kit = await f.catalog()

    await t.test('readiness: delivery, then policy, block; a 422 writes neither a snapshot nor a receipt', async () => {
      let view = await overview(a.token)
      assert.deepEqual([view.canPublish, view.canRestore, view.blockers], [false, false, ['SHIPPING_NONE_PH', 'POLICY_UNVERIFIED']])
      await f.delivery(kit.location)
      view = await overview(a.token)
      assert.deepEqual({ ...view, draft:undefined }, { ...contract.blocked, draft:undefined, blockers:['POLICY_UNVERIFIED'] })
      assert.deepStrictEqual(view.draft, ready)
      const refused = await unchangedAround(() => write(a.token, contract.requests.first))
      assert.deepEqual([refused.status, refused.json], [422, error('NOT_READY', ['POLICY_UNVERIFIED'])])
      assert.deepEqual(await f.publicationRows(), { snapshots:0, pointers:0 }, 'no snapshot, no pointer')
    })

    await t.test('policy gate: role-level, wrong-store, stale-generation and malformed values are unverified', async () => {
      const value = await f.policyValue()
      const [{ us }] = await query(`select ((extract(epoch from assigned_at) * 1000000)::bigint)::text as us from merchant_activation`)
      for (const [label, candidate, scope] of [['role-level', value, 'role'], ['wrong store', await f.policyValue({ store:'store_01other00000000000' }), 'database'],
        ['stale generation', await f.policyValue({ us:String(BigInt(us) + 1n) }), 'database'], ['malformed', 'attested', 'database'],
        ['millisecond-rounded', await f.policyValue({ us:us.slice(0, -3) + '000' }), 'database']]) {
        if (label === 'millisecond-rounded' && us.endsWith('000')) continue
        await f.policy(candidate, scope)
        const view = await overview(a.token)
        assert.ok(view.blockers.includes('POLICY_UNVERIFIED'), label)
        assert.equal((await write(a.token, contract.requests.first)).status, 422, label)
      }
      await f.policy(value)
      assert.deepEqual(await overview(a.token), contract.ready)
    })

    let firstResult
    await t.test('first publication: simultaneous identical retries replay, a separate stale writer conflicts', async () => {
      const other = { ...contract.requests.first, requestId:randomUUID() }
      const [one, two, three] = await f.queued(f.activationRow, 'merchant_activation',
        [() => write(a.token, contract.requests.first), () => write(a.token, contract.requests.first), () => write(a.token, other)])
      assert.deepEqual([one.status, one.json], [200, contract.results.first])
      assert.deepEqual([two.status, two.json], [200, contract.results.first], 'the identical retry returns the original result')
      assert.deepEqual([three.status, three.json], [409, error('REVISION_CONFLICT')])
      assert.deepEqual(await f.publicationRows(), { snapshots:1, pointers:1 })
      firstResult = one.json
    })

    const comparable = view => ({ ...view, live:view.live && { ...view.live, publishedAt:'T' }, history:view.history.map(item => ({ ...item, publishedAt:'T' })) })
    await t.test('published: the overview, public read, replay, equal content and stale writers', async () => {
      const view = await overview(a.token)
      assert.deepStrictEqual(comparable(view), comparable(contract.published))
      assert.match(view.live.publishedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)
      const [{ token:key }] = await query(`select k.token from api_key k join publishable_api_key_sales_channel l on l.publishable_key_id = k.id
        and l.deleted_at is null where k.type = 'publishable' and k.revoked_at is null and k.deleted_at is null and l.sales_channel_id = $1 limit 1`, [f.store.channel])
      const shown = await call(paths.public, { key })
      publicHeaders(shown)
      assert.deepStrictEqual([shown.status, shown.json], [200, { version:1, ...content(contract.published.live) }])
      const unchanged = await f.publicationRows()
      const again = await unchangedAround(() => write(a.token, contract.requests.first))
      assert.deepEqual([again.status, again.json], [200, firstResult])
      assert.deepEqual(await f.publicationRows(), unchanged)
      const equal = await write(a.token, contract.requests.equalPublish)
      assert.deepEqual([equal.status, equal.json], [409, error('ALREADY_LIVE')])
      const stale = await write(a.token, contract.requests.stale)
      assert.deepEqual([stale.status, stale.json], [409, error('REVISION_CONFLICT')])
      for (const body of [{ ...contract.requests.second, requestId:randomUUID() }, { ...contract.requests.equalPublish, requestId:randomUUID(), draftRevision:0 },
        { ...contract.requests.equalPublish, requestId:randomUUID(), nameRevision:0 }]) {
        assert.deepEqual((await write(a.token, body)).json, error('REVISION_CONFLICT'), 'stale live, draft or name revision')
      }
      assert.deepEqual(await f.publicationRows(), unchanged)
      // A key bound to another channel, and an invalid key, give no identity.
      const { sales_channel } = await f.admin('/admin/sales-channels', { name:'C2-PUB other channel' })
      const { api_key } = await f.admin('/admin/api-keys', { title:'C2-PUB other key', type:'publishable' })
      await f.admin(`/admin/api-keys/${api_key.id}/sales-channels`, { add:[sales_channel.id] })
      const foreign = await call(paths.public, { key:api_key.token })
      assert.deepEqual([foreign.status, foreign.text], [404, ''])
      assert.ok([400, 401].includes((await call(paths.public, { key:'pk_' + randomBytes(16).toString('hex') })).status), 'native key rules')
      assert.equal((await call(paths.public, {})).status >= 400, true)
    })

    await t.test('input bounds: malformed, extra keys, uppercase IDs, oversized bodies and invalid versions', async () => {
      for (const raw of ['{"action":', '[]', '"publish"', JSON.stringify({ ...contract.requests.first, extra:1 }),
        JSON.stringify({ ...contract.requests.first, requestId:contract.requests.first.requestId.toUpperCase() })]) {
        assert.deepEqual((await send(paths.overview, { token:a.token, raw })).json, error('INVALID_INPUT'), raw.slice(0, 40))
      }
      const large = await send(paths.overview, { token:a.token, raw:JSON.stringify({ ...contract.requests.first, pad:'a'.repeat(17_000) }) })
      assert.deepEqual([large.status, large.json], [413, error('TOO_LARGE')])
      for (const bad of ['0', '01', 'abc', '2147483648']) await expect(paths.detail(bad), a.token, 400, error('INVALID_INPUT'))
      await expect(paths.detail(2), a.token, 404, error('VERSION_NOT_FOUND'))
      await expect(paths.detail(1), b.token, 403, error('UNAVAILABLE'))
      const post = await send(paths.detail(1), { token:a.token, body:{} })
      assert.deepEqual([post.status, post.text], [404, ''], 'the detail has no write method')
    })

    await t.test('edited, second, historical replay and a reused request ID', async () => {
      const { draft } = contract.edited
      await nameSave(draft.name, 1)
      await draftSave({ tagline:draft.tagline, introduction:draft.introduction, preset:draft.preset }, 1)
      assert.deepStrictEqual(comparable(await overview(a.token)), comparable(contract.edited))
      const second = await unchangedAround(() => write(a.token, contract.requests.second))
      assert.deepEqual([second.status, second.json], [200, contract.results.second])
      assert.deepStrictEqual(comparable(await overview(a.token)), comparable(contract.second))
      const reused = await write(a.token, contract.requests.reused)
      assert.deepEqual([reused.status, reused.json], [409, error('REQUEST_REUSED')])
      const replay = await write(a.token, contract.requests.replayFirst)
      assert.deepEqual([replay.status, replay.json], [200, contract.results.first], 'the historical result, not the current live state')
      assert.equal((await overview(a.token)).live.number, 2, 'the pointer did not move')
      const detail = await expect(paths.detail(1), a.token, 200)
      assert.deepStrictEqual({ ...detail.json, snapshot:{ ...detail.json.snapshot, publishedAt:'T' } },
        { ...contract.detail, snapshot:{ ...contract.detail.snapshot, publishedAt:'T' } })
    })

    await t.test('drift: a paused publish whose qualifying facts lapse before commit is refused and rolled back', async () => {
      await draftSave({ tagline:'Drift test', introduction:'', preset:'sage' }, 2)
      const view = await overview(a.token)
      const body = { action:'publish', requestId:randomUUID(), nameRevision:view.draft.nameRevision, draftRevision:view.draft.revision, liveRevision:view.liveRevision }
      const before = await f.publicationRows()
      // The snapshot insert waits after the first readiness read; both finishes lose stock before it continues.
      const [refused] = await f.queued(f.snapshotTable, 'merchant_publication_snapshot', [() => write(a.token, body)], async blocker => {
        await blocker.query(`update inventory_level set stocked_quantity = 0 where inventory_item_id = any($1)`,
          [Object.values(kit.variants).map(row => row.item)])
      })
      assert.deepEqual([refused.status, refused.json], [422, error('NOT_READY', ['STOCK_NONE'])])
      assert.deepEqual(await f.publicationRows(), before, 'the insert was rolled back')
      assert.equal((await overview(a.token)).live.number, 2)
      // A price change that keeps eligibility is still observed drift: 503 and no write.
      await query(`update inventory_level set stocked_quantity = 5 where inventory_item_id = any($1)`, [Object.values(kit.variants).map(row => row.item)])
      const [drifted] = await f.queued(f.snapshotTable, 'merchant_publication_snapshot', [() => write(a.token, body)], async blocker => {
        await blocker.query(`update price set amount = 13.5, raw_amount = '{"value":"13.5","precision":20}' where id = (
          select p.id from price p join product_variant_price_set s on s.price_set_id = p.price_set_id and s.deleted_at is null
          where s.variant_id = $1 and p.currency_code = 'usd' and p.deleted_at is null limit 1)`, [kit.variants.Natural.variant])
      })
      assert.deepEqual([drifted.status, drifted.json], [503, error('SERVICE_UNAVAILABLE')])
      assert.deepEqual(await f.publicationRows(), before)
      await draftSave({ tagline:contract.second.draft.tagline, introduction:contract.second.draft.introduction, preset:'sage' }, 3)
      assert.equal((await overview(a.token)).differs.length, 0)
    })

    await t.test('restore: policy blocks, lapsed stock does not; the working fields are never written', async () => {
      const stockItems = Object.values(kit.variants).map(row => row.item)
      await query(`update inventory_level set stocked_quantity = 0 where inventory_item_id = any($1)`, [stockItems])
      const lapsed = await overview(a.token)
      assert.deepEqual([lapsed.canPublish, lapsed.canRestore, lapsed.blockers], [false, true, ['STOCK_NONE']])
      const draftsBefore = await query('select * from merchant_presentation_draft')
      const nameBefore = await query('select name, revision from merchant_activation')
      await f.policy(null)
      const policyLapsed = await overview(a.token)
      assert.deepEqual([policyLapsed.canRestore, policyLapsed.blockers], [false, ['STOCK_NONE', 'POLICY_UNVERIFIED']])
      await expect(paths.detail(1), a.token, 200)
      const blocked = await write(a.token, contract.requests.restore)
      assert.deepEqual([blocked.status, blocked.json], [422, error('NOT_READY', ['POLICY_UNVERIFIED'])])
      await f.policy(await f.policyValue())
      const restored = await unchangedAround(() => write(a.token, contract.requests.restore))
      assert.deepEqual([restored.status, restored.json], [200, contract.results.restore], 'the same request ID succeeds after the blocker clears')
      const view = await overview(a.token)
      assert.deepEqual([view.live.number, view.live.source, view.live.restoredFrom, content(view.live)], [3, 'restore', 1, content(contract.restored.live)])
      assert.deepEqual(view.differs, contract.restored.differs)
      assert.deepEqual(await query('select * from merchant_presentation_draft'), draftsBefore, 'the draft is untouched')
      assert.deepEqual(await query('select name, revision from merchant_activation'), nameBefore, 'the working name is untouched')
      const retry = await write(a.token, contract.requests.restore)
      assert.deepEqual([retry.status, retry.json], [200, contract.results.restore])
      const equal = await write(a.token, contract.requests.equalRestore)
      assert.deepEqual([equal.status, equal.json], [409, error('ALREADY_LIVE')])
      const [{ token:key }] = await query(`select k.token from api_key k join publishable_api_key_sales_channel l on l.publishable_key_id = k.id
        and l.deleted_at is null where k.type = 'publishable' and k.revoked_at is null and l.sales_channel_id = $1 limit 1`, [f.store.channel])
      assert.deepStrictEqual((await call(paths.public, { key })).json, contract.public)
      await query(`update inventory_level set stocked_quantity = 5 where inventory_item_id = any($1)`, [stockItems])
    })

    await t.test('snapshots are immutable in the database', async () => {
      for (const statement of ["update merchant_publication_snapshot set tagline = 'x'", 'delete from merchant_publication_snapshot',
        'truncate merchant_publication_snapshot']) {
        await assert.rejects(query(statement), /immutable/, statement)
      }
    })

    await t.test('concurrent restore and publish: the first holder wins, the other conflicts', async () => {
      let view = await overview(a.token)
      await draftSave({ tagline:'Concurrent', introduction:'', preset:'sage' }, view.draft.revision)
      view = await overview(a.token)
      const publish = { action:'publish', requestId:randomUUID(), nameRevision:view.draft.nameRevision, draftRevision:view.draft.revision, liveRevision:view.liveRevision }
      const restore = { action:'restore', requestId:randomUUID(), number:2, liveRevision:view.liveRevision }
      const [first, second] = await f.queued(f.activationRow, 'merchant_activation', [() => write(a.token, restore), () => write(a.token, publish)])
      assert.deepEqual([first.status, second.status, second.json], [200, 409, error('REVISION_CONFLICT')])
      assert.equal((await overview(a.token)).live.number, 4)
    })

    await t.test('history: twelve versions show the newest ten; an older detail stays readable', async () => {
      for (let round = 0; round < 8; round++) {
        let view = await overview(a.token)
        await draftSave({ tagline:'Version round ' + round, introduction:'', preset:'sage' }, view.draft.revision)
        view = await overview(a.token)
        const done = await write(a.token, { action:'publish', requestId:randomUUID(), nameRevision:view.draft.nameRevision,
          draftRevision:view.draft.revision, liveRevision:view.liveRevision })
        assert.equal(done.status, 200, done.text)
      }
      const view = await overview(a.token)
      assert.deepEqual(view.history.map(item => item.number), [12, 11, 10, 9, 8, 7, 6, 5, 4, 3])
      await expect(paths.detail(1), a.token, 200)
      assert.ok(view.history.every((item, index) => index === 0 || item.publishedAt <= view.history[index - 1].publishedAt))
    })

    await t.test('the byte bound: maximum fields stay under 16 KiB as ordinary JSON', async () => {
      const astral = '\u{1F331}'
      let view = await overview(a.token)
      await draftSave({ tagline:astral.repeat(120), introduction:'"'.repeat(600), preset:'sage' }, view.draft.revision)
      view = await overview(a.token)
      const published = await write(a.token, { action:'publish', requestId:randomUUID(), nameRevision:view.draft.nameRevision,
        draftRevision:view.draft.revision, liveRevision:view.liveRevision })
      assert.equal(published.status, 200, published.text)
      await draftSave({ tagline:astral.repeat(120), introduction:astral.repeat(600), preset:'sage' }, view.draft.revision)
      const response = await expect(paths.overview, a.token, 200)
      assert.ok(response.bytes <= 16384, `${response.bytes} bytes`)
      assert.equal(response.bytes, Buffer.byteLength(JSON.stringify(response.json), 'utf8'))
      const detail = await expect(paths.detail(published.json.number), a.token, 200)
      assert.ok(detail.bytes <= 16384)
    })

    // A revoke arriving while a publish holds the activation lock: the publish is held at its snapshot insert (holding the
    // activation row), the revoke's own activation statements queue behind it on a second connection, then both are
    // released. The native CLI boots for longer than the writer's 5 s lock timeout, so it runs afterwards as the repeat
    // revoke that the contract also requires to fence, and applies the fence through the application code. The opposite
    // order, revoke queued before a first publish, is the fence stage.
    await t.test('revocation queued behind an in-flight publish: the publish commits first, then the fence closes everything', async () => {
      let view = await overview(a.token)
      await draftSave({ tagline:'Before revoke', introduction:'', preset:'sage' }, view.draft.revision)
      view = await overview(a.token)
      const body = { action:'publish', requestId:randomUUID(), nameRevision:view.draft.nameRevision, draftRevision:view.draft.revision, liveRevision:view.liveRevision }
      const { Client } = requireStorefront('pg')
      const revoker = new Client({ connectionString:publicationTarget(process.env) })
      await revoker.connect()
      let revoking
      let committed
      try {
        [committed] = await f.queued(f.snapshotTable, 'merchant_publication_snapshot', [() => write(a.token, body)], async () => {
          revoking = (async () => {
            await revoker.query('begin')
            await revoker.query('select 1 from merchant_activation for update')
            await revoker.query('update merchant_activation set revoked_at = now() where revoked_at is null')
            await revoker.query('commit')
          })()
          await waitFor(query, 'merchant_activation', 1)
        })
        await revoking
      } finally { await revoker.end() }
      assert.equal(committed.status, 200, committed.text)
      const [before] = await query('select live_number, withdrawn_at from merchant_publication_pointer')
      assert.deepEqual([before.live_number, before.withdrawn_at], [committed.json.number, null], 'the publish committed before the revoke')
      await expect(paths.overview, a.token, 200, contract.unavailable)
      assert.equal(await f.operate('revoke', a.id), true, 'the repeat revoke is accepted')
      const [pointer] = await query('select live_number, revision, withdrawn_at from merchant_publication_pointer')
      assert.equal(pointer.live_number, committed.json.number)
      assert.ok(pointer.withdrawn_at, 'the application fence stamped the live pointer on the repeat revoke')
      await expect(paths.overview, a.token, 200, contract.unavailable)
      await expect(paths.detail(1), a.token, 403, error('UNAVAILABLE'))
      const replay = await write(a.token, body)
      assert.deepEqual([replay.status, replay.json], [403, error('UNAVAILABLE')], 'a replay cannot bypass authorization')
      const [{ token:key }] = await query(`select k.token from api_key k join publishable_api_key_sales_channel l on l.publishable_key_id = k.id
        and l.deleted_at is null where k.type = 'publishable' and k.revoked_at is null and l.sales_channel_id = $1 limit 1`, [f.store.channel])
      const gone = await call(paths.public, { key })
      assert.deepEqual([gone.status, gone.text], [404, ''])
      assert.equal(await f.operate('assign', b.id), false, 'no regrant through the single slot')
      console.log(`publication rows kept: ${JSON.stringify(await f.publicationRows())}`)
    })
  } finally { await db.end() }
})

test('revoke fence before a first publication, with the proof off, and after a synthetic reopen', { skip:stage !== 'fence', timeout:1_200_000 }, async () => {
  const db = await connect()
  try {
    const f = await fixture(db)
    const { query } = f
    assert.deepEqual(await f.publicationRows(), { snapshots:0, pointers:0 }, 'needs a fresh install')
    assert.ok(await serverVersion(query) >= 140000, 'epoch microseconds from extract() are exact only from PostgreSQL 14')
    console.log(synthetic)
    const a = await f.applicant('c2pub-fence')
    assert.equal(await f.operate('assign', a.id), true)
    assert.equal((await call(paths.activation, { token:a.token, body:{ name:'Northlight Studio', revision:0 } })).status, 200)
    const kit = await f.catalog()
    await f.delivery(kit.location)
    await f.policy(await f.policyValue())
    const ready = (await call(paths.overview, { token:a.token })).json
    assert.deepEqual([ready.canPublish, ready.liveRevision], [true, 0])
    const body = { action:'publish', requestId:randomUUID(), nameRevision:ready.draft.nameRevision, draftRevision:ready.draft.revision, liveRevision:0 }

    // Revoke queues on the activation first, then the first publish; release and the revoke commits first.
    const blocker = new (requireStorefront('pg').Client)({ connectionString:publicationTarget(process.env) })
    await blocker.connect()
    let revoking, publishing
    try {
      await blocker.query('begin')
      await blocker.query('select 1 from merchant_activation for update')
      revoking = f.operate('revoke', a.id)
      await waitFor(query, 'merchant_activation', 1)
      publishing = call(paths.overview, { token:a.token, body })
      await waitFor(query, 'merchant_activation', 2)
      await blocker.query('commit')
    } finally { await blocker.end() }
    assert.equal(await revoking, true)
    const refused = await publishing
    assert.deepEqual([refused.status, refused.json], [403, { version:1, code:'UNAVAILABLE' }])
    const [pointer] = await query('select live_number, revision, withdrawn_at, withdrawn_at::text as stamp from merchant_publication_pointer')
    assert.deepEqual([pointer.live_number, pointer.revision, Boolean(pointer.withdrawn_at)], [null, 0, true], 'a withdrawn pointer with no live number')
    assert.deepEqual(await f.publicationRows(), { snapshots:0, pointers:1 })

    // A repeat revoke from the native CLI (no publication proof in its environment) keeps one stamp and its time.
    assert.equal(await f.operate('revoke', a.id), true)
    assert.deepEqual(await query('select withdrawn_at::text as stamp from merchant_publication_pointer'), [{ stamp:pointer.stamp }])

    // Disposable SQL only: reopen the same activation without changing assigned_at. Nothing may reappear or publish.
    await query('update merchant_activation set revoked_at = null')
    const again = await call(paths.overview, { token:a.token, body:{ ...body, requestId:randomUUID() } })
    assert.deepEqual([again.status, again.json], [403, { version:1, code:'UNAVAILABLE' }])
    assert.deepEqual((await call(paths.overview, { token:a.token })).json, contract.unavailable)
    const [{ token:key }] = await query(`select k.token from api_key k join publishable_api_key_sales_channel l on l.publishable_key_id = k.id
      and l.deleted_at is null where k.type = 'publishable' and k.revoked_at is null and l.sales_channel_id = $1 limit 1`, [f.store.channel])
    assert.equal((await call(paths.public, { key })).status, 404)
    assert.deepEqual(await f.publicationRows(), { snapshots:0, pointers:1 })
  } finally { await db.end() }
})
