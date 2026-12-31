// C1-P1: after a buyer logs out or expires during an uncertain order, this browser must show nothing of it.
// Setup and fixtures are in docs/verification/C1-RECEIPT-PRIVACY-BROWSER.md. One case per run:
//   playwright-cli goto 'http://127.0.0.1:8000/store?case=<case>&run=<unique>'
//   playwright-cli run-code --filename=scripts/c1-receipt-privacy-browser.js
// Cases: control-guest, control-recovery, logout, expiry-arm then expiry-probe, late-logout.
// The privacy cases report every leak they find, then fail. Expiry also requires that a fresh guest can add to the cart.
async page => {
  const base = new URL(page.url()).origin
  const scenario = new URL(page.url()).searchParams.get('case')
  const run = new URL(page.url()).searchParams.get('run') ?? 'p1'
  const check = (value, message) => { if (!value) throw new Error(message) }
  const account = base + '/store/account'
  const leaks = []
  let identity = null

  const wire = async context => {
    await context.route(url => url.pathname === '/store/account/auth/login', async route => {
      const response = await route.fetch({ maxRedirects: 0 })
      const authorize = new URL(response.headers().location)
      check(authorize.origin === 'https://buyer.example.test', 'Login must go to the synthetic issuer')
      const back = new URL(authorize.searchParams.get('redirect_uri'))
      back.searchParams.set('state', authorize.searchParams.get('state'))
      back.searchParams.set('code', btoa(JSON.stringify({ sub: run + '|' + identity, email: `${run}-${identity}@example.test`,
        nonce: authorize.searchParams.get('nonce') })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'))
      await route.fulfill({ response, status: 302, headers: { ...response.headers(), location: back.href } })
    })
    await context.route(url => url.pathname === '/store/account/auth/logout', async route => {
      const response = await route.fetch({ maxRedirects: 0 })
      const issuer = new URL(response.headers().location)
      const back = issuer.searchParams.get('post_logout_redirect_uri') ?? issuer.searchParams.get('returnTo')
      await route.fulfill({ response, status: 302, headers: { ...response.headers(), location: back } })
    })
  }
  const text = surface => surface.locator('main').innerText()
  const heading = (surface, name) => surface.getByRole('heading', { name }).waitFor()
  // SETTINGS: a sign-in with nothing to move lands on the account page; `null` accepts the saved-cart page too, for a buyer
  // whose browser still holds an expired session's cookies.
  const signIn = async (surface, who, landing = '/store/account') => {
    identity = who
    await surface.goto(base + '/store/account/auth/login')
    await surface.waitForURL(url => landing ? url.pathname === landing : ['/store/account', '/store/account/saved-cart'].includes(url.pathname))
    await surface.locator('main h1').waitFor()
  }
  const signOut = async surface => {
    await surface.goto(account)
    await surface.getByRole('link', { name: 'Sign out' }).click()
    await surface.waitForURL(url => url.pathname === '/store/account')
    await surface.getByRole('link', { name: 'Sign in', exact: true }).waitFor()
  }
  const addCart = async surface => {
    await surface.goto(base + '/store/desk-tray')
    await surface.getByRole('link', { name: 'Walnut' }).click()
    await surface.getByRole('button', { name: 'Add Walnut to cart' }).click()
    if (!['/store/cart', '/store/checkout'].includes(new URL(surface.url()).pathname)) await surface.locator('[data-cart-toast] a').click()
    await surface.waitForURL(url => url.pathname === '/store/cart')
    await surface.getByText('Walnut', { exact: true }).waitFor()
  }
  const review = async surface => {
    await surface.goto(base + '/store/checkout')
    for (const [label, value] of [['Email', 'private@example.test'], ['First name', 'Fixture'], ['Last name', 'Buyer'],
      ['Street address', '1 Sample Road'], ['City', 'Makati'], ['Postal code', '1200']]) await surface.getByLabel(label).fill(value)
    await surface.getByRole('button', { name: 'Review order' }).click()
    await surface.getByRole('button', { name: 'Place test order' }).waitFor()
  }
  const holdFixture = async (surface, path) => {
    // The proxy listens on the storefront's loopback, which this browser shares.
    const response = await surface.request.post('http://127.0.0.1:9100' + path)
    check(response.status() === 204, 'Hold fixture is not running')
  }
  const reachUncertain = async surface => {
    await addCart(surface)
    await review(surface)
    await holdFixture(surface, '/__hold')
    await surface.getByRole('button', { name: 'Place test order' }).click()
    await heading(surface, 'Check your order')
  }

  // Anything of the departed buyer's order: items, amounts, status, controls over it, receipt or identity.
  const private_ = /Walnut|PHP\s|Order status pending|Check your order|Check order status|Order placed|View confirmation|Test order confirmed|Receipt #|Order #|private@example\.test/
  const everyRoute = ['/store/cart', '/store/checkout', '/store/confirmation', '/store/account', '/store/account/saved-cart']
  const look = async (surface, who, routes = everyRoute) => {
    for (const route of routes) {
      await surface.goto(base + route)
      await surface.locator('main h1').waitFor()
      const shown = await text(surface)
      const found = shown.match(private_)?.[0] ?? (new RegExp(`${run}-h\\d*@`).test(shown) ? 'buyer A identity' : null)
      if (found) leaks.push(`${who} ${route}: ${found}`)
    }
  }
  // A same-origin completion post must not produce a receipt for someone else.
  const forge = async (surface, who) => {
    await surface.request.post(base + '/store/checkout/action', { form: { action: 'complete' }, headers: { origin: base }, maxRedirects: 0 })
    await surface.goto(base + '/store/confirmation')
    await surface.locator('main h1').waitFor()
    if (private_.test(await text(surface))) leaks.push(`${who} forged completion: receipt or status`)
  }
  const inContext = async (cookies, who, verify) => {
    const context = await page.context().browser().newContext()
    try {
      await wire(context)
      if (cookies.length) await context.addCookies(cookies)
      await verify(await context.newPage(), who)
    } finally { await context.close() }
  }
  const afterDeparture = async jar => {
    await look(page, 'anonymous')
    await inContext(jar, 'replayed cookies', look)
    await signIn(page, 'i')
    await look(page, 'buyer B')
    await signOut(page)
    await inContext(jar, 'replayed cookies', forge)
    await forge(page, 'anonymous')
  }
  // Someone with no sign-in must be able to start a new cart straight away, without a reset.
  const freshGuest = async (surface, who) => {
    await surface.goto(base + '/store/desk-tray')
    await surface.getByRole('link', { name: 'Natural' }).click()
    await surface.getByRole('button', { name: 'Add Natural to cart' }).click()
    if (!['/store/cart', '/store/checkout'].includes(new URL(surface.url()).pathname)) await surface.locator('[data-cart-toast] a').click()
    await surface.waitForURL(url => url.pathname === '/store/cart' || url.pathname === '/store/checkout')
    await surface.locator('main h1').waitFor()
    const url = new URL(surface.url())
    if (url.pathname !== '/store/cart' || url.searchParams.has('error') || !(await surface.getByText('Natural', { exact: true }).count())) {
      leaks.push(`${who}: fresh guest add refused (${url.pathname}${url.search})`)
    }
  }
  const expiryStates = [
    { name: 'cart first', routes: ['/store/cart'] },
    { name: 'checkout first', routes: ['/store/checkout'] },
    { name: 'account first', routes: ['/store/account'] },
    { name: 'confirmation first', routes: ['/store/confirmation'] },
    { name: 'confirmation of a receipt first', routes: ['/store/confirmation'], completed: true },
    { name: 'cart then account', routes: ['/store/cart', '/store/account'] },
  ]
  const report = () => {
    check(!leaks.length, `${leaks.length} leaks\n` + leaks.join('\n'))
  }

  await wire(page.context())
  await page.setViewportSize({ width: 390, height: 844 })

  if (scenario === 'control-guest') {
    // A guest who never signed in keeps their own uncertain order, even through the logout route.
    await page.context().clearCookies()
    await reachUncertain(page)
    await page.goto(base + '/store/account/auth/logout')
    await page.goto(base + '/store/cart')
    await heading(page, 'Order status pending')
    await page.goto(base + '/store/checkout')
    await page.getByRole('button', { name: 'Check order status' }).click()
    await heading(page, 'Test order confirmed')
  } else if (scenario === 'control-recovery') {
    // A signed-in buyer who stays signed in recovers their own order.
    await page.context().clearCookies()
    await signIn(page, 'h')
    await reachUncertain(page)
    await page.goto(account)
    await page.goto(base + '/store/checkout')
    await page.getByRole('button', { name: 'Check order status' }).click()
    await heading(page, 'Test order confirmed')
  } else if (scenario === 'logout') {
    await page.context().clearCookies()
    await signIn(page, 'h')
    await reachUncertain(page)
    const jar = await page.context().cookies()
    await signOut(page)
    await page.goto(base + '/store/cart')
    await page.screenshot({ path: `.playwright-cli/p1-${run}-logout-anonymous-cart.png`, fullPage: true })
    await afterDeparture(jar)
    report()
  } else if (scenario === 'expiry-arm') {
    // Every first route gets its own buyer, order and browser, saved before anything can clear the server link.
    const states = []
    for (const [index, state] of expiryStates.entries()) {
      await inContext([], '', async surface => {
        await signIn(surface, 'h' + index)
        await reachUncertain(surface)
        if (state.completed) {
          await surface.getByRole('button', { name: 'Check order status' }).click()
          await heading(surface, 'Test order confirmed')
        }
        states.push({ ...state, jar: await surface.context().cookies() })
      })
    }
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), ['p1-expiry-' + run, JSON.stringify(states)])
  } else if (scenario === 'expiry-probe') {
    // The fixture moved every buyer link's expiry into the past. The sign-in cookies are deliberately left alive.
    const states = JSON.parse(await page.evaluate(key => localStorage.getItem(key), 'p1-expiry-' + run) ?? '[]')
    check(states.length === expiryStates.length, 'Run expiry-arm first')
    for (const { name, routes, jar } of states) {
      await inContext(jar, name, async surface => {
        await look(surface, `${name}: expired browser`, routes)
        await surface.context().clearCookies({ name: 'merqloom_store_account' })
        await look(surface, `${name}: anonymous afterwards`)
        await freshGuest(surface, name)
      })
      await inContext(jar, `${name}: replayed cookies`, look)
    }
    await inContext(states[0].jar, '', async surface => {
      await surface.context().clearCookies({ name: 'merqloom_store_account' })
      await signIn(surface, 'i', null)
      await look(surface, 'buyer B')
      await signOut(surface)
      await forge(surface, 'anonymous')
    })
    await inContext(states[1].jar, 'replayed cookies', forge)
    report()
  } else if (scenario === 'late-logout') {
    // Completion is still in flight, holding the session lock, when the buyer signs out in another tab.
    await page.context().clearCookies()
    await signIn(page, 'h')
    await addCart(page)
    await review(page)
    await holdFixture(page, '/__delay?ms=15000')
    // A click waits for its own navigation, so it must not be awaited while the completion is held.
    const started = Date.now()
    const placing = page.getByRole('button', { name: 'Place test order' }).click()
    await page.waitForTimeout(1500)
    const jar = await page.context().cookies()
    const tab = await page.context().newPage()
    await signOut(tab)
    await look(tab, 'anonymous before late completion')
    check(Date.now() - started < 14000, 'The completion was no longer in flight during the first probe')
    await placing
    // Proof the completion really was held until after the first probe.
    check(Date.now() - started >= 15000, 'The completion was not held')
    await page.waitForTimeout(1000)
    await page.locator('main h1').waitFor()
    if (private_.test(await text(page))) leaks.push('the departed tab after late completion: ' + (await text(page)).match(private_)[0])
    await tab.close()
    await afterDeparture(jar)
    report()
  } else check(false, 'Unknown case')
  return `case ${scenario} passed`
}
