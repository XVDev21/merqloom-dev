// PROFILE (Q): the signed-in shopper's own details on /store/account. One function expression: phases come from globalThis.DXL.
// Synthetic only: the unique subject auth0|profile-p. Journeys per matrix cell: save (reload), invalid, clear, unavailable.
// Checks per cell: keyboard order through the form with a visible outline, no horizontal overflow. One no-JS pass at 390.
// On `before` (main) nothing is asserted: each check is recorded. On `after` (candidate) a failing check throws.
async page => {
  const { phase, side, before, store, out } = globalThis.DXL
  const browser = page.context().browser()
  const findings = [], seen = {}
  const widths = [320, 390, 768, 1280, 1440]
  const themes = ['light', 'dark', 'system']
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
  // Appearance: light and dark store the choice; system stores nothing, so the OS scheme decides (emulated).
  const open = async ({ width, theme, javaScriptEnabled = true }) => {
    const context = await browser.newContext({ viewport: { width, height: 900 }, javaScriptEnabled })
    await context.addInitScript(({ stored, value }) => { if (stored) localStorage.setItem('merqloom-appearance', value); else localStorage.removeItem('merqloom-appearance') }, { stored: theme !== 'system', value: theme })
    await wire(context)
    const surface = await context.newPage()
    surface.setDefaultTimeout(30000)
    await surface.emulateMedia({ colorScheme: theme === 'light' ? 'light' : 'dark' })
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
  const shoot = (surface, state, width, theme) => surface.screenshot({ path: `${out}/profile-${state}-${width}-${theme}-after.png`, fullPage: true })
  // No horizontal overflow on this page, at this width.
  const overflow = async (surface, label) => {
    check(!(await surface.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)), `horizontal overflow on ${label}`)
  }
  // Keyboard: from the start of main, Tab reaches the form fields in order, Save details last; each focused field shows a 2px outline.
  const keyboardForm = async (surface, label) => {
    await surface.evaluate(() => document.activeElement?.blur())
    const visited = []
    let inMain = false
    for (let i = 0; i < 40 && visited[visited.length - 1] !== 'Save details'; i++) {
      await surface.keyboard.press('Tab')
      const item = await surface.evaluate(() => {
        const el = document.activeElement, css = getComputedStyle(el)
        const named = el.type === 'radio' ? 'WORK' : (el.labels?.[0]?.innerText || el.getAttribute('aria-label') || el.innerText).trim()
        return { text: named, inMain: el.closest('main') !== null, visible: css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) >= 2 }
      })
      if (!inMain) { inMain = item.inMain; if (!inMain) continue }
      check(item.visible, `no 2px visible focus outline on ${item.text}, ${label}`)
      if (item.text !== 'Company name') visited.push(item.text)
    }
    const order = ['First name', 'Last name', 'Mobile number', 'WORK', 'Street address', 'Unit, building or barangay (optional)', 'City or municipality', 'Province', 'Postal code', 'Save details']
    check(JSON.stringify(visited) === JSON.stringify(order), `keyboard order is ${JSON.stringify(visited)}, ${label}`)
  }

  // Save: the typed details are stored and the account page says so; a reload shows them again.
  const saveJourney = async (surface, width, theme) => {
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
    check(await surface.locator('input[name="email"]').count() === 0, 'the email is editable')
    await overflow(surface, `saved ${width} ${theme}`)
    await keyboardForm(surface, `saved ${width} ${theme}`)
    await shoot(surface, 'saved', width, theme)
  }

  // Invalid: phone and postal are refused; the URL carries the outcome and only their field names; the saved values are shown again.
  const invalidJourney = async (surface, width, theme) => {
    const d = details(surface)
    await d.phone.fill('not a number'); await d.postal.fill('1x')
    await surface.evaluate(() => { document.querySelector('form[action="/store/account/profile/action"]').noValidate = true })
    check(await save(surface) === 'invalid', 'the refused save did not answer invalid')
    const url = where(surface)
    check(url.searchParams.get('fields') === 'phone,postal', `the URL names ${url.searchParams.get('fields')}, not phone,postal`)
    // Only the query and hash are read, decoded: the host and path are never part of this check.
    const carried = decodeURIComponent(url.search + url.hash)
    check(!carried.includes('Ana') && !carried.includes('0917') && !carried.includes('not a number') && !carried.includes('1x'), 'a typed or saved value is in the URL')
    check(await surface.getByRole('alert').filter({ hasText: 'Check the marked fields.' }).isVisible(), 'no invalid alert')
    check(await details(surface).phone.getAttribute('aria-invalid') === 'true', 'the phone field is not marked')
    check(await details(surface).postal.getAttribute('aria-invalid') === 'true', 'the postal field is not marked')
    check(await details(surface).first.inputValue() === 'Ana', 'the saved first name is not re-shown')
    await overflow(surface, `invalid ${width} ${theme}`)
    await shoot(surface, 'invalid', width, theme)
  }

  // Clear: every field and the address can be emptied; a reload shows the cleared state.
  const clearJourney = async (surface, width, theme) => {
    await surface.goto(store + '/store/account')
    const d = details(surface)
    await d.first.fill(''); await d.last.fill(''); await d.phone.fill('')
    await surface.getByLabel('Prefer not to say').check()
    await d.line1.fill(''); await d.city.fill(''); await d.province.fill(''); await d.postal.fill('')
    check(await save(surface) === 'saved', 'the clear did not answer saved')
    await surface.goto(store + '/store/account')
    check(await details(surface).first.inputValue() === '', 'the first name survived the clear')
    check(await details(surface).line1.inputValue() === '', 'the address survived the clear')
    await overflow(surface, `cleared ${width} ${theme}`)
    await shoot(surface, 'cleared', width, theme)
  }

  // Unavailable: the page says nothing was changed and keeps the saved form on screen.
  const unavailableJourney = async (surface, width, theme) => {
    await surface.goto(store + '/store/account?profile=unavailable')
    check(await surface.getByRole('alert').filter({ hasText: 'Nothing was changed' }).isVisible(), 'no unavailable notice')
    check(await details(surface).first.count() === 1, 'the saved form is not shown under unavailable')
    await overflow(surface, `unavailable ${width} ${theme}`)
    await shoot(surface, 'unavailable', width, theme)
  }

  // The full matrix: every width and theme runs the four journeys in order, each with its own screenshot.
  for (const width of widths) for (const theme of themes) {
    const { context, surface } = await open({ width, theme })
    await run(`profile ${width} ${theme}`, async () => {
      context.subject = 'auth0|profile-p'
      context.email = 'profile-p@example.test'
      await signIn(surface, 'profile-p@example.test')
      await saveJourney(surface, width, theme)
      await invalidJourney(surface, width, theme)
      await clearJourney(surface, width, theme)
      await unavailableJourney(surface, width, theme)
    })
    await context.close()
  }

  // No-JS at 390: Company shows the company input; save works with the form posted; the redirect shows the saved notice.
  {
    const { context, surface } = await open({ width: 390, theme: 'light', javaScriptEnabled: false })
    await run('profile no-JS 390: Company shows the company input and save works', async () => {
      context.subject = 'auth0|profile-p'
      context.email = 'profile-p@example.test'
      await surface.goto(store + '/store/account/auth/login?returnTo=' + encodeURIComponent('/store/account'))
      await surface.waitForURL(url => url.pathname === '/store/account' && !url.pathname.includes('/auth/'), { timeout: 10000 })
      await surface.getByLabel('Company', { exact: true }).check()
      check(await surface.getByLabel('Company name').isVisible(), 'no-JS: the company input does not show for Company')
      await surface.getByLabel('First name').fill('Ana')
      await surface.getByLabel('Company name').fill('Acme Trading')
      check(await save(surface) === 'saved', 'no-JS: the save did not redirect to saved')
      check(await surface.getByRole('status').filter({ hasText: 'Your details are saved.' }).isVisible(), 'no-JS: no saved notice')
    })
    await context.close()
  }
  return { phase, side, findings, seen }
}
