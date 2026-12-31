// ACCOUNT-1 (S): the internal profile contract, docs/verification/ACCOUNT-PROFILE.openapi.json, against the code it describes.
// - The spec's limits, codes and headers are read back from the backend route, the middleware and the storefront rules.
// - Every example in the spec validates against its own schema and stays synthetic.
// - The real storefront shopperProfile() is run over a stand-in fetch: it answers a profile or 'unavailable', never 'invalid',
//   and never a success for an answer it cannot read.
// Offline; nothing is started.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'

const root = new URL('../', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8')
const spec = JSON.parse(read('docs/verification/ACCOUNT-PROFILE.openapi.json'))
const backendRoute = read('apps/backend/src/api/internal/buyer/profile/route.ts')
const middlewares = read('apps/backend/src/api/middlewares.ts')
const fields = read('apps/storefront/src/app/store/account/profile-fields.ts')
const ownershipSource = read('apps/storefront/src/app/store/account/ownership.ts')
const actionSource = read('apps/storefront/src/app/store/account/profile/action/route.ts')

// A small JSON Schema subset validator: the keywords the spec uses, and nothing else (an unknown keyword fails the test).
const known = new Set(['$ref', 'type', 'const', 'enum', 'pattern', 'maxLength', 'minLength', 'required', 'properties', 'additionalProperties',
  'oneOf', 'maxProperties', 'description', 'examples', 'title', 'format', 'readOnly', 'minimum', 'maximum'])
const resolve = ref => ref.replace(/^#\//, '').split('/').reduce((node, key) => node[key], spec)
function errors(schema, value, at = '$') {
  for (const key of Object.keys(schema)) if (!known.has(key) && !key.startsWith('x-')) return [`${at}: unsupported keyword ${key}`]
  if (schema.$ref) return errors(resolve(schema.$ref), value, at)
  const out = []
  const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value
  if (schema.type) {
    const types = [schema.type].flat()
    if (!types.includes(kind) && !(kind === 'integer' && types.includes('number'))) return [`${at}: ${kind} is not ${types}`]
  }
  if ('const' in schema && value !== schema.const) out.push(`${at}: not ${JSON.stringify(schema.const)}`)
  if (schema.enum && !schema.enum.includes(value)) out.push(`${at}: not one of ${schema.enum}`)
  if (typeof value === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) out.push(`${at}: does not match ${schema.pattern}`)
    if (schema.maxLength !== undefined && value.length > schema.maxLength) out.push(`${at}: longer than ${schema.maxLength}`)
    if (schema.minLength !== undefined && value.length < schema.minLength) out.push(`${at}: shorter than ${schema.minLength}`)
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) out.push(`${at}: below ${schema.minimum}`)
    if (schema.maximum !== undefined && value > schema.maximum) out.push(`${at}: above ${schema.maximum}`)
  }
  if (kind === 'object') {
    for (const name of schema.required ?? []) if (!(name in value)) out.push(`${at}.${name}: missing`)
    if (schema.maxProperties !== undefined && Object.keys(value).length > schema.maxProperties) out.push(`${at}: too many properties`)
    for (const [name, item] of Object.entries(value)) {
      const sub = schema.properties?.[name]
      if (sub) out.push(...errors(sub, item, `${at}.${name}`))
      else if (schema.additionalProperties === false) out.push(`${at}.${name}: not allowed`)
    }
  }
  if (schema.oneOf) {
    const passing = schema.oneOf.filter(option => errors(option, value, at).length === 0).length
    if (passing !== 1) out.push(`${at}: matches ${passing} of oneOf, not exactly 1`)
  }
  return out
}
const valid = (schema, value) => assert.deepEqual(errors(schema, value), [], JSON.stringify(value))
const invalid = (schema, value) => assert.notDeepEqual(errors(schema, value), [], 'accepted ' + JSON.stringify(value))
const schemas = spec.components.schemas
const internal = spec.paths['/internal/buyer/profile'].post
const action = spec.paths['/store/account/profile/action'].post

test('the spec is OpenAPI 3.1 and describes both existing URLs, with no other path', () => {
  assert.equal(spec.openapi, '3.1.0')
  assert.match(spec.info.version, /^1\.\d+\.\d+$/)
  assert.deepEqual(Object.keys(spec.paths).sort(), ['/internal/buyer/profile', '/store/account/profile/action'])
  assert.deepEqual(Object.keys(spec.paths['/internal/buyer/profile']), ['post'])
  assert.deepEqual(Object.keys(spec.paths['/store/account/profile/action']), ['post'])
  assert.ok(spec.info['x-evolution'], 'an evolution policy is stated')
})

