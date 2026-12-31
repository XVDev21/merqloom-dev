// MQ-401-0 W3: cache and robots headers per route, on the production builds. Runs only inside the worker that
// scripts/mq401-runner.mjs starts, on profiles "main", "main origin" (F4 B5 only) and "plain". Row names are the IDs of the route table in
// docs/verification/MQ-401-0-AUDIT.md (section W3). A row's `rule` is the policy; `gap.seen` is a recorded residual. The
// runner exit rule: a new gap or a vanished gap fails.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { harness } from './c6-fixtures.mjs'
import { verdict } from './mq401-runner.mjs'

const store = 'http://127.0.0.1:8000'
const api = 'http://127.0.0.1:19001'

// Policy P1 and P3 of the audit. A JSON route needs no robots rule.
const page = status => ({ status, private:true, noStore:true, noindex:true })
const private_ = status => ({ status, private:true, noStore:true })
const open = status => ({ status, noindex:false })
// Public API answers: a header matcher that reaches them is a defect too.
const shared = status => ({ status, private:false, noStore:false, noindex:false })
const elsewhere = { origin:'https://elsewhere.example.test' }
const oversized = { body:'action=probe&pad=' + 'x'.repeat(32 * 1024) }
const presentation = status => ({ ...page(status), referrer:'no-referrer' })

