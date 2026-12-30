// PROFILE (Q): the signed-in shopper's own details on /store/account. One function expression: phases come from globalThis.DXL.
// Synthetic only: the unique subject auth0|profile-p. Journeys: save, reload, clear, invalid, unavailable. The email is read-only.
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
  const open = async ({ width = 390, theme = 'light' } = {}) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    await context.addInitScript(value => localStorage.setItem('merqloom-appearance', value), theme)
    await wire(context)
    const surface = await context.newPage()
    surface.setDefaultTimeout(30000)
    await surface.emulateMedia({ colorScheme: theme === 'dark' ? 'dark' : 'light' })
    return { context, surface }
  }

  const summary = surface => surface.locator('header summary', { hasText: /^Account$/ })
  const menu = surface => surface.locator('header details').filter({ has: surface.locator('summary', { hasText: /^Account$/ }) })
  // Sign in from the account page: the landing is /store/account, and the page's heading is waited for before the menu is opened.
  const signIn = async (surface, email) => {
    await surface.goto(store + '/store/account')
    await summary(surface).click()
    await Promise.all([surface.waitForURL(url => url.pathname === '/store/account' && !url.pathname.includes('/auth/'), { timeout: 10000 }), menu(surface).getByRole('link', { name: 'Sign in', exact: true }).click()])
    await surface.getByRole('heading', { name: 'Your account', exact: true }).first().waitFor({ state: 'visible', timeout: 10000 })
    await summary(surface).click()
    check(await menu(surface).getByText(`Signed in as ${email}`).first().isVisible(), `not visibly signed in as ${email}`)
    await surface.keyboard.press('Escape')
  }

  const details = surface => ({
    first: surface.getByLabel('First name'), last: surface.getByLabel('Last name'), phone: surface.getByLabel('Mobile number'),
    line1: surface.getByLabel('Street address'), city: surface.getByLabel('City or municipality'), province: surface.getByLabel('Province'), postal: surface.getByLabel('Postal code'),
  })
  const save = async surface => {
    await Promise.all([surface.waitForURL(url => url.pathname === '/store/account' && url.searchParams.has('profile'), { timeout: 15000 }), surface.getByRole('button', { name: 'Save details', exact: true }).click()])
    return where(surface).searchParams.get('profile')
  }

  // Save: the typed details are stored and the account page says so; a reload shows them again.
  const saveJourney = async surface => {
    const d = details(surface)
    await d.first.fill('Ana'); await d.last.fill('Cruz'); await d.phone.fill('09171234567')
    await surface.getByLabel('Self-employed').check()
    await d.line1.fill('1 Rizal St'); await d.city.fill('Manila'); await d.province.fill('NCR'); await d.postal.fill('1000')
    check(await save(surface) === 'saved', 'the save did not answer saved')
    check(await surface.getByRole('status').filter({ hasText: 'Your details are saved.' }).isVisible(), 'no saved notice')
    await surface.goto(store + '/store/account')
    check(await details(surface).first.inputValue() === 'Ana', 'the first name is not shown again after reload')
    check(await details(surface).postal.inputValue() === '1000', 'the postal code is not shown again after reload')
    check(await surface.getByLabel('Self-employed').isChecked(), 'the work choice is not shown again after reload')
    check(await surface.getByRole('textbox', { name: 'Email' }).count() === 0 && await surface.locator('input[name="email"]').count() === 0, 'the email is editable')
  }

  // Invalid: the URL carries the outcome and the field names only; the saved values are shown again.
  const invalidJourney = async surface => {
    const d = details(surface)
    await d.phone.fill('not a number')
    await surface.evaluate(() => { document.querySelector('form[action="/store/account/profile/action"]').noValidate = true })
    check(await save(surface) === 'invalid', 'the refused save did not answer invalid')
    const url = where(surface)
    check(url.searchParams.get('fields') === 'phone', `the URL names ${url.searchParams.get('fields')}, not phone`)
    check(!url.toString().includes('Ana') && !url.toString().includes('0917') && !url.toString().includes('not a number'), 'a typed or saved value is in the URL')
    check(await surface.getByRole('alert').filter({ hasText: 'Check the marked fields.' }).isVisible(), 'no invalid alert')
    check(await details(surface).phone.getAttribute('aria-invalid') === 'true', 'the phone field is not marked')
    check(await details(surface).first.inputValue() === 'Ana', 'the saved first name is not re-shown')
  }

  // Clear: every field and the address can be emptied, and the cleared state is what a reload shows.
  const clearJourney = async surface => {
    const d = details(surface)
    await d.first.fill(''); await d.last.fill(''); await d.phone.fill('')
    await surface.getByLabel('Prefer not to say').check()
    await d.line1.fill(''); await d.city.fill(''); await d.province.fill(''); await d.postal.fill('')
    check(await save(surface) === 'saved', 'the clear did not answer saved')
    await surface.goto(store + '/store/account')
    check(await details(surface).first.inputValue() === '', 'the first name survived the clear')
    check(await details(surface).line1.inputValue() === '', 'the address survived the clear')
  }

  // Unavailable: the page says nothing was changed and keeps the saved values on screen.
  const unavailableJourney = async surface => {
    await surface.goto(store + '/store/account?profile=unavailable')
    check(await surface.getByRole('alert').filter({ hasText: 'Nothing was changed' }).isVisible(), 'no unavailable notice')
    check(await details(surface).first.count() === 1, 'the saved form is not shown under unavailable')
  }

  if (phase === 'profile') {
    for (const [width, theme] of [[390, 'light']]) {
      const { context, surface } = await open({ width, theme })
      await run(`profile ${width} ${theme}: sign in, save, reload, clear, invalid, unavailable`, async () => {
        context.subject = 'auth0|profile-p'
        context.email = 'profile-p@example.test'
        await signIn(surface, 'profile-p@example.test')
        await saveJourney(surface)
        await invalidJourney(surface)
        await clearJourney(surface)
        await unavailableJourney(surface)
        await surface.screenshot({ path: `${out}/profile-${width}-${theme}-${side}.png`, fullPage: true })
      })
      await context.close()
    }
  } else throw new Error(`unknown phase ${phase}`)
  return { phase, side, findings, seen }
}