test('authentication: the signed assertion in Authorization, and the claims it carries', () => {
  const scheme = spec.components.securitySchemes.buyerAssertion
  assert.deepEqual([scheme.type, scheme.in, scheme.name], ['apiKey', 'header', 'Authorization'])
  assert.deepEqual(internal.security, [{ buyerAssertion:[] }])
  assert.match(backendRoute, /header\.length > 4096/)
  assert.equal(scheme['x-max-length'], 4096)
  assert.ok(backendRoute.includes(scheme['x-format-pattern']), 'the header pattern is the route one, verbatim')
  assert.match(backendRoute, /value\.exp > now \+ 60/)
  assert.equal(schemas.BuyerAssertion['x-expiry-window-seconds'], 60)
  // The storefront signs for 45 seconds, inside the window.
  assert.match(ownershipSource, /exp: Math\.floor\(Date\.now\(\) \/ 1000\) \+ 45/)
  const purposes = schemas.BuyerAssertion.oneOf.map(option => resolve(option.$ref).properties.purpose.const).sort()
  assert.deepEqual(purposes, ['profile', 'profile-update'])
  assert.match(backendRoute, /z\.literal\('profile'\)/)
  assert.match(backendRoute, /z\.literal\('profile-update'\), profile/)
  assert.match(read('apps/backend/src/api/internal/buyer/orders/binding.ts'), /onConflict\('nonce'\)\.ignore\(\)/)
  assert.match(scheme.description, /once/i, 'single use of each nonce is stated')
})

test('field limits in the spec are the backend and storefront limits', () => {
  const deref = properties => Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, value.$ref ? resolve(value.$ref) : value]))
  const profile = deref(schemas.Profile.properties), address = deref(schemas.Address.properties)
  assert.match(backendRoute, /firstName: text\(80\), lastName: text\(80\)/)
  assert.match(backendRoute, /company: text\(120\)/)
  assert.match(backendRoute, /line1: text\(120\), line2: text\(120\), city: text\(120\), province: text\(120\)/)
  for (const [name, max] of [['firstName', 80], ['lastName', 80], ['company', 120]]) assert.equal(profile[name].maxLength, max, name)
  for (const name of ['line1', 'line2', 'city', 'province']) assert.equal(address[name].maxLength, 120, name)
  assert.match(fields, /value\.length > 80/)
  assert.match(fields, /company\.length > 120/)
  assert.match(fields, /address\[field\]\.length > 120/)
  assert.ok(backendRoute.includes(`phone: z.string().regex(/${profile.phone.pattern}/)`), 'phone pattern')
  assert.ok(backendRoute.includes(`postal: z.string().regex(/${address.postal.pattern}/)`), 'postal pattern')
  assert.deepEqual(profile.work.enum, ['company', 'self-employed', 'none'])
  assert.match(backendRoute, /z\.enum\(\['company', 'self-employed', 'none'\]\)/)
  assert.deepEqual([schemas.Profile.additionalProperties, schemas.Address.additionalProperties], [false, false])
  assert.ok(!('email' in profile), 'email is never part of the profile')
  valid(schemas.Profile, { firstName:'', lastName:'', phone:'', work:'none', company:'', address:null })
  invalid(schemas.Profile, { firstName:'a'.repeat(81), lastName:'', phone:'', work:'none', company:'', address:null })
  invalid(schemas.Profile, { firstName:'', lastName:'', phone:'09171234567', work:'none', company:'', address:null })
  invalid(schemas.Profile, { firstName:'', lastName:'', phone:'', work:'none', company:'', address:null, email:'x@example.test' })
  invalid(schemas.Address, { line1:'1', line2:'', city:'c', province:'p', postal:'123' })
  invalid(schemas.Profile, { firstName:'a\u0007', lastName:'', phone:'', work:'none', company:'', address:null })
})

test('request body, size limit, cache header and the one refusal shape match the middleware and route', () => {
  assert.match(middlewares, /\{ matcher: '\/internal\/buyer\/profile', method:\['POST'\], bodyParser:\{sizeLimit:'1kb'\} \}/)
  assert.match(middlewares, /buyerBindingPath = \/\^\\\/internal\\\/buyer\\\/\(\?:session\|orders\|profile\|saved\|addresses\)/)
  assert.match(middlewares, /res\.status\(statusCode >= 500 \? 503 : 404\)\.json\(\{code:'BUYER_BINDING_UNAVAILABLE'\}\)/)
  assert.match(backendRoute, /z\.object\(\{\}\)\.strict\(\)\.safeParse\(req\.body\)/)
  assert.equal(internal.requestBody['x-max-size'], '1kb')
  const body = internal.requestBody.content['application/json'].schema
  valid(body, {})
  invalid(body, { profile:{} })
  assert.deepEqual(Object.keys(internal.responses).sort(), ['200', '404', '503'])
  for (const code of ['200', '404', '503']) {
    assert.equal(resolve(internal.responses[code].headers['Cache-Control'].$ref).schema.const, 'private, no-store', code)
  }
  assert.match(backendRoute, /res\.setHeader\('Cache-Control', 'private, no-store'\)/)
  assert.deepEqual(schemas.Refusal.properties.code.enum, ['BUYER_BINDING_UNAVAILABLE'])
  assert.match(backendRoute, /json\(\{ code: 'BUYER_BINDING_UNAVAILABLE' \}\)/)
  assert.match(internal.responses['404'].description, /same/i, 'the 404 says every refusal looks the same')
})

