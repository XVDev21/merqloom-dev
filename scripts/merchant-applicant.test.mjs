import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { parseEnv } from 'node:util'
import { createOperator } from './native-admin-test-helper.mjs'

const require = createRequire(new URL('../apps/storefront/package.json',import.meta.url))
const { Client } = require('pg')
const origin = process.env.MQ204_TEST_ORIGIN
const applicantLogin = '/auth/merchant_applicant/merchant-emailpass'

test('native applicant identities coexist with buyer and invited operator accounts', async () => {
  assert.equal(process.env.MQ204_TEST_DISPOSABLE, 'yes')
  assert.equal(process.env.DATABASE_URL, process.env.MQ204_TEST_DATABASE_URL)
  const db = new Client({connectionString:process.env.DATABASE_URL})
  await db.connect()
  try {
    const {rows} = await db.query("select current_setting('merqloom.mq204_import_test',true) as marker")
    assert.equal(rows[0].marker,'enabled')
    const publishable = process.env.MEDUSA_PUBLISHABLE_KEY ||
      parseEnv(readFileSync('apps/storefront/.env.local','utf8')).MEDUSA_PUBLISHABLE_KEY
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
      const r = await request(path+'/register','POST',{})
      assert.ok([400,403,404].includes(r.status),path)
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
