// SESSION + TOAST (Q): browser proof for the active-session entry rules and the add-to-cart toast. One function expression.
// Phases come from globalThis.DXL: { phase: 'session' | 'toast', side: 'after', before: false, store, out, unavailableHandle? }.
// Synthetic only: the buyer issuer answers at buyer.example.test and the subjects are auth0|session-p and @example.test emails.
// Any failed check throws, so the run fails; nothing is recorded as a finding. Not run offline.
async page => {
  const { phase, side, before, store, out, unavailableHandle } = globalThis.DXL
  const browser = page.context().browser()
  const findings = [], seen = {}
  const check = (value, message) => { if (!value) throw new Error(message) }
  const shoot = (surface, name) => surface.screenshot({ path: `${out}/session-toast-${name}-after.png`, fullPage: true })
  const shopperHome = '/store/account'
  // Subjects and issuer: the synthetic issuer answers the authorize redirect; hits are counted on the context.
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
      if (authorize.origin !== 'https://buyer.example.test') return route.fulfill({ response })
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
  // Every direct entry a shopper or merchant can open: the merchant create form, shopper login, sign-up, Google, supplier entry.
  const entries = [
    { path: '/sign-in?mode=create', role: 'merchant' },
    { path: '/sign-in?mode=signup&return=/store/cart', role: 'merchant' },
    { path: '/merchant-auth/google', role: 'merchant' },
    { path: '/store/account/auth/login?mode=signup', role: 'shopper-login' },
    { path: '/store/account/auth/login?provider=google', role: 'shopper-login' },
    { path: '/store/account/auth/login', role: 'shopper-login' },
    { path: '/store/account/sign-in', role: 'supplier' },
  ]
  // Bounded navigations: an entry settles in a few hops, never a loop on a protected page.
  const settle = async (surface, url) => {
    let hops = 0
    const counter = () => { hops += 1 }
    surface.on('framenavigated', counter)
    await surface.goto(url, { waitUntil: 'load' })
    await surface.waitForLoadState('networkidle').catch(() => {})
    surface.off('framenavigated', counter)
    return hops
  }

  // SESSION: guest and signed-in direct paths, navbar and footer, reset and recovery, logout.
  const sessionPhase = async () => {
    {
      const { context, surface } = await open({ width: 390 })
      for (const entry of entries) {
        const before = context.issuerHits
        const hops = await settle(surface, store + entry.path)
        check(hops <= 4, `guest ${entry.path}: ${hops} navigations, a loop is possible`)
        if (entry.role === 'shopper-login') check(context.issuerHits === before + 1, `guest ${entry.path} did not reach the issuer`)
        else check(new URL(surface.url()).pathname === entry.path.split('?')[0], `guest ${entry.path} was redirected to ${surface.url()}`)
      }
      await context.close()
    }
    {
      const { context, surface } = await open({ width: 1280, theme: 'dark' })
      await signIn(context, surface)
      for (const entry of entries) {
        const before = context.issuerHits
        const hops = await settle(surface, store + entry.path)
        check(hops <= 4, `signed in ${entry.path}: ${hops} navigations, a loop is possible`)
        check(context.issuerHits === before, `signed in ${entry.path} reached the hosted sign-in`)
        check(new URL(surface.url()).pathname === shopperHome, `signed in ${entry.path} did not land on the safe current actor home, it is ${surface.url()}`)
      }
      // Reset and recovery are not entries: they still reach the synthetic issuer while signed in.
      const resetBefore = context.issuerHits
      await settle(surface, store + '/store/account/auth/login?mode=reset')
      check(context.issuerHits === resetBefore + 1, 'reset still reaches the issuer while signed in')
      // Navbar and footer offer no sign-in or create account while signed in.
      await settle(surface, store + shopperHome)
      await summary(surface).click()
      for (const name of ['Sign in', 'Create account', 'Become a merchant']) check(await menu(surface).getByRole('link', { name, exact: true }).count() === 0, `the signed-in menu offers ${name}`)
      for (const name of ['Sign in', 'Create account', 'Merchant sign-in', 'Start your shop']) check(await surface.locator('footer').getByRole('link', { name, exact: true }).count() === 0, `the signed-in footer offers ${name}`)
      await surface.keyboard.press('Escape')
      await shoot(surface, 'session-signed-in')
      // Logout: the guest state returns, and login reaches the issuer again.
      await Promise.all([surface.waitForURL(url => !url.pathname.includes('/auth/'), { timeout: 15000 }), menu(surface).getByRole('link', { name: 'Sign out', exact: true }).click()])
      context.subject = null
      await settle(surface, store + '/store')
      await summary(surface).click()
      check(await menu(surface).getByRole('link', { name: 'Sign in', exact: true }).isVisible(), 'guest again: no Sign in after sign-out')
      const afterLogout = context.issuerHits
      await settle(surface, store + '/store/account/auth/login')
      check(context.issuerHits === afterLogout + 1, 'login does not reach the issuer after sign-out')
      await context.close()
    }
  }

  // TOAST: catalog and PDP add, View cart and quantity, a double click adds once, dismiss and focus, reduced motion, no JS,
  // and the unavailable case when the runner names an unavailable handle. Malformed and transport failures need fault injection.
  const cartQuantity = async surface => {
    await surface.goto(store + '/store/cart', { waitUntil: 'load' })
    const field = surface.getByLabel(/quantity/i).first()
    return (await field.count()) ? Number(await field.inputValue()) : 0
  }
  // U's contract: the visible toast is [data-cart-toast] (added | refused | unknown) in a group named Cart update; the announcer is a hidden status.
  const toastFor = surface => surface.locator('[data-cart-toast]')
  const addButton = surface => surface.getByRole('button', { name: /^Add .*to cart/i }).first()
  const toastPhase = async () => {
    for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
      const { context, surface } = await open({ width, theme })
      await surface.goto(store + '/store', { waitUntil: 'load' })
      const before = await cartQuantity(surface)
      await surface.goto(store + '/store', { waitUntil: 'load' })
      const add = addButton(surface)
      await add.click({ clickCount: 2 })
      const toast = toastFor(surface)
      await toast.waitFor({ state: 'visible', timeout: 15000 })
      const view = toast.getByRole('link', { name: 'View cart →', exact: true })
      check(await toast.getAttribute('data-cart-toast') === 'added', `the toast is not the added state at ${width} ${theme}`)
      check(await view.isVisible(), `no View cart link in the toast at ${width} ${theme}`)
      check(await surface.evaluate(() => document.activeElement && document.activeElement !== document.body), `focus is lost after the add at ${width} ${theme}`)
      await shoot(surface, `catalog-${width}-${theme}`)
      await Promise.all([surface.waitForURL(url => url.pathname === '/store/cart', { timeout: 15000 }), view.click()])
      check(await cartQuantity(surface) === before + 1, `the quantity is not confirmed in the cart: a double click did not add exactly once at ${width} ${theme}`)
      await context.close()
    }
    // Dismiss hides the toast and leaves focus on a real control.
    {
      const { context, surface } = await open({ width: 1280 })
      await surface.goto(store + '/store', { waitUntil: 'load' })
      await addButton(surface).click()
      const toast = toastFor(surface)
      await toast.waitFor({ state: 'visible', timeout: 15000 })
      await toast.getByRole('button', { name: 'Dismiss', exact: true }).click()
      await toast.waitFor({ state: 'hidden', timeout: 5000 })
      check(await surface.evaluate(() => document.activeElement && document.activeElement !== document.body), 'focus went to nothing after dismiss')
      await context.close()
    }
    // Reduced motion: the toast has no animation or transition running.
    {
      const { context, surface } = await open({ width: 390, reducedMotion: 'reduce' })
      await surface.goto(store + '/store', { waitUntil: 'load' })
      await addButton(surface).click()
      const toast = toastFor(surface)
      await toast.waitFor({ state: 'visible', timeout: 15000 })
      const timing = await toast.evaluate(el => { const style = getComputedStyle(el); return [style.animationDuration, style.transitionDuration] })
      check(timing.every(value => value.split(',').every(part => parseFloat(part) === 0)), `reduced motion still animates: ${timing.join(' ')}`)
      await context.close()
    }
    // No JS: the add is a native form post, and the browser lands on the cart with the item.
    {
      const { context, surface } = await open({ width: 390, javaScriptEnabled: false })
      await surface.goto(store + '/store', { waitUntil: 'load' })
      await Promise.all([surface.waitForURL(url => url.pathname === '/store/cart', { timeout: 15000 }), addButton(surface).click()])
      check(await toastFor(surface).count() === 0, 'a no-JS add shows the JS toast')
      await context.close()
    }
    // Unavailable: only when the runner names an unavailable product page. The toast then says it is uncertain or not added.
    if (unavailableHandle) {
      const { context, surface } = await open({ width: 390 })
      await surface.goto(store + '/store/products/' + unavailableHandle, { waitUntil: 'load' })
      let posts = 0
      surface.on('request', request => { if (request.method() === 'POST' && request.url().includes('/store/cart/action')) posts += 1 })
      await addButton(surface).click()
      const refused = toastFor(surface)
      await refused.waitFor({ state: 'visible', timeout: 15000 })
      check(await refused.getAttribute('data-cart-toast') === 'refused', 'the unavailable answer is not the refused state')
      const review = refused.getByRole('link', { name: 'Review cart →', exact: true })
      check(await review.isVisible(), 'the unavailable answer has no Review cart link')
      check((await review.getAttribute('href')).endsWith('/store/cart?error=unavailable'), 'the refused link is not the unavailable cart route')
      check(await refused.getByText(/was not added\./).count() === 1, 'the refused copy does not say it was not added')
      check(await toastFor(surface).getAttribute('data-cart-toast') !== 'added', 'an unavailable product reports itself added')
      check(posts === 1, `the unavailable add was resubmitted: ${posts} posts`)
      check(await surface.locator('[data-cart-announcer][role=status]').count() === 1, 'the hidden announcer is missing')
      await context.close()
    } else seen.unavailable = 'not exercised: the runner named no unavailable product'
  }

  if (phase === 'session') await sessionPhase()
  else if (phase === 'toast') await toastPhase()
  else throw new Error('unknown phase ' + phase)
  return { phase, side, findings, seen }
}
