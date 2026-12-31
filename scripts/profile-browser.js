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
        return { text: named, inMain: el.closest('main') !== null, nav: el.closest('nav[aria-label="Account sections"]') !== null, visible: css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) >= 2 }
      })
      if (!inMain) { inMain = item.inMain; if (!inMain) continue }
      check(item.visible, `no 2px visible focus outline on ${item.text}, ${label}`)
      if (item.text !== 'Company name' && !item.nav) visited.push(item.text)
    }
    const order = ['First name', 'Last name', 'Mobile number', 'WORK', 'Street address', 'Unit, building or barangay (optional)', 'City or municipality', 'Province', 'Postal code', 'Save details']
    check(JSON.stringify(visited) === JSON.stringify(order), `keyboard order is ${JSON.stringify(visited)}, ${label}`)
  }

  // Save: the typed details are stored and the account page says so; a reload shows them again.
  const saveJourney = async (surface, width, theme) => {
    const d = details(surface)
    await d.first.fill('Synthetic'); await d.last.fill('Shopper'); await d.phone.fill('09170001234')
    await surface.getByLabel('Self-employed').check()
    await d.line1.fill('100 Test Road'); await d.city.fill('Test City'); await d.province.fill('NCR'); await d.postal.fill('1000')
    check(await save(surface) === 'saved', 'the save did not answer saved')
    check(await surface.getByRole('status').filter({ hasText: 'Your details are saved.' }).isVisible(), 'no saved notice')
    check(await surface.evaluate(() => document.activeElement?.textContent?.includes('Your details are saved.') === true), 'the saved outcome does not have focus')
    await surface.goto(store + '/store/account')
    check(await details(surface).first.inputValue() === 'Synthetic', 'the first name is not shown again after reload')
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
    check(!carried.includes('Synthetic') && !carried.includes('0917') && !carried.includes('not a number') && !carried.includes('1x'), 'a typed or saved value is in the URL')
    check(await surface.getByRole('alert').filter({ hasText: 'Check the marked fields.' }).isVisible(), 'no invalid alert')
    check(await details(surface).phone.getAttribute('aria-invalid') === 'true', 'the phone field is not marked')
    check(await details(surface).postal.getAttribute('aria-invalid') === 'true', 'the postal field is not marked')
    check(await surface.evaluate(() => document.activeElement?.labels?.[0]?.innerText?.trim() === 'Mobile number'), 'the first refused field (phone) does not have focus')
    check(await details(surface).first.inputValue() === 'Synthetic', 'the saved first name is not re-shown')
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

  // ACCOUNT-1 (Q): the signed-out view is reached by a real sign-out; the four sections are in-page links.
  const signOut = async surface => {
    await surface.getByRole('main').getByRole('link', { name: 'Sign out', exact: true }).click()
    await surface.getByRole('heading', { name: 'Continue with your account', exact: true }).waitFor({ state: 'visible', timeout: 10000 })
  }
  // Sign-out and re-entry: the saved details are shown again for the same shopper after a full sign-out and sign-in.
  const signOutJourney = async (context, surface, width, theme) => {
    await surface.goto(store + '/store/account')
    await signOut(surface)
    context.subject = 'auth0|profile-p'
    context.email = 'profile-p@example.test'
    await signIn(surface, 'profile-p@example.test')
    await surface.goto(store + '/store/account')
    check(await details(surface).first.inputValue() === 'Synthetic', 'the first name is not shown again after sign-out and re-entry')
    check(await details(surface).postal.inputValue() === '1000', 'the postal code is not shown again after sign-out and re-entry')
    await overflow(surface, `re-entry ${width} ${theme}`)
  }
  // Two distinct shoppers: a second subject sees none of the first shopper's details, saves its own, and the first shopper keeps theirs.
  const twoShoppersJourney = async (context, surface, width, theme) => {
    await surface.goto(store + '/store/account')
    await signOut(surface)
    context.subject = 'auth0|profile-q'
    context.email = 'profile-q@example.test'
    await signIn(surface, 'profile-q@example.test')
    await surface.goto(store + '/store/account')
    check(await details(surface).first.inputValue() !== 'Synthetic', 'a second shopper sees the first shopper first name')
    check(await details(surface).line1.inputValue() !== '100 Test Road', 'a second shopper sees the first shopper address')
    await details(surface).first.fill('Second'); await details(surface).last.fill('Tester')
    check(await save(surface) === 'saved', 'the second shopper save did not answer saved')
    await signOut(surface)
    context.subject = 'auth0|profile-p'
    context.email = 'profile-p@example.test'
    await signIn(surface, 'profile-p@example.test')
    await surface.goto(store + '/store/account')
    check(await details(surface).first.inputValue() === 'Synthetic', 'the first shopper first name changed after the second shopper saved')
    check(await details(surface).first.inputValue() !== 'Second', 'the first shopper sees the second shopper first name')
    await overflow(surface, `two shoppers ${width} ${theme}`)
  }
  // Navigation: each in-page link reaches its section, and the section is in the viewport after the click.
  // U dbd0b29: role navigation "Account sections"; each link targets its section id, and the section's h2 names it.
  const sections = [['Personal details', 'personal-details'], ['Delivery address', 'delivery-address'], ['Security', 'security'], ['Orders', 'orders']]
  const navigationJourney = async (surface, width, theme) => {
    await surface.goto(store + '/store/account')
    const nav = surface.getByRole('navigation', { name: 'Account sections' })
    for (const [name, id] of sections) {
      const link = nav.getByRole('link', { name, exact: true })
      if (name === 'Orders' && await link.count() === 0) continue
      check(await link.count() === 1, `no Account sections link named ${name}, ${width} ${theme}`)
      check(await link.getAttribute('href') === '#' + id, `the ${name} link does not target #${id}, ${width} ${theme}`)
      await link.click()
      const target = await surface.evaluate(id => {
        const el = document.getElementById(id)
        if (!el) return null
        const box = el.getBoundingClientRect()
        return { top: box.top, bottom: box.bottom, height: innerHeight, heading: el.querySelector('h2')?.textContent?.trim() ?? '' }
      }, id)
      check(target !== null, `the ${name} link targets no element, ${width} ${theme}`)
      // The Orders heading reads "Your orders"; the other headings carry the link name.
      check(target.heading.toLowerCase().includes(name === 'Orders' ? 'orders' : name.toLowerCase()), `the ${name} link targets "${target.heading}", ${width} ${theme}`)
      check(target.top < target.height && target.bottom > 0, `the ${name} section is not in the viewport after its link, ${width} ${theme}`)
    }
    await overflow(surface, `navigation ${width} ${theme}`)
  }
  // Disabled (profileOff from the runner): no form, no save button, and the off notice is shown. Not a retry state.
  const disabledJourney = async (surface, width, theme) => {
    await surface.goto(store + '/store/account')
    check(await surface.getByText("Saving your details isn't available on this store yet.").isVisible(), `no disabled notice, ${width} ${theme}`)
    check(await surface.getByRole('button', { name: 'Save details', exact: true }).count() === 0, `a save button shows while disabled, ${width} ${theme}`)
    check(await details(surface).first.count() === 0, `a form field shows while disabled, ${width} ${theme}`)
    check(await surface.getByRole('link', { name: 'Try again', exact: true }).count() === 0, `a retry link shows while disabled, ${width} ${theme}`)
    await overflow(surface, `disabled ${width} ${theme}`)
  }
  // Temporary read failure (readFailure from the runner): a retry link that is a plain GET to /store/account; not the disabled notice.
  const readFailureJourney = async (surface, width, theme) => {
    await surface.goto(store + '/store/account')
    const retry = surface.getByRole('link', { name: 'Try again', exact: true })
    check(await surface.getByRole('alert').filter({ hasText: "We couldn't load your saved details. Nothing was changed." }).isVisible(), `no read-failure alert, ${width} ${theme}`)
    check(await retry.count() === 1, `no Try again link on a temporary read failure, ${width} ${theme}`)
    check(await retry.getAttribute('href') === '/store/account', `the retry link is not a GET to /store/account, ${width} ${theme}`)
    check(await details(surface).first.count() === 0, `a form shows on a failed read, ${width} ${theme}`)
    check(await surface.evaluate(() => document.getElementById('delivery-address') === null), `the delivery address shows on a failed read, ${width} ${theme}`)
    check(await surface.getByText("Saving your details isn't available on this store yet.").count() === 0, `the disabled notice shows on a temporary failure, ${width} ${theme}`)
    await overflow(surface, `read failure ${width} ${theme}`)
  }
  // Cart separation: the account page never shows cart lines, subtotals or product prices.
  const cartJourney = async (surface, width, theme) => {
    await surface.goto(store + '/store/account')
    const text = await surface.locator('main').innerText()
    check(!/Subtotal|Add to cart|\$\d|₱\d/.test(text), `cart or product money is on the account page, ${width} ${theme}`)
  }

  // Enabled phases only: a disabled phase (profileOff) skips the matrix and the no-JS pass below.
  if (!globalThis.DXL.profileOff) {
  // A1R access, enabled: a guest has no details form; a signed-in shopper has one. The shopper context carries its subject and email before the sign-in.
  await run('access: a guest has no details form, a signed-in shopper has one (390 light)', async () => {
    const guest = await open({ width: 390, theme: 'light' })
    await guest.surface.goto(store + '/store/account', { waitUntil: 'load' })
    check(await details(guest.surface).first.count() === 0, 'a guest sees the first-name field on /store/account')
    check(await details(guest.surface).phone.count() === 0, 'a guest sees the mobile field on /store/account')
    await guest.context.close()
    const shopper = await open({ width: 390, theme: 'light' })
    shopper.context.subject = 'auth0|profile-p'
    shopper.context.email = 'profile-p@example.test'
    await signIn(shopper.surface, 'profile-p@example.test')
    await shopper.surface.goto(store + '/store/account', { waitUntil: 'load' })
    check(await details(shopper.surface).first.count() === 1, 'a signed-in shopper has no first-name field on /store/account')
    seen.access = 'guest: no details form; signed-in shopper: details form'
    seen.notExercised = 'merchant redirects: covered in session-toast-browser; supplier redirects: supplier proof off (gap, not run)'
    await shopper.context.close()
  })
  // The full matrix: every width and theme runs the journeys in order, each with its own screenshot.
  for (const width of widths) for (const theme of themes) {
    const { context, surface } = await open({ width, theme })
    await run(`profile ${width} ${theme}`, async () => {
      context.subject = 'auth0|profile-p'
      context.email = 'profile-p@example.test'
      await signIn(surface, 'profile-p@example.test')
      await saveJourney(surface, width, theme)
      await run(`re-entry ${width} ${theme}`, () => signOutJourney(context, surface, width, theme))
      await run(`two shoppers ${width} ${theme}`, () => twoShoppersJourney(context, surface, width, theme))
      await invalidJourney(surface, width, theme)
      await clearJourney(surface, width, theme)
      await unavailableJourney(surface, width, theme)
      await run(`navigation ${width} ${theme}`, () => navigationJourney(surface, width, theme))
      await run(`cart ${width} ${theme}`, () => cartJourney(surface, width, theme))
      if (globalThis.DXL.readFailure) await run(`read failure ${width} ${theme}`, () => readFailureJourney(surface, width, theme))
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
      await surface.getByLabel('First name').fill('Synthetic')
      await surface.getByLabel('Company name').fill('Test Trading Co')
      check(await save(surface) === 'saved', 'no-JS: the save did not redirect to saved')
      check(await surface.getByRole('status').filter({ hasText: 'Your details are saved.' }).isVisible(), 'no-JS: no saved notice')
    })
    await context.close()
  }
  }
  // The disabled variant is a separate run: the runner sets profileOff, and the same account page shows the off notice.
  if (globalThis.DXL.profileOff) {
    const { context, surface } = await open({ width: 390, theme: 'light' })
    // A1R access, disabled: a guest has no details form on /store/account; the off notice is the page's only state for the form.
    await run('disabled access: a guest has no details form (390 light)', async () => {
      const guest = await open({ width: 390, theme: 'light' })
      await guest.surface.goto(store + '/store/account', { waitUntil: 'load' })
      check(await details(guest.surface).first.count() === 0, 'a guest sees the first-name field on /store/account')
      check(await details(guest.surface).phone.count() === 0, 'a guest sees the mobile field on /store/account')
      await guest.context.close()
    })
    await run('disabled 390 light', async () => {
      context.subject = 'auth0|profile-p'
      context.email = 'profile-p@example.test'
      await signIn(surface, 'profile-p@example.test')
      await disabledJourney(surface, 390, 'light')
    })
    await context.close()
  }
  return { phase, side, findings, seen }
}
