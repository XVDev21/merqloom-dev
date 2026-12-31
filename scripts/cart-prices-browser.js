// B2-Q cart-prices browser spec. Phases come from globalThis.DXL: browser-1, browser-2a, browser-2b.
// SOURCE: the wire function and the sign-in helper below are copied verbatim from scripts/profile-browser.js at 6d4a41b
// (scripts/cart-prices-copy.test.mjs asserts the copy matches the source text; a change to either side fails that test).
// UNVERIFIED UNTIL THE LIVE RUN: the selectors come from the storefront source on 5b79c3f (scripts/cart-prices-selectors.mjs),
// not from a run. Nothing here has been executed. Each journey reports on its own: a failed journey does not hide another.
async page => {
  const { phase, side, store, handle, title, variantId, buyer, currency, before } = globalThis.DXL
  // The same synthetic buyer the --profile run uses (profile-browser.js). The money text is the storefront's money() (cart-native.ts).
  // The stack's currency (php in the non-commercial stack, usd in the commercial one), from the state file.
  const money = amount => new Intl.NumberFormat('en-PH', { style: 'currency', currency, currencyDisplay: 'code' }).format(amount)
  const context = page.context()
  const browser = context.browser()
  const journeys = {}
  const note = (name, ok, findings) => { journeys[name] = { ok, findings } }
  const attempt = async (name, body) => {
    try { await body() } catch (error) { note(name, false, [`${name}: ${error.message}`]) }
  }
  const surface = page
  surface.setDefaultTimeout(30000)
  // Copied verbatim from profile-browser.js: a failed expectation is a finding before the change and a thrown error after it.
  const findings = []
  const check = (value, message) => { if (!value) { if (before) findings.push(message); else throw new Error(message) } }
  // The synthetic issuer answers the authorize redirect; the storefront's own routes run for real.
  const wire = async context => {
    context.subject = null
    context.email = null
    await context.route(url => url.pathname === '/store/account/auth/logout', async route => {
      const response = await route.fetch({ maxRedirects: 0 })
      const issuer = new URL(response.headers().location)
      const back = issuer.searchParams.get('post_logout_redirect_uri') ?? issuer.searchParams.get('returnTo')
      await route.fulfill({ response, status: 302, headers: { ...response.headers(), location: back } })
    })
    await context.route(url => url.origin === store && url.pathname === '/store/account/auth/login', async route => {
      const response = await route.fetch({ maxRedirects: 0 })
      const authorize = new URL(response.headers().location, store)
      if (authorize.origin !== 'https://buyer.example.test') return route.fulfill({ response })
      const back = new URL(authorize.searchParams.get('redirect_uri'))
      back.searchParams.set('state', authorize.searchParams.get('state'))
      if (context.subject) {
        const claims = { sub: context.subject, email: context.email, nonce: authorize.searchParams.get('nonce') }
        back.searchParams.set('code', btoa(JSON.stringify(claims)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'))
      } else back.searchParams.set('error', 'access_denied')
      await route.fulfill({ response, status: 302, headers: { ...response.headers(), location: back.href } })
    })
  }
  const summary = surface => surface.locator('header summary', { hasText: /^Account$/ })
  const menu = surface => surface.locator('header details').filter({ has: surface.locator('summary', { hasText: /^Account$/ }) })
  const signIn = async (surface, email) => {
    await surface.goto(store + '/store/account')
    await summary(surface).click()
    await Promise.all([surface.waitForURL(url => url.pathname === '/store/account' && !url.pathname.includes('/auth/'), { timeout: 10000 }), menu(surface).getByRole('link', { name: 'Sign in', exact: true }).click()])
    await surface.getByRole('heading', { name: 'Your account', exact: true }).first().waitFor({ state: 'visible', timeout: 10000 })
    await summary(surface).click()
    check(await menu(surface).getByText(`Signed in as ${email}`).first().isVisible(), `not visibly signed in as ${email}`)
    await surface.keyboard.press('Escape')
  }
  // The same origin as the browser's own posts: the form handlers refuse a request whose Origin host is not the Host.
  const postForm = async (path, fields) => {
    const body = new URLSearchParams(fields)
    return context.request.post(store + path, { form: Object.fromEntries(body), headers: { origin: store }, maxRedirects: 0 })
  }
  // redirectForm answers an absolute URL: compare the path and query only.
  const locationOf = response => {
    const location = response.headers().location ?? ''
    if (!location) return ''
    const url = new URL(location, store)
    return url.pathname + url.search
  }
  const sees = (response, path) => response.status() === 303 && locationOf(response).startsWith(path)

  if (phase === 'browser-1') {
    await wire(context)
    context.subject = 'auth0|profile-p'
    context.email = 'profile-p@example.test'
    await attempt('sign-in', async () => { await signIn(surface, 'profile-p@example.test') })
    await attempt('add', async () => {
      await surface.goto(store + '/store/' + handle)
      // The quick-add form posts action=add, handle, variant_id and quantity to the cart action (quick-add-form.tsx).
      // The no-JS add: the enhanced quick-add answers JSON and does not navigate, so the form's own post is sent as a browser without JS would.
      const answer = await postForm('/store/cart/action', { action: 'add', handle, variant_id: variantId, quantity: '1' })
      const ok = sees(answer, '/store/cart?notice=updated')
      note('add', ok, ok ? [] : [`add: expected 303 to /store/cart?notice=updated, got ${answer.status()} ${locationOf(answer)}`])
    })
  }

  if (phase === 'browser-2a') {
    await wire(context)
    await surface.goto(store + '/store/cart')
    // The money text for the two prices of this run. Only this phase has the buyer's prices.
    const fromText = money(buyer.from), toText = money(buyer.to)
    await attempt('A', async () => {
      // Journey A: the notice appears exactly once, inside the changed line's block (the same rule as caseA in cart-prices-cases.mjs).
      // Rendered text, one string per cart line: React puts comments between the text and the amounts, and Intl puts a no-break space
      // between the code and the number, so both sides are normalised the same way (cart-prices-cases.mjs caseA).
      const norm = text => String(text).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()
      const notice = norm(`Price changed from ${fromText} to ${toText}`)
      const blocks = (await surface.locator('li').evaluateAll(items => items.map(item => item.innerText))).map(norm)
      const counts = blocks.map(block => block.split(notice).length - 1)
      const total = counts.reduce((sum, count) => sum + count, 0)
      const changed = blocks[counts.indexOf(1)] ?? ''
      const findings = []
      if (total === 0) findings.push('A: no price-change notice for the changed line')
      if (total > 1) findings.push(`A: the notice appears ${total} times, expected once`)
      if (total === 1 && !changed.includes(norm(title))) findings.push(`A: the notice is not inside the ${title} line`)
      note('A', findings.length === 0, findings)
    })
    await attempt('B', async () => {
      // Journey B: checkout prepare must answer error=prices. The read-back of nothing prepared is in db-2.
      // The six checkout fields (validation.ts checkoutFields) pass checkoutInput and invalidFields, so the gate is reached.
      const checkoutAnswer = { email: 'profile-p@example.test', first_name: 'Synthetic', last_name: 'Shopper', address_1: '1 Test Road', city: 'Test City', postal_code: '1000' }
      const answer = await postForm('/store/checkout/action', { action: 'prepare', ...checkoutAnswer })
      const ok = sees(answer, '/store/cart?error=prices')
      note('B', ok, ok ? [] : [`B: expected 303 to error=prices, got ${answer.status()} ${locationOf(answer)}`])
    })
    await attempt('D', async () => {
      // Journey D: a tampered confirmation value must be refused and change nothing.
      const answer = await postForm('/store/cart/action', { action: 'accept-prices', next: '/store/cart', prices: 'tampered=0' })
      const ok = sees(answer, '/store/cart?error=prices')
      note('D', ok, ok ? [] : [`D: expected 303 to error=prices, got ${answer.status()} ${locationOf(answer)}`])
    })
  }

  if (phase === 'browser-2b') {
    await wire(context)
    await surface.goto(store + '/store/cart')
    await attempt('C', async () => {
      // Journey C: the real confirmation, submitted as the page's own hidden prices input carries it.
      const token = await surface.locator('input[name="prices"]').first().inputValue()
      const answer = await postForm('/store/cart/action', { action: 'accept-prices', next: '/store/cart', prices: token })
      const ok = sees(answer, '/store/cart?notice=prices')
      note('C', ok, ok ? [] : [`C: expected 303 to notice=prices, got ${answer.status()} ${locationOf(answer)}`])
    })
  }

  const all = [...findings, ...Object.entries(journeys).flatMap(([name, value]) => value.findings)]
  // Exactly one result block, read by the runner. Before-side never asserts; after-side reports each journey on its own.
  return { phase, side, findings: all, seen: { journeys, before: Boolean(before) } }
}
