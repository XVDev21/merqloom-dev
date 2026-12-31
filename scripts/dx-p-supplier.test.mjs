// DX-P · supplier applications. Pure: field rules, the backend route, the operator command, the form handler and the form
// page run with stubbed neighbours. Needs installed dependencies (run in the disposable dependency image).
import test from 'node:test'
import assert from 'node:assert/strict'
import * as crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'

const storefrontRoot = new URL('../apps/storefront/', import.meta.url)
const storefront = createRequire(new URL('package.json', storefrontRoot))
const ts = storefront('typescript')
const React = storefront('react')
const { renderToStaticMarkup } = storefront('react-dom/server')

function load(file, modules) {
  assert.ok(existsSync(file), file.pathname + ' does not exist')
  const compiled = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions:{ module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true },
  })
  const exports = {}
  new Function('exports', 'require', 'module', compiled.outputText)(exports, name => {
    if (name.endsWith('/action-icon')) return { __esModule:true, default:() => null } // DX-LIGHT: icons are dx-light-icons' subject
    if (Object.hasOwn(modules, name)) return modules[name]
    // Guest entry: entry-guard reaches the real buyer-session (node:crypto). A guest has no active session.
    if (/(^|\/)entry-guard$/.test(name)) return { __esModule:true, publicEntryElsewhere:async () => null, merchantEntryElsewhere:async () => null }
    if (name === 'react/jsx-runtime') return storefront('react/jsx-runtime')
    if (name === 'server-only') return {}
    if (name.endsWith('.css')) return { __esModule:true, default:new Proxy({}, { get:(_, key) => String(key) }) }
    assert.fail('unexpected import ' + name + ' in ' + file.pathname)
  }, { exports })
  return exports
}
const backend = path => new URL('../apps/backend/src/' + path, import.meta.url)
const app = path => new URL('src/app/' + path, storefrontRoot)
const rules = () => load(backend('modules/supplier-application/application.ts'), { 'node:crypto':crypto,
  '@medusajs/framework/utils':{ ContainerRegistrationKeys:{ PG_CONNECTION:'pg' } } })
const gate = () => load(app('start/supplier/apply/enabled.ts'), {})
const flag = 'MERQLOOM_SUPPLIER_APPLICATION_PROOF'

const environment = async (values, run) => {
  const saved = Object.fromEntries(Object.keys(values).map(name => [name, process.env[name]]))
  for (const [name, value] of Object.entries(values)) value == null ? delete process.env[name] : process.env[name] = value
  try { return await run() } finally {
    for (const [name, value] of Object.entries(saved)) value === undefined ? delete process.env[name] : process.env[name] = value
  }
}

const key = '5c1d9e2f-7a3b-4c8d-9e0f-1a2b3c4d5e6f'
const valid = changes => ({ requestKey:key, businessName:'Synthetic Supply Co', contactName:'Test Person', contactEmail:'supply@example.test',
  country:'Philippines', categories:'Desk accessories', fulfilment:'We hold stock and ship in two days.', message:'', consent:true, ...changes })

// ---------------------------------------------------------------- field rules

test('a complete application is accepted, normalised and reduced to its fields', () => {
  const parsed = rules().parseSubmission(valid({ businessName:'  Synthetic Supply Co  ', contactName:'Jose\u0301',
    fulfilment:'We hold stock.\r\nWe ship in two days.' }))
  assert.equal(parsed.ok, true)
  assert.deepEqual(parsed.value, { requestKey:key, businessName:'Synthetic Supply Co', contactName:'Jos\u00e9', contactEmail:'supply@example.test',
    country:'Philippines', categories:'Desk accessories', fulfilment:'We hold stock.\nWe ship in two days.', message:'' })
})

test('the body must carry exactly the form keys', () => {
  const { parseSubmission } = rules()
  const { message, ...missing } = valid()
  for (const body of [undefined, null, 'x', [], missing, valid({ extra:'1' })]) {
    assert.deepEqual(parseSubmission(body), { ok:false, fields:['form'] }, JSON.stringify(body))
  }
})

