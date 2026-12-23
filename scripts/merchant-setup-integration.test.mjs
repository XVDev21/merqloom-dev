// C2-I-S: the integrated setup checklist through the real Next production server and the real Medusa backend.
// Runs only inside the worker that scripts/c2-integration-runner.mjs starts on a disposable internal network.
// One file, three roles:
//   C2_I_ROLE=proxy   pass-through test proxy between the storefront and the backend (counts and rewrites setup reads)
//   C2_I_ROLE=prep    one named preparation step for the browser journey (C2_I_STEP)
//   otherwise         the HTTP suite; C2_I_STAGE=on | off | revoke selects the stage, unset only runs the guard
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, request as httpRequest } from 'node:http'
import { createRequire } from 'node:module'
import test from 'node:test'

const execFileAsync = promisify(execFile)

export const ports = { storefront:8000, backend:19000, proxy:19100, control:19101 }
const backend = `http://127.0.0.1:${ports.backend}`
const storefront = `http://127.0.0.1:${ports.storefront}`
const control = `http://127.0.0.1:${ports.control}`
const setupPath = '/merchant/applicant/setup'
const applicantLogin = '/auth/merchant_applicant/merchant-emailpass'
const statePath = '/tmp/c2-integration-state.json'
// The browser journey's synthetic identities, agreed with Sonnet's scripts/merchant-setup-integrated-browser.js.
export const journey = { applicant:'merchant@c2.example.test', operator:'admin@c2.example.test', operatorPassword:'c2-synthetic-admin-pass',
  // C2-P: the journey applicant is registered by the prep step; the second applicant never holds the single assignment.
  applicantPassword:'c2-synthetic-merchant-pass', other:'other@c2.example.test', otherPassword:'c2-synthetic-other-pass' }
const presentationPath = '/merchant/applicant/presentation'
const previewPath = '/merchant/applicant/preview'
import { exposures, operatorCatalog } from './merchant-product-boundary.test.mjs'
const presentationContract = JSON.parse(readFileSync(new URL('../docs/handoffs/C2-PRESENTATION.json', import.meta.url), 'utf8'))

// The proof database and its database-level marker, never a session setting.
export function integrationTarget(env) {
  const url = URL.parse(env.DATABASE_URL ?? '')
  return !!url && url.pathname === '/mq_c2_setup' && ['postgres', '127.0.0.1'].includes(url.hostname) &&
    env.MERQLOOM_BOOTSTRAP_PROFILE === 'commercial' && env.C2_I_WORKER === 'yes'
}
const markerSql = `select current_database() as name, exists (select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
  where d.datname = current_database() and s.setrole = 0 and 'merqloom.c2_setup=enabled' = any(s.setconfig)) as marked`

const require = createRequire(new URL('../apps/storefront/package.json', import.meta.url))
const database = async () => {
  const { Client } = require('pg')
  const db = new Client({ connectionString:process.env.DATABASE_URL })
  await db.connect()
  const [target] = (await db.query(markerSql)).rows
  if (target.name !== 'mq_c2_setup' || !target.marked) { await db.end(); throw new Error('Unmarked database') }
  return db
}
const redis = () => {
  const Redis = require('ioredis')
  return new Redis(process.env.MERQLOOM_REDIS_URL, { maxRetriesPerRequest:1 })
}

async function call(origin, path, { token, body, method = body === undefined ? 'GET' : 'POST', cookie } = {}) {
  const response = await fetch(origin + path, {
    method, redirect:'manual', cache:'no-store',
    headers:{ ...(token && { authorization:'Bearer ' + token }), ...(cookie && { cookie }), ...(body && { 'content-type':'application/json' }) },
    ...(body && { body:JSON.stringify(body) }),
  })
  const text = await response.text()
  let json
  try { json = JSON.parse(text) } catch {}
  return { status:response.status, headers:response.headers, text, json }
}

// ---------------------------------------------------------------------------------------------------------------
// Proxy role. The storefront's MEDUSA_BACKEND_URL points here; every request passes through unchanged unless the
// suite selects a rewrite for the setup read. It never runs in the application and is gone with the worker.
const rewrites = {
  pass:null,
  status401:() => ({ status:401, body:{ code:'APPLICANT_UNAUTHORIZED' } }),
  status404:() => ({ status:404, raw:'' }),
  status503:() => ({ status:503, body:{ code:'SETUP_UNAVAILABLE' } }),
  status500:() => ({ status:500, raw:'' }),
  malformed:() => ({ status:200, raw:'{"version":1,"status":' }),
  version2:view => ({ status:200, body:{ ...view, version:2 } }),
  extraKey:view => ({ status:200, body:{ ...view, storeName:'Leaked' } }),
  missingKey:view => { const { counts, ...rest } = view; return { status:200, body:rest } },
  wrongOrder:view => ({ status:200, body:{ ...view, steps:[view.steps[1], view.steps[0], ...view.steps.slice(2)] } }),
  revision:view => ({ status:200, body:{ ...view, revision:view.revision + 1 } }),
  contradiction:view => ({ status:200, body:{ ...view, steps:view.steps.map(step => step.id === 'publish' ? { ...step, state:'done', reason:null } : step) } }),
  unavailable:() => ({ status:200, body:{ version:1, status:'unavailable' } }),
  waiting:() => ({ status:200, body:{ version:1, status:'waiting' } }),
  // Setup passes through; the activation read itself fails.
  activation503:null,
}
// C2-P: GET (and HEAD) rewrites of the presentation or preview read only, selected by a prefixed mode name.
const presentationRewrites = {
  503:() => ({ status:503, body:presentationContract.failure }),
  Malformed:() => ({ status:200, raw:'{"version":1,"status":' }),
  Version2:view => ({ status:200, body:{ ...view, version:2 } }),
  ExtraKey:view => ({ status:200, body:{ ...view, storeName:'Leaked' } }),
  Revision:view => ({ status:200, body:view?.status === 'assigned' ? { ...view, nameRevision:view.nameRevision + 1, revision:view.revision + 1 } : view }),
  Unavailable:() => ({ status:200, body:presentationContract.unavailable }),
  Waiting:() => ({ status:200, body:presentationContract.waiting }),
}
// C2-PUB: faults on one publication exchange, selected as pub<Target><Kind>. Targets: Overview (the review and history
// read), Publish and Restore (the write, told apart by its action), Detail (a version read) and Public (the Store read).
// Kinds: 503 (not forwarded; nothing commits), Malformed (forwarded, then a truncated 200 body), Slow (forwarded, the
// real answer held for publicationDelay ms) and Lost (a read is not forwarded; a write is forwarded and commits, then the
// connection closes with no answer).
const publicationPath = '/merchant/applicant/publication'
const publicPresentationPath = '/store/shop-presentation'
const publicationDelay = 15_000
const publicationModes = Object.fromEntries(['Overview', 'Publish', 'Restore', 'Detail', 'Public'].flatMap(target =>
  ['503', 'Malformed', 'Slow', 'Lost'].map(kind => ['pub' + target + kind, { target:target.toLowerCase(), kind }])))
