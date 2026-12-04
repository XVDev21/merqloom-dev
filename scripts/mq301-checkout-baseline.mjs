import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { performance } from 'node:perf_hooks'

assert.equal(
  process.env.MQ301_DISPOSABLE,
  'yes',
  'verify the private disposable fixture before measuring checkout',
)
const { Client } = createRequire(
  new URL('../apps/storefront/package.json', import.meta.url),
)('pg')
const database = new URL(process.env.DATABASE_URL)
assert.equal(database.hostname, 'postgres')
assert.equal(database.pathname, '/merqloom_mq301')
const log = process.env.MQ301_BACKEND_LOG
assert.ok(log?.startsWith('/run/mq301/'))
const origin = 'http://127.0.0.1:18000'
const db = new Client({ connectionString: database.href })
const rows = []
const contact = {
  email: 'baseline-buyer@example.test',
  first_name: 'Baseline',
  last_name: 'Buyer',
  address_1: '1 Test Street',
  city: 'Makati',
  postal_code: '1200',
}

async function countSql() {
  const {
    rows: [{ calls }],
  } =
    await db.query(`select coalesce(sum(calls),0)::int as calls from pg_stat_statements
    where toplevel and dbid=(select oid from pg_database where datname=current_database())
      and query not like '%pg_stat_statements%'`)
  return calls
}

async function probe(stage, lines, request) {
  const offset = statSync(log).size
  const before = await countSql()
  const start = performance.now()
  const response = await request()
  const body = await response.text()
  const elapsedMs = Math.round(performance.now() - start)
  const statements = (await countSql()) - before
  const calls = {}
  for (const line of readFileSync(log)
    .subarray(offset)
    .toString()
    .split('\n')) {
    if (!line.startsWith('{')) continue
    const entry = JSON.parse(line)
    if (entry.event !== 'medusa_http') continue
    const name = entry.method + ' ' + entry.route
    calls[name] = (calls[name] ?? 0) + 1
  }
  rows.push({
    stage,
    lines,
    status: response.status,
    elapsedMs,
    statements,
    medusaCalls: calls,
  })
  return { response, body }
}

async function post(path, form, cookie) {
  return fetch(origin + path, {
    method: 'POST',
    redirect: 'manual',
    headers: { origin, ...(cookie && { cookie }) },
    body: new URLSearchParams(form),
  })
}

async function cart(skus) {
  let cookie
  for (const [sku, handle] of skus) {
    const { rows: variants } = await db.query(
      'select id from product_variant where sku=$1 and deleted_at is null',
      [sku],
    )
    assert.equal(variants.length, 1)
    const response = await post(
      '/store/cart/action',
      { action: 'add', handle, variant_id: variants[0].id, quantity: '1' },
      cookie,
    )
    assert.equal(response.status, 303)
    assert.match(response.headers.get('location'), /notice=updated/)
    cookie ||= response.headers.get('set-cookie')?.split(';')[0]
    assert.ok(cookie)
    await response.body?.cancel()
  }
  return cookie
}

await db.connect()
try {
  assert.equal(
    (await db.query('select current_database()')).rows[0].current_database,
    'merqloom_mq301',
  )
  assert.equal(
    (
      await db.query(
        'select count(*)::int as orders from order_cart where deleted_at is null',
      )
    ).rows[0].orders,
    0,
    'start with an unused fixture database',
  )
  const tray = ['MQ-DIRECT-TRAY', 'desk-tray']
  const multi = [
    tray,
    ['MQ-UX003-CABLE-KEEPER', 'cable-keeper'],
    ['MQ-UX003-DESK-MAT', 'felt-desk-mat'],
  ]
  for (const [stage, path] of [
    ['Platform', '/'],
    ['catalog', '/store'],
    ['PDP', '/store/desk-tray'],
  ]) {
    const { response } = await probe(stage, 0, () => fetch(origin + path))
    assert.equal(response.status, 200)
  }
  for (const skus of [[tray], multi]) {
    const cookie = await cart(skus)
    const lines = skus.length
    const get = (path) =>
      fetch(origin + path, { headers: { cookie }, redirect: 'manual' })
    const first = await probe('checkout details', lines, () =>
      get('/store/checkout'),
    )
    assert.equal(first.response.status, 200)
    const ready = await probe('prepare', lines, () =>
      post('/store/checkout/action', { action: 'prepare', ...contact }, cookie),
    )
    assert.match(ready.response.headers.get('location'), /review=1/)
    const review = await probe('review', lines, () =>
      get('/store/checkout?review=1'),
    )
    assert.equal(review.response.status, 200)
    const complete = await probe('place order', lines, () =>
      post('/store/checkout/action', { action: 'complete' }, cookie),
    )
    assert.match(complete.response.headers.get('location'), /confirmation/)
    const receipt = await probe('confirmation', lines, () =>
      get('/store/confirmation'),
    )
    assert.ok(receipt.body.includes('Test order confirmed'))
  }
  const {
    rows: [{ orders }],
  } = await db.query(
    'select count(*)::int as orders from order_cart where deleted_at is null',
  )
  assert.equal(orders, 2)
  console.log(
    JSON.stringify(
      { database: 'PostgreSQL 16', skuCount: 6, orders, rows },
      null,
      2,
    ),
  )
} finally {
  await db.end()
}
