// MILESTONE B1-U2: the shopper's address book over POST /internal/buyer/addresses. Offline, with stubbed neighbours.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const root = new URL('../apps/storefront/', import.meta.url)
const need = createRequire(new URL('package.json', root))
const ts = need('typescript'), React = need('react'), { renderToStaticMarkup } = need('react-dom/server')
const app = path => new URL('src/app/store/' + path, root)

function load(path, modules = {}) {
  const file = app(path)
  assert.ok(existsSync(file), path + ' does not exist')
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions:{ module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true } }).outputText
  const exports = {}
  new Function('exports', 'require', 'module', code)(exports, name => {
    if (Object.hasOwn(modules, name)) return modules[name]
    if (name === 'react/jsx-runtime' || name === 'react') return need(name)
    if (name === 'server-only') return {}
    if (name.endsWith('.css')) return { __esModule:true, default:new Proxy({}, { get:(_, key) => String(key) }) }
    if (name.endsWith('/action-icon')) return { __esModule:true, default:() => null }
    assert.fail('unexpected import ' + name + ' in ' + path)
  }, { exports })
  return exports
}

const who = { sub:'synthetic|a', sid:'sid-1' }
const row = (n, changes) => ({ id:'cuaddr_' + n, line1:n + ' Sample Street', line2:'', city:'Sample City', province:'Cebu', postal:'6000', phone:'+639171234567', default:false, ...changes })
const book = [row(1, { default:true }), row(2)]

// ---- the signer's answers
function client({ response } = {}) {
  const asked = []
  const module = load('account/addresses.ts', { './ownership':{
    callBuyer:async (buyer, route, claims) => { asked.push({ buyer, route, claims }); return response } } })
  return { ...module, asked }
}
const json = (body, status = 200) => ({ ok:status === 200, status, json:async () => body })

test('the list is asked for with the signed subject alone', async () => {
  const { addressBook, asked } = client({ response:json({ addresses:book }) })
  assert.deepEqual(await addressBook(who, { purpose:'addresses' }), { addresses:book })
  assert.deepEqual(asked, [{ buyer:who, route:'addresses', claims:{ purpose:'addresses' } }])
})

test('a refusal, a failure, a bad answer and an ended sign-in are never an empty book', async () => {
  assert.equal(await client({ response:json({}, 404) }).addressBook(who, { purpose:'addresses' }), 'refused')
  for (const response of [json({}, 503), json({}), json({ addresses:[{ id:1 }] }), null]) {
    assert.equal(await client({ response }).addressBook(who, { purpose:'addresses' }), 'unavailable')
  }
})

// ---- the typed address
const profileFields = load('account/profile-fields.ts')
const { parseAddress } = load('account/address-fields.ts', { './profile-fields':profileFields })
const form = values => { const data = new FormData(); for (const [name, value] of Object.entries(values)) data.set(name, value); return data }
const typed = { line1:' 1 Sample Street ', line2:'', city:'Sample City', province:'Cebu', postal:'6000', phone:'0917 123 4567' }

test('a typed address is trimmed, its number is written as +63, and the number is optional', () => {
  assert.deepEqual(parseAddress(form(typed)), { address:{ line1:'1 Sample Street', line2:'', city:'Sample City', province:'Cebu', postal:'6000', phone:'+639171234567' } })
  assert.equal(parseAddress(form({ ...typed, phone:'' })).address.phone, '')
})

test('refused fields are named, and an empty form names every required one', () => {
  assert.deepEqual(parseAddress(form({ ...typed, postal:'6', phone:'12' })), { fields:['postal', 'phone'] })
  assert.deepEqual(parseAddress(form({})), { fields:['line1', 'city', 'province', 'postal'] })
})