const publicationTarget = (pathname, read) => pathname === publicationPath ? (read ? 'overview' : 'write')
  : read && /^\/merchant\/applicant\/publication\/[^/]+$/.test(pathname) ? 'detail' : read && pathname === publicPresentationPath ? 'public' : null
const collect = stream => new Promise((resolve, reject) => {
  const chunks = []
  stream.on('data', chunk => chunks.push(chunk))
  stream.on('end', () => resolve(Buffer.concat(chunks)))
  stream.on('error', reject)
})
const forward = (req, body) => new Promise((resolve, reject) => {
  const upstream = httpRequest({ host:'127.0.0.1', port:ports.backend, path:req.url, method:req.method, headers:req.headers }, async answer => {
    resolve({ status:answer.statusCode, headers:answer.headers, raw:await collect(answer) })
  })
  upstream.on('error', reject)
  upstream.end(body)
})
async function publicationFault(req, res, target, fault) {
  const body = req.method === 'GET' || req.method === 'HEAD' ? Buffer.alloc(0) : await collect(req)
  if (target === 'write') {
    let action = null
    try { action = JSON.parse(body.toString()).action } catch {}
    target = action === 'restore' ? 'restore' : 'publish'
  }
  const headers = target === 'public' ? { 'cache-control':'no-store', 'referrer-policy':'no-referrer' }
    : { 'cache-control':'private, no-store', 'x-robots-tag':'noindex, nofollow', 'referrer-policy':'no-referrer' }
  const reply = (status, text, extra = {}) => {
    res.writeHead(status, { ...headers, ...extra, 'content-length':Buffer.byteLength(text) })
    res.end(req.method === 'HEAD' ? undefined : text)
  }
  if (target !== fault.target) {
    const answer = await forward(req, body)
    res.writeHead(answer.status, answer.headers)
    return res.end(answer.raw)
  }
  if (fault.kind === '503') return reply(503, target === 'public' ? '' : JSON.stringify({ version:1, code:'SERVICE_UNAVAILABLE' }),
    target === 'public' ? {} : { 'content-type':'application/json' })
  if (fault.kind === 'Lost' && (target === 'overview' || target === 'detail' || target === 'public')) return req.socket.destroy()
  const answer = await forward(req, body)
  if (fault.kind === 'Lost') return req.socket.destroy()
  if (fault.kind === 'Malformed') return reply(200, '{"version":1,"status":', { 'content-type':'application/json' })
  await new Promise(resolve => setTimeout(resolve, publicationDelay))
  res.writeHead(answer.status, answer.headers)
  res.end(answer.raw)
}
const routeModes = Object.fromEntries([['presentation', presentationPath], ['preview', previewPath]].flatMap(([prefix, path]) =>
  Object.entries(presentationRewrites).map(([suffix, rewrite]) => [prefix + suffix, { path, rewrite }])))
const nativeCounts = `select (select count(*)::int from product where deleted_at is null) products,
  (select count(*)::int from product_variant where deleted_at is null) variants, (select count(*)::int from cart) carts,
  (select count(*)::int from cart_line_item) "lineItems", (select count(*)::int from "order") orders,
  (select count(*)::int from reservation_item) reservations, (select count(*)::int from inventory_level) "inventoryLevels",
  (select coalesce(sum(stocked_quantity), 0)::int from inventory_level) "stockedTotal"`

function serveProxy() {
  let mode = 'pass'
  let setupCalls = 0
  const seen = []
  const zero = () => ({ setupGet:0, presentationGet:0, presentationPost:0, previewGet:0, publicationGet:0, publicationPost:0, publicationDetailGet:0,
    publicGet:0 })
  let counts = zero()
  createServer((req, res) => {
    const pathname = new URL(req.url, backend).pathname
    const isSetup = pathname === setupPath
    const read = req.method === 'GET' || req.method === 'HEAD'
    const failActivation = mode === 'activation503' && pathname === '/merchant/applicant/activation'
    const routed = routeModes[mode]
    const isRouted = !!routed && read && pathname === routed.path
    if (isSetup) setupCalls++
    if (isSetup && read) counts.setupGet++
    if (pathname === presentationPath) counts[read ? 'presentationGet' : 'presentationPost']++
    if (pathname === previewPath && read) counts.previewGet++
    const publication = publicationTarget(pathname, read)
    if (publication) counts[{ overview:'publicationGet', write:'publicationPost', detail:'publicationDetailGet', public:'publicGet' }[publication]]++
    if (publication && publicationModes[mode]) {
      publicationFault(req, res, publication, publicationModes[mode]).catch(() => { if (!res.headersSent) { res.writeHead(502); res.end() } })
      return
    }
    const upstream = httpRequest({ host:'127.0.0.1', port:ports.backend, path:req.url, method:req.method, headers:req.headers }, answer => {
      const chunks = []
      answer.on('data', chunk => chunks.push(chunk))
      answer.on('end', () => {
        const raw = Buffer.concat(chunks)
        if (isSetup) seen.push({ status:answer.statusCode, cacheControl:answer.headers['cache-control'] ?? null })
        const rewrite = failActivation ? () => ({ status:503, raw:'' }) : isRouted ? routed.rewrite : isSetup && rewrites[mode]
        if (!rewrite) { res.writeHead(answer.statusCode, answer.headers); return res.end(raw) }
        let view = null
        try { view = JSON.parse(raw.toString()) } catch {}
        const out = rewrite(view)
        const body = out.raw ?? JSON.stringify(out.body)
        res.writeHead(out.status, { 'content-type':'application/json', 'cache-control':'private, no-store', 'content-length':Buffer.byteLength(body),
          ...(isRouted && { 'x-robots-tag':'noindex, nofollow', 'referrer-policy':'no-referrer' }) })
        res.end(req.method === 'HEAD' ? undefined : body)
      })
    })
    upstream.on('error', () => { res.writeHead(502); res.end() })
    req.pipe(upstream)
  }).listen(ports.proxy, '127.0.0.1')
  createServer(async (req, res) => {
    const url = new URL(req.url, control)
    const name = url.searchParams.get('name')
    if (req.method === 'GET' && url.pathname === '/natives') {
      // Native record counts from the proof database, for before and after comparisons around a preview.
      try {
        const db = await database()
        try { res.writeHead(200, { 'content-type':'application/json' }); return res.end(JSON.stringify((await db.query(nativeCounts)).rows[0])) }
        finally { await db.end() }
      } catch { res.writeHead(503); return res.end() }
    }
    if (req.method === 'POST' && url.pathname === '/mode' && (Object.hasOwn(rewrites, name) || Object.hasOwn(routeModes, name) || Object.hasOwn(publicationModes, name))) mode = name
    else if (req.method === 'POST' && url.pathname === '/reset') { setupCalls = 0; seen.length = 0; counts = zero() }
    else if (!(req.method === 'GET' && url.pathname === '/state')) { res.writeHead(404); return res.end() }
    res.writeHead(200, { 'content-type':'application/json' })
    res.end(JSON.stringify({ mode, setupCalls, counts, seen:seen.slice(-20) }))
  }).listen(ports.control, '127.0.0.1')
}