test('every example validates against its schema and is synthetic', () => {
  let count = 0
  const walk = (node, schema) => {
    if (!node || typeof node !== 'object') return
    if (node.schema && node.examples) {
      for (const [name, example] of Object.entries(node.examples)) { count++; assert.deepEqual(errors(node.schema, example.value), [], name) }
    }
    for (const value of Object.values(node)) walk(value, schema)
  }
  walk(spec.paths)
  for (const [name, schema] of Object.entries(schemas)) for (const example of schema.examples ?? []) { count++; assert.deepEqual(errors(schema, example), [], name) }
  assert.ok(count >= 6, `only ${count} examples`)
  const text = JSON.stringify(spec)
  for (const found of text.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? []) assert.match(found, /@[\w.-]*example\.test$/, found)
  for (const host of text.match(/https?:\/\/[^"\s/]+/g) ?? []) assert.match(host, /(example\.test|localhost)(:\d+)?$/, host)
  for (const phone of text.match(/\+639\d{9}/g) ?? []) assert.match(phone, /^\+6391700000\d\d$/, 'synthetic phone ' + phone)
})

test('the signed header fits the 4096-character limit for any valid profile under the stated issuer and subject maxima', () => {
  const budget = spec.components.securitySchemes.buyerAssertion['x-header-budget']
  const wide = n => '\u4e2d'.repeat(n) // three UTF-8 bytes per character: the widest a valid form value can be per UTF-16 unit
  const claims = { iss:'h'.repeat(budget.issuerMaxLength), aud:'merqloom:buyer', store:'store_' + 'A'.repeat(budget.storeIdMaxLength - 6),
    channel:'sc_' + 'A'.repeat(budget.channelIdMaxLength - 3), nonce:'f'.repeat(64), exp:1798000000, sub:'s'.repeat(budget.subjectMaxLength), purpose:'profile-update',
    profile:{ firstName:wide(80), lastName:wide(80), phone:'+639170000000', work:'company', company:wide(120),
      address:{ line1:wide(120), line2:wide(120), city:wide(120), province:wide(120), postal:'1000' } } }
  const header = 'Merqloom-Buyer v1.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.' + 'f'.repeat(64)
  assert.ok(header.length <= 4096, `worst case is ${header.length}`)
  assert.equal(budget.worstCaseLength, header.length)
})

test('the storefront form action documents the existing outcomes, with values never in the address', () => {
  assert.deepEqual(Object.keys(action.responses).sort(), ['303', '403', '405', '413'])
  const outcome = resolve(action.responses['303'].headers.Location.$ref)
  assert.deepEqual(outcome.schema['x-outcomes'], ['saved', 'invalid', 'unavailable'])
  for (const name of ['firstName', 'lastName', 'phone', 'work', 'company', 'line1', 'line2', 'city', 'province', 'postal']) {
    assert.ok(action.requestBody.content['application/x-www-form-urlencoded'].schema.properties[name], name)
    assert.ok(actionSource.includes(`'${name}'`), name + ' in the action field list')
  }
  assert.match(actionSource, /profile: 'invalid'/)
  assert.match(actionSource, /privateResponse\(413, 'Payload Too Large'\)/)
  assert.match(actionSource, /privateResponse\(403, 'Forbidden'\)/)
})

// The real shopperProfile, with Redis replaced by a stand-in. Settings and fetch are read at call time, so ask() sets them per call.
const settings = { MERQLOOM_C1_CART_TRANSFER_PROOF:'yes', MERQLOOM_C1_BINDING_SECRET:'b'.repeat(64), MERQLOOM_C1_BINDING_ISSUER:'https://buyer.example.test/',
  MERQLOOM_C1_BINDING_STORE:'store_fixture', MERQLOOM_C1_BINDING_CHANNEL:'sc_fixture', MEDUSA_BACKEND_URL:'http://backend.example.test', AUTH0_DOMAIN:'buyer.example.test' }
const fixture = globalThis.__profileContract = { revoked:false }
const sessionStub = `export const sessionRedis = () => ({ exists: async () => globalThis.__profileContract.revoked ? 1 : 0 });
  export const revokedBuyerKey = key => 'revoked:' + key; export const newToken = () => 'f'.repeat(64);
  ${['browserSession', 'browserSessionActive', 'disconnectSession', 'saveSession', 'takeExpiryNotice', 'validSessionToken', 'withSessionLock']
    .map(fn => `export const ${fn} = () => { throw new Error('${fn} not expected') };`).join(' ')}
  export const sessionCookie = 'merqloom_session'; export const sessionCookieOptions = {}; export const sessionKey = key => key;`
const ownership = await import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(ownershipSource.replace("import 'server-only'", '')
  .replace("import { getCart, type Cart } from '../cart-native'", 'const getCart = async () => { throw new Error("no cart read expected") }')
  .replace("from '../session'", 'from ' + JSON.stringify('data:text/javascript;base64,' + Buffer.from(sessionStub).toString('base64'))))).toString('base64'))
const json = (status, body) => new Response(JSON.stringify(body), { status, headers:{ 'content-type':'application/json' } })
const stored = { firstName:'Sample', lastName:'Shopper', phone:'+639170000000', work:'none', company:'', address:null }
const buyer = { sub:'auth0|fixture', sid:'sid-fixture' }

async function ask({ env = true, revoked = false, reply }, query = { purpose:'profile' }) {
  const sent = [], saved = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]])), realFetch = globalThis.fetch
  fixture.revoked = revoked
  for (const [key, value] of Object.entries(settings)) { if (env) process.env[key] = value; else delete process.env[key] }
  globalThis.fetch = async (url, init) => { sent.push({ url:String(url), init }); if (reply instanceof Error) throw reply; return reply }
  try { return { answer:await ownership.shopperProfile(buyer, query), sent } } finally {
    globalThis.fetch = realFetch
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value }
  }
}

