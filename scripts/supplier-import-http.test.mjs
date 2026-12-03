import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { createOperator } from './native-admin-test-helper.mjs'
import { disposableOwnerFile } from './supplier-test-owner.mjs'

const require = createRequire(new URL('../apps/storefront/package.json', import.meta.url))
const {Client} = require('pg')
function disposableImportTarget(env) {
  assert.equal(env.MQ204_TEST_DISPOSABLE, 'yes', 'verify disposable MQ-204 backend and database first')
  assert.ok(env.MQ204_TEST_DATABASE_URL && env.DATABASE_URL === env.MQ204_TEST_DATABASE_URL,
    'explicitly select the disposable database for both the test and native CLI')
  const origin = new URL(env.MQ204_TEST_ORIGIN ?? 'invalid')
  assert.ok(origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && origin.port && origin.href === `${origin.origin}/`,
    'select the disposable loopback backend')
  return { databaseUrl:env.MQ204_TEST_DATABASE_URL, origin:origin.origin }
}

test('supplier import verification refuses an unspecified or mismatched test environment', () => {
  assert.throws(() => disposableImportTarget({}), /verify disposable/)
  assert.throws(() => disposableImportTarget({MQ204_TEST_DISPOSABLE:'yes', DATABASE_URL:'retained', MQ204_TEST_DATABASE_URL:'disposable'}), /explicitly select/)
  assert.throws(() => disposableOwnerFile('mq204-owner.json', {
    MQ204_TEST_BINDING_DIR:'/run/test', MERQLOOM_SUPPLIER_OWNER_FILE:'/run/provisioned-owner.json',
  }), /dedicated disposable/)
})