const proxy = {
  mode:async name => { assert.equal((await call(control, '/mode?name=' + name, { method:'POST' })).json.mode, name) },
  reset:() => call(control, '/reset', { method:'POST' }),
  state:async () => (await call(control, '/state')).json,
}

// ---------------------------------------------------------------------------------------------------------------
// Shared native helpers, through the supported APIs and the native operator CLI.
async function natives(db) {
  const query = async (text, values) => (await db.query(text, values)).rows
  const [store] = await query('select id from store where deleted_at is null order by created_at limit 1')
  // Asynchronous, so pooled keep-alive sockets the servers close meanwhile are noticed rather than reused.
  const operate = (action, applicantId, ownerId) => execFileAsync('pnpm', ['--dir', 'apps/backend', 'exec', 'medusa', 'exec', './src/scripts/merchant-activation.ts'], {
    env:{ ...process.env, MERQLOOM_ACTIVATION_ACTION:action, MERQLOOM_ACTIVATION_APPLICANT_ID:applicantId,
      MERQLOOM_ACTIVATION_STORE_ID:store.id, MERQLOOM_ACTIVATION_OWNER_ID:ownerId }, timeout:180_000,
  }).then(() => true, () => false)
  const ownerOf = async email => (await query('select id from "user" where email=$1 and deleted_at is null', [email]))[0]?.id
  return { query, store, operate, ownerOf }
}

async function registerApplicant(email, password) {
  const registered = await call(backend, applicantLogin + '/register', { body:{ email, password } })
  assert.equal(registered.status, 200, 'applicant registration')
  const created = await call(backend, '/merchant/applicant', { body:{}, token:registered.json.token })
  assert.equal(created.status, 200, 'applicant record')
  const login = await call(backend, applicantLogin, { body:{ email, password } })
  assert.equal(login.status, 200, 'applicant login')
  return { id:created.json.applicant.id, token:login.json.token, email }
}

// A storefront session exactly as enterApplicant writes it: a random id cookie naming a Redis key holding the token.
async function session(client, token) {
  const id = randomBytes(32).toString('hex')
  await client.set('merqloom:applicant:session:' + id, token, 'EX', 1800)
  return { id, cookie:'merqloom_applicant=' + id }
}

