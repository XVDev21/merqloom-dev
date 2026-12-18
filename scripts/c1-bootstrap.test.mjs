import assert from 'node:assert/strict'
import test from 'node:test'
import pg from '../apps/storefront/node_modules/pg/lib/index.js'

test('isolated PH cart prices come from native USD amounts', async () => {
  assert.equal(process.env.MERQLOOM_C1_DISPOSABLE, 'yes')
  const origin = new URL(process.env.MERQLOOM_C1_ORIGIN)
  assert.equal(origin.origin, 'http://127.0.0.1:9000')
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL })
  await db.connect()
  try {
    const { rows: [target] } = await db.query("select current_database() as name, current_setting('merqloom.c1_disposable', true) as disposable")
    assert.deepEqual(target, { name: 'mq_c1_s1a_green', disposable: 'enabled' })
    const { rows: [key] } = await db.query("select token from api_key where type='publishable' and deleted_at is null and revoked_at is null")
    const { rows: [region] } = await db.query("select id, currency_code from region where deleted_at is null")
    assert.equal(region.currency_code, 'usd')
    const request = (path, body) => fetch(new URL(path, origin), {
      headers: { 'x-publishable-api-key': key.token, 'content-type': 'application/json' },
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    })
    const variant = async currency => {
      const response = await request('/store/products?' + new URLSearchParams({
        handle: 'c1-price-' + currency, region_id: region.id, fields: 'id,*variants.calculated_price',
      }))
      assert.equal(response.status, 200)
      const { products } = await response.json()
      return products[0].variants[0]
    }
    const usd = await variant('usd')
    assert.equal(usd.calculated_price.currency_code, 'usd')
    assert.equal(usd.calculated_price.calculated_amount, 12.34)
    const php = await variant('php')
    assert.equal(php.calculated_price ?? null, null)
    const cart = candidate => request('/store/carts', {
      region_id: region.id, items: [{ variant_id: candidate.id, quantity: 2 }],
    })
    const accepted = await cart(usd)
    assert.equal(accepted.status, 200)
    const result = (await accepted.json()).cart
    assert.equal(result.currency_code, 'usd')
    assert.equal(result.item_subtotal, 24.68)
    const rejected = await cart(php)
    assert.ok(rejected.status >= 400 && rejected.status < 500)
  } finally {
    await db.end()
  }
})