test('supplier import Admin routes require a user and return bounded sanitized audit', {timeout:120000}, async () => {
  const {databaseUrl, origin} = disposableImportTarget(process.env)
  const {set:setBinding, remove:removeBinding} = disposableOwnerFile('mq204-owner.json')
  const suffix = randomBytes(6).toString('hex'), db = new Client({connectionString:databaseUrl})
  await db.connect()
  try {
    const marker = await db.query("select current_setting('merqloom.mq204_import_test', true) as marker")
    assert.equal(marker.rows[0].marker, 'enabled', 'database must be marked disposable before any HTTP or file mutations')
    const publishableKey = (await db.query("select token from api_key where title='Default Publishable API Key' and type='publishable' and revoked_at is null and deleted_at is null")).rows[0]?.token
    const regionId = (await db.query("select id from region where currency_code='php' and deleted_at is null")).rows[0]?.id
    assert.ok(publishableKey && regionId)
    const baseline = await fetch(`${origin}/store/regions`, {headers:{'x-publishable-api-key':publishableKey}})
    assert.equal(baseline.status, 200, 'the loopback API recognizes the disposable database key')
    assert.ok((await baseline.json()).regions.some(region => region.id === regionId), 'the API serves the disposable database region')
    const supplier = await db.query("select id from supplier where code='fictional-north' and deleted_at is null")
    assert.equal(supplier.rows.length, 1)
    const supplierId = supplier.rows[0].id
    const body = {supplierId, idempotencyKey:`http-${suffix}`, csv:'external_sku,variant_sku,quantity,observed_at\n'}
    const request = (path, {token, payload, raw, headers} = {}) => fetch(`${origin}/admin/supplier/imports${path}`, {
      method:payload || raw ? 'POST' : 'GET', headers:{'content-type':'application/json', ...(token && {authorization:`Bearer ${token}`}), ...headers},
      ...((payload || raw) && {body:raw ?? JSON.stringify(payload)}),
    })
    const count = async () => (await db.query('select count(*)::int as n from supplier_import_run')).rows[0].n
    const before = await count()
    assert.ok([401,403].includes((await request('',{payload:body})).status))
    const guest = await request('/sirun_missing')
    assert.equal(guest.status, 401)
    assert.equal(guest.headers.get('cache-control'), 'private, no-store')
    const customerEmail = `customer-${suffix}@example.test`, password = randomBytes(24).toString('base64url')
    const customer = await fetch(`${origin}/auth/customer/emailpass/register`, {method:'POST',
      headers:{'content-type':'application/json'}, body:JSON.stringify({email:customerEmail,password})})
    assert.equal(customer.status, 200)
    const customerToken = (await customer.json()).token
    assert.ok(customerToken)
    const created = await fetch(`${origin}/store/customers`, {method:'POST',
      headers:{'content-type':'application/json', authorization:`Bearer ${customerToken}`, 'x-publishable-api-key':publishableKey},
      body:JSON.stringify({email:customerEmail, first_name:'Demo', last_name:'Customer'})})
    assert.equal(created.status, 200)
    const login = await fetch(`${origin}/auth/customer/emailpass`, {method:'POST', headers:{'content-type':'application/json'},
      body:JSON.stringify({email:customerEmail,password})})
    assert.equal(login.status, 200)
    const customerBearer = (await login.json()).token
    assert.ok([401,403].includes((await request('',{token:customerBearer,payload:body})).status))
    assert.ok([401,403].includes((await request('/sirun_missing',{token:customerBearer})).status))
    assert.equal(await count(), before, 'rejected principals create no audit or commerce writes')
    const email = `operator-${suffix}@example.test`
    const token = await createOperator(db, origin, email, password)
    const unbound = await request('',{token,payload:body})
    assert.equal(unbound.status, 403, 'an authenticated Admin has no grant by default')
    assert.equal(unbound.headers.get('cache-control'), 'private, no-store')
    assert.equal(await count(), before)
    const one = async (sql, values = []) => (await db.query(sql, values)).rows[0].id
    const ownerId = await one('select id from "user" where email=$1 and deleted_at is null', [email])
    const binding = { ownerId, adminOrigin:origin,
      storeId:await one('select id from store where deleted_at is null'),
      channelIds:[await one('select id from sales_channel where deleted_at is null order by id limit 1')],
      sources:[{supplierId, locationId:await one("select id from stock_location where name='Fictional North supplier stock' and deleted_at is null")}],
      permissions:['read','import'],
    }
    setBinding({...binding, storeId:'store_unbound'})
    assert.equal((await request('/sirun_missing',{token})).status, 403)
    setBinding({...binding, permissions:['read']})
    const session = await fetch(`${origin}/auth/session`, {method:'POST',headers:{authorization:`Bearer ${token}`}})
    assert.ok(session.ok)
    const cookie = session.headers.get('set-cookie')?.split(';')[0]
    assert.ok(cookie)
    assert.equal((await request('/sirun_missing',{headers:{cookie}})).status, 404)
    assert.equal((await request('',{headers:{cookie,origin},payload:body})).status, 403)
    assert.equal(await count(), before)
    setBinding(binding)
    assert.equal((await request('',{headers:{cookie,origin:'https://foreign.example.test'},payload:body})).status, 403)
    const foreign = await one("insert into supplier (id,code,name) values ($1,$2,'Private foreign supplier') returning id",
      [`sup_foreign${suffix}`,`foreign-${suffix}`])
    const foreignRun = await one("insert into supplier_import_run (id,supplier_id,idempotency_key,payload_hash,status) values ($1,$2,'foreign','private-sentinel','succeeded') returning id",
      [`sirun_foreign${suffix}`,foreign])
    const foreignDetail = await request(`/${foreignRun}`,{token})
    const unknownDetail = await request('/sirun_missing',{token})
    assert.equal(foreignDetail.status, 404)
    assert.equal(foreignDetail.headers.get('cache-control'), 'private, no-store')
    assert.deepEqual(await foreignDetail.json(), await unknownDetail.json())
    assert.equal((await request('',{token,payload:{...body,supplierId:foreign}})).status, 404)
    const secretKey = await fetch(`${origin}/admin/api-keys`, {method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},
      body:JSON.stringify({title:`Disposable key ${suffix}`,type:'secret'})})
    assert.equal(secretKey.status, 200)
    const key = (await secretKey.json()).api_key.token
    assert.ok(key)
    const authorization = `Basic ${Buffer.from(`${key}:`).toString('base64')}`
    assert.ok([401,403].includes((await request('/sirun_missing',{headers:{authorization}})).status))
    const invalidJson = await request('',{token,raw:'MQ202_PRIVATE_MALFORMED_JSON_SENTINEL'})
    assert.equal(invalidJson.status, 400)
    assert.doesNotMatch(await invalidJson.text(), /MQ202_PRIVATE_MALFORMED_JSON_SENTINEL/)
    await db.query(`create or replace function mq202_http_failure() returns trigger language plpgsql as $$
      begin raise exception 'MQ202_PRIVATE_DATABASE_SENTINEL'; end $$`)
    await db.query('create trigger mq202_http_failure before insert on supplier_import_run for each row execute function mq202_http_failure()')
    try {
      const failure = await request('',{token,payload:{...body,idempotencyKey:`failure-${suffix}`}})
      assert.equal(failure.status, 500)
      assert.doesNotMatch(await failure.text(), /MQ202_PRIVATE_DATABASE_SENTINEL|external_sku/)
    } finally {
      await db.query('drop trigger if exists mq202_http_failure on supplier_import_run')
      await db.query('drop function if exists mq202_http_failure()')
    }
    const imported = {...body, csv:`${body.csv}POUCH-NATURAL,MQ-SUPPLIER-POUCH,6,${new Date().toISOString()}\n`}
    const accepted = await request('',{headers:{cookie,origin},payload:imported})
    assert.equal(accepted.status, 200)
    assert.equal(accepted.headers.get('cache-control'), 'private, no-store')
    const result = await accepted.json()
    assert.equal(result.run.status, 'succeeded')
    assert.equal(result.run.rowCount, 1)
    assert.doesNotMatch(JSON.stringify(result), /external_sku|idempotencyKey|payload_hash|supplier_id/)
    const fetched = await request(`/${result.run.id}`,{token})
    assert.equal(fetched.status, 200)
    assert.deepEqual(await fetched.json(), result)
    const overview = await fetch(`${origin}/admin/supplier/overview`, {headers:{authorization:`Bearer ${token}`}})
    assert.equal(overview.status, 200)
    const overviewData = await overview.json()
    assert.ok(overviewData.imports.some(run => run.id === result.run.id))
    assert.ok(!overviewData.imports.some(run => run.id === foreignRun))
    assert.equal(overviewData.sources[0].freshness.reason, 'FRESH')
    assert.deepEqual(overviewData.requests, [])
    assert.equal(overviewData.proofAvailable, false)
    await db.query("update supplier_import_run set error_code='MQ204_PRIVATE_AUDIT_SENTINEL' where id=$1", [result.run.id])
    try {
      const privateRun = await request(`/${result.run.id}`,{token})
      assert.equal((await privateRun.json()).run.error.code, 'IMPORT_FAILED')
    } finally {
      await db.query('update supplier_import_run set error_code=null where id=$1', [result.run.id])
    }
    assert.doesNotMatch(JSON.stringify(overviewData), /private-sentinel|payload_hash|external_sku/)
    assert.ok([401,403].includes((await request(`/${result.run.id}`,{token:customerBearer})).status))
    assert.equal((await request('',{token,payload:imported})).status, 200)
    assert.equal((await request('',{token,payload:body})).status, 409)
    const sentinel = 'MQ202_PRIVATE_CSV_SENTINEL'
    const rejected = await request('',{token,payload:{...body,idempotencyKey:`bad-${suffix}`,
      csv:`${body.csv}${sentinel},UNAPPROVED,5,2026-01-01T00:00:00Z\n`}})
    assert.equal(rejected.status, 422)
    assert.doesNotMatch(JSON.stringify(await rejected.json()), new RegExp(sentinel))
    const large = await request('',{token,payload:{...body,idempotencyKey:`large-${suffix}`,csv:'a'.repeat(256*1024+1)}})
    assert.equal(large.status, 422)
    assert.equal((await large.json()).run.error.code, 'FILE_TOO_LARGE')
    const oversized = await request('',{token,raw:JSON.stringify({...body,csv:'a'.repeat(512*1024)})})
    assert.equal(oversized.status, 413)
    setBinding({...binding, permissions:[]})
    assert.equal((await request('',{headers:{cookie,origin},payload:body})).status, 403, 'revocation affects the current session')
    const storeHeaders = {'x-publishable-api-key':publishableKey}
    const supplierStock = await db.query("select il.stocked_quantity from inventory_level il join stock_location sl on sl.id=il.location_id where sl.name='Fictional North supplier stock' and il.deleted_at is null")
    assert.equal(supplierStock.rows.length, 1)
    assert.equal(Number(supplierStock.rows[0].stocked_quantity), 6, 'workflow fixture populated only the isolated supplier location')
    const regions = await (await fetch(`${origin}/store/regions`,{headers:storeHeaders})).json()
    const region = regions.regions.find(item => item.currency_code === 'php')
    assert.ok(region)
    const query = new URLSearchParams({handle:'organizer-pouch',region_id:region.id,fields:'variants.sku,variants.inventory_quantity'})
    const products = await (await fetch(`${origin}/store/products?${query}`,{headers:storeHeaders})).json()
    const pouch = products.products.flatMap(product => product.variants).find(variant => variant.sku === 'MQ-SUPPLIER-POUCH')
    assert.equal(pouch.inventory_quantity, 0, 'supplier location is outside the Store stock path')
    if (process.env.MQ202_BACKEND_LOG) {
      assert.doesNotMatch(readFileSync(process.env.MQ202_BACKEND_LOG,'utf8'), /MQ202_PRIVATE_(CSV|DATABASE|MALFORMED_JSON)_SENTINEL/,
        'CSV values and database errors stay out of backend output')
    }
  } finally {
    removeBinding()
    await db.end()
  }
})