test('each field keeps its bounds in code points and takes no coercion', () => {
  const { parseSubmission } = rules()
  const bounds = { businessName:[2, 80], contactName:[2, 80], country:[2, 56], categories:[2, 200], fulfilment:[10, 280], message:[0, 1000] }
  for (const [field, [min, max]] of Object.entries(bounds)) {
    const failed = value => assert.deepEqual(parseSubmission(valid({ [field]:value })), { ok:false, fields:[field] }, field)
    const passed = value => assert.equal(parseSubmission(valid({ [field]:value })).ok, true, field)
    if (min) failed('x'.repeat(min - 1))
    passed('x'.repeat(min))
    passed('\u{1F4E6}'.repeat(max))
    failed('x'.repeat(max + 1))
    failed(42)
    failed(null)
  }
})

test('control and invisible characters are refused, line feeds only in the two long fields', () => {
  const { parseSubmission } = rules()
  for (const field of ['businessName', 'contactName', 'country', 'categories']) {
    assert.deepEqual(parseSubmission(valid({ [field]:'two\nlines here' })), { ok:false, fields:[field] }, field)
  }
  for (const field of ['fulfilment', 'message']) assert.equal(parseSubmission(valid({ [field]:'two\nlines here' })).ok, true, field)
  for (const bad of ['bell\u0007 rings here', 'hidden\u200Bspace here', 'right\u202Eto left', 'lone \uD800 surrogate']) {
    for (const field of ['businessName', 'message']) {
      assert.deepEqual(parseSubmission(valid({ [field]:bad })), { ok:false, fields:[field] }, field + ' ' + JSON.stringify(bad))
    }
  }
})

test('the contact email has one plain address shape', () => {
  const { parseSubmission } = rules()
  for (const good of ['a@b.co', ' supply+desk@example.test ']) assert.equal(parseSubmission(valid({ contactEmail:good })).ok, true, good)
  for (const bad of ['', 'supply', 'supply@', '@example.test', 'supply@example', 'a b@example.test', 'a@b@example.test',
    'a@example.test\nBcc: x@example.test', 'x'.repeat(243) + '@example.test', 7]) {
    assert.deepEqual(parseSubmission(valid({ contactEmail:bad })), { ok:false, fields:['contactEmail'] }, JSON.stringify(bad))
  }
})

test('consent is literally true and the request key is a version 4 UUID', () => {
  const { parseSubmission } = rules()
  for (const consent of [false, 'true', 'yes', 1, null]) assert.deepEqual(parseSubmission(valid({ consent })), { ok:false, fields:['consent'] })
  for (const requestKey of ['', 'abc', key.toUpperCase(), key.replace('-4', '-1'), 5]) {
    assert.deepEqual(parseSubmission(valid({ requestKey })), { ok:false, fields:['requestKey'] })
  }
})

test('the digest covers every stored field and not the request key', () => {
  const { digest, parseSubmission } = rules()
  const of = changes => digest(parseSubmission(valid(changes)).value)
  assert.match(of(), /^[0-9a-f]{64}$/)
  assert.equal(of({ requestKey:crypto.randomUUID() }), of())
  for (const change of [{ businessName:'Other Co' }, { contactName:'Other Person' }, { contactEmail:'other@example.test' }, { country:'Japan' },
    { categories:'Lamps' }, { fulfilment:'A courier ships for us.' }, { message:'Hello' }]) {
    assert.notEqual(of(change), of(), Object.keys(change)[0])
  }
})

test('a resend returns its first result, a changed resend is refused, and new ones stop at 50 in a day', () => {
  const { decide } = rules()
  assert.equal(decide({ priorDigest:undefined, digest:'a', recent:0 }), 'insert')
  assert.equal(decide({ priorDigest:undefined, digest:'a', recent:49 }), 'insert')
  assert.equal(decide({ priorDigest:undefined, digest:'a', recent:50 }), 'full')
  assert.equal(decide({ priorDigest:'a', digest:'a', recent:50 }), 'repeat')
  assert.equal(decide({ priorDigest:'b', digest:'a', recent:0 }), 'reused')
})

