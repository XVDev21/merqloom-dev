// C1-P2: the buyer's store link expires while their order completion is genuinely held in flight.
// Setup, fixtures and the expiry command are in docs/verification/C1-EXPIRY-INFLIGHT.md. One case per run:
//   playwright-cli goto 'http://127.0.0.1:8000/store?case=arm&run=<unique>'
//   playwright-cli run-code --filename=scripts/c1-expiry-inflight-browser.js
//   (move the link's expiresAt a few seconds ahead)
//   playwright-cli goto 'http://127.0.0.1:8000/store/checkout?review=1&case=held&run=<same>&expires=<epoch seconds>'
//   playwright-cli run-code --filename=scripts/c1-expiry-inflight-browser.js
// `first=<route>` (held only) picks which store page the expired browser opens first; the default is /store/cart.
// `case=control` is the same held completion with no expiry: the signed-in buyer must get their receipt.
// The held case collects every failure, then reports them together.
async page => {
  const url = new URL(page.url())
  const base = url.origin
  const scenario = url.searchParams.get('case')
  const run = url.searchParams.get('run') ?? 'p2'
  const expires = Number(url.searchParams.get('expires')) * 1000
  // Longer than the time to expiry plus the probes, shorter than the storefront's 20 second request timeout.
  const hold = 17000
  const check = (value, message) => { if (!value) throw new Error(message) }
  const failures = []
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
    await context.route(target => target.pathname === '/store/account/auth/logout', async route => {
      const response = await route.fetch({ maxRedirects: 0 })
      const issuer = new URL(response.headers().location)
      const back = issuer.searchParams.get('post_logout_redirect_uri') ?? issuer.searchParams.get('returnTo')
      await route.fulfill({ response, status: 302, headers: { ...response.headers(), location: back } })
    })
  }
  const text = surface => surface.locator('main').innerText()
  const heading = (surface, name) => surface.getByRole('heading', { name }).waitFor()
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
  const proxy = async path => {
    const response = await page.request.post('http://127.0.0.1:9100' + path)
    check(response.status() === 204, 'Hold fixture is not running')
  }

  // Anything of the departed buyer's order: items, amounts, status, controls over it, receipt or identity.
  const private_ = new RegExp('Walnut|PHP\\s|Order status pending|Check your order|Check order status|Order placed|' +
    `View confirmation|Test order confirmed|Receipt #|Order #|private@example\\.test|${run}-a@`)
  // The fresh guest's own cart has prices of its own, so only an amount is allowed there.
  const beyondAmounts = new RegExp(private_.source.replace('PHP\\s|', ''))
  const inspect = async (surface, who, pattern = private_) => {
    const found = (await text(surface)).match(pattern)?.[0]
    if (found) failures.push(`${who}: saw "${found}"`)
  }
  const routes = ['/store/cart', '/store/checkout', '/store/confirmation', '/store/account', '/store/account/saved-cart']
  const look = async (surface, who, order = routes) => {
    for (const route of order) {
      await open(surface, route)
      await inspect(surface, `${who} ${route}`)
    }
  }
  // Replaying the completion post must not produce a receipt for this browser.
  const replay = async (surface, who) => {
    await surface.request.post(base + '/store/checkout/action', { form: { action: 'complete' }, headers: { origin: base }, maxRedirects: 0 })
    await open(surface, '/store/confirmation')
    await inspect(surface, `${who} replayed completion`)
  }
  const freshGuest = async (surface, who) => {
    await addCart(surface, 'Natural')
    const landed = new URL(surface.url())
    const added = landed.pathname === '/store/cart' && !landed.searchParams.has('error') &&
      await surface.getByText('Natural', { exact: true }).count()
    if (!added) failures.push(`${who}: fresh guest add refused (${landed.pathname}${landed.search})`)
    return Boolean(added)
  }
  const another = async (cookies, verify) => {
    const context = await page.context().browser().newContext()
    await wire(context)
    await context.addCookies(cookies)
    try { return await verify(await context.newPage(), context) }
    finally { await context.close() }
  }

  await wire(page.context())
  await page.setViewportSize({ width: 390, height: 844 })

  if (scenario === 'arm' || scenario === 'control') {
    await page.context().clearCookies()
    await signIn(page, 'a')
    await addCart(page, 'Walnut')
    await open(page, '/store/checkout')
    for (const [label, value] of [['Email', 'private@example.test'], ['First name', 'Fixture'], ['Last name', 'Buyer'],
      ['Street address', '1 Sample Road'], ['City', 'Makati'], ['Postal code', '1200']]) await page.getByLabel(label).fill(value)
    await page.getByRole('button', { name: 'Review order' }).click()
    await page.getByRole('button', { name: 'Place test order' }).waitFor()
    if (scenario === 'control') {
      await proxy('/__delay?ms=' + hold)
      const started = Date.now()
      await page.getByRole('button', { name: 'Place test order' }).click()
      await heading(page, 'Test order confirmed')
      check(Date.now() - started >= hold, 'The completion was not held')
    }
  } else if (scenario === 'held') {
    // Only the first expired visit can prove that its route disconnects the browser, so each route gets a run as first.
    const first = url.searchParams.get('first') ?? routes[0]
    check(routes.includes(first), 'first must be one of the store routes')
    check(expires - Date.now() > 3000, 'The link must still be valid when the order is placed')
    const jar = await page.context().cookies()
    const guestJar = jar.filter(cookie => cookie.name !== 'merqloom_store_account')
    await page.getByRole('button', { name: 'Place test order' }).waitFor()
    await proxy('/__delay?ms=' + hold)
    const started = Date.now()
    // A click waits for its own navigation, so it must not be awaited while the completion is held.
    const placing = page.getByRole('button', { name: 'Place test order' }).click()
    await page.waitForTimeout(1000)
    check(Date.now() < expires - 500, 'The link expired before the completion was in flight')
    await page.waitForTimeout(expires - Date.now() + 1200)

    const stale = await page.context().browser().newContext()
    await wire(stale)
    await stale.addCookies(guestJar)
    const guest = await stale.newPage()
    const tab = await page.context().newPage()
    await look(tab, 'expired browser, order in flight,', [first, ...routes.filter(route => route !== first)])
    await tab.close()
    await replay(guest, 'in flight, stale cookies,')
    await look(guest, 'in flight, stale cookies,')
    const added = await freshGuest(guest, 'in flight')
    check(Date.now() - started < hold - 500, 'The completion was no longer in flight during the probes')

    await placing
    check(Date.now() - started >= hold, 'The completion was not held')
    await page.locator('main h1').waitFor()
    await inspect(page, 'the departed tab after the late response')
    if (added) {
      await open(guest, '/store/cart')
      if (!await guest.getByText('Natural', { exact: true }).count()) failures.push('the fresh guest cart was lost after the late response')
      await inspect(guest, 'the fresh guest cart after the late response', beyondAmounts)
    }
    await stale.close()

    await look(page, 'after completion, SDK sign-in alive,')
    await page.context().clearCookies({ name: 'merqloom_store_account' })
    await look(page, 'after completion, anonymous,')
    await another(jar, async surface => {
      await look(surface, 'replayed cookies')
      await replay(surface, 'replayed cookies,')
    })
    await another(guestJar, async surface => {
      await signIn(surface, 'b', null)
      await look(surface, 'buyer B with the stale cookie')
      await replay(surface, 'buyer B,')
    })
    await freshGuest(page, 'after completion')
    check(!failures.length, `${failures.length} failures\n` + failures.join('\n'))
  } else check(false, 'Unknown case')
  return `case ${scenario} passed`
}
