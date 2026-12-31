// SESSION + TOAST (Q): browser proof for the active-session entry rules and the add-to-cart toast. One function expression.
// Phases come from globalThis.DXL: { phase: 'session' | 'toast', side: 'before' | 'after', before, store, out, pdpHandle? }.
// Contract (dx-light-runner.mjs phaseResult): exactly one "### Result" block with { phase, side, findings, seen }.
// On `before` a failed journey is recorded as a finding and the phase goes on; on `after` the first failure throws and the run fails.
// Diagnostics are path-only: no host, no query string, no token. Synthetic data only.
async page => {
  const { phase, side, before, store, out, pdpHandle } = globalThis.DXL
  const browser = page.context().browser()
  const findings = [], seen = {}
  const check = (value, message) => { if (!value) throw new Error(message) }
  // Each journey runs alone: on the baseline a failure is an observation; on the candidate it stops the phase.
  const run = async (name, journey) => {
    try { await journey() } catch (error) {
      if (!before) throw error
      findings.push(`${name}: ${String(error.message).slice(0, 240)}`)
    }
  }
  const at = surface => new URL(surface.url()).pathname
  const shoot = (surface, name) => surface.screenshot({ path: `${out}/session-toast-${name}-after.png`, fullPage: true })
  const shopperHome = '/store/account'
  const issuerOrigin = 'https://buyer.example.test'

  // The buyer issuer answers only metadata, JWKS and the token endpoint, so the authorize step is answered here. Hits are counted.
  const wire = async context => {
    context.subject = null
    context.email = null
    context.issuerHits = 0
    await context.route(url => url.pathname === '/store/account/auth/logout', async route => {
      const response = await route.fetch({ maxRedirects: 0 })
      const issuer = new URL(response.headers().location)
      const back = issuer.searchParams.get('post_logout_redirect_uri') ?? issuer.searchParams.get('returnTo')
      await route.fulfill({ response, status: 302, headers: { ...response.headers(), location: back } })
    })
    await context.route(url => url.origin === store && url.pathname === '/store/account/auth/login', async route => {
      const response = await route.fetch({ maxRedirects: 0 })
      const authorize = new URL(response.headers().location, store)
      if (authorize.origin !== issuerOrigin) return route.fulfill({ response })
      context.issuerHits += 1
      const back = new URL(authorize.searchParams.get('redirect_uri'))
      back.searchParams.set('state', authorize.searchParams.get('state'))
      if (context.subject) {
        const claims = { sub: context.subject, email: context.email, nonce: authorize.searchParams.get('nonce') }
        back.searchParams.set('code', btoa(JSON.stringify(claims)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'))
      } else back.searchParams.set('error', 'access_denied')
      await route.fulfill({ response, status: 302, headers: { ...response.headers(), location: back.href } })
    })
  }
  const open = async ({ width, theme = 'light', javaScriptEnabled = true, reducedMotion = 'no-preference' }) => {
    const context = await browser.newContext({ viewport: { width, height: 900 }, javaScriptEnabled, reducedMotion })
    await context.addInitScript(value => localStorage.setItem('merqloom-appearance', value), theme)
    await wire(context)
    const surface = await context.newPage()
    surface.setDefaultTimeout(30000)
    await surface.emulateMedia({ colorScheme: theme === 'light' ? 'light' : 'dark', reducedMotion })
    return { context, surface }
  }
  const summary = surface => surface.locator('header summary', { hasText: /^Account$/ })
  const menu = surface => surface.locator('header details').filter({ has: surface.locator('summary', { hasText: /^Account$/ }) })
  const signIn = async (context, surface) => {
    context.subject = 'auth0|session-p'
    context.email = 'session-p@example.test'
    await surface.goto(store + shopperHome)
    await summary(surface).click()
    await Promise.all([surface.waitForURL(url => url.pathname === shopperHome && !url.pathname.includes('/auth/'), { timeout: 10000 }), menu(surface).getByRole('link', { name: 'Sign in', exact: true }).click()])
    await surface.getByRole('heading', { name: 'Your account', exact: true }).first().waitFor({ state: 'visible', timeout: 10000 })
  }
  // Entries and their expected landing for a guest. Shopper login routes reach the issuer; the rest stay on their page with no hosted hit.
  // Merchant Google: the disposable runtime has no merchant Google config, so the start falls back to /sign-in?error=unavailable.
  // Supplier proof is off in the disposable runtime: the supplier entry is a 404 for guests and signed-in shopper alike (S, 6edc3fd), with no hosted hit.
  // /sign-in?mode=signup&return=... is the MERCHANT entry: a signed-in shopper's return is ignored and lands on /store/account.
  const entries = [
    { path: '/sign-in', role: 'merchant', guest: '/sign-in' },
    { path: '/sign-in?mode=create', role: 'merchant', guest: '/sign-in' },
    { path: '/sign-in?mode=signup&return=/store/cart', role: 'merchant', guest: '/sign-in' },
    { path: '/merchant-auth/google', role: 'merchant-google', guest: '/sign-in', guestError: ['unavailable', 'google'] },
    { path: '/store/account/auth/login?mode=signup', role: 'shopper-login', guest: shopperHome },
    { path: '/store/account/auth/login?provider=google', role: 'unconfigured', guest: shopperHome, guestError: ['auth'] },
    { path: '/store/account/auth/login', role: 'shopper-login', guest: shopperHome },
    { path: '/store/account/sign-in', role: 'supplier', guest: null, guestStatus: 404 },
  ]
  // Bounded navigations: an entry settles in a few hops, never a loop on a protected page.
  const settle = async (surface, url) => {
    let hops = 0
    const counter = () => { hops += 1 }
    surface.on('framenavigated', counter)
    const response = await surface.goto(url, { waitUntil: 'load' })
    await surface.waitForLoadState('networkidle').catch(() => {})
    surface.off('framenavigated', counter)
    return { hops, status: response ? response.status() : null }
  }

  const sessionPhase = async () => {
    await run('session: guest entries', async () => {
      const { context, surface } = await open({ width: 390 })
      for (const entry of entries) {
        const issuerBefore = context.issuerHits
        const { hops, status } = await settle(surface, store + entry.path)
        check(hops <= 4, `guest ${entry.path}: ${hops} navigations, a loop is possible`)
        if (entry.guestStatus) check(status === entry.guestStatus, `guest ${entry.path} answered ${status}, expected ${entry.guestStatus}`)
        else check(at(surface) === entry.guest, `guest ${entry.path} landed at ${at(surface)}, expected ${entry.guest}`)
        if (entry.guestError) {
          const error = new URL(surface.url()).searchParams.get('error')
          check(entry.guestError.includes(error), `guest ${entry.path} error is not one of ${entry.guestError.join(', ')}`)
        }
        const expectedHits = entry.role === 'shopper-login' ? 1 : 0
        check(context.issuerHits === issuerBefore + expectedHits, `guest ${entry.path}: ${context.issuerHits - issuerBefore} issuer hits, expected ${expectedHits}`)
      }
      seen.guestEntries = entries.length
      await context.close()
    })

    await run('session: signed-in landing actions and help', signedInLandings)
    await run('session: guest landing actions and help', guestLandings)
    // Signed-in shots for review: the landing, start and help pages at 1280 and 390, with the footer in view.
    const signedInShots = async () => {
      for (const width of [1280, 390]) {
        const { context, surface } = await open({ width })
        await signIn(context, surface)
        for (const [page, slug] of [['/', 'home'], ['/start', 'start'], ['/help/shopping', 'help-shopping']]) {
          await settle(surface, store + page)
          await surface.locator('footer').scrollIntoViewIfNeeded()
          await shoot(surface, `signed-in-${slug}-${width}`)
        }
        await context.close()
      }
    }
    await run('session: signed-in shots with the footer in view', signedInShots)
    await run('session: signed-in entries, reset, chrome, logout', async () => {
      const { context, surface } = await open({ width: 1280, theme: 'dark' })
      await signIn(context, surface)
      await settle(surface, store + '/')
      check(await surface.locator('header,footer').getByRole('link',{name:'Merchant sign-in',exact:true}).count() === 0, 'public page exposed merchant sign-in')
      for (const entry of entries) {
        const issuerBefore = context.issuerHits
        const { hops, status } = await settle(surface, store + entry.path)
        check(hops <= 4, `signed in ${entry.path}: ${hops} navigations, a loop is possible`)
        check(context.issuerHits === issuerBefore, `signed in ${entry.path} reached the hosted sign-in`)
        // The supplier entry checks supplier proof first and calls notFound(): a 404 for everyone while proof is off (S, 6edc3fd).
        if (entry.guestStatus) check(status === entry.guestStatus, `signed in ${entry.path} answered ${status}, expected ${entry.guestStatus}`)
        else check(at(surface) === shopperHome, `signed in ${entry.path} did not land on the safe current actor home, it is ${at(surface)}`)
      }
      // A callback for another shopper while one is signed in keeps the current one (303 to /store/account, S 56cf9ca).
      const otherIssuer = context.issuerHits
      context.subject = 'auth0|session-q'
      context.email = 'session-q@example.test'
      // A signed-in shopper's login start never reaches the issuer (S 56cf9ca); the other account signs in on Change password instead.
      await settle(surface, store + '/store/account/auth/login?mode=reset')
      check(context.issuerHits === otherIssuer + 1, 'the other-shopper callback did not reach the issuer')
      check(!(await surface.getByText('session-q@example.test').count()), 'the other shopper replaced the signed-in one')
      check(at(surface) === shopperHome, `a callback for another shopper moved the signed-in shopper to ${at(surface)}`)
      check(await surface.getByRole('heading', { name: 'Your account', exact: true }).first().isVisible(), 'the current shopper lost the account page')
      context.subject = 'auth0|session-p'
      context.email = 'session-p@example.test'
      // Reset is not an entry: a signed-in shopper still reaches the issuer.
      const resetBefore = context.issuerHits
      await settle(surface, store + '/store/account/auth/login?mode=reset')
      check(context.issuerHits === resetBefore + 1, 'reset did not reach the issuer while signed in')
      // The account menu, header and footer offer no shopper or merchant entry while signed in.
      await settle(surface, store + shopperHome)
      await summary(surface).click()
      for (const name of ['Sign in', 'Create account', 'Become a merchant']) check(await menu(surface).getByRole('link', { name, exact: true }).count() === 0, `the signed-in menu offers ${name}`)
      for (const name of ['Sign in', 'Create account', 'Merchant sign-in', 'Start your shop']) check(await surface.locator('footer').getByRole('link', { name, exact: true }).count() === 0, `the signed-in footer offers ${name}`)
      check(await menu(surface).getByRole('link', {name:'Sign out'}).isVisible(), 'sign-out unavailable')
      await shoot(surface, 'session-signed-in')
      // Logout returns the guest state, and login reaches the issuer again.
      await Promise.all([surface.waitForURL(url => !url.pathname.includes('/auth/'), { timeout: 15000 }), menu(surface).getByRole('link', { name: 'Sign out', exact: true }).click()])
      await surface.getByRole('heading', {name:'Sign in or sign up'}).waitFor()
      context.subject = null
      await settle(surface, store + '/store')
      await summary(surface).click()
      check(await menu(surface).getByRole('link', { name: 'Sign in', exact: true }).isVisible(), 'guest again: no Sign in after sign-out')
      const afterLogout = context.issuerHits
      await settle(surface, store + '/store/account/auth/login')
      check(context.issuerHits === afterLogout + 1, 'login did not reach the issuer after sign-out')
      await context.close()
    })

    // A1R merchant fixture: a synthetic applicant is created through the real form in a fresh context, then the entries are checked in that context.
    // Only synthetic values are used: an example.test address and a random password that is never stored, logged or echoed.
    await run('session: merchant applicant lands on /onboarding and the public chrome shows no shopper entry', async () => {
      const { context, surface } = await open({ width: 1280, theme: 'light' })
      const email = `merchant-a1r-${crypto.randomUUID().slice(0, 8)}@example.test`
      const password = crypto.randomUUID() + crypto.randomUUID()
      await surface.goto(store + '/sign-in?mode=create', { waitUntil: 'load' })
      await surface.getByLabel('Email address').fill(email)
      await surface.getByLabel('Password', { exact: true }).fill(password)
      await Promise.all([
        surface.waitForURL(url => url.pathname === '/onboarding', { timeout: 15000 }),
        surface.getByRole('button', { name: 'Create merchant account', exact: true }).click(),
      ])
      seen.merchantApplicant = 'synthetic applicant created through the real create form'
      // (a) The shopper login entries land on the merchant's own home and never reach the hosted sign-in.
      for (const path of ['/store/account/auth/login', '/store/account/auth/login?mode=signup&return=/store/cart']) {
        const issuerBefore = context.issuerHits
        const { hops } = await settle(surface, store + path)
        check(hops <= 4, `merchant ${path}: ${hops} navigations, a loop is possible`)
        check(at(surface) === '/onboarding', `merchant ${path} did not land on /onboarding, it is ${at(surface)}`)
        check(context.issuerHits === issuerBefore, `merchant ${path} reached the hosted sign-in`)
      }
      // The supplier entry checks supplier proof first and calls notFound(): a 404 for everyone while proof is off, merchant included.
      const supplierEntry = await settle(surface, store + '/store/account/sign-in')
      check(supplierEntry.status === 404, `merchant /store/account/sign-in answered ${supplierEntry.status}, expected 404 while supplier proof is off`)
      // The supplier apply page is recorded as observed: it does not redirect a merchant to /onboarding in the code (no assertion on its landing).
      const apply = await settle(surface, store + '/start/supplier/apply')
      seen.supplierApplyObserved = `status ${apply.status}, path ${at(surface)}`
      // (c) Public pages: a merchant session offers no shopper Sign in, Create account or Shopper account.
      for (const path of ['/store', '/']) {
        await settle(surface, store + path)
        for (const name of ['Sign in', 'Create account', 'Shopper account']) {
          check(await surface.locator('header, footer').getByRole('link', { name, exact: true }).count() === 0, `merchant on ${path}: the header or footer offers ${name}`)
        }
        if (await summary(surface).count()) {
          await summary(surface).click()
          for (const name of ['Sign in', 'Create account']) check(await menu(surface).getByRole('link', { name, exact: true }).count() === 0, `merchant on ${path}: the account menu offers ${name}`)
        }
      }
      // (d) Merchant sign-out returns to the merchant sign-in page; afterwards the shopper entry reaches the hosted sign-in again.
      await settle(surface, store + '/onboarding')
      await Promise.all([
        surface.waitForURL(url => url.pathname === '/sign-in', { timeout: 15000 }),
        surface.getByRole('button', { name: 'Sign out', exact: true }).first().click(),
      ])
      const afterMerchant = context.issuerHits
      await settle(surface, store + '/store/account/auth/login')
      check(context.issuerHits === afterMerchant + 1, 'after merchant sign-out the shopper entry did not reach the hosted sign-in')
      await context.close()
    })
  }

  // Landing, start and help primary actions (S 6edc3fd). A signed-in shopper with no merchant session sees no sign-in link and
  // "Go to your account"; a guest sees the merchant start and Help shows merchant setup. The cart action needs supplier proof and is not exercised here.
  const hrefsOf = surface => surface.$$eval('a[href]', els => els.map(el => el.getAttribute('href')))
  const landingPages = ['/', '/start', '/start/merchant', '/start/supplier', '/help']
  // Only these render the primary action in the page body. /start, /start/supplier and /help show it in the footer only, and the footer's
  // Merchants column is hidden for a shopper, so there is nothing to replace there (Opus correction of the S contract, live run 08:15).
  const actionPages = ['/', '/start/merchant']
  const signedInLandings = async () => {
    const { context, surface } = await open({ width: 1280 })
    await signIn(context, surface)
    for (const page of landingPages) {
      await settle(surface, store + page)
      const hrefs = await hrefsOf(surface)
      check(!hrefs.some(href => href.startsWith('/sign-in')), `signed-in ${page} links to a sign-in route`)
      if (!actionPages.includes(page)) continue
      check(await surface.getByRole('link', { name: 'Go to your account', exact: true }).count() >= 1, `signed-in ${page} has no Go to your account link`)
      check(await surface.getByRole('link', { name: 'Go to your account', exact: true }).first().getAttribute('href') === '/store/account', `signed-in ${page}: Go to your account is not /store/account`)
    }
    // The hero and the closing band both use it on the landing page.
    await settle(surface, store + '/')
    check(await surface.getByRole('link', { name: 'Go to your account', exact: true }).count() >= 2, 'the landing page has fewer than two Go to your account links (hero and closing band)')
    check(await surface.locator('footer').getByText('Merchants', { exact: true }).count() === 0, 'the signed-in footer has a Merchants column')
    // Help: no merchant setup link; the other chapters keep Browse the store.
    await settle(surface, store + '/help')
    check(await surface.getByRole('link', { name: 'Go to merchant setup', exact: true }).count() === 0, 'signed-in Help offers Go to merchant setup')
    // Getting started has only the merchant action; the shopping chapter keeps its own.
    await settle(surface, store + '/help/shopping')
    check(await surface.getByRole('link', { name: 'Browse the store', exact: true }).count() >= 1, 'signed-in Help lost Browse the store')
    // The apply page is skipped unless the runtime enables it.
    const apply = await surface.request.get(store + '/start/supplier/apply', { maxRedirects: 0 }).catch(() => null)
    if (apply && apply.status() === 404) seen.supplierApply = 'skipped: not enabled in this runtime'
    else if (apply) check(apply.status() < 500, `supplier apply answered ${apply.status()}`)
    seen.cart = 'not exercised: Go to your cart needs supplier proof, which is off'
    await context.close()
  }
  const guestLandings = async () => {
    const { context, surface } = await open({ width: 1280 })
    for (const page of landingPages) {
      await settle(surface, store + page)
      const start = surface.getByRole('link', { name: /^(Start your shop|Request a quote)$/ }).first()
      if (await start.count()) check((await start.getAttribute('href') ?? '').startsWith('/sign-in?mode=create'), `guest ${page}: the start action is not /sign-in?mode=create`)
    }
    await settle(surface, store + '/help')
    check(await surface.getByRole('link', { name: 'Go to merchant setup', exact: true }).count() >= 1, 'guest Help has no Go to merchant setup')
    await context.close()
  }

  // TOAST. The visible toast is [data-cart-toast] (added | refused | unknown); the announcer is a hidden status that holds the same sentence.
  const toastFor = surface => surface.locator('[data-cart-toast]')
  const announcer = surface => surface.locator('[data-cart-announcer][role=status]')
  const catalogAdd = surface => surface.getByRole('button', { name: /^Add .*to cart/i }).first()
  const cartQuantity = async surface => {
    await surface.goto(store + '/store/cart', { waitUntil: 'load' })
    const field = surface.getByLabel(/quantity/i).first()
    return (await field.count()) ? Number(await field.inputValue()) : 0
  }
  // Wait for hydration: the announcer is attached only after the client has mounted. Native-only pages never have it.
  const hydrated = async surface => { await announcer(surface).waitFor({ state: 'attached', timeout: 15000 }) }

  const toastPhase = async () => {
    await run('toast: catalog add, View cart and a double click', async () => {
      for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
        const { context, surface } = await open({ width, theme })
        await surface.goto(store + '/store', { waitUntil: 'load' })
        await hydrated(surface)
        const before = await cartQuantity(surface)
        await surface.goto(store + '/store', { waitUntil: 'load' })
        await hydrated(surface)
        await catalogAdd(surface).click({ clickCount: 2 })
        const toast = toastFor(surface)
        await toast.waitFor({ state: 'visible', timeout: 15000 })
        check(await toast.getAttribute('data-cart-toast') === 'added', `the toast is not the added state at ${width} ${theme}`)
        const view = toast.getByRole('link', { name: 'View cart', exact: true })
        check(await view.isVisible(), `no View cart link in the toast at ${width} ${theme}`)
        check(await surface.evaluate(() => document.activeElement && document.activeElement !== document.body), `focus is lost after the add at ${width} ${theme}`)
        await shoot(surface, `catalog-${width}-${theme}`)
        await Promise.all([surface.waitForURL(url => url.pathname === '/store/cart', { timeout: 15000 }), view.click()])
        check(await cartQuantity(surface) === before + 1, `the quantity is not confirmed in the cart: a double click did not add exactly once at ${width} ${theme}`)
        await context.close()
      }
    })

    await run('toast: live PDP with Natural and Qty 2 keeps the page and the quantity', async () => {
      const handle = pdpHandle ?? 'desk-tray'
      const { context, surface } = await open({ width: 1280 })
      await surface.goto(store + '/store/' + handle, { waitUntil: 'load' })
      await hydrated(surface)
      check(await surface.getByRole('link', { name: 'Natural', exact: true }).getAttribute('aria-current') === 'true', 'Natural not selected')
      await surface.getByLabel(/quantity/i).first().fill('2')
      await surface.getByRole('button', { name: /^Add Natural to cart/ }).click()
      const toast = toastFor(surface)
      await toast.waitFor({ state: 'visible', timeout: 15000 })
      check(await toast.getAttribute('data-cart-toast') === 'added', 'the PDP add did not show the added state')
      check(at(surface) === '/store/' + handle, `the PDP add left the page: ${at(surface)}`)
      check(await surface.getByLabel(/quantity/i).first().inputValue() === '2', 'the PDP add changed the quantity field')
      seen.pdpAdd = 'added, page kept, quantity 2 retained'
      await shoot(surface, 'pdp-added')
      check(await cartQuantity(surface) === 2, 'PDP quantity did not reach cart')
      await context.close()
    })

    await run('toast: no-JS PDP add posts natively and the cart shows the quantity', async () => {
      const handle = pdpHandle ?? 'desk-tray'
      const { context, surface } = await open({ width: 390, javaScriptEnabled: false })
      const before = await cartQuantity(surface)
      await surface.goto(store + '/store/' + handle, { waitUntil: 'load' })
      check(await surface.getByRole('link', { name: 'Natural', exact: true }).getAttribute('aria-current') === 'true', 'Natural not selected')
      await surface.getByLabel(/quantity/i).first().fill('2')
      await Promise.all([surface.waitForURL(url => url.pathname === '/store/cart', { timeout: 15000 }), surface.getByRole('button', { name: /^Add Natural to cart/ }).click()])
      check(await toastFor(surface).count() === 0, 'a no-JS add shows the JS toast')
      check(await cartQuantity(surface) === before + 2, `the no-JS cart quantity is not before + 2 (${before} before)`)
      await context.close()
    })

    await run('toast: refused, real quantity above inventory on the PDP', async () => {
      const handle = pdpHandle ?? 'desk-tray'
      const { context, surface } = await open({ width: 390 })
      await surface.goto(store + '/store/' + handle, { waitUntil: 'load' })
      await hydrated(surface)
      check(await surface.getByRole('link', { name: 'Natural', exact: true }).getAttribute('aria-current') === 'true', 'Natural not selected')
      // Above any stock: the form skips browser validation so the server answers the refusal.
      await surface.evaluate(() => { const form = document.querySelector('form[action="/store/cart/action"]'); if (form) form.noValidate = true })
      await surface.getByLabel(/quantity/i).first().fill('999')
      let posts = 0
      surface.on('request', request => { if (request.method() === 'POST' && request.url().includes('/store/cart/action')) posts += 1 })
      await surface.getByRole('button', { name: /^Add Natural to cart/ }).click()
      const refused = toastFor(surface)
      await refused.waitFor({ state: 'visible', timeout: 15000 })
      check(await refused.getAttribute('data-cart-toast') === 'refused', 'the over-inventory add is not the refused state')
      const review = refused.getByRole('link', { name: 'Review cart', exact: true })
      check(await review.isVisible(), 'the refused toast has no Review cart link')
      check((await review.getAttribute('href') ?? '').endsWith('/store/cart?error=unavailable'), 'the refused link is not the unavailable cart route')
      check(posts === 1, `the refused add was resubmitted: ${posts} posts`)
      check(at(surface) === '/store/' + handle, 'the refused add left the PDP')
      seen.refusedSource = 'real over-inventory quantity'
      await context.close()
    })

    await run('toast: dismiss and reduced motion', async () => {
      {
        const { context, surface } = await open({ width: 1280 })
        await surface.goto(store + '/store', { waitUntil: 'load' })
        await hydrated(surface)
        await catalogAdd(surface).click()
        const toast = toastFor(surface)
        await toast.waitFor({ state: 'visible', timeout: 15000 })
        await toast.getByRole('button', { name: 'Dismiss', exact: true }).click()
        await toast.waitFor({ state: 'hidden', timeout: 5000 })
        check(await surface.evaluate(() => document.activeElement && document.activeElement !== document.body), 'focus went to nothing after dismiss')
        await context.close()
      }
      {
        const { context, surface } = await open({ width: 390, reducedMotion: 'reduce' })
        await surface.goto(store + '/store', { waitUntil: 'load' })
        await hydrated(surface)
        await catalogAdd(surface).click()
        const toast = toastFor(surface)
        await toast.waitFor({ state: 'visible', timeout: 15000 })
        const timing = await toast.evaluate(el => { const style = getComputedStyle(el); return [style.animationDuration, style.transitionDuration] })
        check(timing.every(value => value.split(',').every(part => parseFloat(part) === 0)), `reduced motion still animates: ${timing.join(' ')}`)
        await context.close()
      }
    })

    await run('toast: synthetic interruption never implies success or resubmits', async () => {
      const { context, surface } = await open({width:390})
      let posts = 0
      await context.route(url => url.pathname === '/store/cart/action', route => {
        posts++
        return route.abort('failed')
      })
      await surface.goto(store + '/store')
      await hydrated(surface)
      await catalogAdd(surface).click()
      await surface.locator('[data-cart-toast="unknown"]').waitFor({state:'visible'})
      check(posts === 1 && at(surface) === '/store', 'interruption navigated or repeated the add')
      await shoot(surface, 'synthetic-interruption')
      await context.close()
    })
    // STACK (DESIGN_SYSTEM.md "Notifications (toasts)"): timers run on page.clock, so the 4 s, 10 s and 15 s rules are exact.
    // The region is [data-cart-toasts] with data-expanded; each toast is [data-cart-toast=kind], newest first in DOM order;
    // the toggle reads "Show all notifications (N)" or "Show fewer". Escape collapses.
    const region = surface => surface.locator('[data-cart-toasts]')
    const toasts = surface => surface.locator('[data-cart-toast]')
    const toggle = surface => surface.getByRole('button', { name: /^Show (all notifications \(\d+\)|fewer)$/ })
    const titleOf = card => card.locator('h2').first().textContent().then(text => text.trim())
    const cardFor = (surface, handle) => surface.locator(`li[data-handle="${handle}"]`)
    const shownTitles = async surface => (await toasts(surface).allTextContents()).map(text => text.replace(/\s+/g, ' ').trim())
    const boxOverlaps = (a, b) => Boolean(a && b) && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
    const addCard = async (surface, handle) => {
      const card = cardFor(surface, handle)
      const title = await titleOf(card)
      await card.getByRole('button', { name: /^Add .*to cart/i }).click()
      await announcer(surface).getByText(title, { exact: false }).first().waitFor({ state: 'attached', timeout: 15000 })
      return title
    }
    const handles = ['cable-keeper', 'pen-rest', 'felt-desk-mat']
    // Live run 5 showed that an installed page.clock still flows with real time, so a real add spent part of the 4 s. Freezing
    // right after install means only runFor moves the timers, and every deadline is checked exactly: 1 ms before and 1 ms after.
    // Holds from hover or focus are released before the clock is run.
    // Install the fake clock and pause it, so only runFor moves the toast timers (the toast timer is the only setTimeout on the add
    // path; the network and React do not wait on it). Real time spent on adds then costs nothing.
    const freeze = async surface => { await surface.clock.install(); await surface.clock.pauseAt(await surface.evaluate(() => Date.now() + 1000)) }
    const release = async surface => { await surface.mouse.move(0, 0); await surface.evaluate(() => (document.activeElement instanceof HTMLElement) && document.activeElement.blur()) }
    const stackPhase = async () => {
      await run('toast stack: one add closes after 4 s, hover pauses it, unhover resumes it', async () => {
        const { context, surface } = await open({ width: 1280 })
        await surface.goto(store + '/store', { waitUntil: 'load' })
        await hydrated(surface)
        await freeze(surface)
        await addCard(surface, handles[0])
        await toasts(surface).first().waitFor({ state: 'visible', timeout: 15000 })
        await release(surface)
        await surface.clock.runFor(3999)
        check(await toasts(surface).count() === 1, 'a single added toast closed before 4 s')
        await surface.clock.runFor(2)
        check(await toasts(surface).count() === 0, 'a single added toast is still showing after 4 s')
        await addCard(surface, handles[0])
        await toasts(surface).first().hover()
        await surface.clock.runFor(10000)
        check(await toasts(surface).count() >= 1, 'hover did not pause the toast past 4 s')
        await release(surface)
        // The pointer arrived with the full 4 s left (the clock is frozen), so the resumed toast closes exactly 4 s after unhover.
        await surface.clock.runFor(3999)
        check(await toasts(surface).count() === 1, 'the toast closed before the resumed time was spent')
        await surface.clock.runFor(2)
        check(await toasts(surface).count() === 0, 'the toast did not resume after unhover')
        seen.timing = 'single 4 s; hover pauses past 4 s; unhover resumes with the time left'
        await context.close()
      })

      await run('toast stack: three quick adds stack newest first, older toasts gain 10 s, toggle expands in descending order, Escape collapses', async () => {
        const { context, surface } = await open({ width: 1280 })
        await surface.goto(store + '/store', { waitUntil: 'load' })
        await hydrated(surface)
        await freeze(surface)
        const added = []
        for (const handle of handles) added.push(await addCard(surface, handle))
        check(await toasts(surface).count() === 3, `expected 3 toasts, found ${await toasts(surface).count()}`)
        const newestFirst = [...added].reverse()
        const order = await shownTitles(surface)
        check(newestFirst.every((title, index) => order[index] && order[index].includes(title)), `DOM order is not newest first: ${order.join(' | ')}`)
        check(await toggle(surface).textContent().then(text => /Show all notifications \(3\)/.test(text)), 'the collapsed toggle does not read Show all notifications (3)')
        check(await region(surface).getAttribute('data-expanded') === 'false', 'the stack is not collapsed before the toggle')
        await toggle(surface).click()
        check(await region(surface).getAttribute('data-expanded') === 'true', 'the toggle did not expand the stack')
        check(await surface.getByRole('button', { name: 'Show fewer', exact: true }).count() === 1, 'the expanded toggle does not read Show fewer')
        const expandedOrder = await shownTitles(surface)
        check(newestFirst.every((title, index) => expandedOrder[index] && expandedOrder[index].includes(title)), `the expanded list is not descending: ${expandedOrder.join(' | ')}`)
        await surface.keyboard.press('Escape')
        check(await region(surface).getAttribute('data-expanded') === 'false', 'Escape did not collapse the stack')
        // Timing, holds released. All three arrived at the same frozen instant: the newest has its own 4 s, the middle one gained
        // 10 s once (14 s) and the oldest twice (24 s).
        await release(surface)
        // Times are absolute from the frozen instant, so steps cannot add up wrong.
        let at = 0
        const left = async (until, expected, label) => { await surface.clock.runFor(until - at); at = until; const shown = await shownTitles(surface); check(shown.length === expected.length && expected.every((title, index) => shown[index].includes(title)), `${label}: expected ${expected.join(' | ') || 'none'}, found ${shown.join(' | ') || 'none'}`) }
        await left(3999, newestFirst, 'just before 4 s all three are up')
        await left(4001, newestFirst.slice(1), 'just after 4 s the newest has closed')
        await left(13999, newestFirst.slice(1), 'just before 14 s the older two are up')
        await left(14001, newestFirst.slice(2), 'just after 14 s only the oldest (+10 s twice) is up')
        await left(23999, newestFirst.slice(2), 'just before 24 s the oldest is up')
        await left(24001, [], 'just after 24 s none is up')
        seen.stack = 'newest first, +10 s on arrival, toggle expands in descending order, Escape collapses'
        await context.close()
      })

      // Problem toasts (not added, or could not confirm) close on the timer like added ones (Xyrel, via Opus), and stack with the +10 s rule.
      // The 409 is synthetic (intercepted); the live refusal path is covered by the PDP journey.
      await run('toast stack: a problem toast closes after 4 s, Dismiss works before that, and problem toasts stack with +10 s', async () => {
        const { context, surface } = await open({ width: 390 })
        await context.route(url => url.pathname === '/store/cart/action', route => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ added: false, next: '/store/cart?error=unavailable' }) }))
        await surface.goto(store + '/store', { waitUntil: 'load' })
        await hydrated(surface)
        await freeze(surface)
        await addCard(surface, handles[0])
        const first = toasts(surface).first()
        await first.waitFor({ state: 'visible', timeout: 15000 })
        check(await first.getAttribute('data-cart-toast') === 'refused', 'the synthetic 409 is not the refused state')
        await release(surface)
        await surface.clock.runFor(3999)
        check(await first.isVisible(), 'the problem toast closed before 4 s')
        await surface.clock.runFor(2)
        check(await toasts(surface).count() === 0, 'the problem toast is still showing after 4 s')
        // Dismiss before the timer closes it.
        await addCard(surface, handles[1])
        await toasts(surface).first().waitFor({ state: 'visible', timeout: 15000 })
        await surface.clock.runFor(1000)
        await toasts(surface).first().getByRole('button', { name: 'Dismiss', exact: true }).click()
        check(await toasts(surface).count() === 0, 'Dismiss did not close the problem toast before 4 s')
        // Two problem toasts at the same frozen instant: the newer closes at 4 s, the older (+10 s) at 14 s.
        const older = await addCard(surface, handles[0])
        await addCard(surface, handles[1])
        check(await toasts(surface).count() === 2, `expected 2 problem toasts, found ${await toasts(surface).count()}`)
        await release(surface)
        await surface.clock.runFor(4001)
        const remaining = await shownTitles(surface)
        check(remaining.length === 1 && remaining[0].includes(older), `just after 4 s only the older problem toast should be up, found ${remaining.join(' | ') || 'none'}`)
        await surface.clock.runFor(9998) // 13999 ms
        check(await toasts(surface).count() === 1, 'the older problem toast did not gain 10 s')
        await surface.clock.runFor(2) // 14001 ms
        check(await toasts(surface).count() === 0, 'the problem toasts did not close after the extended time')
        seen.problemToasts = 'synthetic 409: closes after 4 s, Dismiss before that, stacks with +10 s'
        await context.close()
      })

      // A1R (U 38e53b9): focus pause on the frozen clock. Focus inside the stack holds every timer until it leaves.
      await run('toast stack: keyboard focus pauses every timer and leaving resumes with the full 4 s (emulated keyboard focus)', async () => {
        const { context, surface } = await open({ width: 1280 })
        await surface.goto(store + '/store', { waitUntil: 'load' })
        await hydrated(surface)
        await freeze(surface)
        await addCard(surface, handles[0])
        const toast = toasts(surface).first()
        await toast.waitFor({ state: 'visible', timeout: 15000 })
        await toast.getByRole('link', { name: 'View cart', exact: true }).focus() // the arrow is aria-hidden (522782f): the accessible name is View cart
        await surface.clock.runFor(10000)
        check(await toasts(surface).count() === 1, 'keyboard focus inside the stack did not pause the toast past 4 s')
        await release(surface)
        await surface.clock.runFor(3999)
        check(await toasts(surface).count() === 1, 'the toast closed before the full 4 s after focus left')
        await surface.clock.runFor(2)
        check(await toasts(surface).count() === 0, 'the toast did not resume after focus left')
        seen.focusPause = 'emulated: focus() on the View cart link, released with blur; not a real keyboard'
        await context.close()
      })

      // A1R: hidden-tab timing, emulated. The page reports itself hidden, the timers hold, and visible again resumes with the time left.
      await run('toast stack: a hidden page pauses the timers and a visible page resumes them (emulated visibility change)', async () => {
        const { context, surface } = await open({ width: 1280 })
        await surface.goto(store + '/store', { waitUntil: 'load' })
        await hydrated(surface)
        await freeze(surface)
        await addCard(surface, handles[0])
        await toasts(surface).first().waitFor({ state: 'visible', timeout: 15000 })
        const setHidden = async hidden => surface.evaluate(value => {
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => value })
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value ? 'hidden' : 'visible' })
          document.dispatchEvent(new Event('visibilitychange'))
        }, hidden)
        await setHidden(true)
        await surface.clock.runFor(10000)
        check(await toasts(surface).count() === 1, 'a hidden page did not pause the toast')
        await setHidden(false)
        await surface.clock.runFor(3999)
        check(await toasts(surface).count() === 1, 'the toast closed before the full 4 s after the page became visible')
        await surface.clock.runFor(2)
        check(await toasts(surface).count() === 0, 'the toast did not resume after the page became visible')
        seen.hiddenTab = 'emulated visibilitychange, not a real tab switch'
        await context.close()
      })

      // A1R (U 38e53b9): Tab goes Add, then into the stack, then Dismiss, then on. Focus moves only on Tab, and the stack stays inside the page.
      await run('toast stack: Tab steps from Add into the stack, through Dismiss, and on', async () => {
        const { context, surface } = await open({ width: 1280 })
        await surface.goto(store + '/store', { waitUntil: 'load' })
        await hydrated(surface)
        await addCard(surface, handles[0])
        await toasts(surface).first().waitFor({ state: 'visible', timeout: 15000 })
        // Tab enters the stack only from the Add that raised a visible toast (U's triggers): that is handles[0], added above.
        const add = cardFor(surface, handles[0]).getByRole('button', { name: /^Add .*to cart/i })
        await add.focus()
        await surface.keyboard.press('Tab')
        const inStack = await surface.evaluate(() => Boolean(document.activeElement && document.activeElement.closest('[data-cart-toasts]')))
        check(inStack, 'Tab from the Add button did not enter the stack')
        const steps = []
        for (let index = 0; index < 4; index++) {
          steps.push(await surface.evaluate(() => (document.activeElement && (document.activeElement.getAttribute('aria-label') || document.activeElement.textContent || document.activeElement.tagName)).trim()))
          await surface.keyboard.press('Tab')
        }
        check(steps.some(text => /Dismiss/.test(text)), `Tab through the stack did not reach Dismiss: ${steps.join(' | ')}`)
        check(steps.some(text => /View cart/.test(text)), `Tab through the stack did not reach View cart: ${steps.join(' | ')}`)
        seen.tabOrder = steps.join(' | ').slice(0, 300)
        await context.close()
      })

      // A1R (U 38e53b9): the open list on a phone stops at 70 per cent of the screen, and it is scrollable inside it.
      await run('toast stack: the open list on a phone is at most 70 per cent of the screen high', async () => {
        const { context, surface } = await open({ width: 390 })
        await surface.goto(store + '/store', { waitUntil: 'load' })
        await hydrated(surface)
        for (const handle of handles) await addCard(surface, handle)
        await toggle(surface).click()
        const viewport = surface.viewportSize()
        const box = await region(surface).boundingBox()
        check(box.height <= viewport.height * 0.7 + 1, `the open phone list is ${Math.round(box.height)} px of a ${viewport.height} px screen, over 70 per cent`)
        seen.phoneList = `open list ${Math.round(box.height)} px of ${viewport.height} px (cap 70 per cent)`
        await context.close()
      })

      // A1R (U 38e53b9): pressing Add on a card under the stack scrolls just far enough that the pressed button is not covered.
      for (const width of [390, 1280]) {
        await run(`toast stack: the pressed Add is not covered by the stack at ${width}`, async () => {
          const { context, surface } = await open({ width })
          await surface.goto(store + '/store', { waitUntil: 'load' })
          await hydrated(surface)
          const card = cardFor(surface, handles[2])
          await card.scrollIntoViewIfNeeded()
          await card.getByRole('button', { name: /^Add .*to cart/i }).click()
          await toasts(surface).first().waitFor({ state: 'visible', timeout: 15000 })
          const button = await card.getByRole('button', { name: /^Add .*to cart/i }).boundingBox()
          const stackBox = await region(surface).boundingBox()
          check(!boxOverlaps(button, stackBox), `the stack covers the pressed Add at ${width}`)
          seen[`pressedAdd${width}`] = 'not covered'
          await context.close()
        })
      }

      // Milestone A: touch emulation, not a real device. A context with hasTouch and isMobile at 390: tap Add twice, tap the stack to expand, tap Dismiss.
      await run('toast stack: touch emulation at 390 (not a real device): tap Add, tap the stack to expand, tap Dismiss', async () => {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, javaScriptEnabled: true })
        await context.addInitScript(value => localStorage.setItem('merqloom-appearance', value), 'light')
        await wire(context)
        const surface = await context.newPage()
        surface.setDefaultTimeout(30000)
        await surface.goto(store + '/store', { waitUntil: 'load' })
        await hydrated(surface)
        await freeze(surface)
        await cardFor(surface, handles[0]).getByRole('button', { name: /^Add .*to cart/i }).tap()
        await toasts(surface).first().waitFor({ state: 'visible', timeout: 15000 })
        await cardFor(surface, handles[1]).getByRole('button', { name: /^Add .*to cart/i }).tap()
        await toggle(surface).waitFor({ state: 'visible', timeout: 15000 })
        await toggle(surface).tap()
        check(await region(surface).getAttribute('data-expanded') === 'true', 'a tap on the stack did not expand it')
        const before = await toasts(surface).count()
        await toasts(surface).first().getByRole('button', { name: 'Dismiss', exact: true }).tap()
        check(await toasts(surface).count() === before - 1, 'a tap on Dismiss did not remove one toast')
        seen.touch = 'touch emulation, not a real device: hasTouch and isMobile at 390'
        await context.close()
      })

      // Milestone A: six toasts at 390, expanded. The open list scrolls inside its 70dvh cap and the last toast's Dismiss is reachable.
      // The add is a script click: at 390 the folded stack can cover the button, and the check is about the open list, not the add.
      await run('toast stack: six toasts at 390, expanded: the list scrolls inside its 70dvh cap and the last Dismiss is reachable', async () => {
        const { context, surface } = await open({ width: 390 })
        await surface.goto(store + '/store', { waitUntil: 'load' })
        await hydrated(surface)
        await freeze(surface)
        // Each add is busy until its answer comes back (add-to-cart.tsx refuses a second send while busy), so the next click waits for the toast count to rise.
        for (let index = 0; index < 6; index++) {
          await cardFor(surface, handles[index % handles.length]).getByRole('button', { name: /^Add .*to cart/i }).evaluate(element => element.click())
          await surface.waitForFunction(count => document.querySelectorAll('[data-cart-toast]').length >= count, index + 1, { timeout: 15000 })
        }
        check(await toasts(surface).count() === 6, `expected six toasts before expanding, found ${await toasts(surface).count()}`)
        await toggle(surface).waitFor({ state: 'visible', timeout: 15000 })
        await toggle(surface).click()
        check(await region(surface).getAttribute('data-expanded') === 'true', 'the stack did not expand with six toasts')
        const viewport = surface.viewportSize()
        const box = await region(surface).boundingBox()
        check(box.height <= viewport.height * 0.7 + 1, `the open list is ${Math.round(box.height)} px of a ${viewport.height} px screen, over 70 per cent`)
        check(await region(surface).evaluate(element => element.scrollHeight > element.clientHeight), 'the open list does not scroll inside its cap with six toasts')
        const before = await toasts(surface).count()
        const dismiss = toasts(surface).last().getByRole('button', { name: 'Dismiss', exact: true })
        await dismiss.scrollIntoViewIfNeeded()
        await dismiss.click()
        check(await toasts(surface).count() === before - 1, 'the last toast Dismiss was not reachable inside the list')
        seen.scrollList = `six toasts; open list ${Math.round(box.height)} px of ${viewport.height} px (cap 70 per cent); scrolls inside; last Dismiss reached`
        await context.close()
      })

      // Placement: at 768 and wider the region sits under the header and covers neither Cart nor Account; under 768 it sits at the bottom.
      for (const width of [1280, 768, 390]) {
        await run(`toast stack placement at ${width}`, async () => {
          const { context, surface } = await open({ width })
          await surface.goto(store + '/store', { waitUntil: 'load' })
          await hydrated(surface)
          await addCard(surface, handles[0])
          await toasts(surface).first().waitFor({ state: 'visible', timeout: 15000 })
          const box = await region(surface).boundingBox()
          check(Boolean(box), `no stack region at ${width}`)
          if (width >= 768) {
            const header = await surface.locator('header').first().boundingBox()
            check(box.y >= header.y + header.height - 1, `the region at ${width} starts above the header bottom`)
            const cart = await surface.locator('header').getByRole('link', { name: /^Cart/ }).first().boundingBox()
            const account = await surface.locator('header').locator('summary', { hasText: /^Account$/ }).first().boundingBox()
            check(!boxOverlaps(box, cart), `the region covers Cart at ${width}`)
            check(!boxOverlaps(box, account), `the region covers Account at ${width}`)
          } else {
            const viewport = surface.viewportSize()
            check(box.y + box.height >= viewport.height - 40, `the region at ${width} is not at the bottom`)
            check(box.width >= width * 0.8, `the region at ${width} is not full width`)
          }
          await context.close()
        })
      }

      // Shots: single, collapsed stack, expanded stack at 390, 768 and 1280, light and dark.
      for (const width of [390, 768, 1280]) for (const theme of ['light', 'dark']) {
        await run(`toast stack shots at ${width} ${theme}`, async () => {
          const { context, surface } = await open({ width, theme })
          await surface.goto(store + '/store', { waitUntil: 'load' })
          await hydrated(surface)
          await freeze(surface)
          await addCard(surface, handles[0])
          await toasts(surface).first().waitFor({ state: 'visible', timeout: 15000 })
          await shoot(surface, `stack-single-${width}-${theme}`)
          await addCard(surface, handles[1])
          await addCard(surface, handles[2])
          await shoot(surface, `stack-collapsed-${width}-${theme}`)
          await toggle(surface).click()
          await shoot(surface, `stack-expanded-${width}-${theme}`)
          await context.close()
        })
      }
    }

    await run('toast: synthetic 409 (labelled, not a live result)', async () => {
      // Labelled synthetic: the answer is intercepted, so this proves only how the candidate renders the refused contract.
      const { context, surface } = await open({ width: 390 })
      await context.route(url => url.pathname === '/store/cart/action', route => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ added: false, next: '/store/cart?error=unavailable' }) }))
      await surface.goto(store + '/store', { waitUntil: 'load' })
      await hydrated(surface)
      await catalogAdd(surface).click()
      const refused = toastFor(surface)
      await refused.waitFor({ state: 'visible', timeout: 15000 })
      check(await refused.getAttribute('data-cart-toast') === 'refused', 'the synthetic 409 is not rendered as refused')
      seen.synthetic409 = 'intercepted 409, labelled synthetic'
      await context.close()
    })
    // The stack journeys are declared inside this phase (they share its helpers), so they run from here.
    await stackPhase()
  }

  // Not exercised in this runtime: an active merchant (no merchant Google config) and a supplier-proof buyer (supplier proof off).
  seen.notExercised = ['supplier-proof buyer to /store/cart: supplier proof off (gap, not run)', 'shopper and merchant both signed in: not reachable through the entries, so Shopper account is checked only as absent (gap, not run)']
  seen.realDevice = 'not covered: touch is emulated only (hasTouch and isMobile) and no real device is run; real-device touch behaviour is not checked'
  if (phase === 'session') await sessionPhase()
  else if (phase === 'toast') await toastPhase()
  else throw new Error('unknown phase ' + phase)
  return { phase, side, findings, seen }
}