test('the same application under a new key is not stored again, and looks like any new one', () => {
  const { decide } = rules()
  const same = recent => decide({ priorDigest:undefined, digest:'a', recent, duplicate:true })
  assert.equal(same(0), 'repeat')
  assert.equal(same(49), 'repeat')
  // Once the day is full a stranger's copy is refused like anything new, so the answer never says it was already sent.
  assert.equal(same(50), 'full')
  assert.equal(decide({ priorDigest:'b', digest:'a', recent:0, duplicate:true }), 'reused')
})

test('an operator moves an application forward only', () => {
  const { nextStatus } = rules()
  const table = {
    received:{ contacted:'contacted', accept:null, decline:'declined' },
    contacted:{ contacted:null, accept:'accepted', decline:'declined' },
    accepted:{ contacted:null, accept:null, decline:null },
    declined:{ contacted:null, accept:null, decline:null },
  }
  for (const [status, actions] of Object.entries(table)) {
    for (const [action, next] of Object.entries(actions)) assert.equal(nextStatus(status, action), next, status + ' ' + action)
  }
})

// ---------------------------------------------------------------- the backend route

function route(outcome = 'received') {
  const submitted = []
  const { POST } = load(backend('api/store/supplier-application/route.ts'), {
    '../../../modules/supplier-application/application':{ ...rules(),
      submitApplication:async (_scope, submission) => { submitted.push(submission); return outcome } },
  })
  const run = async body => {
    const res = { statusCode:200, body:undefined, status(code) { this.statusCode = code; return this }, json(value) { this.body = value; return this } }
    await POST({ body, scope:{} }, res)
    return res
  }
  return { run, submitted }
}

test('the route stores a valid application and answers without echoing anything', async () => {
  const { run, submitted } = route()
  const res = await run(valid({ businessName:' Synthetic Supply Co ' }))
  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.body, { status:'received' })
  assert.equal(submitted.length, 1)
  assert.equal(submitted[0].businessName, 'Synthetic Supply Co')
  assert.ok(!('consent' in submitted[0]))
})

test('the route names invalid fields and stores nothing', async () => {
  const { run, submitted } = route()
  const res = await run(valid({ contactEmail:'no', consent:false }))
  assert.equal(res.statusCode, 400)
  assert.deepEqual(res.body, { code:'INVALID', fields:['contactEmail', 'consent'] })
  assert.equal(submitted.length, 0)
})

test('the route answers a reused key and a full day with fixed codes', async () => {
  for (const [outcome, status, code] of [['reused', 409, 'REQUEST_REUSED'], ['full', 429, 'TOO_MANY']]) {
    const res = await route(outcome).run(valid())
    assert.equal(res.statusCode, status)
    assert.deepEqual(res.body, { code })
  }
})

// ---------------------------------------------------------------- the operator command

const applicationId = 'sap_0123456789ABCDEFGHIJ'
function command(results = {}, enabled = true) {
  const calls = []
  const stub = name => async (_container, ...args) => { calls.push([name, ...args]); return name in results ? results[name] : [] }
  const run = load(backend('scripts/supplier-application.ts'), {
    '@medusajs/framework/utils':{ MedusaError:class extends Error {
      static Types = { NOT_ALLOWED:'not_allowed', INVALID_DATA:'invalid_data', NOT_FOUND:'not_found', CONFLICT:'conflict' }
      constructor(type, message) { super(message); this.type = type }
    } },
    '../modules/supplier-application/application':{ ...rules(), operatorList:stub('operatorList'), operatorShow:stub('operatorShow'),
      operatorTransition:stub('operatorTransition'), supplierApplicationEnabled:async () => enabled },
  }).default
  const invoke = async (action, id, revision) => {
    const written = [], original = process.stdout.write
    process.stdout.write = chunk => { written.push(String(chunk)); return true }
    try {
      await environment({ MERQLOOM_SUPPLIER_ACTION:action, MERQLOOM_SUPPLIER_ID:id, MERQLOOM_SUPPLIER_REVISION:revision }, () => run({ container:{} }))
    } finally { process.stdout.write = original }
    return written.join('')
  }
  return { invoke, calls }
}

