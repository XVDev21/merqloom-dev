// C2-P-S · Presentation v1 producer tests (docs/handoffs/C2-PRESENTATION.md, C2-PRESENTATION.json).
// Runs only inside the worker that scripts/c2-integration-runner.mjs starts on a disposable internal network.
//   (no stage)            pure checks of the built module and the shared examples; skipped without a backend build
//   C2_P_STAGE=absent     the database has no presentation table and no migration record
//   C2_P_STAGE=closed     every presentation route is an empty private 404 before authentication
//                         (C2_P_ROWS=<n> also asserts that n stored drafts are preserved)
//   C2_P_STAGE=refuse     the built configuration refuses the proof on any other database
//   C2_P_STAGE=api        the full producer suite against the real backend with both proofs and markers
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const execFileAsync = promisify(execFile)

const contract = JSON.parse(readFileSync(new URL('../docs/handoffs/C2-PRESENTATION.json', import.meta.url), 'utf8'))
const origin = 'http://127.0.0.1:19000'
const paths = { presentation:'/merchant/applicant/presentation', preview:'/merchant/applicant/preview', setup:'/merchant/applicant/setup' }
const applicantLogin = '/auth/merchant_applicant/merchant-emailpass'
const built = new URL('../apps/backend/.medusa/server/src/modules/merchant-presentation/presentation.js', import.meta.url)
const stage = process.env.C2_P_STAGE ?? ''
const requireStorefront = createRequire(new URL('../apps/storefront/package.json', import.meta.url))

// Refuses before any connection unless every selector names the disposable proof worker.
export function presentationTarget(env) {
  const url = URL.parse(env.DATABASE_URL ?? '')
  assert.ok(url && url.pathname === '/mq_c2_setup' && url.hostname === 'postgres' && url.search === '?sslmode=disable',
    'the database must be exactly the internal mq_c2_setup service')
  assert.equal(env.MERQLOOM_BOOTSTRAP_PROFILE, 'commercial')
  assert.equal(env.C2_I_WORKER, 'yes', 'run only inside the disposable worker')
  for (const name of Object.keys(env)) assert.ok(!/^PG[A-Z]+$/.test(name), `refusing ambient ${name}`)
  return url.href
}
const markerSql = `select current_database() as name,
  exists (select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase where d.datname = current_database()
    and s.setrole = 0 and 'merqloom.c2_setup=enabled' = any(s.setconfig)) as setup,
  exists (select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase where d.datname = current_database()
    and s.setrole = 0 and 'merqloom.c2_presentation=enabled' = any(s.setconfig)) as presentation`

async function connect() {
  const { Client } = requireStorefront('pg')
  const db = new Client({ connectionString:presentationTarget(process.env) })
  await db.connect()
  return db
}

const privateHeaders = response => {
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow')
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
}
async function call(path, { token, body, raw, method = body === undefined && raw === undefined ? 'GET' : 'POST', type = 'application/json' } = {}) {
  const payload = raw ?? (body === undefined ? undefined : JSON.stringify(body))
  const response = await fetch(origin + path, { method, redirect:'manual',
    headers:{ ...(token && { authorization:'Bearer ' + token }), ...(payload !== undefined && { 'content-type':type }) },
    ...(payload !== undefined && { body:payload }) })
  const text = await response.text()
  let json
  try { json = JSON.parse(text) } catch {}
  return { status:response.status, headers:response.headers, text, json }
}

// ---------------------------------------------------------------------------------------------------------------
test('shared examples are exact and internally consistent', () => {
  assert.deepEqual(Object.keys(contract), ['waiting', 'unavailable', 'nameRequired', 'emptyDraft', 'save', 'saved', 'emptyPreview',
    'populatedPreview', 'invalid', 'expired', 'forbidden', 'conflict', 'tooLarge', 'failure'])
  assert.deepStrictEqual(contract.conflict.current, contract.saved)
  const { catalog } = contract.populatedPreview
  assert.equal(catalog.eligibleVariants, catalog.products.reduce((sum, product) => sum + product.total, 0))
})

