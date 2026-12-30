// SETTINGS (Q): the signed-in shopper's account identity and security, on /store/account only. One function expression: phases come from globalThis.DXL.
// Synthetic providers only: the unique settings subjects google-oauth2|settings-g and auth0|settings-p. Nothing types a password; the hosted reset is checked by href.
// On `before` (main) nothing is asserted: each check is recorded. On `after` (candidate) a failing check throws.
async page => {
  const { phase, side, before, store, out } = globalThis.DXL
  const browser = page.context().browser()
  const findings = [], seen = {}
  const check = (value, message) => { if (!value) { if (before) findings.push(message); else throw new Error(message) } }
  const where = surface => { try { return new URL(surface.url()).pathname } catch { return 'unknown' } }
  const run = async (name, journey) => {
    try { await journey() } catch (error) {
      if (!before) throw error
      findings.push(`${name}: ${error.message}`)
    }
  }

  // The synthetic issuer answers the authorize redirect in the spec, for the unique settings subject of each run.
  const wire = async context => {
    context.identity = null
    context.subject = null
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
  const open = async ({ width = 1280 } = {}) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    await wire(context)
    const surface = await context.newPage()
    surface.setDefaultTimeout(30000)
    return { context, surface }
  }

  const summary = surface => surface.locator('header summary', { hasText: /^Account$/ })
  const menu = surface => surface.locator('header details').filter({ has: surface.locator('summary', { hasText: /^Account$/ }) })
  // Sign in from the account page: the landing is the account page exactly, and the signed-in identity is visible in the menu.
  const signIn = async (surface, email) => {
    await surface.goto(store + '/store/account')
    await summary(surface).click()
    await Promise.all([surface.waitForURL(url => url.pathname === '/store/account' && !url.pathname.includes('/auth/'), { timeout: 10000 }), menu(surface).getByRole('link', { name: 'Sign in', exact: true }).click()])
    check(where(surface) === '/store/account', `sign-in landed at ${where(surface)}, not /store/account`)
    await summary(surface).click()
    check(await menu(surface).getByText(`Signed in as ${email}`).first().isVisible(), `not visibly signed in as ${email}, at ${where(surface)}`)
    await surface.keyboard.press('Escape')
  }

  // The account page: identity and security headings, the sign-out link, and no cart or products.
  const accountPage = async (surface, { provider }) => {
    await surface.goto(store + '/store/account')
    check(await surface.getByRole('heading', { name: 'Your account', exact: true }).isVisible(), `no Your account heading, ${provider}`)
    check(await surface.getByRole('heading', { name: 'Personal details', exact: true }).isVisible(), `no Personal details heading, ${provider}`)
    check(await surface.getByRole('heading', { name: 'Sign-in method', exact: true }).isVisible(), `no Sign-in method heading, ${provider}`)
    check(await surface.locator('a[href="/store/account/auth/logout"]').count() >= 1, `no sign-out link, ${provider}`)
    check(await surface.getByRole('heading', { name: 'Cart summary', exact: true }).count() === 0, `the account page shows a cart, ${provider}`)
    check(await surface.locator('ul li[data-handle]').count() === 0, `the account page lists products, ${provider}`)
    check(await surface.getByRole('heading', { name: 'Your cart', exact: true }).count() === 0, `the account page shows the cart heading, ${provider}`)
    await shoot(surface, `settings-${provider}-390-light`)
  }

  const shoot = async (surface, name) => {
    await surface.screenshot({ path: `${out}/${name}.png`, fullPage: true })
  }

  // Google settings subject: the Google security link is the sign-in method's own link, by href.
  const google = async () => {
    const { context, surface } = await open({ width: 1280 })
    await run('settings: the Google subject sees identity and security only', async () => {
      context.subject = 'google-oauth2|settings-g'
      context.email = 'settings-g@example.test'
      await signIn(surface, 'settings-g@example.test')
      await accountPage(surface, { provider: 'google' })
      check(await surface.locator('a[href="https://myaccount.google.com/security"]').count() === 1, 'the Google security link is missing')
    })
    await context.close()
  }

  // Password settings subject: the hosted reset link is checked by its href. No form is filled and no password is submitted.
  const password = async () => {
    const { context, surface } = await open({ width: 1280 })
    await run('settings: the password subject sees the hosted reset link and no typed password', async () => {
      context.subject = 'auth0|settings-p'
      context.email = 'settings-p@example.test'
      await signIn(surface, 'settings-p@example.test')
      await accountPage(surface, { provider: 'password' })
      check(await surface.locator('a[href*="mode=reset"]').count() >= 1, 'the hosted reset link is missing')
    })
    await context.close()
  }

  if (phase === 'settings') {
    await google()
    await password()
  } else throw new Error(`unknown phase ${phase}`)
  return { phase, side, findings, seen }
}
