// SESSION-UX (Q): the site chrome tells the truth about the shopper session on every public page. One function expression:
// phases come from globalThis.DXL. Synthetic only: the unique subject auth0|chrome-p.
// Signed in as a shopper: / /start /help /roadmap /start/merchant show the Account menu with no shopper Sign in or Create account,
// and no merchant entry anywhere: no Become a merchant in the menu, no Merchant link in the header or mobile menu, and no Merchant sign-in or
// Start your shop in the footer (SESSION + TOAST, S's contract). Signed out: no Account menu; /onboarding redirects to its sign-in; /store/account
// shows its sign-in prompt and no settings. After sign-out the public pages return to the signed-out header.
// Screenshots: the open Account menu on the landing page after the panel is visible and 400 ms, at 320-1440 light and dark,
// and the signed-out landing at 390 and 1280 in light.
// On `before` (main) nothing is asserted: each check is recorded. On `after` (candidate) a failing check throws.
async page => {
  const { phase, side, before, store, out } = globalThis.DXL
  const browser = page.context().browser()
  const findings = [], seen = {}
  const check = (value, message) => { if (!value) { if (before) findings.push(message); else throw new Error(message) } }
  const run = async (name, journey) => {
    try { await journey() } catch (error) {
      if (!before) throw error
      findings.push(`${name}: ${error.message}`)
    }
  }
  const publicPages = ['/', '/start', '/help', '/roadmap', '/start/merchant']
  const widths = [320, 390, 768, 1280, 1440]
  const themes = ['light', 'dark']

  // The synthetic issuer answers the authorize redirect and the logout issuer leg; the storefront's own routes run for real.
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
    await context.addInitScript(({ stored, value }) => { if (stored) localStorage.setItem('merqloom-appearance', value); else localStorage.removeItem('merqloom-appearance') }, { stored: theme !== 'system', value: theme })
    await wire(context)
    const surface = await context.newPage()
    surface.setDefaultTimeout(30000)
    await surface.emulateMedia({ colorScheme: theme === 'light' ? 'light' : 'dark' })
    return { context, surface }
  }

  const header = surface => surface.locator('header')
  // At 896px and below the header's Merchant link is hidden; the Merchant sign-in and Your account links are in the mobile menu.
  const narrow = surface => surface.viewportSize().width <= 896
  const mobileMenu = surface => surface.locator('header summary', { hasText: /^Menu$/ })
  const mobileNav = surface => surface.locator('nav[aria-label="Mobile"]')
  const summary = surface => header(surface).locator('summary', { hasText: /^Account$/ })
  const menu = surface => header(surface).locator('details').filter({ has: surface.locator('summary', { hasText: /^Account$/ }) })
  const onAccount = url => url.pathname === '/store/account' && !url.pathname.includes('/auth/')
  // Sign in from the account page through the menu, as a shopper does.
  const signIn = async (surface, email) => {
    await surface.goto(store + '/store/account')
    await summary(surface).click()
    await Promise.all([surface.waitForURL(onAccount, { timeout: 10000 }), menu(surface).getByRole('link', { name: 'Sign in', exact: true }).click()])
    await surface.getByRole('heading', { name: 'Your account', exact: true }).first().waitFor({ state: 'visible', timeout: 10000 })
    await summary(surface).click()
    check(await menu(surface).getByText(`Signed in as ${email}`).first().isVisible(), `not visibly signed in as ${email}`)
    await surface.keyboard.press('Escape')
  }
  // Open the Account menu and wait until it is visible and settled (the same rule as the guard spec's shot).
  const openMenu = async surface => {
    await summary(surface).click()
    await menu(surface).getByRole('link', { name: 'Sign out', exact: true }).waitFor({ state: 'visible', timeout: 10000 })
    await surface.waitForTimeout(400)
  }
  // The open panel sits inside the viewport: its Sign out link is within 0..width.
  const panelInViewport = async surface => {
    const box = await menu(surface).getByRole('link', { name: 'Sign out', exact: true }).boundingBox()
    const width = surface.viewportSize().width
    return Boolean(box) && box.x >= 0 && box.x + box.width <= width
  }
  // The site menu (narrow widths only): open it, read the Mobile navigation, close it with Escape.
  const readMobileMenu = async surface => {
    await mobileMenu(surface).click()
    await mobileNav(surface).waitFor({ state: 'visible', timeout: 10000 })
    const result = {
      merchant: await mobileNav(surface).getByRole('link', { name: 'Merchant sign-in', exact: true }).isVisible(),
      yourAccount: await mobileNav(surface).getByRole('link', { name: 'Your account', exact: true }).count() > 0,
    }
    await surface.keyboard.press('Escape')
    await mobileNav(surface).waitFor({ state: 'hidden', timeout: 10000 })
    return result
  }

  // Signed in as a shopper: the Account menu offers no sign-in, no Become a merchant, and no merchant entry is reachable from the header, mobile menu or footer.
  const signedInChrome = async (surface, pathname) => {
    await surface.goto(store + pathname)
    check(await header(surface).locator('[data-account-slot]').count() === 1, `${pathname}: no Account menu while signed in`)
    // At 850px and below the summary is icon-only; it must still be visible and at least 44px wide to tap.
    if (surface.viewportSize().width <= 850) {
      const box = await summary(surface).boundingBox()
      check(Boolean(box) && box.width >= 44, `${pathname}: the icon-only Account summary is not a 44px target`)
    }
    await openMenu(surface)
    check(await menu(surface).getByRole('link', { name: 'Sign in', exact: true }).count() === 0, `${pathname}: the signed-in menu offers Sign in`)
    check(await menu(surface).getByRole('link', { name: 'Create account', exact: true }).count() === 0, `${pathname}: the signed-in menu offers Create account`)
    check(await menu(surface).getByRole('link', { name: 'Become a merchant', exact: true }).count() === 0, `${pathname}: the signed-in menu offers Become a merchant`)
    await surface.keyboard.press('Escape')
    if (narrow(surface)) {
      const mobile = await readMobileMenu(surface)
      check(!mobile.merchant, `${pathname}: the signed-in mobile menu still offers Merchant sign-in`)
      check(mobile.yourAccount, `${pathname}: the signed-in mobile menu has no Your account`)
    } else {
      check(await header(surface).getByRole('link', { name: /merchant/i }).count() === 0, `${pathname}: a merchant link shows in the header for a shopper`)
    }
    check(await surface.locator('footer').getByRole('link', { name: 'Merchant sign-in', exact: true }).count() === 0, `${pathname}: the signed-in footer offers Merchant sign-in`)
    check(await surface.locator('footer').getByRole('link', { name: 'Start your shop', exact: true }).count() === 0, `${pathname}: the signed-in footer offers Start your shop`)
  }
  // Signed out: no Account menu on the public pages (no account slot), and no Your account in the mobile menu.
  const signedOutChrome = async (surface, pathname) => {
    await surface.goto(store + pathname)
    check(await header(surface).locator('[data-account-slot]').count() === 0, `${pathname}: an Account menu shows while signed out`)
    if (narrow(surface)) {
      const mobile = await readMobileMenu(surface)
      check(!mobile.yourAccount, `${pathname}: the signed-out mobile menu offers Your account`)
    }
  }
  // The landing page, the open menu, viewport shot after the panel is visible and 400 ms; the panel must sit inside the viewport.
  const landingShot = async (surface, name) => {
    await surface.goto(store + '/')
    await openMenu(surface)
    check(await panelInViewport(surface), `${surface.viewportSize().width}px: the open Account panel is not inside the viewport`)
    await surface.screenshot({ path: `${out}/${name}`, fullPage: false })
    await surface.keyboard.press('Escape')
  }

  // Signed-in matrix: every public page, at every width and theme, with the open menu shot on the landing page.
  for (const width of widths) for (const theme of themes) {
    const { context, surface } = await open({ width, theme })
    await run(`chrome signed in ${width} ${theme}`, async () => {
      context.subject = 'auth0|chrome-p'
      context.email = 'chrome-p@example.test'
      await signIn(surface, 'chrome-p@example.test')
      for (const pathname of publicPages) await signedInChrome(surface, pathname)
      await landingShot(surface, `chrome-landing-${width}-${theme}-after.png`)
    })
    await context.close()
  }

  // Signed out: no Account menu on the public pages; the merchant sign-in stays; the landing shot at 390 and 1280 in light.
  for (const width of [390, 1280]) {
    const { context, surface } = await open({ width, theme: 'light' })
    await run(`chrome signed out ${width}`, async () => {
      for (const pathname of publicPages) await signedOutChrome(surface, pathname)
      await surface.goto(store + '/')
      await surface.screenshot({ path: `${out}/chrome-landing-${width}-light-signedout-after.png`, fullPage: false })
    })
    await context.close()
  }

  // Signed out: /onboarding redirects to its merchant sign-in; /store/account shows its sign-in prompt and no settings.
  {
    const { context, surface } = await open({ width: 1280, theme: 'light' })
    await run('chrome signed-out redirects', async () => {
      await surface.goto(store + '/onboarding')
      check(new URL(surface.url()).pathname.startsWith('/sign-in'), `/onboarding did not redirect to sign-in (${surface.url()})`)
      await surface.goto(store + '/store/account')
      check(await surface.getByText('Continue with your account').first().isVisible(), '/store/account shows no sign-in prompt while signed out')
      check(await surface.getByRole('heading', { name: 'Your account', exact: true }).count() === 0, '/store/account shows settings while signed out')
    })
    await context.close()
  }

  // Sign-out: after it, the public pages return to the signed-out header.
  {
    const { context, surface } = await open({ width: 1280, theme: 'light' })
    await run('chrome after sign-out', async () => {
      context.subject = 'auth0|chrome-p'
      context.email = 'chrome-p@example.test'
      await signIn(surface, 'chrome-p@example.test')
      await openMenu(surface)
      await Promise.all([surface.waitForURL(url => !url.pathname.includes('/auth/logout'), { timeout: 15000 }), menu(surface).getByRole('link', { name: 'Sign out', exact: true }).click()])
      for (const pathname of publicPages) await signedOutChrome(surface, pathname)
    })
    await context.close()
  }
  return { phase, side, findings, seen }
}