test('shopperProfile answers the stored profile, as signed by the contract', async () => {
  const { answer, sent } = await ask({ reply:json(200, { profile:stored }) }, { purpose:'profile-update', profile:stored })
  assert.deepEqual(answer, { profile:stored })
  assert.equal(sent.length, 1)
  assert.equal(sent[0].url, 'http://backend.example.test/internal/buyer/profile')
  assert.deepEqual([sent[0].init.method, sent[0].init.body, sent[0].init.cache, sent[0].init.redirect], ['POST', '{}', 'no-store', 'error'])
  const header = sent[0].init.headers.authorization
  assert.match(header, new RegExp(spec.components.securitySchemes.buyerAssertion['x-format-pattern']))
  assert.ok(header.length <= 4096)
  const claims = JSON.parse(Buffer.from(header.split(' ')[1].split('.')[1], 'base64url'))
  assert.deepEqual(errors(schemas.BuyerAssertion, claims), [])
  assert.deepEqual([claims.purpose, claims.profile, claims.sub], ['profile-update', stored, buyer.sub])
  valid(internal.responses['200'].content['application/json'].schema, { profile:stored })
})

test('shopperProfile never answers invalid, and no unreadable answer becomes a profile', async () => {
  const cases = [
    ['off', { env:false, reply:json(200, { profile:stored }) }, 0],
    ['signed out', { revoked:true, reply:json(200, { profile:stored }) }, 0],
    ['404 refusal', { reply:json(404, { code:'BUYER_BINDING_UNAVAILABLE' }) }, 1],
    ['503 refusal', { reply:json(503, { code:'BUYER_BINDING_UNAVAILABLE' }) }, 1],
    ['network failure', { reply:new Error('down') }, 1],
    ['not JSON', { reply:new Response('<html>', { status:200 }) }, 1],
    ['no profile', { reply:json(200, {}) }, 1],
    ['null profile', { reply:json(200, { profile:null }) }, 1],
    ['text profile', { reply:json(200, { profile:'saved' }) }, 1],
    ['list profile', { reply:json(200, { profile:[stored] }) }, 1],
  ]
  for (const [label, options, calls] of cases) {
    const { answer, sent } = await ask(options)
    assert.equal(answer, 'unavailable', label)
    assert.equal(sent.length, calls, label + ' calls')
  }
  assert.doesNotMatch(ownershipSource.slice(ownershipSource.indexOf('export async function shopperProfile'), ownershipSource.indexOf('function disconnect')), /'invalid'/)
})

test('the form action reports saved only for a profile answer', () => {
  assert.doesNotMatch(actionSource, /answer === 'invalid'/)
  assert.match(actionSource, /profile: 'invalid'/, 'refused input keeps its own outcome')
})