// [row, method, path, who, rule, request]. {names} in a path are filled from the fixture.
const rows = [
  ['A1', 'GET', '/', 'none', open(200)],
  ['A2', 'GET', '/store', 'none', open(200)],
  ['A3', 'GET', '/store/desk-tray', 'none', open(200)],
  ['A4', 'GET', '/store/no-such-product', 'none', page(404)],
  ['A5', 'GET', '/store/support', 'none', open(200)],
  ['A6', 'GET', '/help', 'none', open(200)],
  ['A7', 'GET', '/help/no-such-guide', 'none', page(404)],
  ['A8', 'GET', '/roadmap', 'none', open(308)],
  ['A9', 'GET', '/store/account', 'cookie', page(200)],
  ['A9 saved', 'GET', '/store/account/saved-cart', 'cookie', page(307)],
  ['A10', 'GET', '/store/account/sign-in', 'none', page(200)],
  ['A11', 'GET', '/store/account/orders/{order}', 'cookie', page(200)],
  ['A11 history', 'GET', '/store/account/orders', 'cookie', page(404)],
  ['A11 addresses', 'GET', '/store/account/addresses', 'cookie', page(404)],
  ['A11 updates', 'GET', '/store/account/notifications', 'cookie', page(404)],
  ['A11 security', 'GET', '/store/account/security', 'cookie', page(307)],
  ['A12', 'GET', '/store/cart', 'cookie', page(200)],
  ['A12 review', 'GET', '/store/cart/review', 'cookie', page(200)],
  ['A13', 'GET', '/store/checkout', 'cookie', page(200)],
  ['A14', 'GET', '/store/confirmation', 'cookie', page(200)],
  // Buyer sign-in is not configured in this profile, so the Auth0 redirect itself is not exercised.
  ['A15', 'GET', '/store/account/auth/login', 'none', private_(503)],
  ['A15 recovery', 'GET', '/store/account/recovery', 'cookie', private_(307)],
  ['A15 origin', 'GET', '/shopper-redirect', 'none', private_(404)],
  ['A16', 'GET', '/merchant-auth', 'none', { status:404, private:true, noStore:true, noindex:true }],
  ['A17', 'GET', '/sign-in', 'none', page(200)],
  // The merchant and supplier entry pages (DX-1) are public and indexable like the landing page.
  ['A20', 'GET', '/start', 'none', open(200)],
  ['A21', 'GET', '/start/merchant', 'none', open(200)],
  ['A22', 'GET', '/start/supplier', 'none', open(200)],
  // A18 (the applicant pages inside their profile) is not exercised: these are the closed-profile answers, row A19.
  ['A19 onboarding', 'GET', '/onboarding', 'none', page(307)],
  ['A19 preview', 'GET', '/onboarding/preview', 'none', page(404)],
  ['A19 presentation', 'GET', '/onboarding/presentation', 'none', page(404)],
  ['A19 publish', 'GET', '/onboarding/publish', 'none', page(404)],
  ['A19 versions', 'GET', '/onboarding/publish/versions', 'none', page(404)],
  ['A19 version', 'GET', '/onboarding/publish/versions/1', 'none', page(404)],
  ['A19 quote', 'GET', '/onboarding/quote', 'none', page(404)],
  ['A20 supplier apply', 'GET', '/start/supplier/apply', 'none', page(404)],

  ['B1', 'POST', '/store/cart/action', 'cookie', private_(303)],
  ['B2', 'POST', '/store/checkout/action', 'cookie', private_(303)],
  ['B3', 'POST', '/store/account/sign-in/action', 'none', private_(303)],
  ['B1 oversized', 'POST', '/store/cart/action', 'cookie', private_(413), oversized],
  ['B2 oversized', 'POST', '/store/checkout/action', 'cookie', private_(413), oversized],
  ['B3 oversized', 'POST', '/store/account/sign-in/action', 'none', private_(413), oversized],
  ['B1 cross-origin', 'POST', '/store/cart/action', 'cookie', private_(403), elsewhere],
  ['B2 cross-origin', 'POST', '/store/checkout/action', 'cookie', private_(403), elsewhere],
  ['B3 cross-origin', 'POST', '/store/account/sign-in/action', 'none', private_(403), elsewhere],
  // F4: without a configured storefront address the saved-cart retry refuses every POST before reading it. The configured
  // answers are the originRows below, measured in profile "main origin".
  ['B5 unconfigured retry', 'POST', '/store/account/cart-lookup', 'cookie', private_(403)],
  ['B5 unconfigured oversized', 'POST', '/store/account/cart-lookup', 'cookie', private_(403), oversized],
  ['B5 cross-origin', 'POST', '/store/account/cart-lookup', 'cookie', private_(403), elsewhere],
  ['B5 GET', 'GET', '/store/account/cart-lookup', 'cookie', private_(405)],
  // PROFILE: the shopper's details form refuses every POST before reading it without a configured storefront address, like B5.
  ['B6 unconfigured profile', 'POST', '/store/account/profile/action', 'cookie', private_(403)],
  ['B6 unconfigured oversized', 'POST', '/store/account/profile/action', 'cookie', private_(403), oversized],
  ['B6 cross-origin', 'POST', '/store/account/profile/action', 'cookie', private_(403), elsewhere],
  ['B6 GET', 'GET', '/store/account/profile/action', 'cookie', private_(405)],
  ['B7 unconfigured address form', 'POST', '/store/account/addresses/action', 'cookie', private_(403)],
  ['B7 address form GET', 'GET', '/store/account/addresses/action', 'cookie', private_(405)],
  ['B8 unconfigured saved', 'POST', '/store/account/saved', 'cookie', private_(403)],
  ['B8 saved GET', 'GET', '/store/account/saved', 'cookie', private_(405)],
  ['B4 supplier apply', 'POST', '/start/supplier/apply/action', 'none', private_(404)],

  ['C1', 'GET', '{api}/store/shop-presentation', 'store', { status:404, private:false, noStore:true, referrer:'no-referrer' }],
  ['C2', 'GET', '{api}/merchant/applicant', 'none', private_(401)],
  ['C3', 'POST', '{api}/merchant/applicant', 'none', private_(401)],
  ['C4', 'GET', '{api}/merchant/applicant/activation', 'none', private_(401)],
  ['C5', 'GET', '{api}/merchant/applicant/setup', 'none', private_(404)],
  ['C6 presentation', 'GET', '{api}/merchant/applicant/presentation', 'none', presentation(404)],
  ['C6 preview', 'GET', '{api}/merchant/applicant/preview', 'none', presentation(404)],
  ['C7 list', 'GET', '{api}/merchant/applicant/publication', 'none', presentation(404)],
  ['C7 version', 'GET', '{api}/merchant/applicant/publication/1', 'none', presentation(404)],
  ['C8 request', 'GET', '{api}/merchant/applicant/quote-request', 'none', presentation(404)],
  ['C8 withdraw', 'POST', '{api}/merchant/applicant/quote-request/withdraw', 'none', presentation(404)],
  ['C9', 'POST', '{api}/internal/buyer/session', 'none', private_(404)],
  ['C10', 'POST', '{api}/internal/buyer/transfer', 'none', private_(404)],
  ['C10 orders', 'POST', '{api}/internal/buyer/orders', 'none', private_(404)],
  ['C10 cart', 'POST', '{api}/internal/buyer/cart', 'none', private_(404)],
  ['C10 cart edit', 'POST', '{api}/internal/buyer/cart/edit', 'none', private_(404)],
  ['C10 cart outcome', 'POST', '{api}/internal/buyer/cart/outcome', 'none', private_(404)],
  ['C10 cart totals', 'POST', '{api}/internal/buyer/cart/totals', 'none', private_(404)],
  ['C10 profile', 'POST', '{api}/internal/buyer/profile', 'none', private_(404)],
  ['C10 saved', 'POST', '{api}/internal/buyer/saved', 'none', private_(404)],
  ['C10 addresses', 'POST', '{api}/internal/buyer/addresses', 'none', private_(404)],
  ['C22 supplier application', 'POST', '{api}/store/supplier-application', 'store', private_(404)],
  ['C11 list', 'GET', '{api}/store/orders', 'buyer', private_(200)],
  ['C11 one', 'GET', '{api}/store/orders/{order}', 'buyer', private_(200)],
  ['C11 anonymous', 'GET', '{api}/store/orders/{order}', 'store', private_(404)],
  ['C11 transfer request', 'POST', '{api}/store/orders/{order}/transfer/request', 'buyer', private_(404)],
  ['C11 transfer accept', 'POST', '{api}/store/orders/{order}/transfer/accept', 'buyer', private_(404)],
  ['C11 transfer decline', 'POST', '{api}/store/orders/{order}/transfer/decline', 'buyer', private_(404)],
  ['C11 transfer cancel', 'POST', '{api}/store/orders/{order}/transfer/cancel', 'buyer', private_(404)],
  ['C12', 'POST', '{api}/store/carts/{cart}/complete', 'buyer', private_(404)],
  ['C13 complete', 'POST', '{api}/store/supplier-proof/carts/{cart}/complete', 'buyer', private_(200)],
  ['C13 availability', 'GET', '{api}/store/supplier-proof/availability', 'store', private_(404)],
  ['C14 overview', 'GET', '{api}/admin/supplier/overview', 'admin', private_(200)],
  ['C14 orders', 'GET', '{api}/admin/supplier/orders', 'admin', private_(200)],
  ['C14 request', 'GET', '{api}/admin/supplier/requests/{order}', 'admin', private_(200)],
  ['C14 import', 'GET', '{api}/admin/supplier/imports/{import}', 'admin', private_(200)],
  ['C14 imports', 'POST', '{api}/admin/supplier/imports', 'admin', private_(400)],
  ['C14 retry', 'POST', '{api}/admin/supplier/requests/{order}/retry', 'admin', private_(400)],
  ['C14 anonymous', 'GET', '{api}/admin/supplier/overview', 'none', private_(401)],
  ['C15 mappings', 'GET', '{api}/admin/supplier/mappings', 'admin', private_(404)],
  ['C15 mapping', 'GET', '{api}/admin/supplier/mappings/x', 'admin', private_(404)],
  ['C15 adopt', 'POST', '{api}/admin/supplier/mappings/x/adopt', 'admin', private_(404)],
  ['C15 approve', 'POST', '{api}/admin/supplier/mappings/x/approve', 'admin', private_(404)],
  ['C15 cost', 'POST', '{api}/admin/supplier/mappings/x/cost', 'admin', private_(404)],
  ['C15 retire', 'POST', '{api}/admin/supplier/mappings/x/retire', 'admin', private_(404)],
  ['C15 exceptions', 'GET', '{api}/admin/supplier/exceptions', 'admin', private_(404)],
  ['C16 order', 'GET', '{api}/admin/payment-proof/orders/{order}', 'admin', private_(200)],
  ['C16 session', 'GET', '{api}/admin/payment-proof/sessions/{session}', 'admin', private_(200)],
  ['C17', 'POST', '{api}/auth/customer/emailpass', 'none', private_(401)],
  ['C17 success', 'POST', '{api}/auth/customer/emailpass', 'none', private_(200), { credentials:true }],
  ['C18 create cart', 'POST', '{api}/store/carts', 'buyer', private_(200)],
  ['C18 cart', 'GET', '{api}/store/carts/{reader}', 'buyer', private_(200)],
  ['C18 customer', 'GET', '{api}/store/customers/me', 'buyer', private_(200)],
  ['C18 line item', 'POST', '{api}/store/carts/{reader}/line-items', 'buyer', private_(400)],
  ['C18 payment collection', 'POST', '{api}/store/payment-collections', 'buyer', private_(400)],
  ['C18 anonymous', 'GET', '{api}/store/customers/me', 'store', private_(401)],
  ['C19', 'GET', '{api}/store/regions', 'store', shared(200)],
  ['C19 products', 'GET', '{api}/store/products', 'store', shared(200)],
  ['C20 me', 'GET', '{api}/admin/users/me', 'admin', private_(200)],
  ['C20 orders', 'GET', '{api}/admin/orders', 'admin', private_(200)],
  ['C20 anonymous', 'GET', '{api}/admin/users/me', 'none', private_(401)],
  ['C20 ui', 'GET', '{api}/app', 'none', shared(200)],
  ['C21', 'GET', '{api}/health', 'none', shared(200)],
]
// Medusa's own admin authentication answers an anonymous /admin request before any of this app's middleware runs
// (router.js:155, authenticate-middleware.js:80), so no header middleware reaches it.
const gaps = { 'C20 anonymous':{ id:'G-W3-5 residual', seen:{ private:false, noStore:false } } }
const publicRows = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'C1', 'C19', 'C19 products', 'C21']

