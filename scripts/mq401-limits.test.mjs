// MQ-401-0 W2: what each POST route does with an oversized body, and whether anything limits the request rate. Runs only
// inside the worker that scripts/mq401-runner.mjs starts, on profiles "main", "main origin" (F4 only) and "binding". `rule` is the expected behaviour of the row's
// class; `gap.seen` is what a recorded defect shows today. The runner exit rule: a new gap or a vanished gap fails.
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { harness } from './c6-fixtures.mjs'
import { verdict } from './mq401-runner.mjs'

const store = 'http://127.0.0.1:8000'
const api = 'http://127.0.0.1:19001'
const KB = 1024
const sizes = [50 * KB, 150 * KB, 1536 * KB]
// Merchant actions are capped at 64 KB (MQ-401-1 G-W2-2), so about 70 KB is just over.
const actionSizes = [50 * KB, 70 * KB, 1536 * KB]
// The storefront handlers share one 16 KB cap (MQ-401-1 G-W2-1).
const formCap = 16 * KB

// Class "declared": [path, bytes of the sizeLimit in apps/backend/src/api/middlewares.ts].
const declared = [
  ['/internal/buyer/session', KB], ['/internal/buyer/transfer', KB], ['/internal/buyer/orders', KB], ['/internal/buyer/cart', KB],
  ['/internal/buyer/cart/edit', KB], ['/internal/buyer/cart/outcome', KB], ['/internal/buyer/cart/totals', KB], ['/internal/buyer/profile', KB], ['/internal/buyer/saved', KB], ['/internal/buyer/addresses', 2 * KB], ['/merchant/applicant/activation', 2 * KB],
  ['/merchant/applicant/presentation', 16 * KB], ['/merchant/applicant/publication', 16 * KB], ['/merchant/applicant/publication/1', KB],
  ['/merchant/applicant/quote-request', 8 * KB], ['/merchant/applicant/quote-request/withdraw', KB],
  ['/store/supplier-application', 16 * KB],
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
// Class "storefront form": the Next route handlers. `under` is what each answers once it has parsed a harmless form.
const forms = [
  ['/store/cart/action', 'action=probe', '303 invalid'],
  ['/store/checkout/action', 'action=probe', '303 expired'],
  ['/store/account/sign-in/action', 'email=mq401-nobody%40example.test&password=wrong-password', '303 credentials'],
  // F4: without a configured storefront address the saved-cart retry refuses every POST (403) before reading its body. Its
  // cap is measured in profile "main origin" (originForms).
  ['/store/account/cart-lookup', 'probe=1', '403 null', 403],
  // PROFILE: the details form, the same way (originForms measures its cap).
  ['/store/account/profile/action', 'firstName=probe', '403 null', 403],
  // B1: the address book form and the saved items request refuse the same way, before reading a body.
  ['/store/account/addresses/action', 'action=probe', '403 null', 403],
  ['/store/account/saved', 'probe=1', '403 null', 403],
  // Off outside the supplier application proof (DX-P): it answers 404 before reading a body of any size.
  ['/start/supplier/apply/action', 'requestKey=probe', '404 null', 404],
]

// Declared-limit routes that are off in this profile answer 404 whatever the size: their limit is not exercised here.
const notExercised = ['/merchant/applicant/presentation', '/merchant/applicant/publication', '/merchant/applicant/publication/1',
  '/merchant/applicant/quote-request', '/merchant/applicant/quote-request/withdraw', '/admin/supplier/mappings',
  '/admin/supplier/mappings/x/adopt', '/admin/supplier/mappings/x/approve', '/admin/supplier/mappings/x/cost',
  '/admin/supplier/mappings/x/retire', '/store/supplier-application']
// The internal routes rewrite every client error, a 413 included, to their uniform 404 (middlewares.ts:261-272). The limit
// itself is observed on the binding profile below.
const masked = ['/internal/buyer/session', '/internal/buyer/transfer', '/internal/buyer/orders', '/internal/buyer/cart',
  '/internal/buyer/cart/edit', '/internal/buyer/cart/outcome', '/internal/buyer/cart/totals', '/internal/buyer/profile',
  '/internal/buyer/saved', '/internal/buyer/addresses']

// Framework-default behaviour as measured: the status for a 50 KB, 150 KB and 1.5 MB JSON body.
const sized = (a, b, c) => ({ '50kb':a, '150kb':b, '1536kb':c })
const recorded = {
  '/merchant/applicant':sized(401, 413, 413), '/merchant/applicant/preview':sized(404, 404, 404),
  '/hooks/payment/mq-sim_mq-sim':sized(200, 413, 413), '/auth/customer/emailpass':sized(401, 413, 413),
  '/auth/user/emailpass':sized(401, 413, 413), '/store/carts':sized(400, 413, 413), '/admin/products':sized(400, 413, 413),
  '/store/carts/x/complete':sized(404, 413, 413), '/store/supplier-proof/carts/x/complete':sized(401, 413, 413),
  ...Object.fromEntries(['request', 'accept', 'decline', 'cancel'].map(name => [`/store/orders/x/transfer/${name}`, sized(404, 404, 404)])),
}
const gaps = {
  // Next 16.5.3 answers an over-limit server action 500, not 413. The limit is explicit and nothing is written.
  'merchant server action':{ id:'G-W2-2 residual', seen:{ '70kb':500, '1536kb':500 } },
  'request rate':{ id:'G-W2-3', seen:{ limited:false } },
}

// A storefront form's rule: the answer once parsed, whole or streamed, and the answer past the shared cap.
const formRule = ([, , under, over = 413]) => ({ rule:{ under, chunkedUnder:under, over, chunkedOver:over, large:over } })

const rows = Object.fromEntries([
  ...declared.map(([path]) => {
    const over = notExercised.includes(path) || masked.includes(path) ? 404 : 413
    return [path, { rule:{ over, at1536kb:over, underRefused:false } }]
  }),
  ...framework.map(([path]) => [path, { rule:recorded[path] }]),
  ...forms.map(form => [form[0], formRule(form)]),
  ['merchant server action', { rule:{ '50kb':200, '70kb':413, '1536kb':413 } }],
  ['request rate', { rule:{ limited:true } }],
  ['side effects', { rule:{ changed:['public.payment_proof_refusal 1'] } }],
])
for (const [name, gap] of Object.entries(gaps)) rows[name].gap = gap

// F4 in profile "main origin" (APP_BASE_URL and the loopback flag set): the saved-cart retry answers the account page for
// anyone; without a signed-in buyer in a retry state it does nothing. Only this row runs there.
const originForms = [['/store/account/cart-lookup', 'probe=1', '303 null'], ['/store/account/profile/action', 'firstName=probe', '303 null']]

// Each profile runs its own tests and skips the others with a reason; an unknown profile fails instead of skipping all.
const part = process.env.MQ401_PART ?? 'main'
const only = name => ({ skip:part !== name && `runs in profile ${name}; this is ${part}` })
test('the limits profile is a known one', () => { assert.ok(['main', 'origin', 'binding'].includes(part), part) })
const main = only('main')

// A storefront form padded to a size, sent whole or as a stream with no declared length (a reader that only trusts
// Content-Length is seen), and what it answered.
const chunked = text => new ReadableStream({ start(controller) {
  const bytes = new TextEncoder().encode(text)
  for (let at = 0; at < bytes.length; at += KB) controller.enqueue(bytes.subarray(at, at + KB))
  controller.close()
} })
const post = async (path, fields, bytes, streamed) => {
  const prefix = fields + '&pad='
  const text = prefix + 'x'.repeat(bytes - prefix.length)
  try {
    const response = await fetch(store + path, { method:'POST', redirect:'manual', signal:AbortSignal.timeout(60000),
      headers:{ origin:store, 'content-type':'application/x-www-form-urlencoded' },
      ...(streamed ? { body:chunked(text), duplex:'half' } : { body:text }) })
    await response.body?.cancel()
    return { status:response.status, location:response.headers.get('location') }
  } catch { return { status:'connection closed' } }
}
const measureForm = async (path, fields) => {
  const parsed = async streamed => {
    const answer = await post(path, fields, formCap - 16, streamed)
    return `${answer.status} ${answer.location && new URL(answer.location).searchParams.get('error')}`
  }
  return { under:await parsed(false), chunkedUnder:await parsed(true),
    over:(await post(path, fields, formCap + 16, false)).status, chunkedOver:(await post(path, fields, 2 * formCap, true)).status,
    large:(await post(path, fields, 6144 * KB, false)).status }
}

test('every POST route of the source has a row', main, () => {
  const walk = root => readdirSync(root, { withFileTypes:true }).flatMap(entry =>
    entry.isDirectory() ? walk(`${root}/${entry.name}`) : entry.name === 'route.ts' ? [`${root}/${entry.name}`] : [])
  const paths = [...declared.map(([path]) => path), ...framework.map(([path]) => path), ...forms.map(([path]) => path)]
  const missing = ['apps/storefront/src/app', 'apps/backend/src/api'].flatMap(root => walk(root)
    .filter(file => /export (async function|const) POST\b/.test(readFileSync(file, 'utf8')))
    .filter(file => {
      const shape = new RegExp('^' + file.slice(root.length, -'/route.ts'.length).replace(/\[[^\]]+\]/g, '[^/]+') + '$')
      return !paths.some(path => shape.test(path))
    }))
  assert.deepEqual(missing, [])
})

