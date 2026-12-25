#!/usr/bin/env node
// MQ-401-0 W4 helpers, inside the worker that scripts/mq401-runner.mjs starts. The counts themselves come from the
// unchanged scripts/mq301-checkout-baseline.mjs.
//   catalog <n>              grow the published catalog to n products through the Admin API
//   summary small|large      print the counts of one run
//   forward <from> <to>      a loopback TCP forward, so the lab script uses one origin on every profile
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import net from 'node:net'
import { backend, connect, fixture, markersPath } from './c6-fixtures.mjs'

async function catalog(target) {
  const { createOperator } = await import('./native-admin-test-helper.mjs')
  const email = `mq401-${randomBytes(6).toString('hex')}@mq401.example.test`
  const password = randomBytes(20).toString('hex')
  appendFileSync(markersPath, password + '\n')
  const db = await connect()
  let profile, have
  try {
    await createOperator(db, backend, email, password)
    ;({ rows:[profile] } = await db.query('select id from shipping_profile where deleted_at is null limit 1'))
    ;({ rows:[have] } = await db.query("select count(*)::int as n from product where deleted_at is null and status = 'published'"))
  } finally { await db.end() }
  const call = async (path, body, headers = {}) => {
    const response = await fetch(backend + path, { method:'POST', headers:{ 'content-type':'application/json', ...headers },
      body:JSON.stringify(body), signal:AbortSignal.timeout(300000) })
    const text = await response.text()
    assert.equal(response.status, 200, `${path} answered ${response.status} ${text.slice(0, 200)}`)
    return JSON.parse(text)
  }
  const authorization = 'Bearer ' + (await call('/auth/user/emailpass', { email, password })).token
  const create = Array.from({ length:target - have.n }, (_unused, index) => ({
    title:`Generated item ${index + 1}`, handle:`mq401-item-${index + 1}`, status:'published', shipping_profile_id:profile.id,
    sales_channels:[{ id:fixture().channelId }], options:[{ title:'Finish', values:['Natural'] }],
    variants:[{ title:'Natural', sku:`MQ401-${index + 1}`, options:{ Finish:'Natural' }, manage_inventory:false,
      prices:[{ currency_code:'php', amount:100 + (index % 50) }] }],
  }))
  for (let start = 0; start < create.length; start += 100) {
    await call('/admin/products/batch', { create:create.slice(start, start + 100) }, { authorization })
  }
  console.log(`catalog: ${have.n} products, ${create.length} generated, ${target} published`)
}

function summary(size) {
  const { rows } = JSON.parse(readFileSync(`/tmp/results/counts-${size}.json`, 'utf8'))
  for (const row of rows) {
    const calls = Object.values(row.medusaCalls).reduce((sum, n) => sum + n, 0)
    console.log(`counts ${size}: ${row.stage}, ${row.lines} lines: ${row.status}, ${calls} API calls, ${row.statements} SQL, ${row.elapsedMs} ms`)
  }
}

const [command, ...args] = process.argv.slice(2)
if (command === 'catalog') await catalog(Number(args[0]))
else if (command === 'summary') summary(args[0])
else if (command === 'forward') {
  net.createServer(client => {
    const upstream = net.connect(Number(args[1]), '127.0.0.1')
    client.pipe(upstream).pipe(client)
    client.on('error', () => upstream.destroy())
    upstream.on('error', () => client.destroy())
  }).listen(Number(args[0]), '127.0.0.1')
} else { console.error('Usage: node scripts/mq401-perf.mjs catalog <n> | summary <size> | forward <from> <to>'); process.exit(1) }
