// SIGNED-IN-GUARD (Q): a signed-in shopper never sees the hosted sign-in or sign-up form, and the account menu offers no sign-in.
// One function expression: phases come from globalThis.DXL. Synthetic only: the unique subject auth0|guard-p.
// Journeys: the three sign-in routes land on the account page (no hosted hit); reset still reaches the synthetic issuer;
// the open menu has no Sign in or Create account (screenshots at 390 and 1280, light and dark); evil returnTo goes to the account page;
// after sign-out, login works again.
// On `before` (main) nothing is asserted: each check is recorded. On `after` (candidate) a failing check throws.
async page => {
  const { phase, side, before, store, out } = globalThis.DXL
  const browser = page.context().browser()
  const findings = [], seen = {}
  const check = (value, message) => { if (!value) { if (before) findings.push(message); else throw new Error(message) } }
  const where = surface => { try { return new URL(surface.url()) } catch { return null } }
  const run = async (name, journey) => {
    try { await journey() } catch (error) {
      if (!before) throw error
      findings.push(`${name}: ${error.message}`)
    }
  }

  // The synthetic issuer answers the authorize redirect and the logout issuer leg; every hit on the hosted form is counted.
  const wire = async context => {
    context.subject = null
    context.email = null
    context.issuerHits = 0
    context.evilHits = 0
    await context.route(url => url.hostname === 'evil.test', route => { context.evilHits++; route.fulfill({ status: 200, body: 'evil' }) })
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
      context.issuerHits++
      const back = new URL(authorize.searchParams.get('redirect_uri'))
      back.searchParams.set('state', authorize.searchParams.get('state'))
      if (context.subject) {
        const claims = { sub: context.subject, email: context.email, nonce: authorize.searchParams.get('nonce') }
        back.searchParams.set('code', btoa(JSON.stringify(claims)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'))
      } else back.searchParams.set('error', 'access_denied')
      await route.fulfill({ response, status: 302, headers: { ...response.headers(), location: back.href } })
    })
  }
  // Appearance: light and dark store the choice; the OS scheme is emulated to match.
  const open = async ({ width, theme }) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    await context.addInitScript(({ stored, value }) => { if (stored) localStorage.setItem('merqloom-appearance', value); else localStorage.removeItem('merqloom-appearance') }, { stored: theme !== 'system', value: theme })
    await wire(context)
    const surface = await context.newPage()
    surface.setDefaultTimeout(30000)
    await surface.emulateMedia({ colorScheme: theme === 'light' ? 'light' : 'dark' })
    return { context, surface }
  }

  const summary = surface => surface.locator('header summary', { hasText: /^Account$/ })
  const menu = surface => surface.locator('header details').filter({ has: surface.locator('summary', { hasText: /^Account$/ }) })
  const onAccount = url => url.pathname === '/store/account' && !url.pathname.includes('/auth/')
  // Sign in from the account page through the menu, as a shopper does; the menu must show Sign in before the sign-in.
  const signIn = async (surface, email) => {
    await surface.goto(store + '/store/account')
    await summary(surface).click()
    await Promise.all([surface.waitForURL(onAccount, { timeout: 10000 }), menu(surface).getByRole('link', { name: 'Sign in', exact: true }).click()])
    await surface.getByRole('heading', { name: 'Your account', exact: true }).first().waitFor({ state: 'visible', timeout: 10000 })
    await summary(surface).click()
    check(await menu(surface).getByText(`Signed in as ${email}`).first().isVisible(), `not visibly signed in as ${email}`)
    await surface.keyboard.press('Escape')
  }

  // Signed in: the three sign-in routes land on the account page and the hosted form is never reached.
  const redirectJourney = async (surface, context) => {
    for (const query of ['', '?mode=signup', '?provider=google']) {
      const hits = context.issuerHits
      await surface.goto(store + '/store/account/auth/login' + query)
      await surface.waitForURL(onAccount, { timeout: 10000 })
      check(where(surface).origin === store, `login${query || ''} did not stay on the store`)
      check(context.issuerHits === hits, `login${query || ''} reached the hosted form while signed in`)
    }
  }
  // Evil returnTo: the browser ends on the account page, on the store origin, and nothing is requested from evil.test.
  const evilJourney = async (surface, context) => {
    for (const evil of ['https://evil.test', '//evil.test']) {
      const hits = context.evilHits
      await surface.goto(store + '/store/account/auth/login?returnTo=' + encodeURIComponent(evil))
      await surface.waitForURL(onAccount, { timeout: 10000 })
      check(where(surface).origin === store, `returnTo ${evil} left the store`)
      check(context.evilHits === hits, `returnTo ${evil} requested evil.test`)
    }
  }
  // Forgot password: the hosted form still shows, so the reset screen is reached even while signed in.
  const resetJourney = async (surface, context) => {
    const hits = context.issuerHits
    await surface.goto(store + '/store/account/auth/login?mode=reset')
    await surface.waitForLoadState('load', { timeout: 10000 }).catch(() => {})
    check(context.issuerHits > hits, 'mode=reset did not reach the synthetic issuer while signed in')
  }
  // The menu: no Sign in or Create account while signed in; the open menu is shot for review.
  const menuJourney = async (surface, width, theme) => {
    await summary(surface).click()
    // The panel is open once its signed-in link is visible; then the transition is given time to finish before the shot.
    await menu(surface).getByRole('link', { name: 'Sign out', exact: true }).waitFor({ state: 'visible', timeout: 10000 })
    await surface.waitForTimeout(400)
    check(await menu(surface).getByRole('link', { name: 'Sign in', exact: true }).count() === 0, 'the signed-in menu offers Sign in')
    check(await menu(surface).getByRole('link', { name: 'Create account', exact: true }).count() === 0, 'the signed-in menu offers Create account')
    // A viewport shot, not the element: the header and the open panel (which sits outside the summary box) are both in frame.
    await surface.screenshot({ path: `${out}/guard-menu-${width}-${theme}-after.png`, fullPage: false })
    await surface.keyboard.press('Escape')
  }
  // Sign out, then login works again: the hosted form is reached and the shopper is signed in again.
  const logoutJourney = async (surface, context) => {
    await summary(surface).click()
    await Promise.all([surface.waitForURL(url => !url.pathname.includes('/auth/logout'), { timeout: 15000 }), menu(surface).getByRole('link', { name: 'Sign out', exact: true }).click()])
    await surface.goto(store + '/store/account')
    await summary(surface).click()
    check(await menu(surface).getByRole('link', { name: 'Sign in', exact: true }).isVisible(), 'after sign-out the menu does not offer Sign in')
    await surface.keyboard.press('Escape')
    const hits = context.issuerHits
    await surface.goto(store + '/store/account/auth/login')
    await surface.waitForURL(onAccount, { timeout: 10000 })
    check(context.issuerHits > hits, 'login after sign-out did not reach the hosted form')
    await summary(surface).click()
    check(await menu(surface).getByText('Signed in as guard-p@example.test').first().isVisible(), 'login after sign-out did not sign the shopper in')
    await surface.keyboard.press('Escape')
  }

  // Matrix: the menu at 390 and 1280 in light and dark. The route checks run once, at 1280 light, in the same signed-in session.
  for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
    const { context, surface } = await open({ width, theme })
    await run(`guard ${width} ${theme}`, async () => {
      context.subject = 'auth0|guard-p'
      context.email = 'guard-p@example.test'
      await signIn(surface, 'guard-p@example.test')
      await menuJourney(surface, width, theme)
      if (width === 1280 && theme === 'light') {
        await run('guard redirects', () => redirectJourney(surface, context))
        await run('guard evil returnTo', () => evilJourney(surface, context))
        await run('guard reset', () => resetJourney(surface, context))
        await run('guard sign-out and login', () => logoutJourney(surface, context))
      }
    })
    await context.close()
  }
  return { phase, side, findings, seen }
}