// ---- the page
class Redirect extends Error { constructor(to) { super(to); this.to = to } }
class NotFound extends Error {}
async function page({ answer = { addresses:book }, query = {}, signedIn = true, linked = true, enabled = true } = {}) {
  const { default:Page } = load('account/addresses/page.tsx', {
    'next/link':{ __esModule:true, default:({ prefetch:_, ...rest }) => React.createElement('a', rest) },
    'next/navigation':{ redirect:to => { throw new Redirect(to) }, notFound:() => { throw new NotFound() } },
    '../addresses':{ addressBook:async () => answer },
    '../linked-shopper':{ linkedShopper:async () => !signedIn ? 'signed-out' : linked ? who : 'unlinked' },
    '../ownership':{ ownershipEnabled:() => enabled },
    '../orders/shopper':{ shopperSignIn:path => 'login:' + path },
    '../../pending-button':{ __esModule:true, default:({ children }) => React.createElement('button', null, children) },
  })
  try { return { html:renderToStaticMarkup(await Page({ searchParams:Promise.resolve(query) })) } }
  catch (error) {
    if (error instanceof Redirect) return { redirect:error.to }
    if (error instanceof NotFound) return { notFound:true }
    throw error
  }
}

test('hidden when the feature answers 404 or ownership is off; guests sign in and come back', async () => {
  assert.equal((await page({ answer:'refused' })).notFound, true)
  assert.equal((await page({ enabled:false })).notFound, true)
  assert.equal((await page({ signedIn:false })).redirect, 'login:/store/account/addresses')
  assert.equal((await page({ linked:false })).redirect, '/store/account')
})

test('the list marks the default, which has no delete, and posts make default as a form', async () => {
  const { html } = await page()
  assert.match(html, /<h1>Saved addresses<\/h1>/)
  assert.match(html, /1 Sample Street/); assert.match(html, /Default address/)
  assert.doesNotMatch(html, /delete=cuaddr_1/); assert.match(html, /href="\/store\/account\/addresses\?delete=cuaddr_2"/)
  assert.match(html, /<form[^>]*action="\/store\/account\/addresses\/action"[^>]*method="post"/)
  assert.match(html, /name="action" value="default"/)
  assert.match(html, /To delete this address, make another one the default first\./)
})

test('empty, full and failed each say so', async () => {
  assert.match((await page({ answer:{ addresses:[] } })).html, /No saved address yet\./)
  const full = (await page({ answer:{ addresses:Array.from({ length:10 }, (_, i) => row(i, { default:i === 0 })) } })).html
  assert.match(full, /You have 10 saved addresses, the most allowed\./); assert.doesNotMatch(full, /\?add=1/)
  const failed = (await page({ answer:'unavailable' })).html
  assert.match(failed, /We couldn.{1,8}t load your addresses\. Nothing was changed\./)
  assert.match(failed, /href="\/store\/account\/addresses"[^>]*>Try again/)
  assert.doesNotMatch(failed, /No saved address/)
})

test('delete asks once, naming the address, and never for the default', async () => {
  const ask = (await page({ query:{ delete:'cuaddr_2' } })).html
  assert.match(ask, /Delete this address\?/); assert.match(ask, /2 Sample Street/)
  assert.match(ask, /name="action" value="delete"/); assert.match(ask, /name="id" value="cuaddr_2"/); assert.match(ask, /Keep address/)
  for (const id of ['cuaddr_1', 'nope']) assert.doesNotMatch((await page({ query:{ delete:id } })).html, /Delete this address\?/)
})

test('add and edit use one labelled form, and refused fields are linked and focused', async () => {
  const add = (await page({ query:{ add:'1' } })).html
  for (const name of ['line1', 'line2', 'city', 'province', 'postal', 'phone']) assert.match(add, new RegExp('<label for="address-' + name + '"'))
  assert.match(add, /name="action" value="add"/); assert.match(add, /name="makeDefault"/)
  const edit = (await page({ query:{ edit:'cuaddr_2', result:'invalid', fields:'postal,phone' } })).html
  assert.match(edit, /value="2 Sample Street"/); assert.match(edit, /Check the marked fields/)
  assert.match(edit, /aria-describedby="address-postal-error"/); assert.match(edit, /id="address-postal-error"/)
  assert.equal((edit.match(/autofocus/gi) ?? []).length, 1)
})

test('each outcome is stated once and only known words are read', async () => {
  assert.match((await page({ query:{ result:'saved' } })).html, /role="status"[^>]*>Your addresses are updated\./)
  assert.match((await page({ query:{ result:'unavailable' } })).html, /role="alert"[^>]*>We couldn.{1,8}t confirm that change\./)
  assert.match((await page({ query:{ result:'refused' } })).html, /role="alert"[^>]*>That change wasn.{1,8}t accepted\./)
  assert.doesNotMatch((await page({ query:{ result:'<x>' } })).html, /<x>|role="alert"/)
})

