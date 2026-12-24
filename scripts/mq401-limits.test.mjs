// MQ-401-0 W2: what each POST route does with an oversized body, and whether anything limits the request rate. Runs only
// inside the worker that scripts/mq401-runner.mjs starts, on profile "main". `rule` is the expected behaviour of the row's
// class; `gap.seen` is what a recorded defect shows today. The runner exit rule: a new gap or a vanished gap fails.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { test } from 'node:test'
import { harness } from './c6-fixtures.mjs'
import { verdict } from './mq401-runner.mjs'

const store = 'http://127.0.0.1:8000'
const api = 'http://127.0.0.1:19001'
const KB = 1024
const sizes = [50 * KB, 150 * KB, 1536 * KB]

// Class "declared": [path, bytes of the sizeLimit in apps/backend/src/api/middlewares.ts].
const declared = [
  ['/internal/buyer/session', KB], ['/internal/buyer/transfer', KB], ['/merchant/applicant/activation', 2 * KB],
  ['/merchant/applicant/presentation', 16 * KB], ['/merchant/applicant/publication', 16 * KB], ['/merchant/applicant/publication/1', KB],
  ['/merchant/applicant/quote-request', 8 * KB], ['/merchant/applicant/quote-request/withdraw', KB],
  ['/admin/supplier/imports', 512 * KB], ['/admin/supplier/requests/x/retry', 2 * KB], ['/admin/supplier/mappings', 4 * KB],
  ['/admin/supplier/mappings/x/adopt', 2 * KB], ['/admin/supplier/mappings/x/approve', 2 * KB],
  ['/admin/supplier/mappings/x/cost', 2 * KB], ['/admin/supplier/mappings/x/retire', 2 * KB],
]
// Class "framework default": [path, who]. No limit is declared here; the accepted size is measured and recorded.
const framework = [
  ['/merchant/applicant', 'none'], ['/merchant/applicant/preview', 'none'], ['/hooks/payment/mq-sim_mq-sim', 'none'],
  ['/auth/customer/emailpass', 'none'], ['/auth/user/emailpass', 'none'], ['/store/carts', 'store'], ['/admin/products', 'admin'],
  ['/store/carts/x/complete', 'store'], ['/store/supplier-proof/carts/x/complete', 'store'],
  ['/store/orders/x/transfer/request', 'buyer'], ['/store/orders/x/transfer/accept', 'buyer'],
  ['/store/orders/x/transfer/decline', 'buyer'], ['/store/orders/x/transfer/cancel', 'buyer'],
]
// Class "no limit": the Next route handlers, which read the whole form.
const unlimited = ['/store/cart/action', '/store/checkout/action', '/store/account/sign-in/action']

// Framework-default behaviour and gaps are filled from measurement.
const recorded = {}
const gaps = {}

const rows = Object.fromEntries([
  ...declared.map(([path]) => [path, { rule:{ over:413, underRefused:false } }]),
  ...framework.map(([path]) => [path, { rule:recorded[path] ?? {} }]),
  ...unlimited.map(path => [path, { rule:{ large:413 } }]),
  ['merchant server action', { rule:recorded['merchant server action'] ?? {} }],
  ['request rate', { rule:{ limited:true } }],
  ['side effects', { rule:{ changed:[] } }],
])
for (const [name, gap] of Object.entries(gaps)) rows[name].gap = gap

// Declare a body length and send no body. A parser that applies a limit refuses a longer declaration at once and waits for a
// shorter one; a route that reads no body answers both at once. This holds even where an error handler rewrites the status.
// "waits" means no response within STALL_MS; the socket is destroyed either way. The elapsed time is recorded beside it.
const STALL_MS = 3000
const declaredOnly = (url, headers, length) => new Promise(resolve => {
  const started = Date.now()
  const probe = request(url, { method:'POST', headers:{ ...headers, 'content-length':length } })
  const done = answer => { clearTimeout(timer); resolve({ answer, ms:Date.now() - started }); probe.destroy() }
  const timer = setTimeout(() => done('waits'), STALL_MS)
  probe.on('response', response => done(response.statusCode))
  probe.on('error', () => done('connection closed'))
  probe.flushHeaders()
})

