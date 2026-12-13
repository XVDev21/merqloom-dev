// Disposable identity provider used by the browser verification only.
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:https'

assert.equal(process.env.MERQLOOM_TEST_DISPOSABLE, 'yes')
const origin = 'https://buyer-issuer.test'
const app = 'http://localhost:18452'
const clientId = 'merqloom-disposable-browser'
const redirectUri = app + '/store/account/auth/callback'
const secret = process.env.AUTH0_CLIENT_SECRET
assert.ok(secret && secret.length >= 32)
const { privateKey, publicKey } = generateKeyPairSync('rsa', {modulusLength:2048})
const jwk = { ...publicKey.export({format:'jwk'}), kid:'fixture', alg:'RS256', use:'sig' }
const codes = new Map()
const encoded = data => Buffer.from(JSON.stringify(data)).toString('base64url')
function idToken(nonce) {
  const now = Math.floor(Date.now() / 1000)
  const payload = {iss:origin + '/', aud:clientId, sub:'auth0|fixture-buyer', iat:now, exp:now + 60, nonce,
    name:'Fixture Buyer', email:'buyer@example.test', email_verified:true}
  const content = encoded({alg:'RS256',kid:jwk.kid,typ:'JWT'}) + '.' + encoded(payload)
  return content + '.' + sign('RSA-SHA256', Buffer.from(content), privateKey).toString('base64url')
}
const key = readFileSync(process.env.BUYER_FIXTURE_TLS_KEY)
const cert = readFileSync(process.env.BUYER_FIXTURE_TLS_CERT)
createServer({key, cert}, async (req, res) => {
  const url = new URL(req.url, origin)
  const q = url.searchParams
  const json = (status, body) => {res.writeHead(status, {'content-type':'application/json','cache-control':'no-store'}); res.end(JSON.stringify(body))}
  if (url.pathname === '/.well-known/openid-configuration') return json(200, {
    issuer:origin + '/', authorization_endpoint:origin + '/authorize', token_endpoint:origin + '/oauth/token',
    jwks_uri:origin + '/.well-known/jwks.json', end_session_endpoint:origin + '/oidc/logout',
    response_types_supported:['code'], id_token_signing_alg_values_supported:['RS256'], subject_types_supported:['public'],
    code_challenge_methods_supported:['S256'], token_endpoint_auth_methods_supported:['client_secret_post'],
  })
  if (url.pathname === '/.well-known/jwks.json') return json(200, {keys:[jwk]})
  if (url.pathname === '/authorize' && req.method === 'GET') {
    if (q.get('client_id') !== clientId || q.get('redirect_uri') !== redirectUri || q.get('response_type') !== 'code' ||
      q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge') || !q.get('nonce') || !q.get('state')) return json(400, {error:'invalid_request'})
    const code = randomBytes(24).toString('hex')
    codes.set(code, {nonce:q.get('nonce'),challenge:q.get('code_challenge'),expires:Date.now() + 60000})
    const dest = new URL(redirectUri)
    dest.searchParams.set('code',code)
    dest.searchParams.set('state',q.get('state'))
    // Navigation happens only after an explicit decision in the synthetic browser.
    res.writeHead(200, {'content-type':'text/html; charset=utf-8','cache-control':'no-store'})
    const href = dest.href.replaceAll('&','&amp;')
    return res.end('<h1>Disposable identity fixture</h1><a href="' + href + '">Continue as fixture buyer</a>')
  }
  if (url.pathname === '/oauth/token' && req.method === 'POST') {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = new URLSearchParams(Buffer.concat(chunks).toString())
    const code = body.get('code')
    const grant = codes.get(code)
    codes.delete(code)
    if (!grant || grant.expires < Date.now() || body.get('client_id') !== clientId || body.get('client_secret') !== secret ||
      body.get('redirect_uri') !== redirectUri || body.get('grant_type') !== 'authorization_code' ||
      createHash('sha256').update(body.get('code_verifier') ?? '').digest('base64url') !== grant.challenge)
      return json(400,{error:'invalid_grant'})
    return json(200,{token_type:'Bearer',access_token:randomBytes(24).toString('hex'),scope:'openid profile email',expires_in:60,id_token:idToken(grant.nonce)})
  }
  if (url.pathname === '/oidc/logout') {
    if (q.get('post_logout_redirect_uri') !== app + '/store/account') return json(400,{error:'invalid_request'})
    res.writeHead(302, {location:app + '/store/account'})
    return res.end()
  }
  json(404,{error:'not_found'})
}).listen(443,'127.0.0.1')
