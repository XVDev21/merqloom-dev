// SETTINGS (Q): the signed-in shopper's account identity and security, on /store/account only. One function expression: phases come from globalThis.DXL.
// Synthetic providers only: the unique settings subjects google-oauth2|settings-g and auth0|settings-p. Nothing types a password; the hosted reset is checked by href.
// On `before` (main) nothing is asserted: each check is recorded. On `after` (candidate) a failing check throws.
async page => {
  const { phase, side, before, store, out } = globalThis.DXL
  const browser = page.context().browser()
  const findings = [], seen = {}
  const widths = [390, 1280]
  const themes = ['light', 'dark']
  const check = (value, message) => { if (!value) { if (before) findings.push(message); else throw new Error(message) } }
  const where = surface => { try { return new URL(surface.url()).pathname } catch { return 'unknown' } }
  const run = async (name, journey) => {
    try { await journey() } catch (error) {
      if (!before) throw error
      findings.push(`${name}: ${error.message}`)
    }
  }

  // The synthetic issuer answers the authorize redirect in the spec, for the unique settings subject of each context.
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
  const open = async ({ width, theme }) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    await context.addInitScript(value => localStorage.setItem('merqloom-appearance', value), theme)
    await wire(context)
    const surface = await context.newPage()
    surface.setDefaultTimeout(30000)
    return { context, surface }
  }

  const summary = surface => surface.locator('header summary', { hasText: /^Account$/ })
  const menu = surface => surface.locator('header details').filter({ has: surface.locator('summary', { hasText: /^Account$/ }) })
  // Sign in from the account page. The landing is /store/account exactly; the signed-in heading is waited for before the menu is opened.
  const signIn = async (surface, email) => {
    await surface.goto(store + '/store/account')
    await summary(surface).click()
    await Promise.all([surface.waitForURL(url => url.pathname === '/store/account' && !url.pathname.includes('/auth/'), { timeout: 10000 }), menu(surface).getByRole('link', { name: 'Sign in', exact: true }).click()])
    check(where(surface) === '/store/account', `sign-in landed at ${where(surface)}, not /store/account`)
    await surface.getByRole('heading', { name: 'Your account', exact: true }).first().waitFor({ state: 'visible', timeout: 10000 })
    await summary(surface).click()
    check(await menu(surface).getByText(`Signed in as ${email}`).first().isVisible(), `not visibly signed in as ${email}, at ${where(surface)}`)
    await surface.keyboard.press('Escape')
  }

  // The account page: identity and security headings, the sign-out link, and no cart summary or products in main.
  const accountPage = async (surface, { provider, width, theme }) => {
    await surface.goto(store + '/store/account')
    check(await surface.getByRole('heading', { name: 'Your account', exact: true }).isVisible(), `no Your account heading, ${provider}`)
    check(await surface.getByRole('heading', { name: 'Personal details', exact: true }).isVisible(), `no Personal details heading, ${provider}`)
    check(await surface.getByRole('heading', { name: 'Sign-in method', exact: true }).isVisible(), `no Sign-in method heading, ${provider}`)
    check(await surface.locator('a[href="/store/account/auth/logout"]').count() >= 1, `no sign-out link, ${provider}`)
    check(await surface.locator('main').getByText('Cart summary', { exact: true }).count() === 0, `main shows a cart summary, ${provider}`)
    check(await surface.locator('main').getByText('Your cart summary', { exact: true }).count() === 0, `main shows Your cart summary, ${provider}`)
    check(await surface.locator('main').getByRole('heading', { name: 'Your cart', exact: true }).count() === 0, `main shows the cart heading, ${provider}`)
    check(await surface.locator('main ul li[data-handle]').count() === 0, `main lists products, ${provider}`)
    check(!(await surface.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)), `horizontal overflow, ${provider} ${width} ${theme}`)
    await surface.screenshot({ path: `${out}/settings-${provider}-${width}-${theme}-${side}.png`, fullPage: true })
  }

  // Sign-out ends the signed-in state: the menu offers Sign in again.
  const signOut = async surface => {
    await Promise.all([surface.waitForURL(url => !url.pathname.includes('/auth/logout'), { timeout: 10000 }), surface.locator('main a[href="/store/account/auth/logout"]').first().click()])
    await surface.goto(store + '/store/account')
    check(await surface.getByText(/^Signed in as /).count() === 0, 'a fresh account GET still shows a signed-in identity')
    await summary(surface).click()
    check(await menu(surface).getByRole('link', { name: 'Sign in', exact: true }).count() === 1, 'after sign-out the menu does not offer Sign in')
    await surface.keyboard.press('Escape')
  }

  // Cart continuity: the signed-in buyer's /store/cart stays the cart route and is not redirected into the account page.
  const cartRoute = async surface => {
    await surface.goto(store + '/store/cart')
    check(where(surface) === '/store/cart', `the cart route redirected to ${where(surface)}`)
  }

  // Google settings subject: the Google security link is the sign-in method's own link, by href.
  const google = async ({ width, theme }) => {
    const { context, surface } = await open({ width, theme })
    await run(`settings google ${width} ${theme}: identity and security only`, async () => {
      context.subject = 'google-oauth2|settings-g'
      context.email = 'settings-g@example.test'
      await signIn(surface, 'settings-g@example.test')
      await accountPage(surface, { provider: 'google', width, theme })
      check(await surface.locator('a[href="https://myaccount.google.com/security"]').count() === 1, 'the Google security link is missing')
      await cartRoute(surface)
      await surface.goto(store + '/store/account')
      await signOut(surface)
    })
    await context.close()
  }

  // Password settings subject: the hosted reset link is checked by its href. No form is filled and no password is submitted.
  const password = async ({ width, theme }) => {
    const { context, surface } = await open({ width, theme })
    await run(`settings password ${width} ${theme}: the hosted reset link and no typed password`, async () => {
      context.subject = 'auth0|settings-p'
      context.email = 'settings-p@example.test'
      await signIn(surface, 'settings-p@example.test')
      await accountPage(surface, { provider: 'password', width, theme })
      check(await surface.locator('a[href*="mode=reset"]').count() >= 1, 'the hosted reset link is missing')
    })
    await context.close()
  }

  if (phase === 'settings') {
    for (const width of widths) for (const theme of themes) {
      await google({ width, theme })
      await password({ width, theme })
    }
  } else throw new Error(`unknown phase ${phase}`)
  return { phase, side, findings, seen }
}
