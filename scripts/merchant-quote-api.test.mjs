// C3-S · quote request producer tests (docs/handoffs/C3-PLATFORM.md with Amendment 1, C3-PLATFORM.json).
// Runs only inside the worker that scripts/c3-runner.mjs starts on a disposable internal network.
//   (no stage)        pure checks of the shared examples and, when built, the shipped module
//   C3_STAGE=absent   the database has no quote table and no migration record
//   C3_STAGE=closed   every quote route is an empty private 404 before authentication (C3_ROWS=<n>: n rows preserved)
//   C3_STAGE=refuse   the built configuration refuses the quote proof on any other database
//   C3_STAGE=api      the producer suite against the real backend with the proof flag and the database marker
// All identities and businesses are synthetic. Every marker string written here is listed in /tmp/c3-markers.txt so the
// runner can prove that no request text, contact address or key reaches a log.
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { randomBytes, randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const execFileAsync = promisify(execFile)
const contract = JSON.parse(readFileSync(new URL('../docs/handoffs/C3-PLATFORM.json', import.meta.url), 'utf8'))
const origin = 'http://127.0.0.1:19000'
const paths = { view:'/merchant/applicant/quote-request', withdraw:'/merchant/applicant/quote-request/withdraw' }
const applicantLogin = '/auth/merchant_applicant/merchant-emailpass'
const built = new URL('../apps/backend/.medusa/server/src/modules/merchant-quote/quote.js', import.meta.url)
const stage = process.env.C3_STAGE ?? ''
const requireStorefront = createRequire(new URL('../apps/storefront/package.json', import.meta.url))
const markers = '/tmp/c3-markers.txt'
const mark = value => { appendFileSync(markers, value + '\n'); return value }
const viewKeys = {
  none:['state', 'contactEmail', 'requestKey', 'canRequest', 'nextAt'],
  open:['state', 'contactEmail', 'request'], contacted:['state', 'contactEmail', 'request'],
  closed:['state', 'contactEmail', 'requestKey', 'canRequest', 'nextAt', 'request'],
}
const summaryKeys = ['id', 'status', 'revision', 'createdAt', 'contactedAt', 'closedAt', 'closeReason', 'businessName', 'productSummary',
  'catalogSize', 'stockSource', 'launchWindow', 'note']
const uuid4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const isoMs = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

// Refuses before any connection unless every selector names the disposable proof worker.
export function quoteTarget(env) {
  const url = URL.parse(env.DATABASE_URL ?? '')
  assert.ok(url && url.pathname === '/mq_c2_setup' && url.hostname === 'postgres' && url.search === '?sslmode=disable',
    'the database must be exactly the internal mq_c2_setup service')
  assert.equal(env.C3_WORKER, 'yes', 'run only inside the disposable worker')
  for (const name of Object.keys(env)) assert.ok(!/^PG[A-Z]+$/.test(name), `refusing ambient ${name}`)
  return url.href
}
async function connect() {
  const { Client } = requireStorefront('pg')
  const db = new Client({ connectionString:quoteTarget(process.env) })
  await db.connect()
  return db
}
const privateHeaders = response => {
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow')
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
}
async function call(path, { token, body, raw, method = body === undefined && raw === undefined ? 'GET' : 'POST' } = {}) {
  const payload = raw ?? (body === undefined ? undefined : JSON.stringify(body))
  const response = await fetch(origin + path, { method, redirect:'manual',
    headers:{ ...(token && { authorization:'Bearer ' + token }), ...(payload !== undefined && { 'content-type':'application/json' }) },
    ...(payload !== undefined && { body:payload }) })
  const text = await response.text()
  let json
  try { json = JSON.parse(text) } catch {}
  return { status:response.status, headers:response.headers, text, json }
}

// A valid submission with unique synthetic text; every string is a log-leak marker.
function submission(overrides = {}) {
  const tag = randomBytes(5).toString('hex')
  return { requestKey:randomUUID(), businessName:mark(`Halo Goods ${tag}`), productSummary:mark(`Timber desk accessories ${tag}`),
    catalogSize:'1-10', stockSource:'held', launchWindow:'1-3-months', note:mark(`Synthetic note ${tag}`), consent:true, ...overrides }
}

function viewShape(view) {
  assert.ok(view && viewKeys[view.state], `unknown state ${view?.state}`)
  assert.deepEqual(Object.keys(view).sort(), [...viewKeys[view.state]].sort())
  assert.equal(typeof view.contactEmail, 'string')
  if ('requestKey' in view) {
    assert.match(view.requestKey, uuid4)
    assert.equal(typeof view.canRequest, 'boolean')
    assert.equal(view.canRequest, view.nextAt === null)
    if (view.nextAt !== null) assert.match(view.nextAt, isoMs)
  }
  if (view.request) {
    assert.deepEqual(Object.keys(view.request), summaryKeys)
    assert.equal(view.request.status, view.state)
    assert.match(view.request.createdAt, isoMs)
    assert.equal(view.request.closeReason === null, view.state !== 'closed')
    assert.equal(view.request.closedAt === null, view.state !== 'closed')
  }
}

// ---------------------------------------------------------------------------------------------------------------
test('shared examples are exact and internally consistent', () => {
  for (const [name, view] of Object.entries(contract.get)) viewShape(view), assert.ok(name)
  assert.equal(contract.get['none-rate-limited'].canRequest, false)
  assert.deepEqual(Object.keys(contract.post.request).sort(),
    ['businessName', 'catalogSize', 'consent', 'launchWindow', 'note', 'productSummary', 'requestKey', 'stockSource'])
  assert.deepEqual(contract.post.success.body, { id:contract.get.open.request.id, status:'open' })
  assert.deepEqual(Object.keys(contract.post.withdraw.request), ['id', 'revision'])
  const codes = contract.errors.map(error => error.body?.code).filter(Boolean)
  for (const code of ['INVALID', 'FORBIDDEN', 'REQUEST_REUSED', 'ALREADY_OPEN', 'REVISION_CONFLICT', 'CLOSED', 'TOO_LARGE', 'TOO_MANY', 'UNAVAILABLE']) {
    assert.ok(codes.includes(code), code)
  }
  assert.equal(contract.offer.label, 'Example terms for testing only')
})

test('built module: text rules, submission and withdraw shapes, digest and the rolling allowance', { skip:!existsSync(built) }, async () => {
  const q = await import(built.href)
  // Text: NFC, trimmed, code points, separators and controls refused, line feeds only where allowed.
  assert.equal(q.quoteText('businessName', '  Cafe\u0301 Goods  '), 'Café Goods')
  assert.equal(q.quoteText('businessName', 'A'), null)
  assert.equal(q.quoteText('businessName', 'x'.repeat(80)), 'x'.repeat(80))
  assert.equal(q.quoteText('businessName', 'x'.repeat(81)), null)
  assert.equal(q.quoteText('businessName', '\u{1F331}'.repeat(80)), '\u{1F331}'.repeat(80), 'code points, not UTF-16 units')
  assert.equal(q.quoteText('businessName', 'Two\nlines'), null)
  assert.equal(q.quoteText('businessName', 'Tab\there'), null)
  assert.equal(q.quoteText('businessName', 'Zero\u200Bwidth'), null)
  assert.equal(q.quoteText('businessName', 'Lone \uD800 surrogate'), null)
  assert.equal(q.quoteText('productSummary', 'Line one\r\nLine two here'), 'Line one\nLine two here')
  assert.equal(q.quoteText('productSummary', 'Too short'), null)
  assert.equal(q.quoteText('productSummary', 'Bad\u2028separator text'), null)
  assert.equal(q.quoteText('note', ''), '')
  assert.equal(q.quoteText('note', '   '), '')
  assert.equal(q.quoteText('note', 'n'.repeat(1001)), null)
  assert.equal(q.quoteText('note', 7), null)

  const good = { ...contract.post.request }
  assert.deepEqual(q.parseSubmission(good), { ok:true, value:{ requestKey:good.requestKey, businessName:good.businessName,
    productSummary:good.productSummary, catalogSize:good.catalogSize, stockSource:good.stockSource, launchWindow:good.launchWindow, note:good.note } })
  assert.deepEqual(q.parseSubmission({ ...good, extra:1 }), { ok:false, fields:['form'] })
  assert.deepEqual(q.parseSubmission((({ note, ...rest }) => rest)(good)), { ok:false, fields:['form'] })
  assert.deepEqual(q.parseSubmission([good]), { ok:false, fields:['form'] })
  assert.deepEqual(q.parseSubmission({ ...good, consent:'true' }), { ok:false, fields:['consent'] })
  assert.deepEqual(q.parseSubmission({ ...good, consent:false }), { ok:false, fields:['consent'] })
  assert.deepEqual(q.parseSubmission({ ...good, requestKey:good.requestKey.toUpperCase() }), { ok:false, fields:['requestKey'] })
  assert.deepEqual(q.parseSubmission({ ...good, catalogSize:'200+', stockSource:'Held', launchWindow:'' }),
    { ok:false, fields:['catalogSize', 'stockSource', 'launchWindow'] })
  assert.deepEqual(q.parseSubmission({ ...good, businessName:'', productSummary:'short' }), { ok:false, fields:['businessName', 'productSummary'] })

  assert.deepEqual(q.parseWithdraw(contract.post.withdraw.request), contract.post.withdraw.request)
  for (const bad of [{ id:'mqr_x', revision:1 }, { id:contract.get.open.request.id, revision:0 }, { id:contract.get.open.request.id, revision:'1' },
    { id:contract.get.open.request.id, revision:1, extra:true }, { id:contract.get.open.request.id }]) assert.equal(q.parseWithdraw(bad), null)

  const fields = (({ requestKey, consent, ...rest }) => rest)(q.parseSubmission(good).value)
  assert.equal(q.digest(fields), q.digest({ ...fields }))
  assert.notEqual(q.digest(fields), q.digest({ ...fields, note:'x' }))
  assert.match(q.digest(fields), /^[0-9a-f]{64}$/)

  const now = new Date('2026-12-24T12:00:00.000Z')
  const ago = hours => new Date(now.getTime() - hours * 3_600_000)
  assert.deepEqual(q.allowance([], now), { canRequest:true, nextAt:null })
  assert.deepEqual(q.allowance([ago(1), ago(2)], now), { canRequest:true, nextAt:null })
  assert.deepEqual(q.allowance([ago(1), ago(20), ago(5)], now), { canRequest:false, nextAt:new Date(ago(20).getTime() + 86_400_000).toISOString() })
  assert.deepEqual(q.allowance([ago(1), ago(20), ago(25), ago(5)], now), { canRequest:false, nextAt:new Date(ago(20).getTime() + 86_400_000).toISOString() })
  assert.deepEqual(q.allowance([ago(1), ago(24), ago(5)], now), { canRequest:true, nextAt:null }, 'exactly 24 hours old has left the window')
})

// ---------------------------------------------------------------------------------------------------------------
test('the database has no quote table and no migration record', { skip:stage !== 'absent' }, async () => {
  const db = await connect()
  try {
    assert.deepEqual((await db.query("select to_regclass('public.merchant_quote_request') as t")).rows, [{ t:null }])
    assert.deepEqual((await db.query("select name from mikro_orm_migrations where name like '%20261224000100%'")).rows, [])
  } finally { await db.end() }
})

test('outside the verified proof every quote route is an empty private 404', { skip:stage !== 'closed' }, async () => {
  quoteTarget(process.env)
  assert.equal((await fetch(origin + '/health')).status, 200, 'the probe needs a running backend')
  for (const path of [paths.view, paths.withdraw]) {
    for (const token of [undefined, randomBytes(24).toString('hex')]) {
      for (const request of [{ method:'GET' }, { method:'HEAD' }, { body:contract.post.request }, { raw:'{"requestKey":' },
        { raw:JSON.stringify({ ...contract.post.request, note:'a'.repeat(9_000) }) }]) {
        const response = await call(path, { token, ...request })
        assert.equal(response.status, 404, `${path} ${request.method ?? 'POST'}`)
        assert.equal(response.text, '')
        privateHeaders(response)
      }
    }
  }
  if (process.env.C3_ROWS) {
    const db = await connect()
    try {
      const [{ n }] = (await db.query('select count(*)::int as n from merchant_quote_request')).rows
      assert.equal(n, Number(process.env.C3_ROWS), 'disabling the proof preserves stored requests')
    } finally { await db.end() }
  }
})

test('the built configuration refuses the quote proof on any other database', { skip:stage !== 'refuse' }, () => {
  quoteTarget(process.env)
  const config = new URL('../apps/backend/.medusa/server/', import.meta.url).pathname
  const load = env => {
    const merged = Object.fromEntries(Object.entries({ ...process.env, ...env }).filter(([, value]) => value !== undefined))
    try {
      execFileSync('node', ['-e', "require('./medusa-config.js')"], { cwd:config, env:merged, encoding:'utf8', stdio:['ignore', 'pipe', 'pipe'], timeout:60_000 })
      return true
    } catch { return false }
  }
  const good = { DATABASE_URL:process.env.DATABASE_URL, MERQLOOM_C3_QUOTE_PROOF:'yes' }
  assert.equal(load(good), true)
  assert.equal(load({ ...good, MERQLOOM_C3_QUOTE_PROOF:undefined }), true)
  assert.equal(load({ ...good, DATABASE_URL:process.env.DATABASE_URL.replace('/mq_c2_setup', '/merqloom') }), false)
  assert.equal(load({ ...good, DATABASE_URL:process.env.DATABASE_URL.replace('/mq_c2_setup', '/mq_c3_quote') }), false)
  assert.equal(load({ ...good, DATABASE_URL:'mysql://x/mq_c2_setup' }), false)
})

// ---------------------------------------------------------------------------------------------------------------
async function fixture(db) {
  const query = async (text, values) => (await db.query(text, values)).rows
  const [store] = await query('select id from store where deleted_at is null')
  const applicant = async prefix => {
    const email = mark(`${prefix}-${randomBytes(6).toString('hex')}@c3.example.test`)
    const credentials = { email, password:randomBytes(20).toString('hex') }
    const registered = await call(applicantLogin + '/register', { body:credentials })
    assert.equal(registered.status, 200)
    const created = await call('/merchant/applicant', { body:{}, token:registered.json.token })
    assert.equal(created.status, 200)
    const login = await call(applicantLogin, { body:credentials })
    return { id:created.json.applicant.id, token:login.json.token, email }
  }
  const { createOperator } = await import('./native-admin-test-helper.mjs')
  const ownerEmail = mark(`c3-owner-${randomBytes(6).toString('hex')}@c3.example.test`)
  await createOperator(db, origin, ownerEmail, randomBytes(20).toString('hex'))
  const [owner] = await query('select id from "user" where email=$1 and deleted_at is null', [ownerEmail])
  const activation = (action, id) => execFileAsync('pnpm', ['--dir', 'apps/backend', 'exec', 'medusa', 'exec', './src/scripts/merchant-activation.ts'], {
    env:{ ...process.env, MERQLOOM_ACTIVATION_ACTION:action, MERQLOOM_ACTIVATION_APPLICANT_ID:id,
      MERQLOOM_ACTIVATION_STORE_ID:store.id, MERQLOOM_ACTIVATION_OWNER_ID:owner.id }, timeout:180_000 }).then(() => true, () => false)
  // The operator command, exactly as an operator runs it. Returns parsed stdout, or the failure.
  const operator = async (action, extra = {}) => {
    try {
      const { stdout } = await execFileAsync('pnpm', ['--dir', 'apps/backend', 'exec', 'medusa', 'exec', './src/scripts/merchant-quote.ts'], {
        env:{ ...process.env, MERQLOOM_C3_QUOTE_PROOF:'yes', MERQLOOM_QUOTE_ACTION:action, ...extra }, timeout:180_000 })
      const line = stdout.split('\n').reverse().find(text => text.startsWith('{') || text.startsWith('['))
      return { ok:true, value:JSON.parse(line) }
    } catch (error) { return { ok:false, output:String(error.stdout ?? '') + String(error.stderr ?? '') } }
  }
  const native = async () => (await query(`select (select count(*)::int from product) products, (select count(*)::int from cart) carts,
    (select count(*)::int from "order") orders, (select count(*)::int from merchant_activation) activations,
    (select count(*)::int from store) stores, (select count(*)::int from customer) customers`))[0]
  return { query, store, applicant, activation, operator, native }
}

test('Quote request v1 against the real backend', { skip:stage !== 'api', timeout:2_400_000 }, async t => {
  const db = await connect()
  const f = await fixture(db)
  const nativeBefore = await f.native()
  try {
    const waiting = await f.applicant('c3-waiting')

    await t.test('credentials: missing, malformed and foreign tokens are 401 with private headers; HEAD mirrors GET', async () => {
      for (const token of [undefined, 'not-a-token', randomBytes(24).toString('hex')]) {
        const response = await call(paths.view, { token })
        assert.equal(response.status, 401)
        assert.deepEqual(response.json, { code:'EXPIRED' })
        privateHeaders(response)
        assert.equal((await call(paths.withdraw, { token, body:contract.post.withdraw.request })).status, 401)
      }
      const get = await call(paths.view, { token:waiting.token })
      const head = await call(paths.view, { token:waiting.token, method:'HEAD' })
      assert.equal(head.status, get.status)
      assert.equal(head.text, '')
      privateHeaders(head)
      for (const method of ['PUT', 'DELETE', 'PATCH']) assert.ok([404, 405].includes((await call(paths.view, { token:waiting.token, method })).status), method)
      assert.equal((await call(paths.withdraw, { token:waiting.token })).status, 404, 'withdraw has no read method')
    })

    await t.test('none: a waiting applicant sees the contact address, a fresh key and the allowance; GET never writes', async () => {
      const first = await call(paths.view, { token:waiting.token })
      assert.equal(first.status, 200)
      privateHeaders(first)
      viewShape(first.json)
      assert.deepEqual({ ...first.json, requestKey:'k' }, { state:'none', contactEmail:waiting.email, requestKey:'k', canRequest:true, nextAt:null })
      const second = await call(paths.view, { token:waiting.token })
      assert.notEqual(second.json.requestKey, first.json.requestKey)
      assert.deepEqual(await f.query('select count(*)::int as n from merchant_quote_request where applicant_id=$1', [waiting.id]), [{ n:0 }])
    })

    await t.test('validation: field codes, exact keys, consent, malformed and oversized bodies write nothing', async () => {
      const base = submission()
      const cases = [
        [{ ...base, businessName:'x' }, ['businessName']],
        [{ ...base, businessName:'Two\nlines' }, ['businessName']],
        [{ ...base, productSummary:'tiny' }, ['productSummary']],
        [{ ...base, note:'n'.repeat(1001) }, ['note']],
        [{ ...base, catalogSize:'huge' }, ['catalogSize']],
        [{ ...base, stockSource:'dropship' }, ['stockSource']],
        [{ ...base, launchWindow:'soon' }, ['launchWindow']],
        [{ ...base, consent:false }, ['consent']],
        [{ ...base, requestKey:'not-a-uuid' }, ['requestKey']],
        [{ ...base, extra:'x' }, ['form']],
        [(({ consent, ...rest }) => rest)(base), ['form']],
      ]
      for (const [body, fields] of cases) {
        const response = await call(paths.view, { token:waiting.token, body })
        assert.equal(response.status, 400, JSON.stringify(fields))
        assert.deepEqual(response.json, { code:'INVALID', fields })
        privateHeaders(response)
      }
      const malformed = await call(paths.view, { token:waiting.token, raw:'{"requestKey":' })
      assert.deepEqual([malformed.status, malformed.json], [400, { code:'INVALID', fields:['form'] }])
      const large = await call(paths.view, { token:waiting.token, raw:JSON.stringify({ ...base, note:'n'.repeat(9_000) }) })
      assert.deepEqual([large.status, large.json], [413, { code:'TOO_LARGE' }])
      assert.deepEqual(await f.query('select count(*)::int as n from merchant_quote_request'), [{ n:0 }])
    })

    let open
    await t.test('submit: 200 with id and status only; normalised values; replay returns the original; reuse and a second request conflict', async () => {
      const body = submission({ businessName:'  Cafe\u0301 Halo  ', productSummary:'Desk goods\r\nin two finishes ' + mark(randomBytes(4).toString('hex')), note:'' })
      const created = await call(paths.view, { token:waiting.token, body })
      assert.equal(created.status, 200, created.text)
      assert.deepEqual(Object.keys(created.json), ['id', 'status'])
      assert.match(created.json.id, /^mqr_[0-9A-Z]{20,40}$/)
      assert.equal(created.json.status, 'open')
      open = { ...created.json, body }
      const view = (await call(paths.view, { token:waiting.token })).json
      viewShape(view)
      assert.equal(view.state, 'open')
      assert.equal(view.request.id, created.json.id)
      assert.equal(view.request.revision, 1)
      assert.equal(view.request.businessName, 'Café Halo')
      assert.equal(view.request.productSummary, body.productSummary.replace('\r\n', '\n'))
      assert.equal(view.request.note, '')
      // The same reviewed submission (with a different spelling that normalises identically) replays its original result.
      for (const replay of [body, { ...body, businessName:'Café Halo' }]) {
        const again = await call(paths.view, { token:waiting.token, body:replay })
        assert.deepEqual([again.status, again.json], [200, created.json])
      }
      const reused = await call(paths.view, { token:waiting.token, body:{ ...body, note:'different' } })
      assert.deepEqual([reused.status, reused.json], [409, { code:'REQUEST_REUSED' }])
      const second = await call(paths.view, { token:waiting.token, body:submission() })
      assert.deepEqual([second.status, second.json], [409, { code:'ALREADY_OPEN' }])
      const other = await f.applicant('c3-other')
      const stolen = await call(paths.view, { token:other.token, body })
      assert.deepEqual([stolen.status, stolen.json], [409, { code:'REQUEST_REUSED' }], 'a key never crosses applicants')
      assert.equal((await call(paths.view, { token:other.token })).json.state, 'none', 'the other applicant sees nothing')
      assert.deepEqual(await f.query('select count(*)::int as n from merchant_quote_request'), [{ n:1 }])
    })

    await t.test('concurrency: simultaneous first submissions converge on one active request', async () => {
      const racer = await f.applicant('c3-racer')
      const results = await Promise.all(Array.from({ length:6 }, () => call(paths.view, { token:racer.token, body:submission() })))
      const statuses = results.map(result => result.status).sort()
      assert.deepEqual(statuses, [200, 409, 409, 409, 409, 409], JSON.stringify(results.map(r => r.json)))
      for (const result of results.filter(r => r.status === 409)) assert.deepEqual(result.json, { code:'ALREADY_OPEN' })
      assert.deepEqual(await f.query(`select count(*)::int as n from merchant_quote_request where applicant_id=$1 and status in ('open','contacted')`, [racer.id]), [{ n:1 }])
    })

    await t.test('operator: list without contact data, show with it, exact revisions, safe repeats, then contacted and closed reach the merchant', async () => {
      const list = await f.operator('list')
      assert.ok(list.ok, list.output)
      const item = list.value.find(entry => entry.id === open.id)
      assert.deepEqual(Object.keys(item), ['id', 'createdAt', 'status', 'revision', 'businessName', 'catalogSize', 'stockSource', 'launchWindow'])
      assert.ok(!JSON.stringify(list.value).includes('@'), 'the list carries no contact address')
      const shown = await f.operator('show', { MERQLOOM_QUOTE_ID:open.id })
      assert.ok(shown.ok, shown.output)
      assert.deepEqual(shown.value.contact, { email:waiting.email, verified:false })
      assert.equal((await f.operator('show', { MERQLOOM_QUOTE_ID:'mqr_' + 'Z'.repeat(26) })).ok, false)
      assert.equal((await f.operator('contacted', { MERQLOOM_QUOTE_ID:open.id, MERQLOOM_QUOTE_REVISION:'2' })).ok, false, 'stale revision')
      assert.equal((await f.operator('close', { MERQLOOM_QUOTE_ID:open.id, MERQLOOM_QUOTE_REVISION:'1', MERQLOOM_QUOTE_REASON:'withdrawn' })).ok, false,
        'the operator cannot withdraw for the merchant')
      assert.equal((await f.operator('close', { MERQLOOM_QUOTE_ID:open.id, MERQLOOM_QUOTE_REVISION:'1', MERQLOOM_QUOTE_REASON:'no-response' })).ok, false,
        'no-response means the merchant did not answer a contact, so it needs a contacted request')
      const contacted = await f.operator('contacted', { MERQLOOM_QUOTE_ID:open.id, MERQLOOM_QUOTE_REVISION:'1' })
      assert.deepEqual(contacted.value, { id:open.id, result:'applied' })
      assert.deepEqual((await f.operator('contacted', { MERQLOOM_QUOTE_ID:open.id, MERQLOOM_QUOTE_REVISION:'1' })).value, { id:open.id, result:'repeated' })
      let view = (await call(paths.view, { token:waiting.token })).json
      viewShape(view)
      assert.equal(view.state, 'contacted')
      assert.equal(view.request.revision, 2)
      assert.match(view.request.contactedAt, isoMs)
      assert.equal((await f.operator('contacted', { MERQLOOM_QUOTE_ID:open.id, MERQLOOM_QUOTE_REVISION:'2' })).ok, false, 'contacted twice')
      const closed = await f.operator('close', { MERQLOOM_QUOTE_ID:open.id, MERQLOOM_QUOTE_REVISION:'2', MERQLOOM_QUOTE_REASON:'quoted' })
      assert.deepEqual(closed.value, { id:open.id, result:'applied' })
      view = (await call(paths.view, { token:waiting.token })).json
      viewShape(view)
      assert.equal(view.state, 'closed')
      assert.equal(view.request.closeReason, 'quoted')
      assert.deepEqual([view.canRequest, view.nextAt], [true, null])
      assert.ok(!(await f.operator('list')).value.some(entry => entry.id === open.id), 'closed requests leave the list')
      // A closed request replays its original submission result; a new key may start a new request.
      assert.deepEqual((await call(paths.view, { token:waiting.token, body:open.body })).json, { id:open.id, status:'open' })
    })

    await t.test('withdraw: exact revision, final, foreign or unknown IDs are not found', async () => {
      const person = await f.applicant('c3-withdraw')
      const created = (await call(paths.view, { token:person.token, body:submission() })).json
      const stale = await call(paths.withdraw, { token:person.token, body:{ id:created.id, revision:2 } })
      assert.deepEqual([stale.status, stale.json], [409, { code:'REVISION_CONFLICT' }])
      const stranger = await f.applicant('c3-stranger')
      const foreign = await call(paths.withdraw, { token:stranger.token, body:{ id:created.id, revision:1 } })
      assert.deepEqual([foreign.status, foreign.json], [404, { code:'NOT_FOUND' }])
      for (const body of [{ id:created.id }, { id:created.id, revision:'1' }, { id:'other', revision:1 }]) {
        assert.deepEqual((await call(paths.withdraw, { token:person.token, body })).json, { code:'INVALID', fields:['form'] })
      }
      const done = await call(paths.withdraw, { token:person.token, body:{ id:created.id, revision:1 } })
      assert.deepEqual([done.status, done.json], [200, { id:created.id, status:'closed', closeReason:'withdrawn' }])
      privateHeaders(done)
      const again = await call(paths.withdraw, { token:person.token, body:{ id:created.id, revision:2 } })
      assert.deepEqual([again.status, again.json], [409, { code:'CLOSED' }])
      const view = (await call(paths.view, { token:person.token })).json
      assert.deepEqual([view.state, view.request.closeReason], ['closed', 'withdrawn'])
    })

    await t.test('a withdraw racing an operator transition on the same revision: exactly one wins', async () => {
      const person = await f.applicant('c3-race')
      const created = (await call(paths.view, { token:person.token, body:submission() })).json
      const [withdraw, operator] = await Promise.all([
        call(paths.withdraw, { token:person.token, body:{ id:created.id, revision:1 } }),
        f.operator('contacted', { MERQLOOM_QUOTE_ID:created.id, MERQLOOM_QUOTE_REVISION:'1' }),
      ])
      const wins = [withdraw.status === 200, operator.ok && operator.value.result === 'applied'].filter(Boolean).length
      assert.equal(wins, 1, JSON.stringify([withdraw.json, operator]))
      if (withdraw.status !== 200) assert.deepEqual(withdraw.json, { code:'REVISION_CONFLICT' })
      const [row] = await f.query('select status, revision from merchant_quote_request where id=$1', [created.id])
      assert.equal(row.revision, 2)
    })

    await t.test('rolling limit: three requests in 24 hours, withdrawn ones counted; the fourth is 429 and GET shows when', async () => {
      const busy = await f.applicant('c3-limit')
      for (let i = 0; i < 3; i++) {
        const created = (await call(paths.view, { token:busy.token, body:submission() })).json
        assert.equal(created.status, 'open')
        assert.equal((await call(paths.withdraw, { token:busy.token, body:{ id:created.id, revision:1 } })).status, 200)
      }
      const fourth = await call(paths.view, { token:busy.token, body:submission() })
      assert.deepEqual([fourth.status, fourth.json], [429, { code:'TOO_MANY' }])
      const view = (await call(paths.view, { token:busy.token })).json
      viewShape(view)
      const [{ first }] = await f.query(`select to_char((min(created_at) + interval '24 hours') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as first
        from merchant_quote_request where applicant_id=$1`, [busy.id])
      assert.deepEqual([view.state, view.canRequest], ['closed', false])
      assert.ok(Math.abs(Date.parse(view.nextAt) - Date.parse(first)) <= 1, `${view.nextAt} vs ${first}`)
      // Moving the oldest request out of the window (a direct disposable fixture write) restores the allowance.
      await f.query(`update merchant_quote_request set created_at = created_at - interval '25 hours' where id = (
        select id from merchant_quote_request where applicant_id=$1 order by created_at limit 1)`, [busy.id])
      const after = (await call(paths.view, { token:busy.token })).json
      assert.deepEqual([after.canRequest, after.nextAt], [true, null])
      assert.equal((await call(paths.view, { token:busy.token, body:submission() })).status, 200)
    })

    await t.test('assigned applicants may request; revoked access is 403 for read, submit and withdraw', async () => {
      const assigned = await f.applicant('c3-assigned')
      assert.equal(await f.activation('assign', assigned.id), true)
      const created = await call(paths.view, { token:assigned.token, body:submission() })
      assert.equal(created.status, 200, created.text)
      assert.equal(await f.activation('revoke', assigned.id), true)
      for (const request of [{}, { body:submission() }]) {
        const response = await call(paths.view, { token:assigned.token, ...request })
        assert.deepEqual([response.status, response.json], [403, { code:'FORBIDDEN' }])
        privateHeaders(response)
      }
      const withdraw = await call(paths.withdraw, { token:assigned.token, body:{ id:created.json.id, revision:1 } })
      assert.deepEqual([withdraw.status, withdraw.json], [403, { code:'FORBIDDEN' }])
    })

    await t.test('stored rows outside the contract fail closed with 503 and no data', async () => {
      const broken = await f.applicant('c3-broken')
      const created = (await call(paths.view, { token:broken.token, body:submission() })).json
      await f.query("update merchant_quote_request set business_name = ' padded' where id=$1", [created.id])
      const response = await call(paths.view, { token:broken.token })
      assert.equal(response.status, 503)
      assert.deepEqual(response.json, { code:'UNAVAILABLE' })
      await f.query("update merchant_quote_request set business_name = 'Repaired name' where id=$1", [created.id])
    })

    await t.test('no native commerce, store or activation data changed except the one disposable assignment', async () => {
      const after = await f.native()
      assert.deepEqual({ ...after, activations:after.activations - 1 }, nativeBefore)
    })
  } finally { await db.end() }
})
