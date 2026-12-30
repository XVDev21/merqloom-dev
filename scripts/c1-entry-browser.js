// Buyer entry panel on a disposable stack. Open any Store page first, then:
//   playwright-cli run-code --filename=scripts/c1-entry-browser.js
// The view checked is the one the running configuration produces: Auth0 unset (unavailable),
// synthetic Auth0 values (signed out), or those values plus a synthetic session cookie (ready).
// The conflict view has no route until C1-S2c and is not reachable here.
// SETTINGS: the entry panel's cart view (ready) is on the protected /store/account/saved-cart. Signed out or with sign-in
// unavailable, that page sends the visitor to /store/account, whose sign-in views are checked here instead.
async page => {
  const base = new URL(page.url()).origin
  const savedCart = base + '/store/account/saved-cart'
  const check = (value, message) => { if (!value) throw new Error(message) }
  const errors = []
  const onConsole = message => { if (message.type() === 'error') errors.push(message.text()) }
  const onError = error => errors.push(String(error))
  page.on('console', onConsole)
  page.on('pageerror', onError)

  const views = {
    unavailable: { h1: 'Continue with your account', h2: 'Sign in or sign up', order: ['Try again'], path: '/store/account' },
    'signed-out': { h1: 'Continue with your account', h2: 'Sign in or sign up', order: ['Sign in', 'Create an account'], path: '/store/account' },
    ready: { h1: 'Your cart summary', h2: 'Items in this cart', order: ['← Back to cart', 'Edit cart', 'Sign out'], path: '/store/account/saved-cart' },
  }
  const panel = surface => surface.locator('main section')
  // Cart lines, hrefs and control labels, without ids that change between renders.
  const snapshot = surface => panel(surface).evaluate(el => JSON.stringify([el.innerText,
    [...el.querySelectorAll('a')].map(a => a.getAttribute('href'))]))

  const response = await page.goto(savedCart)
  check(response.status() === 200, 'Account view did not load')
  check(/private/.test(response.headers()['cache-control']) && /no-store/.test(response.headers()['cache-control']), 'Account view may be cached')
  const name = await panel(page).getByRole('link', { name: 'Try again' }).count() ? 'unavailable'
    : await panel(page).getByRole('link', { name: 'Sign out' }).count() ? 'ready' : 'signed-out'
  const view = views[name]
  check(new URL(page.url()).pathname === view.path, `The ${name} view is at ${new URL(page.url()).pathname}, not ${view.path}`)
  const account = base + view.path
  await page.getByRole('heading', { level: 1, name: view.h1 }).waitFor()
  await page.getByRole('heading', { level: 2, name: view.h2 }).waitFor()
  const original = await snapshot(page)

  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    for (const width of [320, 390, 768, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Horizontal overflow at ' + width)
      await page.screenshot({ path: `.playwright-cli/entry-${name}-${scheme}-${width}.png`, fullPage: true })
    }
    const low = await panel(page).evaluate(root => {
      const channels = color => color.match(/[\d.]+/g).map(Number)
      const luminance = color => channels(color).slice(0, 3).map(v => v / 255)
        .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
        .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0)
      return [...root.querySelectorAll('h1, h2, p, a, button:not(:disabled), li')].filter(el => el.innerText.trim()).filter(el => {
        let surface = el
        while (surface.parentElement && channels(getComputedStyle(surface).backgroundColor)[3] === 0) surface = surface.parentElement
        const pair = [luminance(getComputedStyle(el).color), luminance(getComputedStyle(surface).backgroundColor)]
        return (Math.max(...pair) + .05) / (Math.min(...pair) + .05) < 4.5
      }).map(el => el.innerText.trim().slice(0, 40))
    })
    check(!low.length, `Contrast below 4.5:1 in ${scheme}: ${low}`)
  }

  const keyboard = async (surface, label) => {
    await surface.getByRole('link', { name: view.order[0] }).focus()
    for (const [index, expected] of view.order.entries()) {
      if (index) await surface.keyboard.press('Tab')
      const focused = await surface.evaluate(() => {
        const el = document.activeElement, css = getComputedStyle(el)
        return { text: el.innerText.trim(), visible: css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) >= 2 }
      })
      check(focused.text === expected, `${label} keyboard order: expected ${expected}, got ${focused.text}`)
      // The first element was focused by script; visibility is asserted on keyboard moves.
      if (index) check(focused.visible, `${label} focus is not visible on ${expected}`)
    }
  }
  await keyboard(page, 'Scripted')

  for (const query of ['?state=conflict', '?state=ready&action=https://evil.example/', '?next=https://evil.example/', '?redirect=/store/cart&state=denied', '?error=other']) {
    await page.goto(account + query)
    await page.getByRole('heading', { level: 1, name: view.h1 }).waitFor()
    check(await snapshot(page) === original, 'A forged query changed the view: ' + query)
    check(new URL(page.url()).origin === base && new URL(page.url()).pathname === view.path, 'A forged query moved the page')
  }
  await page.goto(account + '?error=auth')
  const notice = await panel(page).getByText('Sign-in could not be completed.').count()
  check(notice === (name === 'signed-out' ? 1 : 0), 'The sign-in failure notice belongs to the signed-out view only')

  const context = await page.context().browser().newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  try {
    await context.addCookies(await page.context().cookies())
    const plain = await context.newPage()
    await plain.goto(account)
    await plain.getByRole('heading', { level: 1, name: view.h1 }).waitFor()
    check(await snapshot(plain) === original, 'The view differs without JavaScript')
    await keyboard(plain, 'No-JavaScript')
    if (name === 'unavailable') {
      await plain.getByRole('link', { name: 'Try again' }).press('Enter')
      await plain.waitForURL(url => url.pathname === '/store/account')
      await plain.getByRole('heading', { level: 1, name: view.h1 }).waitFor()
    }
  } finally { await context.close() }

  page.off('console', onConsole)
  page.off('pageerror', onError)
  check(!errors.length, 'Console errors: ' + errors.join(' | '))
  return `Passed for the ${name} view: private response, five widths in light and dark, contrast, keyboard order and focus, forged queries, no JavaScript, no console errors`
}