// One direct USD kit with two components stocked at a location linked to the store's channel. Returns the second
// component's inventory item, which a caller soft-deletes (link left active) to make the native read answer 503.
async function seedKit(query, token, suffix) {
  const admin = async (path, body) => {
    const response = await call(backend, path, { token, body })
    assert.ok(response.status >= 200 && response.status < 300, `${path} -> ${response.status} ${response.text.slice(0, 200)}`)
    return response.json
  }
  const [store] = await query('select default_sales_channel_id as channel from store where deleted_at is null order by created_at limit 1')
  const { stock_location:location } = await admin('/admin/stock-locations', { name:'C2-I location ' + suffix })
  await admin(`/admin/stock-locations/${location.id}/sales-channels`, { add:[store.channel] })
  const items = []
  for (const part of ['frame', 'glass']) {
    const { inventory_item } = await admin('/admin/inventory-items', { sku:`c2i-${suffix}-${part}`, title:part })
    await admin(`/admin/inventory-items/${inventory_item.id}/location-levels`, { location_id:location.id, stocked_quantity:5 })
    items.push(inventory_item.id)
  }
  const [profile] = await query("select id from shipping_profile where type='default' and deleted_at is null")
  await admin('/admin/products', { title:'C2-I kit ' + suffix, status:'published', metadata:{ source:'direct' }, shipping_profile_id:profile.id,
    sales_channels:[{ id:store.channel }], options:[{ title:'Size', values:['One'] }],
    variants:[{ title:'Kit', options:{ Size:'One' }, prices:[{ currency_code:'usd', amount:30 }], manage_inventory:true, allow_backorder:false,
      inventory_items:items.map(inventory_item_id => ({ inventory_item_id, required_quantity:1 })) }] })
  return items[1]
}
// C2-P eligible direct USD catalog fixtures on one channel-linked location: kit-ready is the populated contract example,
// kit-big adds 23 one-variant products and a five-variant product (25 eligible), kit-mixed adds a partly eligible product.
async function seedCatalog(query, token, step) {
  const admin = async (path, body) => {
    const response = await call(backend, path, { token, body })
    assert.ok(response.status >= 200 && response.status < 300, `${path} -> ${response.status} ${response.text.slice(0, 200)}`)
    return response.json
  }
  const [store] = await query('select default_sales_channel_id as channel from store where deleted_at is null order by created_at limit 1')
  const [profile] = await query("select id from shipping_profile where type='default' and deleted_at is null")
  let [location] = await query("select id from stock_location where name='C2-P location' and deleted_at is null")
  if (!location) {
    location = (await admin('/admin/stock-locations', { name:'C2-P location' })).stock_location
    await admin(`/admin/stock-locations/${location.id}/sales-channels`, { add:[store.channel] })
  }
  const product = async (title, handle, variants) => {
    const { product:created } = await admin('/admin/products', { title, handle, status:'published', metadata:{ source:'direct' },
      shipping_profile_id:profile.id, sales_channels:[{ id:store.channel }], options:[{ title:'Finish', values:variants.map(variant => variant.title) }],
      variants:variants.map(({ title, prices }) => ({ title, options:{ Finish:title }, manage_inventory:true, allow_backorder:false, prices })) })
    const items = await query(`select v.title, l.inventory_item_id as item from product_variant v join product_variant_inventory_item l
      on l.variant_id = v.id and l.deleted_at is null where v.product_id=$1 and v.deleted_at is null`, [created.id])
    for (const { title, item } of items) {
      if (variants.find(variant => variant.title === title).stocked) {
        await admin(`/admin/inventory-items/${item}/location-levels`, { location_id:location.id, stocked_quantity:5 })
      }
    }
  }
  const usd = (amount, stocked = true) => ({ prices:[{ currency_code:'usd', amount }], stocked })
  if (step === 'kit-ready') {
    await product('Desk Tray', 'desk-tray', [{ title:'Natural', ...usd(12.34) }, { title:'Walnut', ...usd(18.5) }])
  } else if (step === 'kit-big') {
    // Preview order is by handle: rack-wide sorts inside the first 24, so the 25th (excluded) product is shelf-22.
    await product('Wide Rack', 'rack-wide', ['A', 'B', 'C', 'D', 'E'].map(title => ({ title, ...usd(20) })))
    for (let index = 0; index < 23; index++) {
      await product('Shelf ' + String(index).padStart(2, '0'), 'shelf-' + String(index).padStart(2, '0'), [{ title:'One', ...usd(5) }])
    }
  } else {
    await product('Mixed Organizer', 'mixed-organizer', [{ title:'Priced', ...usd(4) },
      { title:'Peso', prices:[{ currency_code:'php', amount:100 }], stocked:true }, { title:'Unstocked', ...usd(3, false) }])
  }
}
const breakKit = async (query, item) => {
  await query('update inventory_item set deleted_at=now() where id=$1', [item])
  assert.equal((await query('select count(*)::int as n from product_variant_inventory_item where inventory_item_id=$1 and deleted_at is null', [item]))[0].n, 1,
    'the component link stays active')
}

// C2-PUB browser fixtures (agreed with Sonnet). kit-pub-ready: the Desk Tray with Natural and Walnut (USD, 5 each) on
// one channel-linked location, a USD delivery option to PH, and no policy. Policy is the synthetic proof-only database
// fixture: "Synthetic policy approval for testing only." walnut-zero sets Walnut to 0; stock-zero also sets Natural to
// 0 (readiness narrows across variants, so the stock reason appears only when no variant qualifies); walnut-price moves
// Walnut's USD price; history12 restores stock and policy and publishes through the API until version 12 is live.
const publicationKitFile = '/tmp/c2-pub-kit.json'
async function publicationKit(step, { query, operate, ownerOf, applicantId, operatorToken }) {
  const token = await operatorToken()
  const admin = async (method, path, body) => {
    const response = await call(backend, path, { token, method, body })
    assert.ok(response.status >= 200 && response.status < 300, `${method} ${path} -> ${response.status} ${response.text.slice(0, 200)}`)
    return response.json
  }
  const catalog = operatorCatalog({ query, admin })
  const kit = () => JSON.parse(readFileSync(publicationKitFile, 'utf8'))
  const policy = async on => {
    await query('alter database mq_c2_setup reset merqloom.c2_policy_fixture')
    if (!on) return
    const [row] = await query(`select store_id, ((extract(epoch from assigned_at) * 1000000)::bigint)::text as us from merchant_activation
      where revoked_at is null`)
    assert.ok(row && /^[A-Za-z0-9_]+$/.test(row.store_id) && /^\d+$/.test(row.us), 'an unrevoked assignment for the policy fixture')
    await query(`alter database mq_c2_setup set merqloom.c2_policy_fixture = 'attested:${row.store_id}:${row.us}'`)
    console.log('Synthetic policy approval for testing only.')
  }
  const stock = async (finish, quantity) => { const { location, items } = kit(); await catalog.stock(items[finish], location, quantity) }
  if (step === 'kit-pub-ready') {
    await policy(false)
    await catalog.clear()
    await catalog.shipping([{ currency_code:'usd', amount:5 }])
    const [store] = await query('select default_sales_channel_id as channel from store where deleted_at is null order by created_at limit 1')
    const [{ id:location }] = await query("select id from stock_location where name = 'C2-P1 location' and deleted_at is null")
    const [profile] = await query("select id from shipping_profile where type='default' and deleted_at is null")
    const { product } = await admin('POST', '/admin/products', { title:'Desk Tray', handle:'desk-tray', status:'published', metadata:{ source:'direct' },
      shipping_profile_id:profile.id, sales_channels:[{ id:store.channel }], options:[{ title:'Finish', values:['Natural', 'Walnut'] }],
      variants:[['Natural', 12.34], ['Walnut', 18.5]].map(([title, amount]) => ({ title, options:{ Finish:title }, manage_inventory:true,
        allow_backorder:false, prices:[{ currency_code:'usd', amount }] })) })
    const rows = await query(`select v.id, v.title, l.inventory_item_id as item from product_variant v join product_variant_inventory_item l
      on l.variant_id = v.id and l.deleted_at is null where v.product_id = $1 and v.deleted_at is null`, [product.id])
    for (const { item } of rows) await admin('POST', `/admin/inventory-items/${item}/location-levels`, { location_id:location, stocked_quantity:5 })
    writeFileSync(publicationKitFile, JSON.stringify({ product:product.id, location, variants:Object.fromEntries(rows.map(row => [row.title, row.id])),
      items:Object.fromEntries(rows.map(row => [row.title, row.item])) }))
  } else if (step === 'kit-pub-policy-on' || step === 'kit-pub-policy-off') {
    await policy(step === 'kit-pub-policy-on')
  } else if (step === 'kit-pub-walnut-zero') {
    await stock('Walnut', 0)
  } else if (step === 'kit-pub-stock-zero') {
    await stock('Walnut', 0)
    await stock('Natural', 0)
  } else if (step === 'kit-pub-walnut-price') {
    const { product, variants } = kit()
    await admin('POST', `/admin/products/${product}/variants/${variants.Walnut}`, { prices:[{ currency_code:'usd', amount:21 }] })
  } else if (step === 'kit-pub-history12') {
    await stock('Walnut', 5)
    await stock('Natural', 5)
    await policy(true)
    const login = await call(backend, applicantLogin, { body:{ email:journey.applicant, password:journey.applicantPassword } })
    assert.equal(login.status, 200, 'journey applicant login')
    const merchant = login.json.token
    for (let round = 0; ; round++) {
      assert.ok(round < 12, 'version 12 was not reached')
      const view = (await call(backend, publicationPath, { token:merchant })).json
      assert.equal(view?.status, 'assigned', 'the publication overview')
      if (view.liveRevision >= 12) break
      const next = view.liveRevision + 1
      const saved = await call(backend, presentationPath, { token:merchant, body:{ revision:view.draft.revision,
        tagline:'Desk collection ' + next, introduction:'Introduction for version ' + next + '.', preset:'sage' } })
      assert.equal(saved.status, 200, 'presentation saved: ' + saved.text)
      const fresh = (await call(backend, publicationPath, { token:merchant })).json
      const published = await call(backend, publicationPath, { token:merchant, body:{ action:'publish', requestId:randomUUID(),
        nameRevision:fresh.draft.nameRevision, draftRevision:fresh.draft.revision, liveRevision:fresh.liveRevision } })
      assert.equal(published.status, 200, 'publish: ' + published.text)
    }
  } else if (step === 'kit-pub-revoke') {
    const id = await applicantId()
    assert.ok(id && await operate('revoke', id, await ownerOf(journey.operator)), 'native operator revoke')
  } else throw new Error('Unknown preparation step')
}