function files(root, names, found = []) {
  for (const entry of readdirSync(root, { withFileTypes:true })) {
    if (entry.isDirectory()) files(`${root}/${entry.name}`, names, found)
    else if (names.includes(entry.name)) found.push(`${root}/${entry.name}`)
  }
  return found
}
// A route file as a pattern: groups vanish, [id] is one segment, [[...x]] is any tail.
const pattern = (file, root) => new RegExp('^' + (file.slice(root.length).replace(/\/[^/]+$/, '').replace(/\/\([^)]*\)/g, '')
  .replace(/\/\[\[\.\.\.[^\]]+\]\]/g, '(/.*)?').replace(/\[[^\]]+\]/g, '[^/]+') || '/') + '$')

// F4 B5 in profile "main origin": the storefront address is configured (APP_BASE_URL and the loopback flag), so the retry is
// reached. Same rules as before; only these rows run there.
const originRows = [
  ['B5 saved-cart retry', 'POST', '/store/account/cart-lookup', 'cookie', private_(303)],
  ['B5 oversized', 'POST', '/store/account/cart-lookup', 'cookie', private_(413), oversized],
  ['B5 cross-origin', 'POST', '/store/account/cart-lookup', 'cookie', private_(403), elsewhere],
  ['B5 GET', 'GET', '/store/account/cart-lookup', 'cookie', private_(405)],
  // PROFILE: with the address configured, a POST without a current sign-in goes back to the account page.
  ['B6 profile', 'POST', '/store/account/profile/action', 'cookie', private_(303)],
  ['B6 oversized', 'POST', '/store/account/profile/action', 'cookie', private_(413), oversized],
  ['B6 origin cross-origin', 'POST', '/store/account/profile/action', 'cookie', private_(403), elsewhere],
  ['B6 origin GET', 'GET', '/store/account/profile/action', 'cookie', private_(405)],
]