test('the operator command lists and shows applications as JSON', async () => {
  const { invoke, calls } = command({ operatorList:[{ id:applicationId }], operatorShow:{ id:applicationId, status:'received' } })
  assert.deepEqual(JSON.parse(await invoke('list')), [{ id:applicationId }])
  assert.deepEqual(JSON.parse(await invoke('show', applicationId)), { id:applicationId, status:'received' })
  assert.deepEqual(calls, [['operatorList'], ['operatorShow', applicationId]])
})

test('the operator command moves an application with its exact revision', async () => {
  for (const action of ['contacted', 'accept', 'decline']) {
    const { invoke, calls } = command({ operatorTransition:'applied' })
    assert.deepEqual(JSON.parse(await invoke(action, applicationId, '3')), { id:applicationId, result:'applied' })
    assert.deepEqual(calls, [['operatorTransition', applicationId, 3, action]])
  }
})

test('the operator command refuses unclear input before touching anything', async () => {
  for (const [action, id, revision] of [[undefined], ['delete', applicationId, '1'], ['show'], ['show', 'sap_x'],
    ['accept', applicationId], ['accept', applicationId, '0'], ['accept', applicationId, '1.5'], ['accept', undefined, '1']]) {
    const { invoke, calls } = command()
    await assert.rejects(invoke(action, id, revision), { type:'invalid_data' }, String([action, id, revision]))
    assert.deepEqual(calls, [])
  }
})

test('the operator command reports a missing, stale or disallowed change', async () => {
  for (const [result, type] of [['not-found', 'not_found'], ['stale', 'conflict'], ['invalid', 'not_allowed']]) {
    await assert.rejects(command({ operatorTransition:result }).invoke('accept', applicationId, '1'), { type })
  }
  await assert.rejects(command({ operatorShow:null }).invoke('show', applicationId), { type:'not_found' })
})

// ---------------------------------------------------------------- the storefront form handler

const site = 'https://shop.example.test'
const formFields = changes => ({ requestKey:key, businessName:'Synthetic Supply Co', contactName:'Test Person', contactEmail:'supply@example.test',
  country:'Philippines', categories:'Desk accessories', fulfilment:'We hold stock and ship in two days.', message:'', consent:'yes', ...changes })

// A stand-in for the storefront Redis: GETDEL takes a value once, and a key past its expiry reads as absent.
function fakeRedis({ fail = false } = {}) {
  const store = new Map(), clock = { now:0 }
  const live = key => { const entry = store.get(key); return entry && entry.until > clock.now ? entry : null }
  return { store, clock, client:{
    async set(key, value, mode, seconds, nx) {
      if (fail) throw new Error('redis down')
      assert.equal(mode, 'EX'); assert.equal(nx, 'NX')
      if (live(key)) return null
      store.set(key, { value, until:clock.now + seconds }); return 'OK'
    },
    async getdel(key) { if (fail) throw new Error('redis down'); const entry = live(key); store.delete(key); return entry ? entry.value : null },
  } }
}
function receiptModule(redis, jar = new Map()) {
  return load(app('start/supplier/apply/receipt.ts'), {
    'next/headers':{ cookies:async () => ({ get:name => jar.has(name) ? { name, value:jar.get(name) } : undefined }) },
    '../../../store/session':{ sessionRedis:() => redis.client, newToken:() => crypto.randomBytes(32).toString('hex') },
  })
}