test('every POST route of the source has a row', () => {
  const walk = root => readdirSync(root, { withFileTypes:true }).flatMap(entry =>
    entry.isDirectory() ? walk(`${root}/${entry.name}`) : entry.name === 'route.ts' ? [`${root}/${entry.name}`] : [])
  const paths = [...declared.map(([path]) => path), ...framework.map(([path]) => path), ...unlimited]
  const missing = ['apps/storefront/src/app', 'apps/backend/src/api'].flatMap(root => walk(root)
    .filter(file => /export (async function|const) POST\b/.test(readFileSync(file, 'utf8')))
    .filter(file => {
      const shape = new RegExp('^' + file.slice(root.length, -'/route.ts'.length).replace(/\[[^\]]+\]/g, '[^/]+') + '$')
      return !paths.some(path => shape.test(path))
    }))
  assert.deepEqual(missing, [])
})

test('oversized bodies and request rate match the table', async () => {
  const h = await harness()
  try {
    const headersFor = { none:{}, store:{ 'x-publishable-api-key':h.facts.publishableKey }, admin:h.admin, buyer:await h.buyerHeaders() }
    // Row counts of every table, so a refused or ignored body is seen to leave nothing behind.
    const counts = async () => {
      const tables = await h.rows(`select schemaname as s, tablename as t from pg_tables where schemaname not in ('pg_catalog', 'information_schema') order by 1, 2`)
      const found = {}
      for (const { s, t } of tables) found[`${s}.${t}`] = (await h.rows(`select count(*)::int as n from "${s}"."${t}"`))[0].n
      return found
    }
    const before = await counts()
    const status = async (url, headers, body) => {
      try {
        const response = await fetch(url, { method:'POST', redirect:'manual', headers, body, signal:AbortSignal.timeout(60000) })
        await response.body?.cancel()
        return response.status
      } catch { return 'connection closed' }
    }
    const json = bytes => JSON.stringify({ mq401:'x'.repeat(bytes) })
    const observed = {}
    for (const [path, limit] of declared) {
      const headers = { 'content-type':'application/json', ...(path.startsWith('/admin') ? h.admin : {}) }
      const answer = await fetch(api + path, { method:'POST', headers, body:json(limit + KB), signal:AbortSignal.timeout(60000) })
      const over = await declaredOnly(api + path, headers, limit + KB), under = await declaredOnly(api + path, headers, Math.floor(limit / 2))
      observed[path] = { over:answer.status, answered:(await answer.text()).slice(0, 80),
        underRefused:await status(api + path, headers, json(Math.floor(limit / 2))) === 413,
        at1536kb:await status(api + path, headers, json(1536 * KB)),
        declaredOver:over.answer, declaredOverMs:over.ms, declaredUnder:under.answer, declaredUnderMs:under.ms }
    }
    for (const [path, who] of framework) {
      const headers = { 'content-type':'application/json', ...headersFor[who] }
      observed[path] = {}
      for (const size of sizes) observed[path][`${size / KB}kb`] = await status(api + path, headers, json(size))
    }
    for (const path of unlimited) {
      const headers = { origin:store, 'content-type':'application/x-www-form-urlencoded' }
      observed[path] = { large:await status(store + path, headers, 'mq401=' + 'x'.repeat(6144 * KB)) }
    }
    // A server action is addressed by the ID in the build's manifest.
    const manifest = 'apps/storefront/.next/server/server-reference-manifest.json'
    assert.ok(existsSync(manifest), 'the storefront build has no server action manifest')
    const [action] = Object.keys(JSON.parse(readFileSync(manifest, 'utf8')).node)
    observed['merchant server action'] = {}
    for (const size of sizes) {
      observed['merchant server action'][`${size / KB}kb`] = await status(store + '/sign-in',
        { origin:store, 'next-action':action, 'content-type':'text/plain;charset=UTF-8' }, JSON.stringify(['x'.repeat(size)]))
    }
    // A short burst on a public read and on password sign-in. A limit would answer 429.
    const burst = await Promise.all([
      ...Array.from({ length:100 }, () => fetch(api + '/store/regions', { headers:headersFor.store }).then(r => r.status)),
      ...Array.from({ length:30 }, () => status(api + '/auth/customer/emailpass', { 'content-type':'application/json' },
        JSON.stringify({ email:'mq401-nobody@example.test', password:'wrong-password' }))),
    ])
    observed['request rate'] = { limited:burst.includes(429) }
    await new Promise(resolve => setTimeout(resolve, 5000)) // the webhook is handled after it is answered
    const after = await counts()
    observed['side effects'] = { changed:Object.keys(after).filter(name => after[name] !== before[name])
      .map(name => `${name} ${after[name] - before[name]}`) }
    writeFileSync('/tmp/results/limits.json', JSON.stringify(observed, null, 1))
    const problems = verdict(rows, observed, { ignoreGaps:process.env.MQ401_IGNORE_GAPS === 'yes' })
    assert.equal(problems.length, 0, '\n' + problems.join('\n'))
  } finally { await h.close() }
})