// ---------------------------------------------------------------------------------------------------------------
// Prep role: the runner's preparation before each browser phase (agreed interface with Sonnet).
async function prep(step) {
  const db = await database()
  try {
    const { query, operate, ownerOf } = await natives(db)
    const applicantId = async () => (await query(`select a.id from merchant_applicant a join auth_identity i on i.app_metadata->>'merchant_applicant_id' = a.id
      join provider_identity p on p.auth_identity_id = i.id where p.entity_id = $1 and a.deleted_at is null`, [journey.applicant]))[0]?.id
    const operatorToken = async () => (await call(backend, '/auth/user/emailpass', { body:{ email:journey.operator, password:journey.operatorPassword } })).json.token
    if (step === 'operator') {
      const { createOperator } = await import('./native-admin-test-helper.mjs')
      await createOperator(db, backend, journey.operator, journey.operatorPassword)
    } else if (step === 'assign' || step === 'revoke') {
      const id = await applicantId()
      assert.ok(id, 'the journey applicant registered through /sign-in create mode')
      assert.ok(await operate(step, id, await ownerOf(journey.operator)), 'native operator ' + step)
    } else if (step === 'kit') {
      const item = await seedKit(query, await operatorToken(), 'journey')
      writeFileSync('/tmp/c2-integration-kit', item)
      await breakKit(query, item)
    } else if (step === 'restore') {
      await query('update inventory_item set deleted_at=null where id=$1', [readFileSync('/tmp/c2-integration-kit', 'utf8')])
    } else if (step === 'applicant' || step === 'other') {
      const [email, password] = step === 'applicant' ? [journey.applicant, journey.applicantPassword] : [journey.other, journey.otherPassword]
      await registerApplicant(email, password)
    } else if (step === 'name' || step === 'present') {
      const login = await call(backend, applicantLogin, { body:{ email:journey.applicant, password:journey.applicantPassword } })
      assert.equal(login.status, 200, 'journey applicant login')
      const token = login.json.token
      if (step === 'name') {
        const current = await call(backend, '/merchant/applicant/activation', { token })
        assert.equal(current.json.status, 'assigned', 'name requires the assignment')
        const saved = await call(backend, '/merchant/applicant/activation', { token, body:{ name:presentationContract.emptyDraft.name, revision:current.json.revision } })
        assert.equal(saved.status, 200, 'name saved')
      } else {
        const current = await call(backend, presentationPath, { token })
        assert.equal(current.json.status, 'assigned', 'presentation requires the assignment and name')
        const saved = await call(backend, presentationPath, { token, body:{ ...presentationContract.save, revision:current.json.revision } })
        assert.equal(saved.status, 200, 'presentation saved')
      }
    } else if (step === 'kit-ready' || step === 'kit-big' || step === 'kit-mixed') {
      await seedCatalog(query, await operatorToken(), step)
    } else if (step === 'kit-clear' || step.startsWith('kit-p1-') || step.startsWith('op-')) {
      // C2-Products P1 browser fixtures: native Admin API writes with the operator's token; every kit starts clean.
      const token = await operatorToken()
      const admin = async (method, path, body) => {
        const response = await call(backend, path, { token, method, body })
        assert.ok(response.status >= 200 && response.status < 300, `${method} ${path} -> ${response.status} ${response.text.slice(0, 200)}`)
        return response.json
      }
      const catalog = operatorCatalog({ query, admin })
      const usd = [{ currency_code:'usd', amount:12 }]
      const kits = {
        'kit-clear':() => catalog.clear(),
        'kit-p1-draft':() => catalog.product({ status:'draft', prices:[{ currency_code:'php', amount:500 }] }),
        'kit-p1-published-nousd':() => catalog.product({ prices:[{ currency_code:'php', amount:500 }] }),
        'kit-p1-unmanaged':() => catalog.product({ prices:usd, manage:false }),
        'kit-p1-backorder':() => catalog.product({ prices:usd, backorder:true }),
        'kit-p1-nostock':() => catalog.product({ prices:usd, stock:0 }),
        'kit-p1-nolocation':async () => { await catalog.product({ prices:usd }); await catalog.unlinkLocations() },
        'kit-p1-source':() => catalog.product({ prices:usd, source:'supplier' }),
        'kit-p1-region':async () => { await catalog.product({ prices:usd }); await catalog.nullRegion() },
        'kit-p1-ready':() => catalog.product({ prices:usd }),
        'kit-p1-shipping-php':async () => { await catalog.product({ prices:usd }); await catalog.shipping([{ currency_code:'php', amount:250 }]) },
      }
      if (step === 'op-publish') await catalog.status('draft', 'published')
      else if (step === 'op-unpublish') await catalog.status('published', 'draft')
      else if (step === 'op-region-restore') await catalog.restoreRegion()
      else if (kits[step]) {
        if (step !== 'kit-clear') await catalog.clear()
        await kits[step]()
      } else throw new Error('Unknown preparation step')
    } else if (step.startsWith('kit-pub-')) {
      await publicationKit(step, { query, operate, ownerOf, applicantId, operatorToken })
    } else if (step === 'expire') {
      const client = redis()
      try {
        const keys = await client.keys('merqloom:applicant:session:*')
        assert.ok(keys.length > 0, 'a live applicant session to expire')
        await client.del(...keys)
      } finally { client.disconnect() }
    } else throw new Error('Unknown preparation step')
  } finally { await db.end() }
}