test('built module: text rules, save body, catalog shaping and consistency', { skip:!existsSync(built) }, () => {
  const p = createRequire(import.meta.url)(built.pathname)
  // The contract's reference cases, against the shipped validator.
  for (const [field, limit] of [['tagline', 120], ['introduction', 600]]) {
    for (const unit of ['a', '🌱', 'e\u0301']) {
      const atLimit = unit.repeat(limit)
      assert.equal(p.presentationText(field, ' ' + atLimit + ' '), atLimit.normalize('NFC'))
      assert.equal(p.presentationText(field, atLimit + unit), null)
    }
    for (const bad of ['\t', '\r', '\u202e', '\u200b', '\u200d', '\u2028', '\u2029', '\ud800', '\ufeff']) {
      assert.equal(p.presentationText(field, bad + 'shop'), null)
      assert.equal(p.presentationText(field, 'sh' + bad + 'op'), null)
      assert.equal(p.presentationText(field, 'shop' + bad), null)
    }
    assert.equal(p.presentationText(field, ''), '')
    assert.equal(p.presentationText(field, 7), null)
  }
  assert.equal(p.presentationText('introduction', 'A\r\nB'), 'A\nB')
  assert.equal(p.presentationText('introduction', 'A\n\n\nB'), 'A\n\n\nB')
  assert.equal(p.presentationText('tagline', 'A\nB'), null)

  assert.deepEqual(p.parseSave(contract.save), { ok:true, revision:0, fields:{ tagline:contract.save.tagline,
    introduction:contract.save.introduction, preset:'sage' } })
  const field = body => p.parseSave(body).field
  for (const body of [null, [], 'x', {}, { ...contract.save, extra:1 }, (({ preset, ...rest }) => rest)(contract.save)]) assert.equal(field(body), 'form')
  for (const revision of [-1, 1.5, '1', 2147483647, Number.MAX_SAFE_INTEGER + 1, null]) assert.equal(field({ ...contract.save, revision }), 'revision')
  assert.equal(p.parseSave({ ...contract.save, revision:2147483646 }).ok, true)
  assert.equal(field({ ...contract.save, tagline:'a'.repeat(121) }), 'tagline')
  assert.equal(field({ ...contract.save, introduction:'a'.repeat(601) }), 'introduction')
  for (const preset of ['ink', 'Sage', '', null]) assert.equal(field({ ...contract.save, preset }), 'preset')

  const variant = (product, title, amount, id = randomUUID()) => ({ id, title, amount, product })
  const product = (handle, title = handle) => ({ id:'prod_' + handle, handle, title })
  const eligible = candidates => ({ regionOk:true, drafts:0, published:1, eligible:candidates.length, price:null, stock:null, candidates })
  const tray = product('desk-tray', 'Desk Tray')
  const shaped = p.previewCatalog(eligible([variant(tray, 'Walnut', 18.5), variant(tray, 'Natural', 12.34)]))
  assert.deepStrictEqual(shaped, contract.populatedPreview.catalog)
  assert.equal(p.previewConsistent(shaped), true)
  const many = Array.from({ length:25 }, (_, index) => product('p-' + String(index).padStart(2, '0')))
  const wide = product('a-wide')
  const big = p.previewCatalog(eligible([...many.map(item => variant(item, 'Only', 1)),
    ...['E', 'D', 'C', 'B', 'A'].map(title => variant(wide, title, 2))]))
  assert.equal(big.eligibleProducts, 26)
  assert.equal(big.eligibleVariants, 30)
  assert.equal(big.shown, 24)
  assert.deepEqual(big.products[0], { title:'a-wide', total:5, shown:4, variants:['A', 'B', 'C', 'D'].map(title =>
    ({ title, currency:'usd', amount:2, available:true })) })
  assert.equal(big.products.at(-1).title, 'p-22')
  assert.equal(p.previewConsistent(big), true)
  for (const [reason, step] of [['REGION_NOT_PH_USD', 'region'], ['PRODUCT_REQUIRED', 'product'], ['DRAFT_ONLY', 'price'],
    ['PRICE_MISSING_USD', 'price'], ['STOCK_NONE', 'stock']]) {
    const catalog = step === 'region' ? { ...eligible([]), regionOk:false, price:'REGION_NOT_PH_USD' }
      : step === 'stock' ? { ...eligible([]), stock:reason } : { ...eligible([]), price:reason }
    const view = p.previewCatalog(catalog)
    assert.deepEqual([view.firstStep, view.reason], [step, reason])
    assert.equal(p.previewConsistent(view), true)
  }
  // Contradictions are rejected.
  const broken = [
    { ...shaped, eligibleVariants:3 }, { ...shaped, shown:0 }, { ...shaped, firstStep:'stock', reason:'STOCK_NONE' },
    { ...contract.emptyPreview.catalog, reason:'STOCK_REQUIRED' }, { ...contract.emptyPreview.catalog, firstStep:'stock' },
    { ...contract.emptyPreview.catalog, firstStep:null, reason:null }, { ...shaped, eligibleProducts:-1 },
    { ...shaped, products:[{ ...shaped.products[0], shown:1 }] },
    { ...big, eligibleVariants:big.products.reduce((sum, item) => sum + item.total, 0) },
  ]
  for (const view of broken) assert.equal(p.previewConsistent(view), false)
  assert.throws(() => p.previewCatalog(eligible([variant(product('x', ' '), 'A', 1)])))
  assert.throws(() => p.previewCatalog(eligible([variant(tray, 'A', Number.NaN)])))
})

// ---------------------------------------------------------------------------------------------------------------
test('the database has no presentation table and no migration record', { skip:stage !== 'absent' }, async () => {
  const db = await connect()
  try {
    const query = async text => (await db.query(text)).rows
    assert.deepEqual(await query("select to_regclass('public.merchant_presentation_draft') as t"), [{ t:null }])
    const [{ exists }] = await query("select to_regclass('public.mikro_orm_migrations') is not null as exists")
    assert.equal(exists, true, 'the native migration ledger exists')
    assert.deepEqual(await query("select name from mikro_orm_migrations where name like '%20261221000100%'"), [])
  } finally { await db.end() }
})