async function send(fields, { answer = 200, reply, origin = site, body, on = 'yes', json = false, redis = fakeRedis(), loopback } = {}) {
  const { NextRequest, NextResponse } = storefront('next/server')
  const next = { NextRequest, NextResponse }
  const { POST } = load(app('start/supplier/apply/action/route.ts'), {
    'next/server':next,
    '../../../../store/body-limit':load(app('store/body-limit.ts'), {}),
    '../../../../store/form-security':load(app('store/form-security.ts'), { 'next/server':next }),
    '../enabled':gate(),
    '../receipt':receiptModule(redis),
  })
  const calls = [], original = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    calls.push({ url:String(url), init })
    if (answer === 'down') throw new Error('unreachable')
    const text = reply ?? (answer === 200 ? '{"status":"received"}' : '{}')
    return new Response(text, { status:answer, headers:{ 'content-type':'application/json' } })
  }
  try {
    const headers = { origin, host:new URL(site).host, 'content-type':'application/x-www-form-urlencoded' }
    if (json) headers.accept = 'application/json'
    const request = new NextRequest(site + '/start/supplier/apply/action', { method:'POST', body:body ?? new URLSearchParams(fields).toString(), headers })
    const response = await environment({ MEDUSA_BACKEND_URL:'http://backend.test:9000', MEDUSA_PUBLISHABLE_KEY:'pk_synthetic', [flag]:on,
      MERQLOOM_LOOPBACK_HTTP:loopback }, () => POST(request))
    return { response, calls, redis }
  } finally { globalThis.fetch = original }
}
const location = response => { const url = new URL(response.headers.get('location')); return url.pathname + url.search }
const receiptOf = response => {
  const cookie = response.cookies.get('merqloom_supplier_receipt')
  return cookie ? cookie.value : null
}

test('a same-origin form is forwarded with only its fields and lands on the confirmation with a receipt', async () => {
  const { response, calls, redis } = await send(formFields({ extra:'ignored' }))
  assert.equal(response.status, 303)
  assert.equal(location(response), '/start/supplier/apply?sent=1')
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'http://backend.test:9000/store/supplier-application')
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].init.headers['x-publishable-api-key'], 'pk_synthetic')
  assert.deepEqual(JSON.parse(calls[0].init.body), { ...formFields(), consent:true })
  const token = receiptOf(response)
  assert.match(token, /^[a-f0-9]{64}$/)
  assert.deepEqual([...redis.store.keys()], ['merqloom:supplier:receipt:' + token])
  assert.equal(redis.store.get('merqloom:supplier:receipt:' + token).until, 600)
})

test('the receipt cookie is private to this browser and this page, and carries nothing submitted', async () => {
  for (const [loopback, secure] of [[undefined, true], ['true', false]]) {
    const { response } = await send(formFields(), { loopback })
    const header = response.headers.get('set-cookie')
    assert.match(header, /^merqloom_supplier_receipt=[a-f0-9]{64}; /)
    assert.match(header, /Path=\/start\/supplier\/apply(;|$)/)
    assert.match(header, /Max-Age=600/)
    assert.match(header, /HttpOnly/)
    assert.match(header, /SameSite=strict/i)
    assert.equal(/Secure/.test(header), secure, 'loopback ' + loopback)
    for (const value of Object.values(formFields())) if (value.length > 3) assert.ok(!header.includes(encodeURIComponent(value)) && !header.includes(value))
    assert.ok(!location(response).includes('@'))
  }
})

test('an unticked consent box is forwarded as refused, never assumed', async () => {
  const { consent, ...fields } = formFields()
  const { calls } = await send(fields, { answer:400 })
  assert.equal(JSON.parse(calls[0].init.body).consent, false)
})

test('a cross-origin or oversized post is refused before the backend', async () => {
  for (const json of [false, true]) for (const [options, status] of [[{ origin:'https://elsewhere.example.test' }, 403], [{ body:'pad=' + 'x'.repeat(16 * 1024) }, 413]]) {
    const { response, calls } = await send(formFields(), { ...options, json })
    assert.equal(response.status, status)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.equal(calls.length, 0)
    assert.equal(receiptOf(response), null)
  }
})

test('each backend answer becomes one fixed message, never a false confirmation', async () => {
  for (const [answer, error] of [[400, 'fields'], [409, 'resent'], [413, 'fields'], [429, 'full'], [404, 'service'], [500, 'service'], ['down', 'service']]) {
    const { response, redis } = await send(formFields(), { answer })
    assert.equal(response.status, 303)
    assert.equal(location(response), '/start/supplier/apply?error=' + error, String(answer))
    assert.equal(receiptOf(response), null, String(answer))
    assert.equal(redis.store.size, 0)
  }
})