// ---------------------------------------------------------------------------------------------------------------
// HTTP suite.
const page = async (cookie, path = '/onboarding') => {
  const response = await call(storefront, path, { cookie })
  // React separates adjacent text and expressions with empty comments; compare the visible text.
  return { ...response, html:response.text.replaceAll('<!-- -->', '') }
}
const has = (html, text) => html.includes(text)
const checklist = html => has(html, 'Shop checks') || has(html, 'Next step:') || has(html, 'Draft products')
const privateNoStore = headers => {
  const value = headers.get('cache-control') ?? ''
  return /\bprivate\b/.test(value) && /\bno-store\b/.test(value)
}
// C2-Products P1: the contract's single Admin destination matcher (merchant-product-boundary.test.mjs).
const adminLinks = html => exposures(html)
const firstProductRequest = 'Please prepare my first product. Product name: __. Variant: __. Price in USD: __. Available quantity: __.'
// The recovery controls: the workspace rail with Sign out, and the name editor link.
const signOut = html => {
  const rail = html.match(/<aside[^>]*aria-label="Merchant workspace"[\s\S]*?<\/aside>/)?.[0] ?? ''
  return /<form[\s\S]*<button[\s\S]*Sign out[\s\S]*<\/button>[\s\S]*<\/form>/.test(rail)
}
const editLink = html => has(html, 'href="/onboarding?edit=1"')
const nameInput = html => /<input[^>]*name="name"/.test(html)

test('runs only against the marked disposable proof database inside the worker', () => {
  assert.equal(integrationTarget({}), false)
  assert.equal(integrationTarget({ DATABASE_URL:'postgres://u:p@postgres:5432/medusa', MERQLOOM_BOOTSTRAP_PROFILE:'commercial', C2_I_WORKER:'yes' }), false)
  assert.equal(integrationTarget({ DATABASE_URL:'postgres://u:p@db.example.com:5432/mq_c2_setup', MERQLOOM_BOOTSTRAP_PROFILE:'commercial', C2_I_WORKER:'yes' }), false)
  assert.equal(integrationTarget({ DATABASE_URL:'postgres://u:p@postgres:5432/mq_c2_setup', MERQLOOM_BOOTSTRAP_PROFILE:'commercial' }), false)
  assert.equal(integrationTarget({ DATABASE_URL:'postgres://u:p@postgres:5432/mq_c2_setup', MERQLOOM_BOOTSTRAP_PROFILE:'commercial', C2_I_WORKER:'yes' }), true)
})

const stage = process.env.C2_I_STAGE
const role = process.env.C2_I_ROLE

