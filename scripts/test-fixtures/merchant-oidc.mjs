// MG v1 disposable merchant identity provider, for browser and flow verification only (never a real tenant).
// It plays the dedicated merchant Auth0 application on an unpublished network, over local TLS like buyer-oidc.mjs.
// Every outcome is reached by an explicit link click on /authorize:
//   "Continue as returning merchant"  fixed Google subject google-oauth2|fixture-returning
//   "Continue as new merchant"        a fresh Google subject per authorization (unknown identity)
//   "Stale sign-in"                   valid tokens whose auth_time is 120 s old (max_age=0 must reject it)
//   "Use another provider"            a non-Google subject auth0|fixture-password (must be refused before any assertion)
//   "Unverified email"                a Google subject with email_verified false (must be refused before any assertion)
//   "Cancel"                          error=access_denied back to the callback
// Authorization requires the merchant client, the exact callback, code+PKCE S256, nonce, state, prompt=login,
// max_age=0 and connection=google-oauth2, so a missing interactive-login parameter fails visibly here.
// GET /fixture/stats reports counts, including logout calls, which must stay zero (no global provider logout).
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:https'

assert.equal(process.env.MERQLOOM_TEST_DISPOSABLE, 'yes')
export const merchantIssuer = 'https://merchant-issuer.test'
export const merchantClientId = 'merqloom-merchant-disposable'
export const merchantLinks = {
  returning:'Continue as returning merchant', unknown:'Continue as new merchant', stale:'Stale sign-in',
  wrongProvider:'Use another provider', unverified:'Unverified email', cancel:'Cancel',
}
const app = process.env.MG_FIXTURE_APP_ORIGIN ?? 'http://localhost:18000'
const redirectUri = app + '/merchant-auth/callback'
const secret = process.env.MERQLOOM_MERCHANT_AUTH0_CLIENT_SECRET
assert.ok(secret && secret.length >= 32, 'a disposable merchant client secret is required')
assert.equal(new URL(app).origin, app)
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength:2048 })
const jwk = { ...publicKey.export({ format:'jwk' }), kid:'merchant-fixture', alg:'RS256', use:'sig' }
const codes = new Map()
const stats = { authorize:0, token:0, refused:0, logout:0 }
const encoded = data => Buffer.from(JSON.stringify(data)).toString('base64url')
const people = {
  returning:() => ({ sub:'google-oauth2|fixture-returning', email:'returning@merchant.example.test', email_verified:true }),
  unknown:() => { const tag = randomBytes(6).toString('hex'); return { sub:'google-oauth2|fixture-' + tag, email:`new-${tag}@merchant.example.test`, email_verified:true } },
  stale:() => ({ sub:'google-oauth2|fixture-returning', email:'returning@merchant.example.test', email_verified:true, stale:true }),
  wrongProvider:() => ({ sub:'auth0|fixture-password', email:'password@merchant.example.test', email_verified:true }),
  unverified:() => ({ sub:'google-oauth2|fixture-unverified', email:'unverified@merchant.example.test', email_verified:false }),
}
function idToken({ sub, email, email_verified, stale }, nonce) {
  const now = Math.floor(Date.now() / 1000)
  const payload = { iss:merchantIssuer + '/', aud:merchantClientId, sub, iat:now, exp:now + 60, nonce,
    auth_time:stale ? now - 120 : now, email, email_verified, name:'Fixture Merchant' }
  const content = encoded({ alg:'RS256', kid:jwk.kid, typ:'JWT' }) + '.' + encoded(payload)
  return content + '.' + sign('RSA-SHA256', Buffer.from(content), privateKey).toString('base64url')
}
const escape = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')

