// PROFILE · the form route that saves a shopper's details. Compiles the real route; the data path is a stand-in.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), { NextRequest, NextResponse } = load('next/server')
const compile = (file, modules) => {
  const js = ts.transpileModule(readFileSync(new URL('src/app/store/' + file, storefront), 'utf8'),
    { compilerOptions:{ module:ts.ModuleKind.CommonJS, esModuleInterop:true } }).outputText
  const loaded = { exports:{} }
  new Function('require', 'module', 'exports', js)(id => { if (id in modules) return modules[id]; assert.fail('unexpected import ' + id) }, loaded, loaded.exports)
  return loaded.exports
}
const origin = 'https://shop.example.test'
const profile = { firstName:'Sample', lastName:'Shopper', phone:'+639171234567', work:'none', company:'', address:null }

function route({ sdk = { user:{ sub:'sub' }, internal:{ sid:'sid' } }, link = { subject:'h:sub' }, token = 't', parsed = profile, answer = { profile }, readFails = false } = {}) {
  const calls = []
  const formSecurity = compile('form-security.ts', { 'next/server':{ NextRequest, NextResponse } })
  const loaded = compile('account/profile/action/route.ts', {
    'next/server':{ NextRequest, NextResponse },
    '../../../form-security':formSecurity, '../../../body-limit':compile('body-limit.ts', {}),
    '../../../session':{ readSession:async () => { if (readFails) throw new Error('redis'); return { token, session:{ account:link } } } },
    '../../auth0':{ appOrigin:() => new URL(origin), buyerAuth:() => ({ getSession:async () => sdk }) },
    '../../ownership':{ buyerSubject:sub => 'h:' + sub, shopperProfile:async (buyer, query) => { calls.push({ buyer, query }); if (answer instanceof Error) throw answer; return answer } },
    '../../profile-fields':{ parseProfile:form => { calls.push({ parsed:Object.fromEntries(form) }); return parsed } },
  })
  const send = async ({ headers = {}, body = 'firstName=Sample', method = 'POST' } = {}) => {
    const response = await loaded.POST(new NextRequest(origin + '/store/account/profile/action', { method,
      headers:{ origin, host:'shop.example.test', 'content-type':'application/x-www-form-urlencoded', ...headers }, body }))
    return { status:response.status, to:response.headers.get('location')?.replace(origin, ''), cache:response.headers.get('cache-control'), response }
  }
  return { send, calls, loaded }
}

test('a signed-in shopper saves once, with only their subject and sign-in, and is told it saved', async () => {
  const { send, calls } = route()
  const got = await send()
  assert.deepEqual([got.status, got.to, got.cache], [303, '/store/account?profile=saved', 'private, no-store'])
  assert.deepEqual(calls[1], { buyer:{ sub:'sub', sid:'sid' }, query:{ purpose:'profile-update', profile } })
})

test('another origin is refused and an oversized post is not read; nothing is saved', async () => {
  for (const headers of [{ origin:'https://other.example.test' }, { 'sec-fetch-site':'cross-site' }]) {
    const { send, calls } = route()
    assert.equal((await send({ headers })).status, 403)
    assert.deepEqual(calls, [])
  }
  const big = route()
  assert.equal((await big.send({ body:'firstName=' + 'a'.repeat(20000) })).status, 413)
  assert.deepEqual(big.calls, [])
})

test('no current sign-in, or a browser linked to someone else, saves nothing', async () => {
  for (const options of [{ sdk:null }, { token:null }, { link:null }, { link:{ subject:'h:other' } }]) {
    const { send, calls } = route(options)
    assert.equal((await send()).to, '/store/account')
    assert.deepEqual(calls, [])
  }
})

test('invalid input names the fields only: no typed value reaches the address, the session or the data path', async () => {
  const { send, calls } = route({ parsed:{ errors:{ phone:'Bad 0000', postal:'Bad', nonsense:'x' } } })
  const got = await send({ body:'phone=0000&postal=abc&firstName=Secretname' })
  assert.equal(got.to, '/store/account?profile=invalid&fields=phone%2Cpostal')
  assert.doesNotMatch(got.to, /0000|abc|Secretname|Bad/)
  assert.equal(calls.length, 1)
})

test('every other answer is stated as unavailable: unavailable saving, a failing store, a failing session read', async () => {
  for (const [options, to] of [[{ answer:'unavailable' }, '/store/account?profile=unavailable'],
    [{ answer:new Error('x') }, '/store/account?profile=unavailable'], [{ readFails:true }, '/store/account?profile=unavailable']]) {
    assert.equal((await route(options).send()).to, to)
  }
})

test('no answer the data path does not define is read as saved', async () => {
  // ACCOUNT-1: shopperProfile answers a profile or 'unavailable' only (docs/verification/ACCOUNT-PROFILE.openapi.json).
  // (undefined is left out: the fixture's default answer is a profile.)
  for (const answer of ['invalid', 'saved', null, '', 0, {}, { ok:true }]) {
    assert.equal((await route({ answer }).send()).to, '/store/account?profile=unavailable', JSON.stringify(answer))
  }
  assert.equal((await route({ answer:{ profile } }).send()).to, '/store/account?profile=saved')
})

test('only POST is answered', async () => {
  const { loaded } = route()
  for (const method of ['GET', 'PUT', 'PATCH', 'DELETE']) {
    const response = loaded[method]()
    assert.deepEqual([response.status, response.headers.get('allow')], [405, 'POST'], method)
  }
})