test('outside the verified proof every presentation route is an empty private 404', { skip:stage !== 'closed' }, async () => {
  presentationTarget(process.env)
  assert.equal((await fetch(origin + '/health')).status, 200, 'the probe needs a running backend')
  for (const path of [paths.presentation, paths.preview]) {
    for (const token of [undefined, randomBytes(24).toString('hex')]) {
      for (const request of [{ method:'GET' }, { method:'HEAD' }, { body:contract.save }, { raw:'{"revision":' },
        { raw:JSON.stringify({ ...contract.save, introduction:'a'.repeat(17_000) }) }]) {
        const response = await call(path, { token, ...request })
        assert.equal(response.status, 404, `${path} ${request.method ?? 'POST'}`)
        assert.equal(response.text, '')
        privateHeaders(response)
      }
    }
  }
  if (process.env.C2_P_ROWS) {
    const db = await connect()
    try {
      const [{ n }] = (await db.query('select count(*)::int as n from merchant_presentation_draft')).rows
      assert.equal(n, Number(process.env.C2_P_ROWS), 'disabling the proof preserves stored drafts')
    } finally { await db.end() }
  }
})

test('the built configuration refuses the presentation proof on any other database', { skip:stage !== 'refuse' }, () => {
  presentationTarget(process.env)
  // Module paths in the configuration resolve from the built server directory, as `medusa start` runs there.
  const config = new URL('../apps/backend/.medusa/server/', import.meta.url).pathname
  // The worker's own environment with only the keys under test changed; the reason is kept for a failure message.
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
  const good = { DATABASE_URL:process.env.DATABASE_URL, MERQLOOM_BOOTSTRAP_PROFILE:'commercial', MERQLOOM_C2_SETUP_PROOF:'yes', MERQLOOM_C2_PRESENTATION_PROOF:'yes' }
  assert.equal(load(good), true, load.last)
  assert.equal(load({ ...good, MERQLOOM_C2_PRESENTATION_PROOF:undefined }), true, load.last)
  assert.equal(load({ ...good, DATABASE_URL:process.env.DATABASE_URL.replace('/mq_c2_setup', '/merqloom') }), false)
  assert.equal(load({ ...good, DATABASE_URL:'mysql://postgres/mq_c2_setup' }), false)
  assert.equal(load({ ...good, MERQLOOM_BOOTSTRAP_PROFILE:'demo' }), false)
})