createServer({ key:readFileSync(process.env.MG_FIXTURE_TLS_KEY), cert:readFileSync(process.env.MG_FIXTURE_TLS_CERT) }, async (req, res) => {
  const url = new URL(req.url, merchantIssuer)
  const q = url.searchParams
  const json = (status, body) => { res.writeHead(status, { 'content-type':'application/json', 'cache-control':'no-store' }); res.end(JSON.stringify(body)) }
  if (url.pathname === '/.well-known/openid-configuration') return json(200, {
    issuer:merchantIssuer + '/', authorization_endpoint:merchantIssuer + '/authorize', token_endpoint:merchantIssuer + '/oauth/token',
    jwks_uri:merchantIssuer + '/.well-known/jwks.json', end_session_endpoint:merchantIssuer + '/oidc/logout',
    response_types_supported:['code'], id_token_signing_alg_values_supported:['RS256'], subject_types_supported:['public'],
    code_challenge_methods_supported:['S256'], token_endpoint_auth_methods_supported:['client_secret_post', 'client_secret_basic'],
  })
  if (url.pathname === '/.well-known/jwks.json') return json(200, { keys:[jwk] })
  if (url.pathname === '/fixture/stats' && req.method === 'GET') return json(200, stats)
  if (url.pathname === '/authorize' && req.method === 'GET') {
    stats.authorize++
    if (q.get('client_id') !== merchantClientId || q.get('redirect_uri') !== redirectUri || q.get('response_type') !== 'code' ||
      q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge') || !q.get('nonce') || !q.get('state') ||
      q.get('prompt') !== 'login' || q.get('max_age') !== '0' || q.get('connection') !== 'google-oauth2') {
      stats.refused++
      return json(400, { error:'invalid_request' })
    }
    const links = Object.entries(people).map(([kind, person]) => {
      const code = randomBytes(24).toString('hex')
      codes.set(code, { person:person(), nonce:q.get('nonce'), challenge:q.get('code_challenge'), expires:Date.now() + 60000 })
      const dest = new URL(redirectUri)
      dest.searchParams.set('code', code)
      dest.searchParams.set('state', q.get('state'))
      return `<li><a href="${escape(dest.href)}">${merchantLinks[kind]}</a></li>`
    })
    const cancel = new URL(redirectUri)
    cancel.searchParams.set('error', 'access_denied')
    cancel.searchParams.set('error_description', 'User cancelled')
    cancel.searchParams.set('state', q.get('state'))
    links.push(`<li><a href="${escape(cancel.href)}">${merchantLinks.cancel}</a></li>`)
    res.writeHead(200, { 'content-type':'text/html; charset=utf-8', 'cache-control':'no-store' })
    return res.end(`<!doctype html><title>Disposable merchant identity fixture</title><h1>Disposable merchant identity fixture</h1><ul>${links.join('')}</ul>`)
  }
  if (url.pathname === '/oauth/token' && req.method === 'POST') {
    stats.token++
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = new URLSearchParams(Buffer.concat(chunks).toString())
    const basic = (req.headers.authorization ?? '').startsWith('Basic ')
      ? Buffer.from(req.headers.authorization.slice(6), 'base64').toString().split(':').map(decodeURIComponent) : []
    const client = body.get('client_id') ?? basic[0]
    const clientSecret = body.get('client_secret') ?? basic[1]
    const code = body.get('code')
    const grant = codes.get(code)
    codes.delete(code)
    if (!grant || grant.expires < Date.now() || client !== merchantClientId || clientSecret !== secret ||
      body.get('redirect_uri') !== redirectUri || body.get('grant_type') !== 'authorization_code' ||
      createHash('sha256').update(body.get('code_verifier') ?? '').digest('base64url') !== grant.challenge) {
      return json(400, { error:'invalid_grant' })
    }
    return json(200, { token_type:'Bearer', access_token:randomBytes(24).toString('hex'), scope:'openid profile email', expires_in:60,
      id_token:idToken(grant.person, grant.nonce) })
  }
  if (url.pathname === '/oidc/logout' || url.pathname === '/v2/logout') {
    stats.logout++
    return json(400, { error:'global logout is not part of the merchant flow' })
  }
  json(404, { error:'not_found' })
}).listen(443, '127.0.0.1')
