// Entry panel render check, and the unpublished synthetic issuer used by c1-buyer-ownership-browser.js.
//   node --test scripts/c1-buyer-ownership.test.mjs            (needs the storefront dependencies)
//   node scripts/c1-buyer-ownership.test.mjs issuer <key.pem> <cert.pem>   (internal network only)
//   node scripts/c1-buyer-ownership.test.mjs hold <backend-url>   (loopback proxy on 9100 that can lose or delay one completion)
//   node scripts/c1-buyer-ownership.test.mjs fixture expire|records   (disposable Redis and database only)
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer as createPlainServer } from 'node:http'
import { createServer } from 'node:https'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

export const issuer = 'https://buyer.example.test/'
export const clientId = 'synthetic-client'

// Stateless: the authorization code is the identity and nonce the browser spec chose.
function serveIssuer(key, cert) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'synthetic', alg: 'RS256', use: 'sig' }
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const metadata = { issuer, authorization_endpoint: issuer + 'authorize', token_endpoint: issuer + 'oauth/token',
    jwks_uri: issuer + '.well-known/jwks.json', end_session_endpoint: issuer + 'oidc/logout',
    response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'],
    code_challenge_methods_supported: ['S256'] }
  createServer({ key: readFileSync(key), cert: readFileSync(cert) }, async (request, response) => {
    const reply = value => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value))
    if (request.url === '/.well-known/openid-configuration') return reply(metadata)
    if (request.url === '/.well-known/jwks.json') return reply({ keys: [jwk] })
    if (request.method !== 'POST' || request.url !== '/oauth/token') return response.writeHead(404).end()
    let body = ''
    for await (const chunk of request) body += chunk
    const { sub, email, nonce } = JSON.parse(Buffer.from(new URLSearchParams(body).get('code'), 'base64url'))
    const now = Math.floor(Date.now() / 1000)
    const unsigned = encode({ alg: 'RS256', kid: jwk.kid }) + '.' +
      encode({ iss: issuer, aud: clientId, sub, email, nonce, sid: randomBytes(16).toString('hex'), iat: now, exp: now + 300 })
    reply({ access_token: randomBytes(16).toString('hex'), token_type: 'Bearer', expires_in: 300, scope: 'openid profile email',
      id_token: unsigned + '.' + sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url') })
  }).listen(443, '0.0.0.0')
}

// After POST /__hold the next cart completion never reaches the backend, so its outcome stays uncertain.
// After POST /__delay?ms=N the next one reaches it only N milliseconds later.
function serveHold(backend) {
  let armed = false, delay = 0
  createPlainServer(async (request, response) => {
    if (request.url.startsWith('/__delay?ms=')) { delay = Number(request.url.split('=')[1]); return response.writeHead(204).end() }
    if (request.url === '/__hold') { armed = true; return response.writeHead(204).end() }
    if (armed && request.method === 'POST' && /\/complete$/.test(request.url)) { armed = false; return response.writeHead(503).end() }
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { host, connection, 'content-length': _length, ...headers } = request.headers
    if (delay && request.method === 'POST' && /\/complete$/.test(request.url)) {
      const wait = delay
      delay = 0
      await new Promise(resolve => setTimeout(resolve, wait))
    }
    const answer = await fetch(new URL(request.url, backend), { method: request.method, headers, redirect: 'manual',
      body: chunks.length ? Buffer.concat(chunks) : undefined })
    const type = answer.headers.get('content-type')
    response.writeHead(answer.status, type ? { 'content-type': type } : {}).end(Buffer.from(await answer.arrayBuffer()))
  }).listen(9100, '127.0.0.1')
}

// 'expire' ends every buyer link early. 'records' prints what survives on the server, without identities or contents.
async function fixture(step) {
  const load = createRequire(new URL('../apps/storefront/package.json', import.meta.url))
  const redis = new (load('ioredis'))(process.env.MERQLOOM_REDIS_URL)
  const keys = (await redis.keys('merqloom:checkout:session:*')).filter(key => !key.endsWith(':lock'))
  const sessions = await Promise.all(keys.map(async key => ({ key, value: JSON.parse(await redis.get(key)) })))
  if (step === 'expire') {
    const linked = sessions.filter(({ value }) => value.account)
    assert.ok(linked.length, 'no linked session')
    for (const { key, value } of linked) await redis.set(key, JSON.stringify({ ...value, account: { ...value.account, expiresAt: 1 } }), 'KEEPTTL')
    console.log('expired', linked.length)
  } else {
    assert.equal(step, 'records')
    const db = new (load('pg').Client)({ connectionString: process.env.FIXTURE_DB })
    await db.connect()
    for (const { value } of sessions.filter(({ value }) => value.cartId)) {
      const { rows: [row] } = await db.query('select count(*)::int as orders from order_cart where cart_id=$1 and deleted_at is null', [value.cartId])
      console.log(JSON.stringify({ phase: value.phase, linked: Boolean(value.account), receipt: Boolean(value.order), orders: row.orders }))
    }
    const { rows: [total] } = await db.query('select count(*)::int as orders, count(distinct cart_id)::int as carts from order_cart where deleted_at is null')
    console.log(JSON.stringify(total))
    await db.end()
  }
  redis.disconnect()
}