if (role === 'proxy') {
  if (!integrationTarget(process.env)) throw new Error('Refusing: not the disposable proof worker')
  serveProxy()
} else if (role === 'prep') {
  if (!integrationTarget(process.env)) throw new Error('Refusing: not the disposable proof worker')
  await prep(process.env.C2_I_STEP)
} else if (stage) {
  if (!integrationTarget(process.env)) throw new Error('Refusing: not the disposable proof worker')
  test(`integrated onboarding, stage ${stage}`, { timeout:900_000 }, async t => {
    const db = await database()
    const client = redis()
    t.after(async () => { client.disconnect(); await db.end() })
    const { query, operate, ownerOf } = await natives(db)
    const saved = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : null
    const calls = async action => {
      const before = (await proxy.state()).setupCalls
      const result = await action()
      return { result, calls:(await proxy.state()).setupCalls - before }
    }

    if (stage === 'on') {
      assert.equal(saved, null, 'the on stage starts from a fresh state')
      await proxy.mode('pass')
      const ownerEmail = `c2i-owner-${randomBytes(4).toString('hex')}@example.test`
      const { createOperator } = await import('./native-admin-test-helper.mjs')
      const operatorToken = await createOperator(db, backend, ownerEmail, randomBytes(20).toString('hex'))
      const owner = await ownerOf(ownerEmail)
      const a = await registerApplicant(`c2i-a-${randomBytes(4).toString('hex')}@example.test`, randomBytes(20).toString('hex'))
      const b = await registerApplicant(`c2i-b-${randomBytes(4).toString('hex')}@example.test`, randomBytes(20).toString('hex'))
      const sa = await session(client, a.token)
      const [{ name:storeName }] = await query('select name from store where deleted_at is null order by created_at limit 1')
      const sb = await session(client, b.token)

      await t.test('signed-out and waiting visitors never load setup', async () => {
        const out = await calls(() => page(undefined))
        assert.equal(out.result.status, 307)
        assert.match(out.result.headers.get('location') ?? '', /\/sign-in$/)
        const waiting = await calls(() => page(sb.cookie))
        assert.equal(waiting.result.status, 200)
        assert.ok(has(waiting.result.html, 'Your account is ready.'))
        assert.ok(!checklist(waiting.result.html))
        assert.ok(privateNoStore(waiting.result.headers), 'private, no-store on the page')
        assert.equal(out.calls + waiting.calls, 0, 'no setup read before assignment')
      })

      assert.ok(await operate('assign', a.id, owner), 'native operator assigns applicant A')
      assert.equal(await operate('assign', b.id, owner), false, 'B cannot claim the assigned Store')

      await t.test('enabled: the unnamed assigned shop shows the checklist before the name form', async () => {
        await proxy.reset()
        const shown = await calls(() => page(sa.cookie))
        assert.equal(shown.result.status, 200)
        assert.ok(privateNoStore(shown.result.headers), 'private, no-store on the page')
        assert.ok(has(shown.result.html, 'Set up your shop'))
        assert.ok(has(shown.result.html, 'Shop checks') && has(shown.result.html, 'Next step: Shop name'))
        assert.ok(!nameInput(shown.result.html), 'no name form before ?edit=1')
        assert.ok(has(shown.result.html, 'href="/onboarding?edit=1"'), 'the name step links to the existing form')
        assert.equal(shown.calls, 1, 'exactly one setup read per render')
        const { seen } = await proxy.state()
        assert.deepEqual(seen.map(item => [item.status, item.cacheControl]), [[200, 'private, no-store']])
        const edit = await calls(() => page(sa.cookie, '/onboarding?edit=1'))
        assert.ok(nameInput(edit.result.html), 'the existing form on ?edit=1')
        assert.ok(!checklist(edit.result.html), 'no checklist on the edit page')
        assert.equal(edit.calls, 0, 'editing uses live activation alone')
      })

      await t.test('enabled: after saving the name the next step asks the operator for a first product, with no Admin destination', async () => {
        const save = await call(backend, '/merchant/applicant/activation', { token:a.token, body:{ name:'C2-I Hearth', revision:0 } })
        assert.equal(save.status, 200)
        const { html } = await page(sa.cookie)
        assert.ok(has(html, 'C2-I Hearth') && has(html, 'Next step: Products') && has(html, 'Ask your operator'))
        // Visible markup only: Next repeats rendered text in its inline RSC payload scripts.
        const visible = html.replace(/<script\b[\s\S]*?<\/script>/g, '')
        assert.equal(visible.split(firstProductRequest).length, 2, 'the first-product request once')
        assert.deepEqual(adminLinks(html), [], 'no Admin origin, /app or /admin destination, even with the origin configured')
        assert.ok(has(html, 'Edit shop name'))
      })

      await t.test('no stale cross-user response', async () => {
        for (let index = 0; index < 3; index++) {
          assert.ok(has((await page(sa.cookie)).html, 'C2-I Hearth'))
          const other = (await page(sb.cookie)).html
          assert.ok(has(other, 'Your account is ready.') && !has(other, 'C2-I Hearth') && !checklist(other))
        }
      })

      await t.test('every unexpected setup answer fails closed, with retry and no checklist or shop details', async () => {
        for (const mode of ['status404', 'status503', 'status500', 'malformed', 'version2', 'extraKey', 'missingKey', 'wrongOrder', 'revision', 'contradiction']) {
          await proxy.mode(mode)
          const { status, html, headers } = await page(sa.cookie)
          assert.equal(status, 200, mode)
          assert.ok(privateNoStore(headers), mode + ': private, no-store')
          assert.ok(has(html, 'Setup is temporarily unavailable.') && has(html, 'Try again'), mode + ': retry')
          assert.ok(!checklist(html) && !has(html, 'C2-I Hearth') && adminLinks(html).length === 0, mode + ': no stale details')
          assert.ok(!has(html, 'Leaked'), mode)
          assert.ok(signOut(html), mode + ': Sign out stays available')
          assert.ok(editLink(html) && has(html, 'Edit shop name'), mode + ': the name editor stays reachable after a good activation read')
          for (const detail of [a.email, storeName, 'Signed in as', 'Assigned store', 'Draft products']) assert.ok(!has(html, detail), `${mode}: no ${detail}`)
        }
        await proxy.mode('activation503')
        const down = await calls(() => page(sa.cookie))
        assert.ok(has(down.result.html, 'Setup is temporarily unavailable.') && has(down.result.html, 'Try again'), 'activation failure: retry')
        assert.ok(signOut(down.result.html), 'activation failure: Sign out stays available')
        assert.ok(!editLink(down.result.html), 'activation failure: no name editor without a good activation read')
        for (const detail of [a.email, storeName, 'C2-I Hearth', 'Signed in as', 'Assigned store']) assert.ok(!has(down.result.html, detail), `activation failure: no ${detail}`)
        assert.equal(down.calls, 0, 'activation failure: no setup read')
        await proxy.mode('status401')
        const expired = (await page(sa.cookie)).html
        assert.ok(has(expired, 'Your session expired.') && !has(expired, 'C2-I Hearth') && !checklist(expired), '401 maps to expiry')
        for (const [mode, heading] of [['unavailable', 'Shop access is unavailable.'], ['waiting', 'Your account is ready.']]) {
          await proxy.mode(mode)
          const html = (await page(sa.cookie)).html
          assert.ok(has(html, heading), mode + ': the restrictive state wins')
          assert.ok(!has(html, 'C2-I Hearth') && !checklist(html) && adminLinks(html).length === 0, mode + ': name, counts and Admin links suppressed')
        }
        await proxy.mode('pass')
        assert.ok(has((await page(sa.cookie)).html, 'Next step: Products'), 'recovers on the next read')
      })

      await t.test('during any setup outage the name stays editable from live activation, with no setup read', async () => {
        for (const mode of ['status503', 'status404', 'malformed', 'revision', 'unavailable']) {
          await proxy.mode(mode)
          const edit = await calls(() => page(sa.cookie, '/onboarding?edit=1'))
          assert.ok(nameInput(edit.result.html) && has(edit.result.html, 'value="C2-I Hearth"'), mode + ': the edit form with the saved name')
          assert.ok(!checklist(edit.result.html) && !has(edit.result.html, 'Setup is temporarily unavailable.'), mode)
          assert.ok(privateNoStore(edit.result.headers), mode + ': private, no-store')
          assert.equal(edit.calls, 0, mode + ': no setup read')
        }
        await proxy.mode('pass')
      })

      await t.test('a real backend 503 after a good read shows no stale checklist', async () => {
        assert.ok(has((await page(sa.cookie)).html, 'Shop checks'))
        // An incomplete kit relation on the disposable database makes the native read answer 503.
        const item = await seedKit(query, operatorToken, 'http')
        assert.ok(has((await page(sa.cookie)).html, 'Shop checks'), 'the complete kit reads normally')
        await breakKit(query, item)
        try {
          await proxy.reset()
          const { html } = await page(sa.cookie)
          assert.deepEqual((await proxy.state()).seen.map(entry => entry.status), [503], 'the backend itself answered 503')
          assert.ok(has(html, 'Setup is temporarily unavailable.') && !checklist(html) && !has(html, 'C2-I Hearth'))
          const edit = await calls(() => page(sa.cookie, '/onboarding?edit=1'))
          assert.ok(nameInput(edit.result.html) && edit.calls === 0, 'the real outage leaves the name editable without a setup read')
        } finally { await query('update inventory_item set deleted_at=null where id=$1', [item]) }
        assert.ok(has((await page(sa.cookie)).html, 'Shop checks'))
      })

      await t.test('expiry and wrong actors never load setup or show shop details', async () => {
        const customer = await call(backend, '/auth/customer/emailpass/register', { body:{ email:`c2i-c-${randomBytes(4).toString('hex')}@example.test`, password:randomBytes(20).toString('hex') } })
        const cases = [
          ['malformed cookie', 'merqloom_applicant=not-a-session'],
          ['missing key', 'merqloom_applicant=' + randomBytes(32).toString('hex')],
          ['operator token', (await session(client, operatorToken)).cookie],
          ['customer token', (await session(client, customer.json.token)).cookie],
          ['garbage token', (await session(client, 'not-a-token')).cookie],
        ]
        for (const [name, cookie] of cases) {
          const out = await calls(() => page(cookie))
          assert.ok(has(out.result.html, 'Your session expired.'), name)
          assert.ok(!has(out.result.html, 'C2-I Hearth') && !checklist(out.result.html), name + ': no shop details')
          assert.equal(out.calls, 0, name + ': no setup read')
        }
        const short = await session(client, a.token)
        assert.ok(has((await page(short.cookie)).html, 'Shop checks'))
        await client.del('merqloom:applicant:session:' + short.id)
        const gone = await calls(() => page(short.cookie))
        assert.ok(has(gone.result.html, 'Your session expired.') && !checklist(gone.result.html) && gone.calls === 0, 'expired session')
      })

      await t.test('rendering the checklist writes nothing', async () => {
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
        await proxy.reset()
        for (let index = 0; index < 10; index++) {
          assert.ok(has((await page(sa.cookie)).html, 'Shop checks'))
          assert.ok(has((await page(sb.cookie)).html, 'Your account is ready.'))
        }
        assert.equal((await proxy.state()).setupCalls, 10)
        assert.equal(await writes(), counted, 'no rows inserted, updated or deleted while rendering')
        assert.deepStrictEqual(await fingerprint(), before)
      })

      writeFileSync(statePath, JSON.stringify({ a, b, owner, cookies:{ a:sa.cookie, b:sb.cookie } }), { mode:0o600 })
    }

    if (stage === 'off') {
      assert.ok(saved, 'the off stage follows the on stage')
      await t.test('default off: the existing onboarding, and the storefront never calls setup', async () => {
        await proxy.mode('status503')
        await proxy.reset()
        const named = await page(saved.cookies.a)
        assert.ok(has(named.html, 'C2-I Hearth') && has(named.html, 'Your operator'), 'the existing workspace with the operator explanation')
        assert.ok(!has(named.html, 'Manage products') && adminLinks(named.html).length === 0, 'no Admin link with setup off')
        assert.ok(!checklist(named.html) && !has(named.html, 'Setup is temporarily unavailable.'))
        const edit = await page(saved.cookies.a, '/onboarding?edit=1')
        assert.ok(nameInput(edit.html) && !checklist(edit.html), 'the existing edit form')
        const waiting = await page(saved.cookies.b)
        assert.ok(has(waiting.html, 'Your account is ready.'))
        assert.equal((await proxy.state()).setupCalls, 0, 'no setup read with the storefront flag unset')
        await proxy.mode('pass')
      })
    }

    if (stage === 'revoke') {
      assert.ok(saved, 'the revoke stage follows the on stage')
      await proxy.mode('pass')
      await t.test('native revocation: unavailable, without stale name, counts or Admin links', async () => {
        assert.ok(has((await page(saved.cookies.a)).html, 'Shop checks'), 'checklist before revocation')
        assert.ok(await operate('revoke', saved.a.id, saved.owner), 'native operator revokes')
        const out = await calls(() => page(saved.cookies.a))
        assert.ok(has(out.result.html, 'Shop access is unavailable.'))
        assert.ok(!has(out.result.html, 'C2-I Hearth') && !checklist(out.result.html) && adminLinks(out.result.html).length === 0)
        assert.equal(out.calls, 0, 'activation reports the revocation before any setup read')
        const edit = await calls(() => page(saved.cookies.a, '/onboarding?edit=1'))
        assert.ok(has(edit.result.html, 'Shop access is unavailable.'), 'editing honors revocation')
        assert.ok(!nameInput(edit.result.html) && !has(edit.result.html, 'C2-I Hearth') && edit.calls === 0, 'no edit form or setup read after revocation')
        assert.ok(await operate('revoke', saved.a.id, saved.owner), 'a repeat stays revoked')
        assert.ok(has((await page(saved.cookies.a)).html, 'Shop access is unavailable.'))
      })
    }
  })
} else {
  test('integrated stages', { skip:'Run only by scripts/c2-integration-runner.mjs in its disposable worker' }, () => {})
}