// Each profile runs its own tests and skips the others with a reason; an unknown profile fails instead of skipping all.
const part = process.env.MQ401_PART ?? 'main'
const only = name => ({ skip:part !== name && `runs in profile ${name}; this is ${part}` })
test('the headers profile is a known one', () => { assert.ok(['main', 'origin', 'plain'].includes(part), part) })
// The plain profile has no supplier buyer key, which is the only way to reach the sign-in handler's 404.
const main = only('main')

// The storefront's own session: sign in, then keep one line in a cart. Returns the browser's cookie jar.
async function storefrontSession(h) {
  const jar = new Map()
  const post = async (path, form, origin = store) => {
    const response = await fetch(store + path, { method:'POST', redirect:'manual', body:new URLSearchParams(form),
      headers:{ origin, ...(jar.size && { cookie:[...jar].map(([k, v]) => `${k}=${v}`).join('; ') }) } })
    for (const value of response.headers.getSetCookie()) { const [name, ...rest] = value.split(';')[0].split('='); jar.set(name, rest.join('=')) }
    return response
  }
  const signed = await post('/store/account/sign-in/action', { email:h.facts.buyer.email, password:h.facts.buyer.password, next:'/store' })
  assert.equal(signed.headers.get('location')?.includes('error='), false, 'the storefront sign-in failed')
  const added = await post('/store/cart/action', { action:'add', handle:'organizer-pouch', variant_id:h.facts.variantId, quantity:'1' })
  assert.equal(added.headers.get('location')?.includes('error='), false,
    `the storefront add to cart answered ${added.status} ${added.headers.get('location')}`)
  return jar
}
const cookieOf = jar => ({ cookie:[...jar].map(([k, v]) => `${k}=${v}`).join('; ') })