test('a success answer that is not exactly received is not believed', async () => {
  for (const reply of ['', 'not json', '{}', '{"status":"RECEIVED"}', '{"status":"received","extra":1}', '[]', 'null', '{"status":["received"]}']) {
    const { response, redis } = await send(formFields(), { reply })
    assert.equal(location(response), '/start/supplier/apply?error=service', reply)
    assert.equal(receiptOf(response), null, reply)
    assert.equal(redis.store.size, 0, reply)
  }
})

test('a receipt that cannot be stored becomes "cannot confirm", never a confirmation', async () => {
  const { response, calls } = await send(formFields(), { redis:fakeRedis({ fail:true }) })
  assert.equal(calls.length, 1)
  assert.equal(location(response), '/start/supplier/apply?error=service')
  assert.equal(receiptOf(response), null)
})

test('the script path answers JSON with the same outcomes and no echo', async () => {
  const ok = await send(formFields(), { json:true })
  assert.equal(ok.response.status, 200)
  assert.equal(ok.response.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(await ok.response.json(), { ok:true, next:'/start/supplier/apply?sent=1' })
  assert.match(receiptOf(ok.response), /^[a-f0-9]{64}$/)

  const cases = [
    [400, '{"code":"INVALID","fields":["contactEmail","consent","requestKey","form","bogus"]}', 400,
      { ok:false, code:'fields', retryable:true, fieldErrors:{ contactEmail:'invalid', consent:'invalid' } }],
    [400, '{"code":"INVALID","fields":["businessName"]}', 400, { ok:false, code:'fields', retryable:true, fieldErrors:{ businessName:'invalid' } }],
    [400, 'garbage', 400, { ok:false, code:'fields', retryable:true }],
    [413, '{}', 400, { ok:false, code:'fields', retryable:true }],
    [409, '{"code":"REQUEST_REUSED"}', 409, { ok:false, code:'resent', retryable:true }],
    [429, '{"code":"TOO_MANY"}', 429, { ok:false, code:'full', retryable:false }],
    [500, '{}', 502, { ok:false, code:'service', retryable:true }],
    [200, '{"status":"maybe"}', 502, { ok:false, code:'service', retryable:true }],
    ['down', '', 502, { ok:false, code:'service', retryable:true }],
  ]
  for (const [answer, reply, status, expected] of cases) {
    const { response } = await send(formFields(), { json:true, answer, reply })
    assert.equal(response.status, status, String(answer) + reply)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.deepEqual(await response.json(), expected, String(answer) + reply)
    assert.equal(receiptOf(response), null)
  }
})

test('a receipt confirms once, in the browser that holds it, and only while it is fresh', async () => {
  const redis = fakeRedis()
  const { response } = await send(formFields(), { redis })
  const token = receiptOf(response)
  const confirm = jar => receiptModule(redis, jar).confirmReceipt()
  assert.equal(await confirm(new Map()), false, 'another browser has no receipt')
  assert.equal(await confirm(new Map([['merqloom_supplier_receipt', 'f'.repeat(64)]])), false, 'a forged receipt')
  assert.equal(await confirm(new Map([['merqloom_supplier_receipt', token.toUpperCase()]])), false, 'a malformed receipt')
  assert.equal(await confirm(new Map([['merqloom_supplier_receipt', token + 'a']])), false, 'a malformed receipt')
  const jar = new Map([['merqloom_supplier_receipt', token]])
  assert.equal(await confirm(jar), true)
  assert.equal(await confirm(jar), false, 'a second read')

  const late = fakeRedis()
  const sent = receiptOf((await send(formFields(), { redis:late })).response)
  late.clock.now = 601
  assert.equal(await receiptModule(late, new Map([['merqloom_supplier_receipt', sent]])).confirmReceipt(), false, 'an expired receipt')
  assert.equal(await receiptModule(fakeRedis({ fail:true }), new Map([['merqloom_supplier_receipt', sent]])).confirmReceipt(), false, 'store down')
})

test('without the flag the handler answers 404 and issues nothing', async () => {
  for (const json of [false, true]) {
    const { response, calls, redis } = await send(formFields(), { on:'no', json })
    assert.equal(response.status, 404)
    assert.equal(calls.length, 0)
    assert.equal(redis.store.size, 0)
  }
})

// ---------------------------------------------------------------- the form page

async function page(query = {}, on = 'yes', { receipt = false } = {}) {
  const Frame = ({ children }) => React.createElement('main', null, children)
  const Link = ({ href, children, ...rest }) => React.createElement('a', { href, ...rest }, children)
  const form = load(app('start/supplier/apply/application-form.tsx'), {
    react:React, 'next/navigation':{ useRouter:() => ({ push:() => {} }) },
    '../../../components/site.module.css':{ __esModule:true, default:{} },
  })
  const asked = []
  const component = load(app('start/supplier/apply/page.tsx'), {
    'node:crypto':crypto,
    'next/navigation':{ notFound:() => { throw new Error('NOT_FOUND') } },
    './enabled':gate(),
    './application-form':form,
    './receipt':{ confirmReceipt:async () => { asked.push(true); return receipt } },
    'next/link':{ __esModule:true, default:Link },
    '../../../(merchant)/session':{ readApplicant:async () => null },
    '../../../components/site-content':{ siteAction:() => ({ destination:'/sign-in?mode=create', action:'Start your shop' }) },
    '../../../components/site-frame':{ __esModule:true, default:Frame },
    '../../../components/site.module.css':{ __esModule:true, default:{} },
    '../../../offer':{ quoteActionEnabled:() => false },
  }).default
  const markup = renderToStaticMarkup(await environment({ [flag]:on }, () => component({ searchParams:Promise.resolve(query) })))
  page.asked = asked.length
  return markup
}
const tag = (markup, name) => markup.match(new RegExp(`<(?:input|textarea)\\b[^>]*name="${name}"[^>]*>`))?.[0]

test('the form posts natively to the same origin and labels every field', async () => {
  const markup = await page()
  assert.match(markup, /<form[^>]*action="\/start\/supplier\/apply\/action"[^>]*method="post"|<form[^>]*method="post"[^>]*action="\/start\/supplier\/apply\/action"/)
  const bounds = { businessName:[2, 80], contactName:[2, 80], contactEmail:[undefined, 254], country:[2, 56], categories:[2, 200],
    fulfilment:[10, 280], message:[undefined, 1000] }
  for (const [name, [min, max]] of Object.entries(bounds)) {
    const found = tag(markup, name)
    assert.ok(found, name)
    assert.match(found, new RegExp(`maxLength="${max}"`, 'i'), name)
    if (min) assert.match(found, new RegExp(`minLength="${min}"`, 'i'), name)
    assert.equal(/ required=""/.test(found), name !== 'message', name + ' required')
    const id = found.match(/ id="([^"]+)"/)?.[1]
    assert.ok(id && markup.includes(`for="${id}"`), name + ' label')
  }
  assert.match(tag(markup, 'contactEmail'), /type="email"/)
  assert.match(tag(markup, 'consent'), /type="checkbox"[^>]*value="yes"|value="yes"[^>]*type="checkbox"/)
  assert.match(tag(markup, 'consent'), / required=""/)
  assert.match(markup, /may contact me at this address about this application/)
})