// ---------------------------------------------------------------------------------------------------------------
test('Presentation v1 against the real backend', { skip:stage !== 'api', timeout:2_400_000 }, async t => {
  const db = await connect()
  const query = async (text, values) => (await db.query(text, values)).rows
  const { Client } = requireStorefront('pg')
  try {
    assert.deepEqual((await query(markerSql))[0], { name:'mq_c2_setup', setup:true, presentation:true })
    assert.deepEqual(await query(`select (select count(*)::int from product) products, (select count(*)::int from merchant_activation) activations,
      (select count(*)::int from merchant_presentation_draft) drafts`), [{ products:0, activations:0, drafts:0 }], 'needs a fresh install')
    const [store] = await query('select id, default_sales_channel_id as channel, default_region_id as region from store where deleted_at is null')

    const send = async (path, options) => { const response = await call(path, options); privateHeaders(response); return response }
    const expect = async (path, token, status, expected, options = {}) => {
      const response = await send(path, { token, ...options })
      assert.equal(response.status, status, `${path}: ${response.text}`)
      assert.deepStrictEqual(response.json, expected, path)
      if (!options.body && !options.raw) {
        const head = await send(path, { token, method:'HEAD' })
        assert.equal(head.status, status, 'HEAD mirrors GET')
        assert.equal(head.text, '')
      }
      return response.json
    }
    const draft = token => send(paths.presentation, { token })
    const preview = token => send(paths.preview, { token })
    const save = (token, body) => send(paths.presentation, { token, body })
    const email = prefix => `${prefix}-${randomBytes(6).toString('hex')}@example.test`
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
    const ownerEmail = email('c2p-owner')
    const operator = await createOperator(db, origin, ownerEmail, randomBytes(20).toString('hex'))
    const [owner] = await query('select id from "user" where email=$1 and deleted_at is null', [ownerEmail])
    const admin = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
      const response = await call(path, { method, token:operator, body })
      assert.ok(response.status >= 200 && response.status < 300, `${method} ${path} -> ${response.status} ${response.text.slice(0, 300)}`)
      return response.json
    }
    // Asynchronous, so pooled keep-alive sockets the backend closes meanwhile are noticed rather than reused.
    const operate = (action, id) => execFileAsync('pnpm', ['--dir', 'apps/backend', 'exec', 'medusa', 'exec', './src/scripts/merchant-activation.ts'], {
      env:{ ...process.env, MERQLOOM_ACTIVATION_ACTION:action, MERQLOOM_ACTIVATION_APPLICANT_ID:id,
        MERQLOOM_ACTIVATION_STORE_ID:store.id, MERQLOOM_ACTIVATION_OWNER_ID:owner.id }, timeout:180_000 }).then(() => true, () => false)
    const a = await applicant('c2p-a')
    const b = await applicant('c2p-b')
    const nameSave = async (name, revision) => {
      const response = await call('/merchant/applicant/activation', { token:a.token, body:{ name, revision } })
      assert.equal(response.status, 200, response.text)
      return response.json.revision
    }
    const setupView = async () => {
      const response = await call(paths.setup, { token:a.token })
      assert.equal(response.status, 200, response.text)
      return response.json
    }
    const bWaits = async () => {
      await expect(paths.presentation, b.token, 200, contract.waiting)
      await expect(paths.preview, b.token, 200, contract.waiting)
    }

    await t.test('credentials: missing, malformed, expired, operator and customer', async () => {
      const jwt = claims => {
        const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
        const unsigned = encode({ alg:'HS256', typ:'JWT' }) + '.' + encode(claims)
        return unsigned + '.' + createHmac('sha256', process.env.JWT_SECRET).update(unsigned).digest('base64url')
      }
      const [identity] = await query("select id from auth_identity where app_metadata->>'merchant_applicant_id' = $1", [a.id])
      const now = Math.floor(Date.now() / 1000)
      const expired = jwt({ actor_id:a.id, actor_type:'merchant_applicant', auth_identity_id:identity.id,
        app_metadata:{ merchant_applicant_id:a.id }, iat:now - 7200, exp:now - 3600 })
      const customer = await call('/auth/customer/emailpass/register', { body:{ email:email('c2p-customer'), password:randomBytes(20).toString('hex') } })
      for (const token of [undefined, 'not-a-token', expired, operator, customer.json.token]) {
        await expect(paths.presentation, token, 401, contract.expired)
        await expect(paths.preview, token, 401, contract.expired)
        await expect(paths.presentation, token, 401, contract.expired, { body:contract.save })
      }
    })

    await t.test('waiting applicants receive only version and status, and cannot save', async () => {
      await bWaits()
      await expect(paths.presentation, a.token, 200, contract.waiting)
      await expect(paths.preview, a.token, 200, contract.waiting)
      await expect(paths.presentation, a.token, 403, contract.forbidden, { body:contract.save })
    })

    assert.equal(await operate('assign', a.id), true)
    assert.equal(await operate('assign', b.id), false, 'B cannot claim the assigned Store')

    await t.test('an unnamed shop requires the name first', async () => {
      await expect(paths.presentation, a.token, 200, contract.nameRequired)
      await expect(paths.preview, a.token, 200, contract.nameRequired)
      await expect(paths.presentation, a.token, 403, contract.forbidden, { body:contract.save })
      await bWaits()
    })

    assert.equal(await nameSave(contract.emptyDraft.name.split(' ')[0], 0), 1)
    assert.equal(await nameSave(contract.emptyDraft.name, 1), contract.emptyDraft.nameRevision)

    await t.test('the empty draft, the first save, a lost-response replay and the empty preview', async () => {
      await expect(paths.presentation, a.token, 200, contract.emptyDraft)
      const zero = { ...contract.save, tagline:'', introduction:'' }
      await expect(paths.presentation, a.token, 200, contract.emptyDraft, { body:zero })
      assert.deepEqual(await query('select count(*)::int as n from merchant_presentation_draft'), [{ n:0 }], 'an identical no-op writes no row')
      await expect(paths.presentation, a.token, 200, contract.saved, { body:contract.save })
      await expect(paths.presentation, a.token, 200, contract.saved, { body:contract.save })
      await expect(paths.presentation, a.token, 200, contract.saved)
      await expect(paths.preview, a.token, 200, contract.emptyPreview)
      assert.deepEqual(await query('select count(*)::int as n from merchant_presentation_draft'), [{ n:1 }])
      await bWaits()
    })

    await t.test('stale, future and invalid saves never change the stored version', async () => {
      const stored = async () => (await query('select revision, tagline, introduction, preset, updated_at from merchant_presentation_draft'))[0]
      const before = await stored()
      const different = { ...contract.save, tagline:'Another line' }
      await expect(paths.presentation, a.token, 409, contract.conflict, { body:different })
      await expect(paths.presentation, a.token, 409, contract.conflict, { body:{ ...contract.save, revision:5 } })
      const invalid = async (fieldName, body) => {
        const response = await save(a.token, body)
        assert.equal(response.status, 400, JSON.stringify(body).slice(0, 80))
        assert.deepStrictEqual(response.json, { code:'INVALID_PRESENTATION', field:fieldName })
        return response
      }
      await expect(paths.presentation, a.token, 400, contract.invalid, { body:{ ...different, revision:1, tagline:'a'.repeat(121) } })
      for (const unit of ['🌱', 'e\u0301']) {
        await invalid('tagline', { ...different, revision:1, tagline:unit.repeat(121) })
        await invalid('introduction', { ...different, revision:1, introduction:unit.repeat(601) })
      }
      for (const bad of ['\t', '\u202e', '\u200b', '\u200d', '\u2028', '\ufeff']) {
        await invalid('tagline', { ...different, revision:1, tagline:'shop' + bad })
        await invalid('introduction', { ...different, revision:1, introduction:bad + 'shop' })
      }
      await invalid('tagline', { ...different, revision:1, tagline:'A\nB' })
      for (const revision of [-1, 1.5, '1', 2147483647]) await invalid('revision', { ...different, revision })
      await invalid('preset', { ...different, revision:1, preset:'ink' })
      for (const body of [{ ...different, revision:1, extra:true }, (({ preset, ...rest }) => rest)(different), [different]]) await invalid('form', body)
      for (const raw of ['{"revision":', 'null', '"text"']) {
        const response = await send(paths.presentation, { token:a.token, raw })
        assert.equal(response.status, 400, raw)
        assert.deepStrictEqual(response.json, { code:'INVALID_PRESENTATION', field:'form' })
      }
      const plain = await send(paths.presentation, { token:a.token, raw:JSON.stringify(different), type:'text/plain' })
      assert.equal(plain.status, 400)
      assert.deepStrictEqual(plain.json, { code:'INVALID_PRESENTATION', field:'form' })
      // 16 KiB is the JSON body limit: padding with insignificant whitespace keeps the body valid.
      const sized = bytes => { const body = JSON.stringify({ ...contract.save, revision:1 }); return body.slice(0, -1) + ' '.repeat(bytes - Buffer.byteLength(body)) + '}' }
      const atLimit = await send(paths.presentation, { token:a.token, raw:sized(16 * 1024) })
      assert.equal(atLimit.status, 200, atLimit.text)
      const over = await send(paths.presentation, { token:a.token, raw:sized(16 * 1024 + 1) })
      assert.equal(over.status, 413)
      assert.deepStrictEqual(over.json, contract.tooLarge)
      const unauthenticatedOver = await send(paths.presentation, { raw:sized(16 * 1024 + 1) })
      assert.equal(unauthenticatedOver.status, 413, 'the size limit applies before authentication and reveals nothing')
      assert.deepStrictEqual(await stored(), before)
    })

    await t.test('normalization: CRLF becomes LF, NFC is applied and blank lines are preserved', async () => {
      const body = { revision:1, tagline:'  Cafe\u0301 corner  ', introduction:'First\r\n\r\nSecond \u{1F331}\n', preset:'sage' }
      const response = await save(a.token, body)
      assert.equal(response.status, 200, response.text)
      assert.deepEqual([response.json.revision, response.json.tagline, response.json.introduction], [2, 'Café corner', 'First\n\nSecond \u{1F331}'])
      const replay = await save(a.token, { ...body, revision:1 })
      assert.equal(replay.json.revision, 2, 'equality uses the normalized result')
      await expect(paths.presentation, a.token, 200, { ...contract.saved, revision:3 }, { body:{ ...contract.save, revision:2 } })
    })

    // Native catalog fixtures through the authenticated Admin API.
    const [profile] = await query("select id from shipping_profile where type='default' and deleted_at is null")
    const products = []
    const create = async ({ title, handle = 'c2p-' + randomUUID(), status = 'published', metadata = { source:'direct' }, variants }) => {
      const { product:created } = await admin('/admin/products', { title, handle, status, metadata, shipping_profile_id:profile.id,
        sales_channels:[{ id:store.channel }], options:[{ title:'Style', values:variants.map(variant => variant.title) }],
        variants:variants.map(({ title, usd, php, manage = true, backorder = false }) => ({ title, options:{ Style:title },
          manage_inventory:manage, allow_backorder:backorder,
          prices:[...(usd === undefined ? [] : [{ currency_code:'usd', amount:usd }]), ...(php === undefined ? [] : [{ currency_code:'php', amount:php }])] })) })
      products.push(created.id)
      return (await query(`select v.title, l.inventory_item_id as item from product_variant v left join product_variant_inventory_item l
        on l.variant_id = v.id and l.deleted_at is null where v.product_id=$1 and v.deleted_at is null order by v.title`, [created.id]))
    }
    const remove = async () => { while (products.length) await admin(`/admin/products/${products.pop()}`, undefined, 'DELETE') }
    const stock = (item, quantity = 5) => admin(`/admin/inventory-items/${item}/location-levels`, { location_id:location, stocked_quantity:quantity })
    const parity = async () => {
      const view = (await preview(a.token)).json
      const setup = await setupView()
      assert.equal(view.catalog.eligibleVariants, setup.counts.eligibleVariants, 'the preview set equals the SetupView eligible set')
      const firstOpen = setup.steps.filter(step => ['region', 'product', 'price', 'stock'].includes(step.id)).find(step => step.state !== 'done')
      assert.deepEqual([view.catalog.firstStep, view.catalog.reason], firstOpen ? [firstOpen.id, firstOpen.reason] : [null, null])
      assert.deepStrictEqual((await preview(a.token)).json, view, 'stable on reload')
      const head = await send(paths.preview, { token:a.token, method:'HEAD' })
      assert.equal(head.status, 200)
      assert.equal(head.text, '')
      return view
    }
    const prerequisite = async (step, reason) => {
      const view = await parity()
      assert.deepEqual([view.catalog.firstStep, view.catalog.reason, view.catalog.eligibleVariants, view.catalog.products], [step, reason, 0, []])
    }
    let location

    await t.test('each first unfinished prerequisite matches SetupView and lists no products', async () => {
      await prerequisite('product', 'PRODUCT_REQUIRED')
      await db.query('update store set default_region_id = null where id=$1', [store.id])
      try { await prerequisite('region', 'REGION_NOT_PH_USD') } finally { await db.query('update store set default_region_id=$2 where id=$1', [store.id, store.region]) }
      await create({ title:'Draft only', status:'draft', variants:[{ title:'A', usd:3 }] })
      await prerequisite('price', 'DRAFT_ONLY')
      await remove()
      await create({ title:'Peso only', variants:[{ title:'A', php:300 }] })
      await prerequisite('price', 'PRICE_MISSING_USD')
      await remove()
      await create({ title:'Supplied', metadata:{ source:'supplier' }, variants:[{ title:'A', usd:3 }] })
      await prerequisite('stock', 'SOURCE_NOT_DIRECT')
      await remove()
      await create({ title:'Untracked', variants:[{ title:'A', usd:3, manage:false }] })
      await prerequisite('stock', 'STOCK_UNMANAGED')
      await remove()
      await create({ title:'Backorder', variants:[{ title:'A', usd:3, backorder:true }] })
      await prerequisite('stock', 'STOCK_BACKORDER')
      await remove()
      const [held] = await create({ title:'Held', variants:[{ title:'A', usd:3 }] })
      await prerequisite('stock', 'STOCK_NO_LOCATION')
      const { stock_location } = await admin('/admin/stock-locations', { name:'C2-P warehouse' })
      location = stock_location.id
      await admin(`/admin/stock-locations/${location}/sales-channels`, { add:[store.channel] })
      await prerequisite('stock', 'STOCK_NONE')
      await stock(held.item, 0)
      await prerequisite('stock', 'STOCK_NONE')
      await remove()
    })

    await t.test('the populated example: USD major units round-trip, no identifiers, delivery never excludes', async () => {
      const variants = await create({ title:'Desk Tray', handle:'desk-tray', variants:[{ title:'Natural', usd:12.34 }, { title:'Walnut', usd:18.5, php:900 }] })
      for (const variant of variants) await stock(variant.item)
      const view = await expect(paths.preview, a.token, 200, { ...contract.populatedPreview, revision:3 })
      assert.equal((await parity()).catalog.eligibleVariants, 2)
      const text = JSON.stringify(view)
      for (const leak of ['desk-tray', 'prod_', 'variant_', 'iitem_', 'sloc_', 'sku', 'quantity', 'metadata', ownerEmail]) assert.ok(!text.includes(leak), leak)
      assert.equal(view.catalog.products[0].variants[0].amount, 12.34, 'no factor-of-100 error')
      assert.equal((await setupView()).steps.find(step => step.id === 'shipping').state, 'blocked', 'no delivery option exists, yet the variants stay eligible')
    })

    await t.test('display bounds: four variants of five, 24 products of 25, excluded products never listed', async () => {
      const wide = await create({ title:'Wide Rack', handle:'wide-rack', variants:['E', 'D', 'C', 'B', 'A'].map(title => ({ title, usd:20 })) })
      for (const variant of wide) await stock(variant.item)
      let view = await parity()
      assert.deepEqual(view.catalog.products.map(product => [product.title, product.total, product.shown, product.variants.map(item => item.title)]),
        [['Desk Tray', 2, 2, ['Natural', 'Walnut']], ['Wide Rack', 5, 4, ['A', 'B', 'C', 'D']]])
      // Excluded records never appear and never change the totals.
      await create({ title:'Hidden draft', status:'draft', variants:[{ title:'A', usd:1 }] })
      await create({ title:'Hidden peso', variants:[{ title:'A', php:1 }] })
      await create({ title:'Hidden untracked', variants:[{ title:'A', usd:1, manage:false }] })
      await create({ title:'Hidden empty', variants:[{ title:'A', usd:1 }] })
      const mixed = await create({ title:'Mixed', handle:'mixed', variants:[{ title:'Priced', usd:4 }, { title:'Peso', php:4 }, { title:'Unstocked', usd:4 }] })
      await stock(mixed.find(item => item.title === 'Priced').item)
      view = await parity()
      assert.deepEqual([view.catalog.eligibleProducts, view.catalog.eligibleVariants], [3, 8])
      assert.deepEqual(view.catalog.products.find(product => product.title === 'Mixed').variants.map(item => item.title), ['Priced'])
      assert.ok(!JSON.stringify(view).includes('Hidden'))
      for (let index = 0; index < 21; index++) {
        const [only] = await create({ title:'Shelf ' + String(index).padStart(2, '0'), handle:'shelf-' + String(index).padStart(2, '0'), variants:[{ title:'One', usd:5 }] })
        await stock(only.item)
      }
      view = await parity()
      assert.deepEqual([view.catalog.eligibleProducts, view.catalog.shown, view.catalog.products.length], [24, 24, 24])
      const [last] = await create({ title:'Shelf zz', handle:'zz-last', variants:[{ title:'One', usd:5 }] })
      await stock(last.item)
      view = await parity()
      assert.deepEqual([view.catalog.eligibleProducts, view.catalog.eligibleVariants, view.catalog.shown], [25, 30, 24])
      assert.ok(!view.catalog.products.some(product => product.title === 'Shelf zz'), 'stable handle order keeps the last product unshown')
    })

    // The shared readCatalog bound; its 1,000/1,001 variant case runs in the C2-S1 SetupView suite (scripts/c2-setup-runner.mjs).
    await t.test('the shared 200 product read bound: 201 gives 503 with no partial catalog', async () => {
      const count = async () => (await query(`select count(distinct p.id)::int as n from product p join product_sales_channel l on l.product_id = p.id
        where l.sales_channel_id=$1 and l.deleted_at is null and p.deleted_at is null and p.status in ('draft','published')`, [store.channel]))[0].n
      const batch = async total => {
        for (let start = 0; start < total; start += 50) {
          const create = Array.from({ length:Math.min(50, total - start) }, () => {
            const handle = 'c2p-bound-' + randomUUID()
            return { title:handle, handle, status:'draft', sales_channels:[{ id:store.channel }], shipping_profile_id:profile.id,
              options:[{ title:'Style', values:['S0'] }], variants:[{ title:'S0', options:{ Style:'S0' }, manage_inventory:false, prices:[{ currency_code:'usd', amount:1 }] }] }
          })
          const { created } = await admin('/admin/products/batch', { create })
          products.push(...created.map(item => item.id))
        }
      }
      await batch(200 - await count())
      assert.equal((await preview(a.token)).status, 200)
      await batch(1)
      const over = await preview(a.token)
      assert.equal(over.status, 503)
      assert.deepStrictEqual(over.json, contract.failure)
      const head = await send(paths.preview, { token:a.token, method:'HEAD' })
      assert.deepEqual([head.status, head.text], [503, ''])
      await remove()
      await prerequisite('product', 'PRODUCT_REQUIRED')
    })

    await t.test('reading writes nothing; a save writes only the draft', async () => {
      const tables = (await query("select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1"))
        .map(row => row.table_name)
      const fingerprint = async () => {
        const result = {}
        for (const table of tables) {
          result[table] = (await query(`select count(*)::int as n, md5(coalesce(string_agg(md5(t::text), '' order by md5(t::text)), '')) as h from "${table}" t`))[0]
        }
        return result
      }
      const writes = async () => {
        await new Promise(resolve => setTimeout(resolve, 12_000))
        await query('select pg_stat_clear_snapshot()')
        return (await query('select coalesce(sum(n_tup_ins + n_tup_upd + n_tup_del), 0)::bigint::text as n from pg_stat_user_tables'))[0].n
      }
      const before = await fingerprint()
      const counted = await writes()
      for (let index = 0; index < 5; index++) {
        for (const path of [paths.presentation, paths.preview]) {
          assert.equal((await send(path, { token:a.token })).status, 200)
          assert.equal((await send(path, { token:a.token, method:'HEAD' })).status, 200)
          assert.equal((await send(path, { token:b.token })).status, 200)
        }
      }
      assert.equal(await writes(), counted, 'no rows inserted, updated or deleted while reading')
      assert.deepStrictEqual(await fingerprint(), before)
      const current = (await draft(a.token)).json
      assert.equal((await save(a.token, { revision:current.revision, tagline:'Written once', introduction:'', preset:'sage' })).status, 200)
      const after = await fingerprint()
      assert.deepEqual(tables.filter(table => JSON.stringify(after[table]) !== JSON.stringify(before[table])), ['merchant_presentation_draft'])
    })

    await t.test('name and presentation revisions are independent', async () => {
      const start = (await draft(a.token)).json
      const [named, presented] = await Promise.all([
        call('/merchant/applicant/activation', { token:a.token, body:{ name:'Northlight Goods', revision:start.nameRevision } }),
        save(a.token, { revision:start.revision, tagline:'Parallel', introduction:'', preset:'sage' }),
      ])
      assert.deepEqual([named.status, presented.status], [200, 200], 'no false conflict across the two forms')
      const now = (await draft(a.token)).json
      assert.deepEqual([now.name, now.nameRevision, now.revision, now.tagline], ['Northlight Goods', start.nameRevision + 1, start.revision + 1, 'Parallel'])
      // A conflict, then "Save my version" with the displayed revision, then a third save landing first conflicts again.
      const stale = await save(a.token, { revision:start.revision, tagline:'Mine', introduction:'', preset:'sage' })
      assert.equal(stale.status, 409)
      assert.deepStrictEqual(stale.json, { code:'STALE_PRESENTATION', current:now })
      assert.equal((await save(a.token, { revision:stale.json.current.revision, tagline:'Theirs', introduction:'', preset:'sage' })).status, 200)
      const third = await save(a.token, { revision:stale.json.current.revision, tagline:'Mine', introduction:'', preset:'sage' })
      assert.equal(third.status, 409, 'never a silent refresh of the expected revision')
      assert.equal(third.json.current.tagline, 'Theirs')
    })

    await t.test('simultaneous first saves create one row: one succeeds, the other conflicts', async () => {
      await db.query('delete from merchant_presentation_draft') // test-only reset of the disposable fixture to "no row"
      const results = await Promise.all(['First A', 'First B'].map(tagline => save(a.token, { revision:0, tagline, introduction:'', preset:'sage' })))
      assert.deepEqual(results.map(result => result.status).sort(), [200, 409])
      const winner = results.find(result => result.status === 200).json
      assert.equal(winner.revision, 1)
      assert.deepStrictEqual(results.find(result => result.status === 409).json.current, winner)
      assert.deepEqual(await query('select count(*)::int as n from merchant_presentation_draft'), [{ n:1 }])
      const replay = await Promise.all([0, 0].map(() => save(a.token, { revision:0, tagline:winner.tagline, introduction:'', preset:'sage' })))
      assert.deepEqual(replay.map(result => [result.status, result.json.revision]), [[200, 1], [200, 1]], 'identical replays are no-ops')
    })

    await t.test('the highest revision is saved once and never wraps', async () => {
      await db.query('update merchant_presentation_draft set revision = 2147483646')
      const top = await save(a.token, { revision:2147483646, tagline:'Top', introduction:'', preset:'sage' })
      assert.deepEqual([top.status, top.json.revision], [200, 2147483647])
      const next = await save(a.token, { revision:2147483647, tagline:'Past top', introduction:'', preset:'sage' })
      assert.deepEqual([next.status, next.json], [400, { code:'INVALID_PRESENTATION', field:'revision' }])
      assert.equal((await draft(a.token)).json.revision, 2147483647)
      await db.query('update merchant_presentation_draft set revision = 7') // test-only reset of the disposable fixture
    })

    // Hold a read inside the producer behind an exclusive table lock, change access underneath it, then release.
    const held = async (table, read, change) => {
      const blocker = new Client({ connectionString:presentationTarget(process.env) })
      await blocker.connect()
      try {
        await blocker.query('begin')
        await blocker.query(`lock table ${table} in access exclusive mode`)
        const reading = read()
        for (let check = 0; ; check++) {
          const [{ waiting }] = await query(`select count(*)::int as waiting from pg_stat_activity
            where datname=current_database() and wait_event_type='Lock' and query ilike $1`, ['%' + table + '%'])
          if (waiting) break
          assert.ok(check < 200, 'the read did not reach the held table')
          await new Promise(resolve => setTimeout(resolve, 50))
        }
        await change()
        await blocker.query('commit')
        return await reading
      } finally { await blocker.end() }
    }

    await t.test('a read paused while the name or the draft changes fails with no data', async () => {
      let current = (await draft(a.token)).json
      for (const [table, path] of [['merchant_presentation_draft', paths.presentation], ['product', paths.preview]]) {
        const renamed = await held(table, () => send(path, { token:a.token }), () => nameSave(current.name === 'Northlight Goods' ? 'Northlight Works' : 'Northlight Goods', current.nameRevision))
        assert.equal(renamed.status, 503, `${path} after a name change`)
        assert.deepStrictEqual(renamed.json, contract.failure)
        current = (await draft(a.token)).json
      }
      // A presentation save waits for the held draft table, so its drift is exercised on the preview's catalog read.
      const redrafted = await held('product', () => send(paths.preview, { token:a.token }),
        async () => assert.equal((await save(a.token, { revision:current.revision, tagline:'During read', introduction:'', preset:'sage' })).status, 200))
      assert.equal(redrafted.status, 503, 'preview after a presentation change')
      assert.deepStrictEqual(redrafted.json, contract.failure)
      assert.equal((await preview(a.token)).status, 200, 'a fresh read succeeds')
    })

    await t.test('revocation during a save: the save waits behind revoke and is refused', async () => {
      const before = (await query('select revision, tagline from merchant_presentation_draft'))[0]
      const current = (await draft(a.token)).json
      const blocker = new Client({ connectionString:presentationTarget(process.env) })
      await blocker.connect()
      try {
        await blocker.query('begin')
        await blocker.query('select 1 from merchant_activation where applicant_id=$1 for update', [a.id])
        const saving = save(a.token, { revision:current.revision, tagline:'Racing revoke', introduction:'', preset:'sage' })
        for (let check = 0; ; check++) {
          const [{ waiting }] = await query(`select count(*)::int as waiting from pg_stat_activity
            where datname=current_database() and wait_event_type='Lock' and query ilike '%merchant_activation%'`)
          if (waiting) break
          assert.ok(check < 200, 'the save did not wait on the activation lock')
          await new Promise(resolve => setTimeout(resolve, 50))
        }
        // The same statement the native revoke runs, committed while the save waits.
        await blocker.query('update merchant_activation set revoked_at = now() where applicant_id=$1', [a.id])
        await blocker.query('commit')
        const refused = await saving
        assert.equal(refused.status, 403)
        assert.deepStrictEqual(refused.json, contract.forbidden)
      } finally { await blocker.end() }
      assert.deepEqual((await query('select revision, tagline from merchant_presentation_draft'))[0], before)
      await expect(paths.presentation, a.token, 200, contract.unavailable)
      await expect(paths.preview, a.token, 200, contract.unavailable)
      await db.query('update merchant_activation set revoked_at = null where applicant_id=$1', [a.id]) // test-only restore for the native revoke below
      assert.equal((await draft(a.token)).json.status, 'assigned')
    })

    await t.test('native revocation during a paused read wins; the draft stays inert', async () => {
      const revoked = await held('product', () => send(paths.preview, { token:a.token }), async () => assert.equal(await operate('revoke', a.id), true))
      assert.equal(revoked.status, 200)
      assert.deepStrictEqual(revoked.json, contract.unavailable)
      await expect(paths.presentation, a.token, 200, contract.unavailable)
      await expect(paths.preview, a.token, 200, contract.unavailable)
      await expect(paths.presentation, a.token, 403, contract.forbidden, { body:{ ...contract.save, revision:7 } })
      assert.equal(await operate('assign', a.id), false, 'revocation is final for this binding')
      assert.equal(await operate('assign', b.id), false, 'the single slot stays bound; no draft can transfer')
      assert.deepEqual(await query('select count(*)::int as n from merchant_presentation_draft'), [{ n:1 }], 'revoked data is kept, not deleted')
      await bWaits()
    })
  } finally { await db.end() }
})