test('the buyer sign-in handler answers 404 privately where buyer sign-in is off', only('plain'), async () => {
  const response = await fetch(store + '/store/account/sign-in/action', { method:'POST', redirect:'manual', body:'action=probe',
    headers:{ origin:store, 'content-type':'application/x-www-form-urlencoded' }, signal:AbortSignal.timeout(60000) })
  await response.body?.cancel()
  const cache = response.headers.get('cache-control') ?? ''
  const observed = { 'B3 off':{ status:response.status, private:/\bprivate\b/.test(cache), noStore:/\bno-store\b/.test(cache), cache } }
  writeFileSync('/tmp/results/headers-plain.json', JSON.stringify(observed, null, 1))
  const problems = verdict({ 'B3 off':{ rule:private_(404) } }, observed)
  assert.equal(problems.length, 0, '\n' + problems.join('\n'))
})

test('every page and route of the source has a row', main, () => {
  const paths = rows.map(([, , path]) => path.replace('{api}', '').replace(/\{[a-z]+\}/g, 'x'))
  const missing = [['apps/storefront/src/app', ['page.tsx', 'route.ts']], ['apps/backend/src/api', ['route.ts']]]
    .flatMap(([root, names]) => files(root, names).filter(file => !paths.some(path => pattern(file, root).test(path))))
  assert.deepEqual(missing, [])
})

