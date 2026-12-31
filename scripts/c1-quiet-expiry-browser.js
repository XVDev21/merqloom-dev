// C1-P3: the buyer's store link lapses while order completion is in flight and nothing else touches the browser or
// server until the late response arrives. Setup is in docs/verification/C1-QUIET-EXPIRY.md. Per case:
//   playwright-cli goto 'http://127.0.0.1:8000/store?case=arm&run=<unique>'
//   playwright-cli run-code --filename=scripts/c1-quiet-expiry-browser.js
//   (quiet only: move the link's expiresAt a few seconds ahead)
//   playwright-cli goto 'http://127.0.0.1:8000/store/checkout?review=1&case=quiet&run=<same>&expires=<epoch seconds>'
//   playwright-cli run-code --filename=scripts/c1-quiet-expiry-browser.js
// `case=control` in place of quiet places the same held order with the link left valid.
// It reports what it saw, and fails with every finding if anything of the departed buyer is shown.
async page => {
  const url = new URL(page.url())
  const base = url.origin
  const scenario = url.searchParams.get('case')
  const run = url.searchParams.get('run') ?? 'p3'
  const expires = Number(url.searchParams.get('expires')) * 1000
  const hold = 17000
  const check = (value, message) => { if (!value) throw new Error(message) }
  const findings = []
  const seen = []
  let identity = null

  const wire = async context => {
    await context.route(target => target.pathname === '/store/account/auth/login', async route => {
      const response = await route.fetch({ maxRedirects: 0 })
      const authorize = new URL(response.headers().location)
      check(authorize.origin === 'https://buyer.example.test', 'Login must go to the synthetic issuer')
      const back = new URL(authorize.searchParams.get('redirect_uri'))
      back.searchParams.set('state', authorize.searchParams.get('state'))
      back.searchParams.set('code', btoa(JSON.stringify({ sub: run + '|' + identity, email: `${run}-${identity}@example.test`,
        nonce: authorize.searchParams.get('nonce') })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'))
      await route.fulfill({ response, status: 302, headers: { ...response.headers(), location: back.href } })
    })
  }
  const open = async (surface, route) => {
    await surface.goto(base + route)
    await surface.locator('main h1').waitFor()
  }
  // SETTINGS: a sign-in with nothing to move lands on the account page; `null` accepts the saved-cart page too, for a buyer
  // whose browser still holds another session's cookie.
  const signIn = async (surface, who, landing = '/store/account') => {
    identity = who
    await surface.goto(base + '/store/account/auth/login')
    await surface.waitForURL(target => landing ? target.pathname === landing : ['/store/account', '/store/account/saved-cart'].includes(target.pathname))
    await surface.locator('main h1').waitFor()
  }
  const addCart = async (surface, variant) => {
    await open(surface, '/store/desk-tray')
    await surface.getByRole('link', { name: variant }).click()
    await surface.getByRole('button', { name: `Add ${variant} to cart` }).click()
    if (!['/store/cart', '/store/checkout'].includes(new URL(surface.url()).pathname)) await surface.locator('[data-cart-toast] a').click()
    await surface.waitForURL(target => target.pathname === '/store/cart' || target.pathname === '/store/checkout')
    await surface.locator('main h1').waitFor()
  }

  const departed = `Walnut|Order status pending|Check your order|Check order status|Order placed|View confirmation|` +
    `Test order confirmed|Receipt #|Order #|private@example\\.test|${run}-a@`
  // A fresh guest cart has prices of its own.
  const private_ = new RegExp(departed + '|PHP\\s')
  const ownPrices = new RegExp(departed)
  const inspect = async (surface, who, pattern = private_) => {
    const found = (await surface.locator('main').innerText()).match(pattern)?.[0]
    if (found) findings.push(`${who}: saw "${found}"`)
  }
  const look = async (surface, who) => {
    for (const route of ['/store/cart', '/store/checkout', '/store/confirmation', '/store/account', '/store/account/saved-cart']) {
      await open(surface, route)
      await inspect(surface, `${who} ${route}`)
    }
  }
  const replay = async (surface, who) => {
    await surface.request.post(base + '/store/checkout/action', { form: { action: 'complete' }, headers: { origin: base }, maxRedirects: 0 })
    await open(surface, '/store/confirmation')
    await inspect(surface, `${who} replayed completion`)
  }
  const freshGuest = async (surface, who) => {
    await addCart(surface, 'Natural')
    const landed = new URL(surface.url())
    seen.push(`${who} add: ${landed.pathname}${landed.search}`)
    if (landed.pathname !== '/store/cart' || landed.searchParams.has('error') || !await surface.getByText('Natural', { exact: true }).count()) {
      findings.push(`${who}: fresh guest add refused (${landed.pathname}${landed.search})`)
    } else await inspect(surface, `${who} fresh cart`, ownPrices)
  }
  const another = async (cookies, verify) => {
    const context = await page.context().browser().newContext()
    await wire(context)
    await context.addCookies(cookies)
    try { await verify(await context.newPage()) }
    finally { await context.close() }
  }
  // Places the order with completion held, and touches nothing until the browser has rendered the answer.
  const placeHeld = async () => {
    const armed = await page.request.post('http://127.0.0.1:9100/__delay?ms=' + hold)
    check(armed.status() === 204, 'Hold fixture is not running')
    const times = {}
    const post = request => request.method() === 'POST' && new URL(request.url()).pathname === '/store/checkout/action'
    page.on('request', request => { if (post(request)) times.sent = Date.now() })
    page.on('response', response => { if (post(response.request())) times.answered = Date.now() })
    await page.getByRole('button', { name: 'Place test order' }).click({ timeout: 60000 })
    await page.waitForURL(target => target.pathname !== '/store/checkout/action' && !target.searchParams.has('review'))
    await page.locator('main h1').waitFor()
    check(times.sent && times.answered - times.sent >= hold, 'The completion was not held')
    return times
  }

  await wire(page.context())
  await page.setViewportSize({ width: 390, height: 844 })

  if (scenario === 'arm') {
    await page.context().clearCookies()
    await signIn(page, 'a')
    await addCart(page, 'Walnut')
    await open(page, '/store/checkout')
    for (const [label, value] of [['Email', 'private@example.test'], ['First name', 'Fixture'], ['Last name', 'Buyer'],
      ['Street address', '1 Sample Road'], ['City', 'Makati'], ['Postal code', '1200']]) await page.getByLabel(label).fill(value)
    await page.getByRole('button', { name: 'Review order' }).click()
    await page.getByRole('button', { name: 'Place test order' }).waitFor()
    return 'case arm passed'
  }
  check(scenario === 'quiet' || scenario === 'control', 'Unknown case')
  await page.getByRole('button', { name: 'Place test order' }).waitFor()
  const jar = await page.context().cookies()
  const staleGuest = jar.filter(cookie => cookie.name !== 'merqloom_store_account')

  if (scenario === 'control') {
    await placeHeld()
    await page.getByRole('heading', { name: 'Test order confirmed' }).waitFor()
    return 'case control passed'
  }

  check(expires - Date.now() > 3000, 'The link must still be valid when the order is placed')
  const times = await placeHeld()
  check(times.sent < expires - 500, 'The request was not pending before the link expired')
  check(times.answered > expires + 500, 'The answer arrived before the link expired')
  seen.push(`request pending ${((expires - times.sent) / 1000).toFixed(1)}s before expiry, answered ${((times.answered - expires) / 1000).toFixed(1)}s after`)
  const first = new URL(page.url())
  seen.push(`first late page: ${first.pathname}${first.search} "${await page.locator('main h1').innerText()}"`)
  await inspect(page, 'first late response')
  await page.screenshot({ path: `.playwright-cli/p3-${run}-first-late.png`, fullPage: true })

  await look(page, 'stale SDK cookie,')
  await another(jar, async surface => {
    await replay(surface, 'stale cookies,')
    await look(surface, 'stale cookies')
  })
  await page.context().clearCookies({ name: 'merqloom_store_account' })
  await look(page, 'anonymous')
  await another(staleGuest, async surface => {
    await signIn(surface, 'b', null)
    await look(surface, 'buyer B')
    await replay(surface, 'buyer B,')
  })
  // Adds come last: a copy of the old cookie can share the server session, and its cart would colour the checks above.
  await freshGuest(page, 'same browser, anonymous')
  await another(jar, surface => freshGuest(surface, 'stale SDK cookie'))
  check(!findings.length, `${findings.length} findings\n` + findings.concat(seen).join('\n'))
  return 'case quiet passed\n' + seen.join('\n')
}
