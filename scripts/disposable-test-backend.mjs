import assert from 'node:assert/strict'

export function disposableTarget(env) {
  assert.equal(env.MQ204_TEST_DISPOSABLE, 'yes', 'verify disposable MQ-204 backend and database first')
  assert.ok(env.MQ204_TEST_DATABASE_URL && env.DATABASE_URL === env.MQ204_TEST_DATABASE_URL,
    'explicitly select the disposable database for both the test and native CLI')
  const origin = new URL(env.MQ204_TEST_ORIGIN ?? 'invalid')
  assert.ok(origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && origin.port && origin.href === `${origin.origin}/`,
    'select the disposable loopback backend')
  return { databaseUrl:env.MQ204_TEST_DATABASE_URL, origin:origin.origin }
}

export async function verifiedPublishableKey(db, origin, get=fetch) {
  const marker = await db.query("select current_setting('merqloom.mq204_import_test', true) as marker")
  assert.equal(marker.rows[0].marker, 'enabled', 'database must be marked disposable before any HTTP or file mutations')
  const publishableKey = (await db.query("select token from api_key where title='Default Publishable API Key' and type='publishable' and revoked_at is null and deleted_at is null")).rows[0]?.token
  const regionId = (await db.query("select id from region where currency_code='php' and deleted_at is null")).rows[0]?.id
  assert.ok(publishableKey && regionId)
  const baseline = await get(`${origin}/store/regions`, {method:'GET', redirect:'error', headers:{'x-publishable-api-key':publishableKey}})
  assert.equal(baseline.status, 200, 'the loopback API recognizes the disposable database key')
  assert.ok((await baseline.json()).regions.some(region => region.id === regionId), 'the API serves the disposable database region')
  return publishableKey
}
