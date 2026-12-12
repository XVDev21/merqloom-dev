import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { setTimeout as wait } from 'node:timers/promises'
import { disposableTarget, verifiedPublishableKey } from './disposable-test-backend.mjs'
import { createOperator } from './native-admin-test-helper.mjs'

const require = createRequire(new URL('../apps/storefront/package.json',import.meta.url))
const { Client } = require('pg')
const applicantLogin = '/auth/merchant_applicant/merchant-emailpass'
const activationPath = '/merchant/applicant/activation'
const run = promisify(execFile)

test('merchant verification rejects ambiguous targets before writes', async () => {
  const env = {MQ204_TEST_DISPOSABLE:'yes', DATABASE_URL:'selected', MQ204_TEST_DATABASE_URL:'selected', MQ204_TEST_ORIGIN:'http://127.0.0.1:9000'}
  for (const mismatch of [{DATABASE_URL:''},{MQ204_TEST_DATABASE_URL:''},{DATABASE_URL:'other'},{MQ204_TEST_ORIGIN:'https://example.test'}]) {
    assert.throws(()=>disposableTarget({...env,...mismatch}))
  }
  for (const response of [new Response(null,{status:401}),Response.json({regions:[{id:'different'}]})]) {
    const values = [{marker:'enabled'},{token:'selected-key'},{id:'selected-region'}]
    const db = {query:async()=>({rows:[values.shift()]})}
    await assert.rejects(verifiedPublishableKey(db,env.MQ204_TEST_ORIGIN,async (url,options)=>{
      assert.equal(url,env.MQ204_TEST_ORIGIN+'/store/regions')
      assert.equal(options.method,'GET')
      assert.equal(options.headers['x-publishable-api-key'],'selected-key')
      return response
    }),/loopback API recognizes|serves the disposable database region/)
  }
})

test('native Admin discovers only its configured sign-in provider', async () => {
  const {origin} = disposableTarget(process.env)
  const response = await fetch(origin+'/auth/user/providers')
  assert.equal(response.status,200)
  assert.deepEqual((await response.json()).providers.map(provider=>provider.id),['emailpass'])
  assert.equal((await fetch(origin+'/auth/user/providers',{method:'POST'})).status,404)
  assert.equal((await fetch(origin+'/auth/unknown/providers')).status,404)
})