test('every render carries a new request key', async () => {
  const value = markup => tag(markup, 'requestKey').match(/value="([^"]+)"/)[1]
  const first = value(await page()), second = value(await page())
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.notEqual(first, second)
})

test('the confirmation claims only receipt and review, and only for this browser\'s receipt', async () => {
  const markup = await page({ sent:'1' }, 'yes', { receipt:true })
  assert.equal(page.asked, 1)
  assert.doesNotMatch(markup, /<form/)
  assert.match(markup, /role="status"/)
  assert.match(markup, /We’ve received your application\. An operator will review it\./)
  assert.doesNotMatch(markup, /we(’|')?(ve| have)? (sent|emailed)|check your (email|inbox)|confirmation email|approved/i)
})

test('a bare ?sent=1 without a valid receipt shows the form, never the confirmation', async () => {
  for (const query of [{ sent:'1' }, { sent:'1', error:'service' }]) {
    const markup = await page(query)
    assert.equal(page.asked, 1)
    assert.match(markup, /<form/)
    assert.doesNotMatch(markup, /We’ve received your application/)
  }
  for (const query of [{}, { sent:'0' }, { sent:['1', '1'] }, { error:'full' }]) { await page(query); assert.equal(page.asked, 0, JSON.stringify(query)) }
})

test('a refusal is announced above the form and an unknown one is ignored', async () => {
  for (const [error, words] of [['fields', /fill in the form again/], ['resent', /already sent\. Review your changes before sending again\./], ['full', /^We can’t take more applications right now\. Please try again later\.$/], ['service', /can’t confirm/]]) {
    const markup = await page({ error })
    const alert = markup.match(/<p[^>]*role="alert"[^>]*>([\s\S]*?)<\/p>/)?.[1]
    assert.match(alert ?? '', words, error)
    // The server deduplicates, so no message may promise that nothing was saved or that a new application will be made.
    assert.doesNotMatch(alert ?? '', /wasn’t saved|was not saved|Nothing was saved|new application/i, error)
    assert.match(markup, /<form/)
  }
  for (const query of [{ error:'<b>x</b>' }, { error:'toString' }, { error:['full', 'full'] }]) {
    assert.doesNotMatch(await page(query), /role="alert"/)
  }
})

// ---------------------------------------------------------------- the gate: proof setups only

const off = [null, '', 'no', 'true', 'YES'] // null unsets it; undefined would fall back to a helper's default

test('the backend gate needs the flag and the disposable database name', () => {
  const { supplierApplicationProofEnabled:enabled } = rules()
  const DATABASE_URL = 'postgres://x:y@db:5432/mq_dxp?sslmode=disable'
  assert.equal(enabled({ [flag]:'yes', DATABASE_URL }), true)
  for (const value of off) assert.equal(enabled({ [flag]:value, DATABASE_URL }), false, String(value))
  for (const url of [undefined, '', 'mq_dxp', 'mysql://db/mq_dxp', 'postgres://db/medusa', 'postgres://db/mq_dxp_copy', 'postgres://mq_dxp/medusa']) {
    assert.equal(enabled({ [flag]:'yes', DATABASE_URL:url }), false, String(url))
  }
})

test('without the flag there is no form and nothing is sent', async () => {
  for (const on of off) {
    await assert.rejects(page({}, on), /NOT_FOUND/, String(on))
    await assert.rejects(page({ sent:'1' }, on), /NOT_FOUND/)
    const { response, calls } = await send(formFields(), { on })
    assert.equal(response.status, 404, String(on))
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.equal(calls.length, 0)
  }
})

test('the operator command refuses on a database that is not enabled', async () => {
  const { invoke, calls } = command({}, false)
  await assert.rejects(invoke('list'), { type:'not_allowed' })
  assert.deepEqual(calls, [])
})

async function supplierPage(on) {
  const Frame = ({ children }) => React.createElement('main', null, children)
  const Link = ({ href, children, ...rest }) => React.createElement('a', { href, ...rest }, children)
  const component = load(app('start/supplier/page.tsx'), {
    'next/link':{ __esModule:true, default:Link },
    './apply/enabled':gate(),
    '../../(merchant)/session':{ readApplicant:async () => null },
    '../../components/illustrations/hand-over':{ __esModule:true, default:() => null },
    '../../components/site-content':{ siteAction:() => ({ destination:'/sign-in?mode=create', action:'Start your shop' }) },
    '../../components/site-frame':{ __esModule:true, default:Frame },
    '../../components/site.module.css':{ __esModule:true, default:{} },
    '../../offer':{ quoteActionEnabled:() => false },
    '../start.module.css':{ __esModule:true, default:{} },
  }).default
  return renderToStaticMarkup(await environment({ [flag]:on }, () => component()))
}

test('the supplier page offers to apply only when applications are on', async () => {
  const apply = /<a[^>]*href="\/start\/supplier\/apply"[^>]*>Apply/
  assert.match(await supplierPage('yes'), apply)
  for (const on of off) assert.doesNotMatch(await supplierPage(on), /supplier\/apply|Apply/, String(on))
})