test('cache and robots headers match the table', main, async () => {
  const h = await harness()
  try {
    const buyer = await h.buyerHeaders()
    const order = await h.openOrder(buyer)
    await h.send(order, 'captured')
    await h.captured(order)
    const open_ = await h.openCart(buyer)
    const [{ id:run }] = await h.rows('select id from supplier_import_run order by created_at desc limit 1')
    const reader = await h.openCart(buyer)
    const names = { order:order.orderId, cart:open_.cartId, reader:reader.cartId, session:order.session.id, import:run }

    const jar = await storefrontSession(h)
    const headersFor = {
      none:{}, admin:h.admin, buyer, store:{ 'x-publishable-api-key':h.facts.publishableKey }, cookie:cookieOf(jar),
    }
    const secrets = [h.facts.buyer.email, h.facts.buyer.password, h.admin.authorization.slice(7), buyer.authorization.slice(7),
      process.env.DATABASE_URL, process.env.JWT_SECRET, process.env.COOKIE_SECRET, process.env.MERQLOOM_CHECKOUT_SECRET, '/run/c6/', ...jar.values()]
    const observed = {}, leaks = []
    for (const [row, method, template, who, , request = {}] of rows) {
      const path = template.replace('{api}', api).replace(/\{([a-z]+)\}/g, (_all, name) => names[name])
      const url = path.startsWith('http') ? path : store + path
      const response = await fetch(url, { method, redirect:'manual', signal:AbortSignal.timeout(60000),
        headers:{ ...headersFor[who], ...(method === 'POST' && (url.startsWith(api) ? { 'content-type':'application/json' } : {
          origin:request.origin ?? store, 'content-type':'application/x-www-form-urlencoded' })) },
        body:method !== 'POST' ? undefined : request.credentials
          ? JSON.stringify({ email:h.facts.buyer.email, password:h.facts.buyer.password })
          : request.body ?? (url.startsWith(api) ? '{}' : 'action=probe') })
      const body = await response.text()
      const cache = response.headers.get('cache-control') ?? ''
      observed[row] = { status:response.status, private:/\bprivate\b/.test(cache), noStore:/\bno-store\b/.test(cache),
        noindex:/noindex/i.test(response.headers.get('x-robots-tag') ?? '') || /<meta[^>]+name="robots"[^>]+content="[^"]*noindex/i.test(body),
        referrer:response.headers.get('referrer-policy') ?? '', cache }
      if (publicRows.includes(row)) {
        const everything = body + JSON.stringify([...response.headers])
        for (const [index, secret] of secrets.entries()) if (secret && everything.includes(secret)) leaks.push(`${row}: value ${index}`)
        for (const shape of [/MERQLOOM_/, /error_code/, /\bat [^\n<>]{1,200}:\d+:\d+/]) if (shape.test(everything)) leaks.push(`${row}: ${shape}`)
      }
    }
    // B4, a merchant server action: the audit asks for its headers to be measured, not judged.
    const [action] = Object.keys(JSON.parse(readFileSync('apps/storefront/.next/server/server-reference-manifest.json', 'utf8')).node)
    const acted = await fetch(store + '/sign-in', { method:'POST', redirect:'manual', body:'[]',
      headers:{ origin:store, 'next-action':action, 'content-type':'text/plain;charset=UTF-8' } })
    await acted.body?.cancel()
    observed.B4 = { status:acted.status, cache:acted.headers.get('cache-control') ?? '' }

    // The public rows again with a signed-in buyer: nothing of that identity may be echoed.
    const [{ id:customer }] = await h.rows('select id from customer where email = $1 and has_account and deleted_at is null', [h.facts.buyer.email])
    for (const [row, method, template, who] of rows.filter(([row]) => publicRows.includes(row))) {
      const api_ = template.startsWith('{api}')
      const response = await fetch(api_ ? template.replace('{api}', api) : store + template, { method, redirect:'manual',
        headers:api_ ? { ...headersFor[who], ...buyer } : headersFor.cookie, signal:AbortSignal.timeout(60000) })
      const everything = await response.text() + JSON.stringify([...response.headers])
      for (const [index, secret] of [...secrets, customer].entries()) {
        if (secret && everything.includes(secret)) leaks.push(`${row} signed in: value ${index}`)
      }
    }
    writeFileSync('/tmp/results/headers.json', JSON.stringify(observed, null, 1))
    assert.deepEqual(leaks, [], 'a secret, session or identity value appears in a public response')
    const table = { ...Object.fromEntries(rows.map(([row, , , , rule]) => [row, { rule, gap:gaps[row] }])), B4:{ rule:{} } }
    const problems = verdict(table, observed, { ignoreGaps:process.env.MQ401_IGNORE_GAPS === 'yes' })
    assert.equal(problems.length, 0, '\n' + problems.join('\n'))
  } finally { await h.close() }
})

test('the saved-cart retry with the storefront address configured matches the table', only('origin'), async () => {
  const h = await harness()
  try {
    const jar = await storefrontSession(h)
    const observed = {}
    for (const [row, method, path, , , request = {}] of originRows) {
      const response = await fetch(store + path, { method, redirect:'manual', signal:AbortSignal.timeout(60000),
        headers:{ ...cookieOf(jar), ...(method === 'POST' && { origin:request.origin ?? store, 'content-type':'application/x-www-form-urlencoded' }) },
        body:method === 'POST' ? request.body ?? 'action=probe' : undefined })
      await response.body?.cancel()
      const cache = response.headers.get('cache-control') ?? ''
      observed[row] = { status:response.status, private:/\bprivate\b/.test(cache), noStore:/\bno-store\b/.test(cache), cache }
    }
    writeFileSync('/tmp/results/headers-origin.json', JSON.stringify(observed, null, 1))
    const problems = verdict(Object.fromEntries(originRows.map(([row, , , , rule]) => [row, { rule }])), observed)
    assert.equal(problems.length, 0, '\n' + problems.join('\n'))
  } finally { await h.close() }
})