test('oversized bodies and request rate match the table', main, async () => {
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
      observed[path] = { over:answer.status, answered:(await answer.text()).slice(0, 80),
        underRefused:await status(api + path, headers, json(Math.floor(limit / 2))) === 413,
        at1536kb:await status(api + path, headers, json(1536 * KB)) }
    }
    for (const [path, who] of framework) {
      const headers = { 'content-type':'application/json', ...headersFor[who] }
      observed[path] = {}
      for (const size of sizes) observed[path][`${size / KB}kb`] = await status(api + path, headers, json(size))
    }
    for (const [path, fields] of forms) observed[path] = await measureForm(path, fields)
    // A server action is addressed by the ID in the build's manifest.
    const manifest = 'apps/storefront/.next/server/server-reference-manifest.json'
    assert.ok(existsSync(manifest), 'the storefront build has no server action manifest')
    const [action] = Object.keys(JSON.parse(readFileSync(manifest, 'utf8')).node)
    observed['merchant server action'] = {}
    for (const size of actionSizes) {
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

// The internal binding route's status cannot show its limit, so a request that would succeed is padded past it. `{}` with
// spaces still parses as `{}`: an applied limit refuses it with the uniform 404, an ignored one answers with the customer.
test('the 1 KB limit of /internal/buyer/session holds against a request that would otherwise succeed',
  only('binding'), async () => {
    const send = async bytes => {
      const encoded = Buffer.from(JSON.stringify({ iss:process.env.MERQLOOM_C1_BINDING_ISSUER, sub:'mq401|' + randomBytes(8).toString('hex'),
        aud:'merqloom:buyer', purpose:'resolve', store:process.env.MERQLOOM_C1_BINDING_STORE,
        channel:process.env.MERQLOOM_C1_BINDING_CHANNEL, session:randomBytes(32).toString('hex'), nonce:randomBytes(32).toString('hex'),
        exp:Math.floor(Date.now() / 1000) + 50, email:`mq401-${randomBytes(6).toString('hex')}@mq401.example.test` })).toString('base64url')
      const mac = createHmac('sha256', Buffer.from(process.env.MERQLOOM_C1_BINDING_SECRET, 'hex')).update('v1.' + encoded).digest('hex')
      const response = await fetch(api + '/internal/buyer/session', { method:'POST', body:'{' + ' '.repeat(bytes - 2) + '}',
        headers:{ 'content-type':'application/json', authorization:`Merqloom-Buyer v1.${encoded}.${mac}` } })
      const body = await response.json()
      return { status:response.status, resolved:typeof body.customerId === 'string' }
    }
    const observed = { '500 bytes':await send(500), '2 KB':await send(2 * KB) }
    writeFileSync('/tmp/results/limits-binding.json', JSON.stringify(observed, null, 1))
    const problems = verdict({ '500 bytes':{ rule:{ status:200, resolved:true } }, '2 KB':{ rule:{ status:404, resolved:false } } }, observed)
    assert.equal(problems.length, 0, '\n' + problems.join('\n'))
  })

test('the saved-cart retry form cap with the storefront address configured matches the table', only('origin'), async () => {
  const observed = {}
  for (const [path, fields] of originForms) observed[path] = await measureForm(path, fields)
  writeFileSync('/tmp/results/limits-origin.json', JSON.stringify(observed, null, 1))
  const problems = verdict(Object.fromEntries(originForms.map(form => [form[0], formRule(form)])), observed)
  assert.equal(problems.length, 0, '\n' + problems.join('\n'))
})