test('only the assigned applicant may read and update the private activation draft', async () => {
  const {databaseUrl,origin} = disposableTarget(process.env)
  const db = new Client({connectionString:databaseUrl})
  await db.connect()
  let fixtureId
  try {
    await verifiedPublishableKey(db,origin)
    function request(path, {token, body} = {}) {
      return fetch(new URL(path,origin), {
        method:body === undefined ? 'GET' : 'POST',
        headers:{...(token && {authorization:'Bearer '+token}), ...(body !== undefined && {'content-type':'application/json'})},
        ...(body !== undefined && {body:JSON.stringify(body)}),
      })
    }
    const email = prefix => prefix+'-'+randomBytes(8).toString('hex')+'@example.test'
    async function applicant(prefix) {
      const credentials = {email:email(prefix),password:randomBytes(20).toString('hex')}
      const credential = await request(applicantLogin+'/register',{body:credentials})
      assert.equal(credential.status,200)
      const bootstrap = await request('/merchant/applicant',{body:{},token:(await credential.json()).token})
      assert.equal(bootstrap.status,200)
      const id = (await bootstrap.json()).applicant.id
      return {id,credentials}
    }
    async function signIn(account) {
      const response = await request(applicantLogin,{body:account.credentials})
      assert.equal(response.status,200)
      return (await response.json()).token
    }
    async function state(token, expected = 200) {
      const response = await request(activationPath,{token})
      assert.equal(response.status,expected)
      assert.equal(response.headers.get('cache-control'),'private, no-store')
      return expected === 200 ? response.json() : undefined
    }
    async function save(token, body, expected) {
      const response = await request(activationPath,{token,body})
      assert.equal(response.status,expected)
      assert.equal(response.headers.get('cache-control'),'private, no-store')
      return response.json()
    }
    const first = await applicant('activation-first')
    fixtureId = first.id
    const other = await applicant('activation-other')
    const token = await signIn(first)
    const otherToken = await signIn(other)
    assert.deepEqual(await state(token),{email:first.credentials.email,status:'waiting'})
    await state(undefined,401)
    const denied = await save(otherToken,{name:'Another Shop',revision:0},403)
    assert.deepEqual(denied,{code:'ASSIGNMENT_UNAVAILABLE'})

    const adminEmail = email('activation-admin')
    const admin = await createOperator(db,origin,adminEmail,randomBytes(20).toString('hex'))
    await state(admin,401)
    const {id:storeId,name:storeName} = (await db.query('select id,name from store where deleted_at is null')).rows[0]
    const {id:ownerId} = (await db.query('select id from "user" where email=$1 and deleted_at is null',[adminEmail])).rows[0]
    const operator = (action,id = first.id) => run('pnpm',['--dir','apps/backend','exec','medusa','exec','./src/scripts/merchant-activation.ts'], {
      env:{...process.env,MERQLOOM_ACTIVATION_ACTION:action, MERQLOOM_ACTIVATION_APPLICANT_ID:id,
        MERQLOOM_ACTIVATION_STORE_ID:storeId,MERQLOOM_ACTIVATION_OWNER_ID:ownerId},
      timeout:60000,
    }).then(() => true, () => false)
    assert.deepEqual(await Promise.all([operator('assign'),operator('assign')]),[true,true],
      'overlapping assignment replays converge on the same binding')
    assert.equal(await operator('assign',other.id),false,'a competing applicant cannot claim this Store')
    assert.deepEqual(await state(otherToken),{email:other.credentials.email,status:'waiting'})
    assert.deepEqual(await state(token),{email:first.credentials.email,status:'assigned',storeName,name:null,revision:0})
    assert.deepEqual(await save(token,{name:'   ',revision:0},400),{code:'INVALID_SHOP_NAME'})
    assert.deepEqual(await save(token,{name:'  Hearth & Grain  ',revision:0},200),
      {email:first.credentials.email,status:'assigned',storeName,name:'Hearth & Grain',revision:1})
    assert.equal((await save(token,{name:'Hearth & Grain',revision:0},200)).revision,1)
    const competingSaves = await Promise.all(['Paper & Pine','Quiet Corner'].map(name =>
      request(activationPath,{token,body:{name,revision:1}})))
    assert.deepEqual(competingSaves.map(response => response.status).sort(),[200,409])
    const current = await state(await signIn(first))
    assert.equal(current.revision,2)
    assert.ok(['Paper & Pine','Quiet Corner'].includes(current.name))
    const stale = await save(token,{name:'Outdated draft',revision:1},409)
    assert.deepEqual(stale,{code:'STALE_DRAFT',current})
    assert.equal((await db.query('select name from store where id=$1',[storeId])).rows[0].name,storeName)
    assert.equal((await request('/admin/products',{token})).status,401)
    const nativeProducts = await request('/admin/products?limit=1',{token:admin})
    assert.equal(nativeProducts.status,200)
    assert.ok((await nativeProducts.json()).products[0]?.id)

    // Queue revocation first behind a real row lock, then a save already in flight.
    const {pid} = (await db.query('select pg_backend_pid() as pid')).rows[0]
    async function waitForQueuedOperations(count) {
      for (let check=0; check<200; check++) {
        await db.query('select pg_stat_clear_snapshot()')
        const {waiting} = (await db.query(`
          select count(*)::int as waiting from pg_stat_activity
          where datname=current_database() and wait_event_type='Lock'
            and query ilike '%merchant_activation%' and pid <> $1`,[pid])).rows[0]
        if (waiting >= count) return
        await wait(100)
      }
      assert.fail('expected activation operations to queue behind the held row')
    }
    await db.query('begin')
    let revoking, saving
    try {
      await db.query('select slot from merchant_activation where applicant_id=$1 for update',[fixtureId])
      revoking = operator('revoke')
      await waitForQueuedOperations(1)
      saving = request(activationPath,{token,body:{name:'After revocation',revision:2}})
      await waitForQueuedOperations(2)
    } finally { await db.query('commit') }
    assert.ok(await revoking)
    assert.equal((await saving).status,403)
    assert.ok(await operator('revoke'))
    assert.deepEqual(await state(token),{email:first.credentials.email,status:'unavailable'})
    assert.deepEqual(await save(token,{name:current.name,revision:2},403),{code:'ASSIGNMENT_UNAVAILABLE'})
  } finally {
    if (fixtureId) await db.query('delete from merchant_activation where applicant_id=$1',[fixtureId])
    await db.end()
  }
})