function loadPanel() {
  const storefront = new URL('../apps/storefront/', import.meta.url)
  const load = createRequire(new URL('package.json', storefront))
  const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
  const h = React.createElement
  const css = new Proxy({}, { get: (_, name) => String(name) })
  const stubs = {
    'react/jsx-runtime': load('react/jsx-runtime'),
    'next/link': { __esModule: true, default: props => h('a', props) },
    './auth0': { buyerRoutes: { login: '/store/account/auth/login', logout: '/store/account/auth/logout' } },
    '../pending-button': { __esModule: true, default: ({ children }) => h('button', { type: 'submit' }, children) },
  }
  const source = readFileSync(fileURLToPath(new URL('src/app/store/account/entry-panel.tsx', storefront)), 'utf8')
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
  const loaded = { exports: {} }
  new Function('require', 'module', 'exports', js)(id => {
    if (id.endsWith('/action-icon')) return { __esModule:true, default:() => null } // DX-LIGHT: icons are dx-light-icons' subject
    if (id.endsWith('.module.css')) return { __esModule: true, default: css }
    assert.ok(id in stubs, 'unexpected import ' + id)
    return stubs[id]
  }, loaded, loaded.exports)
  const { default: EntryPanel, entryView } = loaded.exports
  return { entryView, h, render: (view, props = {}) => renderToStaticMarkup(h(EntryPanel, { view, ...props })) }
}

if (process.argv[2] === 'issuer') serveIssuer(process.argv[3], process.argv[4])
else if (process.argv[2] === 'hold') serveHold(process.argv[3])
else if (process.argv[2] === 'fixture') await fixture(process.argv[3])
else test('entry panel renders only allowlisted buyer views', () => {
  const { entryView, render, h } = loadPanel()
  const links = html => [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map(match => match[1])
  const buyer = JSON.parse(readFileSync(new URL('../docs/handoffs/c1-entry.json', import.meta.url), 'utf8'))
    .filter(entry => entry.audience === 'buyer')
  assert.equal(buyer.length, 8)
  for (const expected of buyer) {
    assert.deepEqual(entryView(expected.state), expected, expected.state)
    assert.match(render(expected), /<h1>.+<\/h1>[\s\S]*<h2>/, expected.state)
  }

  const conflict = render(entryView('conflict'), { email: 'buyer@example.test', signedIn: true,
    children: h('a', { href: '/leak' }, 'leak') })
  assert.deepEqual(links(conflict), ['/store/cart', '/store/account/auth/logout'])
  assert.doesNotMatch(conflict, /<(button|input|select|textarea|form|dialog|script)\b|tabindex|autofocus|PHP|USD|cart_|order_|leak/i)
  for (const text of [/already has an open cart/, /Nothing was merged or replaced/, /still in your guest cart/,
    /Signing out disconnects this guest cart from this browser/]) assert.match(conflict, text)

  const child = { children: h('a', { href: '/leak' }, 'leak') }
  assert.deepEqual(links(render(entryView('denied'), { ...child, signedIn: true })),
    ['/store/cart', '/store/cart', '/store/account/auth/logout'])
  assert.deepEqual(links(render(entryView('denied'), child)), ['/store/cart', '/store/cart'])

  const neutral = render(entryView('denied'))
  for (const invalid of [
    { ...entryView('conflict'), action: 'https://evil.example/' }, { ...entryView('ready'), action: '/store/cart' },
    { ...entryView('denied'), state: 'owner' }, { ...entryView('denied'), state: '__proto__' },
    { ...entryView('signed-out'), version: 2 }, { ...entryView('signed-out'), audience: 'merchant' },
  ]) assert.equal(render(invalid, { ...child, signedIn: true }), neutral, JSON.stringify(invalid))
})
