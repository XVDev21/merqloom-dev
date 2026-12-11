import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { disposableTarget, verifiedPublishableKey } from './disposable-test-backend.mjs'
import { createOperator } from './native-admin-test-helper.mjs'

const require = createRequire(new URL('../apps/storefront/package.json',import.meta.url))
const { Client } = require('pg')
const applicantLogin = '/auth/merchant_applicant/merchant-emailpass'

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