test('native applicant identities coexist with buyer and invited operator accounts', async () => {
  const {databaseUrl,origin} = disposableTarget(process.env)
  const db = new Client({connectionString:databaseUrl})
  await db.connect()
  try {
    const publishable = await verifiedPublishableKey(db, origin)
    const request = (path, method, body, token) => fetch(new URL(path,origin), {method,
      headers:{'content-type':'application/json','x-publishable-api-key':publishable,...(token && {authorization:'Bearer '+token})},
      ...(body && {body:JSON.stringify(body)})})
    const login = async (path,credentials) => {
      const r = await request(path,'POST',credentials)
      assert.equal(r.status,200,path)
      return (await r.json()).token
    }
    for (const path of ['/auth/customer/merchant-emailpass','/auth/user/merchant-emailpass',
      '/auth/merchant_applicant/emailpass','/auth/unknown/merchant-emailpass']) {
      const credentials = { email:randomBytes(10).toString('hex')+'@example.test', password:randomBytes(20).toString('hex') }
      const r = await request(path+'/register','POST',credentials)
      assert.ok([403,404].includes(r.status),path)
    }
    for (const role of ['customer','user']) {
      const email = role+'-'+randomBytes(8).toString('hex')+'@example.test'
      const native = {email,password:randomBytes(20).toString('hex')}
      const applicant = {email,password:randomBytes(20).toString('hex')}
      const nativePath = '/auth/'+role+'/emailpass'
      let nativeToken
      if (role === 'customer') {
        const registration = await login(nativePath+'/register',native)
        assert.equal((await request('/store/customers','POST',{email},registration)).status,200)
        nativeToken = await login(nativePath,native)
      } else nativeToken = await createOperator(db,origin,email,native.password)

      await login(applicantLogin+'/register',applicant)
      // Registration can stop after credential creation. A later login resumes setup.
      const credential = await login(applicantLogin,applicant)
      assert.equal((await request('/merchant/applicant','GET',null,credential)).status,401)
      const calls = await Promise.all([1,2].map(()=>request('/merchant/applicant','POST',{},credential)))
      for (const call of calls) assert.equal(call.status,200)
      const ids = await Promise.all(calls.map(async call=>(await call.json()).applicant.id))
      assert.equal(ids[0],ids[1])
      const bound = await login(applicantLogin,applicant)
      const me = await request('/merchant/applicant','GET',null,bound)
      assert.equal(me.status,200)
      assert.equal((await me.json()).applicant.id,ids[0])

      const accountPath = role === 'customer' ? '/store/customers/me' : '/admin/users/me'
      assert.equal((await request(accountPath,'GET',null,nativeToken)).status,200)
      assert.equal((await request(accountPath,'GET',null,bound)).status,401)
      assert.equal((await request('/merchant/applicant','GET',null,nativeToken)).status,401)
      assert.equal((await request(nativePath,'POST',applicant)).status,401)
      assert.equal((await request(applicantLogin,'POST',native)).status,401)
      const identities = await db.query('select provider,auth_identity_id from provider_identity where entity_id=$1 order by provider',[email])
      assert.deepEqual(identities.rows.map(row=>row.provider),['emailpass','merchant-emailpass'])
      assert.notEqual(identities.rows[0].auth_identity_id,identities.rows[1].auth_identity_id)
    }
  } finally { await db.end() }
})