// ---- the form handler
async function post(values, { origin = 'http://shop.test', linked = true, answer = { addresses:book } } = {}) {
  const asked = []
  const security = { sameOrigin:request => request.headers.get('origin') === 'http://shop.test',
    redirectForm:(_request, path) => ({ status:303, to:path }), privateResponse:status => ({ status }) }
  const module = load('account/addresses/action/route.ts', {
    'next/server':{}, '../../../form-security':security, '../../auth0':{ appOrigin:() => new URL('http://shop.test') },
    '../../../body-limit':{ readCappedForm:async () => form(values) },
    '../../linked-shopper':{ linkedShopper:async () => linked ? who : 'unlinked' },
    '../../address-fields':{ parseAddress },
    '../../addresses':{ addressBook:async (buyer, query) => { asked.push(query); return answer } },
  })
  const response = await module.POST({ headers:new Headers({ origin }) })
  return { response, asked }
}

test('another origin is refused and an unlinked sign-in changes nothing', async () => {
  const foreign = await post({ action:'delete', id:'cuaddr_2' }, { origin:'http://evil.test' })
  assert.equal(foreign.response.status, 403); assert.equal(foreign.asked.length, 0)
  const unlinked = await post({ action:'delete', id:'cuaddr_2' }, { linked:false })
  assert.equal(unlinked.response.to, '/store/account'); assert.equal(unlinked.asked.length, 0)
})

test('each action sends exactly the contract claims and comes back with its outcome', async () => {
  const address = parseAddress(form(typed)).address
  const cases = [
    [{ action:'add', ...typed, makeDefault:'yes' }, { purpose:'address-add', makeDefault:true, address }],
    [{ action:'edit', id:'cuaddr_2', ...typed }, { purpose:'address-edit', id:'cuaddr_2', address }],
    [{ action:'delete', id:'cuaddr_2' }, { purpose:'address-delete', id:'cuaddr_2' }],
    [{ action:'default', id:'cuaddr_2' }, { purpose:'address-default', id:'cuaddr_2' }],
  ]
  for (const [values, query] of cases) {
    const { response, asked } = await post(values)
    assert.deepEqual(asked, [query]); assert.equal(response.to, '/store/account/addresses?result=saved')
  }
  assert.equal((await post({ action:'delete', id:'cuaddr_2' }, { answer:'refused' })).response.to, '/store/account/addresses?result=refused')
  assert.equal((await post({ action:'delete', id:'cuaddr_2' }, { answer:'unavailable' })).response.to, '/store/account/addresses?result=unavailable')
})

test('refused input comes back to its form with field names only; unknown actions send nothing', async () => {
  const { response, asked } = await post({ action:'edit', id:'cuaddr_2', ...typed, postal:'x' })
  assert.equal(asked.length, 0)
  assert.equal(response.to, '/store/account/addresses?edit=cuaddr_2&result=invalid&fields=postal')
  assert.equal((await post({ action:'add', ...typed, postal:'x' })).response.to, '/store/account/addresses?add=1&result=invalid&fields=postal')
  for (const values of [{ action:'drop' }, { action:'delete', id:'../x' }]) {
    const bad = await post(values)
    assert.equal(bad.asked.length, 0); assert.equal(bad.response.to, '/store/account/addresses?result=refused')
  }
})

test('a sign-in may return to the address book', () => {
  assert.equal(load('account/return-path.ts').shopperReturn('/store/account/addresses'), '/store/account/addresses')
})

test('the account page links to the book only when told it is there', () => {
  const panel = readFileSync(app('account/settings-panel.tsx'), 'utf8')
  assert.match(panel, /\{addressBook && <p[^>]*><Link[^>]*href="\/store\/account\/addresses"/)
  const page = readFileSync(app('account/page.tsx'), 'utf8')
  assert.match(page, /addressBook=\{book\}/)
})

test('a refused field comes back empty, never showing the stored value beside its error', async () => {
  const { html } = await page({ query:{ edit:'cuaddr_2', result:'invalid', fields:'postal,phone' } })
  const input = name => html.match(new RegExp('<input[^>]*id="address-' + name + '"[^>]*>'))[0]
  for (const name of ['postal', 'phone']) assert.match(input(name), /value=""/)
  assert.match(input('line1'), /value="2 Sample Street"/)
})
