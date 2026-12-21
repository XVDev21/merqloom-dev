// C2-Products P1-S · operator-assisted product boundary (docs/handoffs/C2-PRODUCT.md).
// Runs only inside the worker that scripts/c2-integration-runner.mjs starts on a disposable internal network.
//   (no stage)                  the destination matcher with positive and framework-asset controls
//   C2_P1_STAGE=surfaces        every merchant document and RSC payload, with C2_P1_LABEL naming the storefront's Admin
//                               origin profile (configured | sentinel | unset); the last label compares normalized output
//   C2_P1_STAGE=actions         scriptless server-action responses, redirects, cookies and every proxied failure state
//   C2_P1_STAGE=retail          a published product page is identical for a buyer and a signed-in merchant; a draft is the
//                               confirmed miss (P1-H H-2)
//   C2_P1_STAGE=api             actor isolation, same-email separation, native operator transitions, published-only
//                               visibility, no-write fingerprints and revocation
// The operator catalog fixtures are exported for the runner's browser preparation in merchant-setup-integration.test.mjs.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'
import test from 'node:test'

const execFileAsync = promisify(execFile)
// Tests register only when this file is run itself; the integration suite imports the matcher and fixtures.
const isMain = !!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href

// ---------------------------------------------------------------------------------------------------------------
// The one Admin destination matcher (contract: exact Admin origin, or a parsed path equal to or below /app or /admin;
// framework assets under /_next/ are not destinations). Returns every exposure found in a body or header value.
export const adminOrigins = ['http://127.0.0.1:19000', 'https://operator-console.c2.example.test']
const adminPath = /^\/(?:app|admin)(?:\/|$)/
export function exposures(text, { origins = adminOrigins, secrets = [] } = {}) {
  const found = new Set()
  const decoded = String(text).replaceAll('\\/', '/').replaceAll('\\u002F', '/').replaceAll('\\u002f', '/')
    .replaceAll('&#x2F;', '/').replaceAll('&#47;', '/').replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('\\"', '"')
  for (const match of decoded.matchAll(/https?:\/\/[^\s"'<>\\)`]+/g)) {
    const url = URL.parse(match[0])
    if (!url) continue
    if (origins.includes(url.origin)) found.add('origin ' + url.origin)
    else if (adminPath.test(url.pathname)) found.add('path ' + url.pathname)
  }
  // A root-relative /app or /admin destination: preceded by a delimiter, never by a path segment such as chunks/.
  for (const match of decoded.matchAll(/(?<=^|["'(=,\s<])\/(?:app|admin)(?=$|[/"'?#\s,)>;])/g)) found.add('relative ' + match[0])
  for (const origin of origins) {
    const { host } = new URL(origin)
    if (decoded.includes(host)) found.add('host ' + host)
  }
  if (/\bbearer\s+[\w.-]{10,}/i.test(decoded) || /eyJ[\w-]{8,}\.[\w-]{8,}\./.test(decoded)) found.add('credential')
  for (const secret of secrets) if (secret && decoded.includes(secret)) found.add('secret')
  return [...found]
}
// Every header a destination or credential could travel in, including all Set-Cookie values.
export function headerExposures(headers, options) {
  const values = [...headers.entries()].filter(([name]) => name !== 'set-cookie').map(([name, value]) => name + ': ' + value)
  values.push(...headers.getSetCookie().map(value => 'set-cookie: ' + value))
  return exposures(values.join('\n'), options)
}
// Ephemeral identifiers removed before two renders are compared: action ids and other long hex tokens.
export const normalize = text => String(text).replaceAll('<!-- -->', '').replace(/\$ACTION_ID_\w+/g, '$ACTION_ID')
  .replace(/[0-9a-f]{40,}/g, 'H')

// ---------------------------------------------------------------------------------------------------------------
// Operator catalog fixtures. Every write goes through the native Admin API with the operator's own token; the
// merchant context never performs them.
export function operatorCatalog({ query, admin, stateFile = '/tmp/c2-p1-catalog.json' }) {
  const load = () => existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {}
  const save = state => writeFileSync(stateFile, JSON.stringify(state))
  const store = async () => (await query(`select id, default_sales_channel_id as channel, default_region_id as region from store
    where deleted_at is null order by created_at limit 1`))[0]
  const linked = async channel => (await query(`select l.stock_location_id as id from sales_channel_stock_location l join stock_location s
    on s.id = l.stock_location_id and s.deleted_at is null where l.sales_channel_id = $1 and l.deleted_at is null`, [channel])).map(row => row.id)
  const location = async channel => {
    let [found] = await query("select id from stock_location where name = 'C2-P1 location' and deleted_at is null")
    if (!found) found = (await admin('POST', '/admin/stock-locations', { name:'C2-P1 location' })).stock_location
    if (!(await linked(channel)).includes(found.id)) await admin('POST', `/admin/stock-locations/${found.id}/sales-channels`, { add:[channel] })
    return found.id
  }
  const products = async (channel, status) => (await query(`select distinct p.id from product p join product_sales_channel l on l.product_id = p.id
    and l.deleted_at is null where l.sales_channel_id = $1 and p.deleted_at is null and ($2::text is null or p.status = $2) order by p.id`,
  [channel, status ?? null])).map(row => row.id)
  // A PH country service zone on the fixture location, created once (native fulfillment provider, set and zone).
  const zone = async at => {
    const [found] = await query(`select z.id from service_zone z join location_fulfillment_set l on l.fulfillment_set_id = z.fulfillment_set_id
      and l.deleted_at is null where l.stock_location_id = $1 and z.name = 'C2-P1 Philippines' and z.deleted_at is null`, [at])
    if (found) return found.id
    await admin('POST', `/admin/stock-locations/${at}/fulfillment-providers`, { add:['manual_manual'] })
    const { stock_location:withSet } = await admin('POST', `/admin/stock-locations/${at}/fulfillment-sets?fields=id,*fulfillment_sets`,
      { name:'C2-P1 delivery', type:'shipping' })
    const set = withSet.fulfillment_sets[0].id
    const { fulfillment_set } = await admin('POST', `/admin/fulfillment-sets/${set}/service-zones?fields=id,*service_zones`,
      { name:'C2-P1 Philippines', geo_zones:[{ type:'country', country_code:'ph' }] })
    return fulfillment_set.service_zones.find(item => item.name === 'C2-P1 Philippines').id
  }
  const options = async () => (await query(`select o.id from shipping_option o join service_zone z on z.id = o.service_zone_id
    where z.name = 'C2-P1 Philippines' and o.deleted_at is null and z.deleted_at is null`)).map(row => row.id)
  return {
    // Removes every catalog product and fixture delivery option, and restores the region and location links any
    // earlier fixture changed.
    async clear() {
      const { id, channel } = await store()
      for (const product of await products(channel)) await admin('DELETE', `/admin/products/${product}`)
      for (const option of await options()) await admin('DELETE', `/admin/shipping-options/${option}`)
      const state = load()
      if (state.region) await admin('POST', `/admin/stores/${id}`, { default_region_id:state.region })
      for (const unlinked of state.unlinked ?? []) await admin('POST', `/admin/stock-locations/${unlinked}/sales-channels`, { add:[channel] })
      rmSync(stateFile, { force:true })
      await location(channel)
    },
    // One product, one variant; defaults make it eligible (published, direct, USD, tracked, no backorder, stocked).
    async product({ status = 'published', prices = [{ currency_code:'usd', amount:12 }], manage = true, backorder = false,
      source = 'direct', stock = 5, title = 'P1 Lamp', handle = 'p1-lamp' } = {}) {
      const { channel } = await store()
      const at = await location(channel)
      const [profile] = await query("select id from shipping_profile where type = 'default' and deleted_at is null")
      const { product } = await admin('POST', '/admin/products', { title, handle, status, metadata:{ source }, shipping_profile_id:profile.id,
        sales_channels:[{ id:channel }], options:[{ title:'Finish', values:['Standard'] }],
        variants:[{ title:'Standard', options:{ Finish:'Standard' }, manage_inventory:manage, allow_backorder:backorder, prices }] })
      const variant = product.variants[0].id
      const [link] = await query('select inventory_item_id as item from product_variant_inventory_item where variant_id = $1 and deleted_at is null', [variant])
      if (manage && stock !== null) {
        assert.ok(link, 'a tracked variant has its native inventory item')
        await admin('POST', `/admin/inventory-items/${link.item}/location-levels`, { location_id:at, stocked_quantity:stock })
      }
      return { product:product.id, variant, item:link?.item ?? null, location:at }
    },
    async variant(product, variant, body) { await admin('POST', `/admin/products/${product}/variants/${variant}`, body) },
    async stock(item, at, quantity) { await admin('POST', `/admin/inventory-items/${item}/location-levels/${at}`, { stocked_quantity:quantity }) },
    async status(from, to) {
      const { channel } = await store()
      for (const product of await products(channel, from)) await admin('POST', `/admin/products/${product}`, { status:to })
    },
    async unlinkLocations() {
      const { channel } = await store()
      const state = load()
      const ids = await linked(channel)
      for (const id of ids) await admin('POST', `/admin/stock-locations/${id}/sales-channels`, { remove:[channel] })
      save({ ...state, unlinked:[...new Set([...(state.unlinked ?? []), ...ids])] })
    },
    // A flat PH delivery option in the store context (enabled in store, not a return) with the given prices.
    async shipping(prices) {
      const { channel } = await store()
      const at = await location(channel)
      const [profile] = await query("select id from shipping_profile where type = 'default' and deleted_at is null")
      await admin('POST', '/admin/shipping-options', { name:'C2-P1 delivery ' + randomBytes(4).toString('hex'), service_zone_id:await zone(at),
        shipping_profile_id:profile.id, provider_id:'manual_manual', price_type:'flat', type:{ label:'Standard', description:'Fixture', code:'standard' },
        prices, rules:[{ attribute:'enabled_in_store', value:'true', operator:'eq' }, { attribute:'is_return', value:'false', operator:'eq' }] })
    },
    async nullRegion() {
      const { id, region } = await store()
      const state = load()
      save({ ...state, region:state.region ?? region })
      await admin('POST', `/admin/stores/${id}`, { default_region_id:null })
    },
    async restoreRegion() {
      const { id } = await store()
      const state = load()
      if (state.region) await admin('POST', `/admin/stores/${id}`, { default_region_id:state.region })
      delete state.region
      save(state)
    },
  }
}

// ---------------------------------------------------------------------------------------------------------------
if (isMain) test('the destination matcher rejects Admin destinations and credentials, and allows framework assets', () => {
  const rejected = [
    'href="http://127.0.0.1:19000/app/products"', '<a href="/app/inventory">', '"href":"/app/products"', '\\"/admin/products\\"',
    'Location: /admin', 'https://operator-console.c2.example.test/anything', '{"url":"http:\\/\\/127.0.0.1:19000\\/app"}',
    'Open 127.0.0.1:19000 now', 'href="https://elsewhere.example.test/app/orders"', 'Authorization: Bearer abcdefghijklmnop',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4eXoifQ.c2lnbmF0dXJl', 'link: </admin/users>; rel=preload', 'href=&quot;/app/products&quot;',
  ]
  for (const sample of rejected) assert.notDeepEqual(exposures(sample), [], sample)
  const allowed = [
    '<script src="/_next/static/chunks/app/(merchant)/onboarding/page-0a1b.js">', 'href="/onboarding?edit=1"', '"/apple"', '"/applications"',
    'http://127.0.0.1:8000/onboarding', 'content-type: application/json', 'link: </_next/static/media/font.woff2>; rel=preload',
    'Ask your operator', 'http://127.0.0.1:19100/store/products', 'set-cookie: merqloom_applicant=; Path=/; Max-Age=0',
  ]
  for (const sample of allowed) assert.deepEqual(exposures(sample), [], sample)
  assert.deepEqual(exposures('x merqloom-session-value y', { secrets:['merqloom-session-value'] }), ['secret'])
  assert.equal(normalize('<input name="$ACTION_ID_7f3a"/>' + 'a'.repeat(0) + '0123456789abcdef0123456789abcdef01234567'),
    '<input name="$ACTION_ID"/>H')
})

// ---------------------------------------------------------------------------------------------------------------
const stage = process.env.C2_P1_STAGE ?? ''
const backend = 'http://127.0.0.1:19000'
const storefront = 'http://127.0.0.1:8000'
const control = 'http://127.0.0.1:19101'
const applicantLogin = '/auth/merchant_applicant/merchant-emailpass'
const paths = { activation:'/merchant/applicant/activation', setup:'/merchant/applicant/setup', presentation:'/merchant/applicant/presentation',
  preview:'/merchant/applicant/preview' }
const statePath = '/tmp/c2-p1-state.json'
const requireStorefront = createRequire(new URL('../apps/storefront/package.json', import.meta.url))

function target(env) {
  const url = URL.parse(env.DATABASE_URL ?? '')
  assert.ok(url && url.pathname === '/mq_c2_setup' && url.hostname === 'postgres' && url.search === '?sslmode=disable',
    'the database must be exactly the internal mq_c2_setup service')
  assert.equal(env.MERQLOOM_BOOTSTRAP_PROFILE, 'commercial')
  assert.equal(env.C2_I_WORKER, 'yes', 'run only inside the disposable worker')
  for (const name of Object.keys(env)) assert.ok(!/^PG[A-Z]+$/.test(name), `refusing ambient ${name}`)
  return url.href
}

async function call(origin, path, { token, cookie, body, raw, method = body === undefined && raw === undefined ? 'GET' : 'POST', headers = {} } = {}) {
  const payload = raw ?? (body === undefined ? undefined : JSON.stringify(body))
  const response = await fetch(origin + path, { method, redirect:'manual', cache:'no-store',
    headers:{ ...(token && { authorization:'Bearer ' + token }), ...(cookie && { cookie }),
      ...(body !== undefined && { 'content-type':'application/json' }), ...headers },
    ...(payload !== undefined && { body:payload }) })
  const text = await response.text()
  let json
  try { json = JSON.parse(text) } catch {}
  return { status:response.status, headers:response.headers, text, json }
}
const decode = value => value.replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&#39;', "'").replaceAll('&lt;', '<')
  .replaceAll('&gt;', '>').replaceAll('&amp;', '&')
const attribute = (tag, name) => { const match = tag.match(new RegExp(`\\s${name.replace('$', '\\$')}="([^"]*)"`)); return match ? decode(match[1]) : null }

// Submits a scriptless server-action form exactly as a browser without JavaScript would: every successful control.
async function submit(pagePath, html, pick, overrides, cookie) {
  const form = [...html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/g)].map(match => match[0]).find(pick)
  assert.ok(form, 'the form is rendered on ' + pagePath)
  const data = new FormData()
  for (const [tag] of form.matchAll(/<input\b[^>]*>/g)) {
    const name = attribute(tag, 'name')
    const type = attribute(tag, 'type') ?? 'text'
    if (!name || ((type === 'radio' || type === 'checkbox') && !/\schecked(?:=""|\s|\/|>)/.test(tag))) continue
    data.append(name, attribute(tag, 'value') ?? '')
  }
  for (const [, tag, body] of form.matchAll(/(<textarea\b[^>]*>)([\s\S]*?)<\/textarea>/g)) data.append(attribute(tag, 'name'), decode(body))
  for (const [name, value] of Object.entries(overrides)) {
    if (name === 'intent') { data.append(name, value); continue }
    assert.ok(data.has(name), `the ${name} control exists`)
    data.set(name, value)
  }
  const action = attribute(form.match(/<form\b[^>]*>/)[0], 'action')
  const url = new URL(action || pagePath, storefront + pagePath)
  const response = await fetch(url, { method:'POST', redirect:'manual', body:data, headers:{ cookie, origin:storefront } })
  return { status:response.status, headers:response.headers, text:await response.text() }
}

if (isMain && stage) {
  target(process.env)
  const { Client } = requireStorefront('pg')
  const Redis = requireStorefront('ioredis')
  const connect = async () => { const db = new Client({ connectionString:target(process.env) }); await db.connect(); return db }
  const sessionFor = async token => {
    const client = new Redis(process.env.REDIS_URL)
    try {
      const id = randomBytes(32).toString('hex')
      await client.set('merqloom:applicant:session:' + id, token, 'EX', 1800)
      return { id, cookie:'merqloom_applicant=' + id }
    } finally { client.disconnect() }
  }
  const register = async (email, password) => {
    const registered = await call(backend, applicantLogin + '/register', { body:{ email, password } })
    assert.equal(registered.status, 200, 'applicant registration')
    const created = await call(backend, '/merchant/applicant', { body:{}, token:registered.json.token })
    assert.equal(created.status, 200, 'applicant record')
    const login = await call(backend, applicantLogin, { body:{ email, password } })
    assert.equal(login.status, 200, 'applicant login')
    return { id:created.json.applicant.id, token:login.json.token, email, password }
  }
  const proxyMode = async name => assert.equal((await call(control, '/mode?name=' + name, { method:'POST' })).json?.mode, name)
  const clean = (label, response, secrets = []) => {
    assert.deepEqual(exposures(response.text, { secrets }), [], label + ': body')
    assert.deepEqual(headerExposures(response.headers), [], label + ': headers')
  }

  test(`C2-Products P1 boundary, stage ${stage}`, { timeout:1_500_000 }, async t => {
    const db = await connect()
    t.after(() => db.end())
    const query = async (text, values) => (await db.query(text, values)).rows
    const [store] = await query('select id from store where deleted_at is null order by created_at limit 1')
    const operate = (action, applicantId, ownerId) => execFileAsync('pnpm', ['--dir', 'apps/backend', 'exec', 'medusa', 'exec', './src/scripts/merchant-activation.ts'], {
      env:{ ...process.env, MERQLOOM_ACTIVATION_ACTION:action, MERQLOOM_ACTIVATION_APPLICANT_ID:applicantId,
        MERQLOOM_ACTIVATION_STORE_ID:store.id, MERQLOOM_ACTIVATION_OWNER_ID:ownerId }, timeout:180_000,
    }).then(() => true, () => false)
    const ownerOf = async email => (await query('select id from "user" where email = $1 and deleted_at is null', [email]))[0]?.id
    const operatorLogin = async state => (await call(backend, '/auth/user/emailpass', { body:{ email:state.operator.email, password:state.operator.password } })).json.token
    const adminWith = token => async (method, path, body) => {
      const response = await call(backend, path, { token, method, body })
      assert.ok(response.status >= 200 && response.status < 300, `${method} ${path} -> ${response.status} ${response.text.slice(0, 200)}`)
      return response.json
    }

    // One shared fixture: an operator, assigned and named applicant A with a saved presentation and one eligible
    // product, and waiting applicant B. Created by the first stage and reused by the rest.
    let state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : null
    if (!state) {
      const tag = randomBytes(4).toString('hex')
      const operator = { email:`p1-operator-${tag}@c2.example.test`, password:randomBytes(20).toString('hex') }
      const { createOperator } = await import('./native-admin-test-helper.mjs')
      await createOperator(db, backend, operator.email, operator.password)
      const a = await register(`p1-a-${tag}@c2.example.test`, randomBytes(20).toString('hex'))
      const b = await register(`p1-b-${tag}@c2.example.test`, randomBytes(20).toString('hex'))
      assert.ok(await operate('assign', a.id, await ownerOf(operator.email)), 'native operator assigns A')
      const current = await call(backend, paths.activation, { token:a.token })
      assert.equal((await call(backend, paths.activation, { token:a.token, body:{ name:'C2-P1 Hearth', revision:current.json.revision } })).status, 200)
      const draft = await call(backend, paths.presentation, { token:a.token })
      assert.equal((await call(backend, paths.presentation, { token:a.token,
        body:{ revision:draft.json.revision, tagline:'Small goods, made carefully', introduction:'A private introduction.', preset:'sage' } })).status, 200)
      const catalog = operatorCatalog({ query, admin:adminWith(await operatorLogin({ operator })) })
      await catalog.clear()
      await catalog.product()
      state = { operator, a, b }
      writeFileSync(statePath, JSON.stringify(state))
    }
    const { a, b } = state
    const sa = await sessionFor(a.token)
    const sb = await sessionFor(b.token)
    const secrets = [sa.id, sb.id, a.token, b.token]

    if (stage === 'surfaces') {
      const label = process.env.C2_P1_LABEL
      assert.ok(['configured', 'sentinel', 'unset'].includes(label), 'C2_P1_LABEL names the storefront profile')
      await proxyMode('pass')
      const surfaces = [
        ['signed-out workspace', undefined, '/onboarding'], ['sign-in', undefined, '/sign-in'],
        ['unknown session', 'merqloom_applicant=' + 'f'.repeat(64), '/onboarding'], ['waiting', sb.cookie, '/onboarding'],
        ['workspace', sa.cookie, '/onboarding'], ['name editor', sa.cookie, '/onboarding?edit=1'],
        ['presentation editor', sa.cookie, '/onboarding/presentation'], ['preview', sa.cookie, '/onboarding/preview'],
      ]
      const snapshot = {}
      await t.test(`${label}: documents, RSC payloads and headers carry no Admin destination or credential`, async () => {
        for (const [name, cookie, path] of surfaces) {
          for (const rsc of [false, true]) {
            const response = await call(storefront, path, { cookie, headers:rsc ? { rsc:'1' } : {} })
            assert.ok(response.status < 500, `${name} ${path}${rsc ? ' (RSC)' : ''} -> ${response.status}`)
            clean(`${label} ${name}${rsc ? ' RSC' : ''}`, response, secrets)
            if (!rsc) snapshot[name] = { status:response.status, location:response.headers.get('location'), html:normalize(response.text) }
          }
        }
        assert.match(snapshot.workspace.html, /C2-P1 Hearth/, 'the named workspace rendered')
      })
      writeFileSync(`/tmp/c2-p1-surfaces-${label}.json`, JSON.stringify(snapshot))
      if (label === 'unset') {
        await t.test('the merchant output is identical with the Admin origin configured, a sentinel, or unset', () => {
          const read = name => JSON.parse(readFileSync(`/tmp/c2-p1-surfaces-${name}.json`, 'utf8'))
          const [configured, sentinel] = [read('configured'), read('sentinel')]
          for (const name of Object.keys(snapshot)) {
            assert.deepStrictEqual(configured[name], snapshot[name], name + ': configured against unset')
            assert.deepStrictEqual(sentinel[name], snapshot[name], name + ': sentinel against unset')
          }
        })
      }
    }

    if (stage === 'actions') {
      await proxyMode('pass')
      const page = async (cookie, path) => call(storefront, path, { cookie })
      const backendName = async () => (await call(backend, paths.activation, { token:a.token })).json.name

      await t.test('name actions: success, invalid, stale revision and expired session disclose nothing', async () => {
        let editor = await page(sa.cookie, '/onboarding?edit=1')
        const byName = form => /name="name"/.test(form)
        const saved = await submit('/onboarding?edit=1', editor.text, byName, { name:'C2-P1 Hearth Two' }, sa.cookie)
        assert.ok(saved.status < 500, 'name save -> ' + saved.status)
        clean('name save', saved, secrets)
        assert.equal(await backendName(), 'C2-P1 Hearth Two', 'the scriptless save reached the native activation')
        editor = await page(sa.cookie, '/onboarding?edit=1')
        const invalid = await submit('/onboarding?edit=1', editor.text, byName, { name:'' }, sa.cookie)
        clean('name invalid', invalid, secrets)
        const stale = await submit('/onboarding?edit=1', editor.text, byName, { name:'C2-P1 Hearth Three', revision:'1' }, sa.cookie)
        clean('name conflict', stale, secrets)
        assert.equal(await backendName(), 'C2-P1 Hearth Two', 'invalid and stale saves change nothing')
        const expired = await submit('/onboarding?edit=1', editor.text, byName, { name:'Nobody' }, 'merqloom_applicant=' + 'e'.repeat(64))
        clean('name expired', expired, secrets)
        assert.equal(await backendName(), 'C2-P1 Hearth Two')
      })

      await t.test('presentation actions: success, invalid and preview intent disclose nothing', async () => {
        const editor = await page(sa.cookie, '/onboarding/presentation')
        const byTagline = form => /name="tagline"/.test(form)
        const saved = await submit('/onboarding/presentation', editor.text, byTagline, { tagline:'Saved by P1', intent:'save' }, sa.cookie)
        clean('presentation save', saved, secrets)
        assert.equal((await call(backend, paths.presentation, { token:a.token })).json.tagline, 'Saved by P1')
        const fresh = await page(sa.cookie, '/onboarding/presentation')
        clean('presentation invalid', await submit('/onboarding/presentation', fresh.text, byTagline, { tagline:'x'.repeat(121), intent:'save' }, sa.cookie), secrets)
        const again = await page(sa.cookie, '/onboarding/presentation')
        clean('presentation preview intent', await submit('/onboarding/presentation', again.text, byTagline, { intent:'preview' }, sa.cookie), secrets)
      })

      await t.test('every proxied setup, activation, presentation and preview failure discloses nothing', async () => {
        const modes = ['status401', 'status404', 'status503', 'status500', 'malformed', 'version2', 'extraKey', 'missingKey', 'wrongOrder',
          'revision', 'contradiction', 'unavailable', 'waiting', 'activation503', 'presentation503', 'presentationMalformed',
          'presentationUnavailable', 'preview503', 'previewMalformed', 'previewVersion2', 'previewUnavailable', 'previewWaiting']
        for (const mode of modes) {
          await proxyMode(mode)
          for (const path of ['/onboarding', '/onboarding?edit=1', '/onboarding/presentation', '/onboarding/preview']) {
            for (const rsc of [false, true]) clean(`${mode} ${path}${rsc ? ' RSC' : ''}`, await call(storefront, path, { cookie:sa.cookie, headers:rsc ? { rsc:'1' } : {} }), secrets)
          }
        }
        await proxyMode('pass')
      })

      await t.test('sign-out: redirect and cookie headers disclose nothing', async () => {
        const own = await sessionFor(a.token)
        const workspace = await page(own.cookie, '/onboarding')
        const out = await submit('/onboarding', workspace.text, form => /Sign out/.test(form), {}, own.cookie)
        assert.ok(out.status < 500)
        clean('sign-out', out, [own.id, a.token])
      })
    }

    if (stage === 'retail') {
      // H-2: the run 6 finding was a published product page answering 200 without its title when read inside the
      // signed-in merchant context. Read the same public page with and without each merchant credential, repeatedly,
      // and record what was served and how long it took.
      const catalog = operatorCatalog({ query, admin:adminWith(await operatorLogin(state)) })
      const facts = response => {
        const text = response.text.replace(/<script\b[\s\S]*?<\/script>/g, '').replace(/<style\b[\s\S]*?<\/style>/g, '')
        const strip = value => (value ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
        return { status:response.status, ms:response.ms, type:response.headers.get('content-type'), cache:response.headers.get('cache-control'),
          title:strip(text.match(/<title>([\s\S]*?)<\/title>/)?.[1]), h1:strip(text.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/)?.[1]),
          body:strip(text.match(/<main\b[\s\S]*?<\/main>/)?.[0] ?? text).slice(0, 240) }
      }
      const read = async (path, cookie, accept) => {
        const started = Date.now()
        const response = await call(storefront, path, { cookie, headers:accept ? { accept } : {} })
        return { ...response, ms:Date.now() - started }
      }
      const variants = [['buyer', undefined, undefined], ['buyer html', undefined, 'text/html'], ['merchant', sa.cookie, undefined],
        ['merchant html', sa.cookie, 'text/html'], ['waiting merchant', sb.cookie, undefined]]
      await catalog.clear()
      await catalog.product()
      const seen = []
      await t.test('a published product page is the same with and without a merchant session', async () => {
        for (let round = 0; round < 3; round++) {
          for (const [label, cookie, accept] of variants) {
            const got = facts(await read('/store/p1-lamp', cookie, accept))
            seen.push({ round, label, ...got })
            assert.ok(got.status === 200 && got.h1 === 'P1 Lamp' && !/temporarily unavailable/i.test(got.body),
              `${label}, round ${round}: ${JSON.stringify(got)}`)
          }
        }
      })
      await catalog.status('published', 'draft')
      await t.test('a draft product page is the confirmed miss with and without a merchant session', async () => {
        for (const [label, cookie, accept] of variants) {
          const got = facts(await read('/store/p1-lamp', cookie, accept))
          seen.push({ round:'draft', label, ...got })
          assert.ok(got.status === 404 && got.h1 === 'Product not found' && /private/.test(got.cache ?? '') && !got.body.includes('P1 Lamp'),
            `draft ${label}: ${JSON.stringify(got)}`)
        }
      })
      console.log('retail reads: ' + JSON.stringify(seen.map(({ round, label, status, ms, h1 }) => ({ round, label, status, ms, h1 }))))
      await catalog.clear()
    }

    if (stage === 'api') {
      const operatorToken = await operatorLogin(state)
      const admin = adminWith(operatorToken)
      const catalog = operatorCatalog({ query, admin })
      const [{ token:publishable }] = await query("select token from api_key where type = 'publishable' and deleted_at is null and revoked_at is null")
      const storeProducts = async () => (await call(backend, '/store/products?handle=p1-lamp', { headers:{ 'x-publishable-api-key':publishable } })).json
      const jwt = claims => {
        const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
        const unsigned = encode({ alg:'HS256', typ:'JWT' }) + '.' + encode(claims)
        return unsigned + '.' + createHmac('sha256', process.env.JWT_SECRET).update(unsigned).digest('base64url')
      }
      const [identity] = await query("select id from auth_identity where app_metadata->>'merchant_applicant_id' = $1", [a.id])
      const now = Math.floor(Date.now() / 1000)
      const expired = jwt({ actor_id:a.id, actor_type:'merchant_applicant', auth_identity_id:identity.id,
        app_metadata:{ merchant_applicant_id:a.id }, iat:now - 7200, exp:now - 3600 })
      const buyer = (await call(backend, '/auth/customer/emailpass/register', { body:{ email:`p1-buyer-${randomBytes(4).toString('hex')}@c2.example.test`,
        password:randomBytes(20).toString('hex') } })).json.token
      const sessionCookie = async token => {
        const response = await call(backend, '/auth/session', { token, method:'POST' })
        return response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') || null
      }
      const adminReads = ['/admin/products', '/admin/users/me', '/admin/stores', '/admin/stock-locations', '/admin/inventory-items', '/admin/api-keys']
      const adminWrites = [['/admin/products', { title:'Applicant product' }], ['/admin/invites', { email:'applicant-invite@c2.example.test' }],
        ['/admin/api-keys', { title:'Applicant key', type:'secret' }]]
      const merchantReads = [paths.activation, paths.setup, paths.presentation, paths.preview]
      const merchantWrites = [[paths.activation, { name:'Operator rename', revision:0 }],
        [paths.presentation, { revision:0, tagline:'Operator tagline', introduction:'', preset:'sage' }]]
      const unauthenticated = Object.fromEntries(await Promise.all(merchantReads.map(async path => [path, (await call(backend, path)).text])))

      const deniedAdmin = async (label, credential) => {
        for (const path of adminReads) assert.equal((await call(backend, path, credential)).status, 401, `${label} GET ${path}`)
        for (const [path, body] of adminWrites) assert.equal((await call(backend, path, { ...credential, body })).status, 401, `${label} POST ${path}`)
      }
      const deniedMerchant = async (label, credential) => {
        for (const path of merchantReads) {
          const response = await call(backend, path, credential)
          assert.equal(response.status, 401, `${label} GET ${path}`)
          assert.equal(response.text, unauthenticated[path], `${label} GET ${path}: the fixed unauthenticated body`)
        }
        for (const [path, body] of merchantWrites) assert.equal((await call(backend, path, { ...credential, body })).status, 401, `${label} POST ${path}`)
      }

      await t.test('S-3: applicant bearer, applicant session, expired applicant and buyer credentials are refused by native Admin', async () => {
        await deniedAdmin('applicant A', { token:a.token })
        await deniedAdmin('waiting applicant B', { token:b.token })
        await deniedAdmin('expired applicant', { token:expired })
        await deniedAdmin('buyer', { token:buyer })
        const cookie = await sessionCookie(a.token)
        if (cookie) await deniedAdmin('applicant session cookie', { cookie })
        for (const [actor, provider] of [['user', 'merchant-emailpass'], ['user', 'emailpass']]) {
          const login = await call(backend, `/auth/${actor}/${provider}`, { body:{ email:a.email, password:a.password } })
          assert.ok(login.status >= 400 && !login.json?.token, `applicant credentials on /auth/${actor}/${provider} -> ${login.status}`)
        }
      })

      await t.test('S-4: the operator bearer and session never reach merchant routes', async () => {
        await deniedMerchant('operator bearer', { token:operatorToken })
        const cookie = await sessionCookie(operatorToken)
        assert.ok(cookie, 'native Admin issues the operator a session')
        await deniedMerchant('operator session', { cookie })
        await deniedMerchant('buyer', { token:buyer })
        const login = await call(backend, applicantLogin, { body:{ email:state.operator.email, password:state.operator.password } })
        assert.ok(login.status >= 400 && !login.json?.token, 'operator credentials on the applicant login')
      })

      await t.test('S-5: an applicant and an operator with the same email stay separate identities', async () => {
        const email = `p1-same-${randomBytes(4).toString('hex')}@c2.example.test`
        const applicant = await register(email, randomBytes(20).toString('hex'))
        const operatorPassword = randomBytes(20).toString('hex')
        const { createOperator } = await import('./native-admin-test-helper.mjs')
        const sameOperator = await createOperator(db, backend, email, operatorPassword)
        const identities = await query(`select i.id, i.app_metadata, p.provider from auth_identity i join provider_identity p on p.auth_identity_id = i.id
          where p.entity_id = $1 and p.deleted_at is null and i.deleted_at is null order by p.provider`, [email])
        assert.deepEqual(identities.map(row => row.provider), ['emailpass', 'merchant-emailpass'])
        assert.notEqual(identities[0].id, identities[1].id, 'two auth identities')
        const [user, merchant] = identities.map(row => row.app_metadata ?? {})
        assert.ok(user.user_id && !user.merchant_applicant_id, 'the operator identity carries no applicant link')
        assert.ok(merchant.merchant_applicant_id === applicant.id && !merchant.user_id, 'the applicant identity carries no user link')
        await deniedAdmin('same-email applicant', { token:applicant.token })
        await deniedMerchant('same-email operator', { token:sameOperator })
        assert.equal((await call(backend, '/auth/user/emailpass', { body:{ email, password:applicant.password } })).status, 401)
        const cross = await call(backend, applicantLogin, { body:{ email, password:operatorPassword } })
        assert.ok(cross.status >= 400 && !cross.json?.token, 'the operator password does not open the applicant identity')
        assert.equal((await call(backend, paths.activation, { token:applicant.token })).json.status, 'waiting', 'no assignment by email')
      })

      // Merchant views after an operator change; storefront renders checked for exposures each time.
      const observe = async label => {
        const setup = (await call(backend, paths.setup, { token:a.token })).json
        const preview = (await call(backend, paths.preview, { token:a.token })).json
        for (const path of ['/onboarding', '/onboarding/preview']) clean(`${label} ${path}`, await call(storefront, path, { cookie:sa.cookie }), secrets)
        const first = setup.steps.find(step => step.state !== 'done')
        return { setup, preview, first:first && [first.id, first.reason], store:await storeProducts() }
      }
      const titles = preview => preview.catalog.products.map(product => product.title)

      await t.test('S-6/S-7: native operator transitions reach the merchant on the next read; only published eligible products show', async () => {
        await proxyMode('pass')
        await catalog.clear()
        let view = await observe('cleared')
        assert.deepEqual(view.first, ['product', 'PRODUCT_REQUIRED'])
        assert.deepEqual(titles(view.preview), [])
        const made = await catalog.product({ status:'draft', prices:[{ currency_code:'php', amount:500 }] })
        view = await observe('draft')
        assert.deepEqual(view.first, ['price', 'DRAFT_ONLY'])
        assert.deepEqual(view.setup.counts, { drafts:1, published:0, eligibleVariants:0 }, 'a draft counts toward setup')
        assert.deepEqual(titles(view.preview), [], 'a draft never appears in preview')
        assert.equal(view.store.products.length, 0, 'a draft never appears in retail')
        await catalog.status('draft', 'published')
        view = await observe('published, peso only')
        assert.deepEqual(view.first, ['price', 'PRICE_MISSING_USD'])
        assert.deepEqual(titles(view.preview), [])
        await catalog.variant(made.product, made.variant, { prices:[{ currency_code:'php', amount:500 }, { currency_code:'usd', amount:12 }] })
        view = await observe('USD priced')
        assert.equal(view.setup.steps.find(step => step.id === 'price').state, 'done')
        assert.deepEqual(view.first[0], 'shipping', 'stocked, tracked and direct: stock is done')
        await catalog.variant(made.product, made.variant, { manage_inventory:false })
        assert.deepEqual((await observe('untracked')).first, ['stock', 'STOCK_UNMANAGED'])
        await catalog.variant(made.product, made.variant, { manage_inventory:true, allow_backorder:true })
        assert.deepEqual((await observe('backorder')).first, ['stock', 'STOCK_BACKORDER'])
        await catalog.variant(made.product, made.variant, { allow_backorder:false })
        await catalog.stock(made.item, made.location, 0)
        view = await observe('zero stock')
        assert.deepEqual(view.first, ['stock', 'STOCK_NONE'], 'zero stock at a linked location')
        assert.deepEqual(titles(view.preview), [])
        await catalog.unlinkLocations()
        assert.deepEqual((await observe('no location')).first, ['stock', 'STOCK_NO_LOCATION'], 'distinct from zero stock')
        await catalog.clear()
        const ready = await catalog.product({ source:'supplier' })
        assert.deepEqual((await observe('supplier')).first, ['stock', 'SOURCE_NOT_DIRECT'])
        await admin('POST', `/admin/products/${ready.product}`, { metadata:{ source:'direct' } })
        view = await observe('eligible')
        assert.equal(view.setup.counts.eligibleVariants, 1)
        assert.deepEqual(titles(view.preview), ['P1 Lamp'], 'the published eligible product shows in preview')
        assert.equal(view.store.products.length, 1, 'and in retail')
        assert.deepEqual(view.first, ['shipping', 'SHIPPING_NONE_PH'], 'no delivery option for the Philippines')
        await catalog.shipping([{ currency_code:'php', amount:250 }])
        assert.deepEqual((await observe('delivery priced in PHP only')).first, ['shipping', 'SHIPPING_PRICE_NOT_USD'])
        await catalog.shipping([{ currency_code:'usd', amount:5 }])
        view = await observe('delivery priced in USD')
        assert.equal(view.setup.steps.find(step => step.id === 'shipping').state, 'done', 'a qualifying USD delivery price completes the step')
        assert.deepEqual(view.first, ['policy', 'POLICY_UNVERIFIED'])
        await catalog.nullRegion()
        assert.deepEqual((await observe('region')).first, ['region', 'REGION_NOT_PH_USD'])
        await catalog.restoreRegion()
        await catalog.status('published', 'draft')
        view = await observe('withdrawn')
        assert.deepEqual(view.first, ['price', 'DRAFT_ONLY'])
        assert.deepEqual(titles(view.preview), [], 'withdrawal removes the product from preview on a fresh read')
        assert.equal(view.store.products.length, 0, 'and from retail')
        await catalog.status('draft', 'published')
        assert.deepEqual(titles((await observe('republished')).preview), ['P1 Lamp'])
      })

      await t.test('S-8: merchant reads and denied or invalid actions write nothing; permitted saves write only their own table', async () => {
        const tables = (await query("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1"))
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
        for (let round = 0; round < 3; round++) {
          for (const path of merchantReads) {
            for (const token of [a.token, b.token]) assert.equal((await call(backend, path, { token })).status, 200)
            assert.equal((await call(backend, path, { token:a.token, method:'HEAD' })).status, 200)
          }
          for (const path of ['/onboarding', '/onboarding?edit=1', '/onboarding/presentation', '/onboarding/preview']) {
            assert.ok((await call(storefront, path, { cookie:sa.cookie })).status < 500)
          }
        }
        await deniedAdmin('applicant', { token:a.token })
        await deniedMerchant('operator', { token:operatorToken })
        const activation = (await call(backend, paths.activation, { token:a.token })).json
        const draft = (await call(backend, paths.presentation, { token:a.token })).json
        assert.equal((await call(backend, paths.activation, { token:a.token, body:{ name:'', revision:activation.revision } })).status, 400)
        assert.equal((await call(backend, paths.activation, { token:a.token, body:{ name:'Stale', revision:activation.revision - 1 } })).status, 409)
        assert.equal((await call(backend, paths.presentation, { token:a.token, body:{ revision:draft.revision, tagline:'x'.repeat(121), introduction:'', preset:'sage' } })).status, 400)
        assert.equal((await call(backend, paths.presentation, { token:a.token, body:{ revision:draft.revision + 5, tagline:'Stale', introduction:'', preset:'sage' } })).status, 409)
        const editor = await call(storefront, '/onboarding?edit=1', { cookie:sa.cookie })
        await submit('/onboarding?edit=1', editor.text, form => /name="name"/.test(form), { name:'' }, sa.cookie)
        assert.equal(await writes(), counted, 'no rows inserted, updated or deleted')
        assert.deepStrictEqual(await fingerprint(), before, 'catalog, channel, inventory, identity, permission and key records unchanged')
        const changed = async action => {
          const start = await fingerprint()
          await action()
          const end = await fingerprint()
          return tables.filter(table => JSON.stringify(start[table]) !== JSON.stringify(end[table]))
        }
        assert.deepEqual(await changed(async () => assert.equal((await call(backend, paths.activation,
          { token:a.token, body:{ name:'C2-P1 Hearth', revision:activation.revision } })).status, 200)), ['merchant_activation'])
        assert.deepEqual(await changed(async () => assert.equal((await call(backend, paths.presentation,
          { token:a.token, body:{ revision:draft.revision, tagline:'Written once', introduction:'', preset:'sage' } })).status, 200)), ['merchant_presentation_draft'])
      })

      await t.test('S-9: revocation closes the merchant views and Admin stays closed; operator products are untouched', async () => {
        const productsBefore = await query("select id, status, updated_at::text from product where deleted_at is null order by id")
        assert.ok(await operate('revoke', a.id, await ownerOf(state.operator.email)), 'native operator revokes A')
        for (const path of [paths.setup, paths.presentation, paths.preview]) {
          const response = await call(backend, path, { token:a.token })
          assert.ok(response.json?.status !== 'assigned' && !/C2-P1 Hearth|P1 Lamp/.test(response.text), `${path} closed after revocation`)
        }
        for (const path of ['/onboarding', '/onboarding/presentation', '/onboarding/preview']) {
          const response = await call(storefront, path, { cookie:sa.cookie })
          clean('revoked ' + path, response, secrets)
          assert.ok(!/C2-P1 Hearth|P1 Lamp|Ask your operator/.test(response.text), `${path}: no shop details or request after revocation`)
        }
        await deniedAdmin('revoked applicant', { token:a.token })
        assert.deepEqual(await query("select id, status, updated_at::text from product where deleted_at is null order by id"), productsBefore)
        assert.equal(await operate('assign', b.id, await ownerOf(state.operator.email)), false, 'the single slot is not reassigned')
      })
    }
  })
}
