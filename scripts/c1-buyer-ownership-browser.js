// Buyer ownership journeys against the disposable proof described in docs/verification/C1-S2C.md.
// The issuer is unpublished, so this spec answers the two browser redirects to it itself.
// Choose a phase with the URL, then run:
//   playwright-cli goto 'http://127.0.0.1:28000/store?phase=bind'
//   playwright-cli run-code --filename=scripts/c1-buyer-ownership-browser.js
// Phases, in order, with a fixture step between them: bind, main, adopt, recover, adopted-revoked, adopt, revoked-quiet, adopt, expired, receipt, receipt-left,
// pending, pending-left, revoked. guest-logout runs on its own.
// handover-a then handover-b need the backend transfer proof off.
async page => {
  const base = new URL(page.url()).origin
  const phase = new URL(page.url()).searchParams.get('phase')
  const run = new URL(page.url()).searchParams.get('run') ?? 'r1'
  const check = (value, message) => { if (!value) throw new Error(message) }
  const errors = []
  // SETTINGS: /store/account is the shopper's settings page; the protected cart views are at /store/account/saved-cart.
  const account = base + '/store/account', savedCart = base + '/store/account/saved-cart', cartPage = base + '/store/cart'
  let identity = null

  const wire = async context => {
    context.on('weberror', error => errors.push(String(error.error())))
    await context.route(url => url.pathname === '/store/account/auth/login', async route => {
      const response = await route.fetch({ maxRedirects: 0 })
      const authorize = new URL(response.headers().location)
      check(authorize.origin === 'https://buyer.example.test', 'Login must go to the synthetic issuer')
      const back = new URL(authorize.searchParams.get('redirect_uri'))
      back.searchParams.set('state', authorize.searchParams.get('state'))
      if (identity) back.searchParams.set('code', btoa(JSON.stringify({ sub: run + '|' + identity,
        email: `${run}-${identity}@example.test`, nonce: authorize.searchParams.get('nonce') })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'))
      else back.searchParams.set('error', 'access_denied')
      await route.fulfill({ response, status: 302, headers: { ...response.headers(), location: back.href } })
    })
    await context.route(url => url.pathname === '/store/account/auth/logout', async route => {
      const response = await route.fetch({ maxRedirects: 0 })
      const issuer = new URL(response.headers().location)
      const back = issuer.searchParams.get('post_logout_redirect_uri') ?? issuer.searchParams.get('returnTo')
      await route.fulfill({ response, status: 302, headers: { ...response.headers(), location: back } })
    })
  }
  // The landing is passed in: a moved cart, a conflict or a refusal lands on the saved-cart page; any other sign-in on the
  // account page. `null` accepts either, for a fixture whose outcome is the thing under test.
  const signIn = async (surface, who, landing = '/store/account') => {
    identity = who
    await surface.goto(base + '/store/account/auth/login')
    await surface.waitForURL(url => landing ? url.pathname === landing : ['/store/account', '/store/account/saved-cart'].includes(url.pathname))
    await surface.getByRole('heading', { level: 1 }).waitFor()
  }
  const toSavedCart = async surface => { await surface.goto(savedCart); await surface.getByRole('heading', { level: 1 }).waitFor() }
  const signOut = async surface => {
    await surface.goto(account)
    await surface.getByRole('link', { name: 'Sign out' }).click()
    await surface.waitForURL(url => url.pathname === '/store/account')
    await surface.getByRole('link', { name: 'Sign in' }).waitFor()
  }
  const addCart = async (surface, finish) => {
    await surface.goto(base + '/store/desk-tray')
    await surface.getByRole('link', { name: finish }).click()
    await surface.getByRole('button', { name: `Add ${finish} to cart` }).click()
    if (!['/store/cart', '/store/checkout'].includes(new URL(surface.url()).pathname)) await surface.locator('[data-cart-toast] a').click()
    await surface.waitForURL(url => url.pathname === '/store/cart')
    await surface.getByText(finish, { exact: true }).waitFor()
  }
  const noContents = async surface => {
    check(!/Walnut|Natural|PHP|Qty|Quantity/.test(await text(surface)), 'Cart contents are visible at ' + surface.url())
    check(await main(surface).locator('button, input, form').count() === 0, 'Cart controls are visible at ' + surface.url())
  }
  const emptyCart = async surface => {
    await surface.goto(cartPage)
    await surface.getByRole('heading', { name: 'Your cart is empty' }).waitFor()
  }
  // A token the server discarded reads as an expired cart, never as anyone's items.
  const discardedCart = async surface => {
    await surface.goto(cartPage)
    await surface.getByRole('heading', { name: 'Cart unavailable' }).waitFor()
    check(!/Walnut|Natural|PHP/.test(await surface.locator('main').innerText()), 'A discarded token shows cart data')
  }
  const heading = (surface, name) => surface.getByRole('heading', { name }).waitFor()
  const main = surface => surface.locator('main')
  const text = surface => main(surface).innerText()
  const sessionToken = async context => (await context.cookies()).find(cookie => cookie.name === 'merqloom_session')?.value

  const render = async (surface, name) => {
    for (const width of [320, 390, 768, 1280, 1440]) {
      await surface.setViewportSize({ width, height: 900 })
      check(await surface.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: overflow at ${width}`)
      await surface.screenshot({ path: `.playwright-cli/s2c-${name}-${width}.png`, fullPage: true })
    }
    await surface.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    for (const width of [390, 1280]) {
      await surface.setViewportSize({ width, height: 900 })
      await surface.screenshot({ path: `.playwright-cli/s2c-${name}-dark-${width}.png`, fullPage: true })
    }
    await surface.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  }
  const tabs = async (surface, names) => {
    await main(surface).getByRole('link', { name: names[0], exact: true }).focus()
    for (const name of names.slice(1)) {
      await surface.keyboard.press('Tab')
      const focused = await surface.evaluate(() => {
        const css = getComputedStyle(document.activeElement)
        return { text: document.activeElement.innerText.trim(), visible: css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) >= 2 }
      })
      check(focused.text === name && focused.visible, `Keyboard: expected visible focus on ${name}, got ${focused.text}`)
    }
  }
  const noScript = async (verify) => {
    const context = await page.context().browser().newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } })
    try {
      await wire(context)
      await context.addCookies(await page.context().cookies())
      await verify(await context.newPage(), context)
    } finally { await context.close() }
  }
  // A forged, same-origin form post carrying this browser's cookies.
  const forge = async (route, form) => {
    const response = await page.request.post(base + route, { form, headers: { origin: base }, maxRedirects: 0 })
    return { status: response.status(), location: response.headers().location ?? '' }
  }
  const conflictView = async surface => {
    await surface.goto(savedCart)
    await heading(surface, 'Your account already has an open cart')
    const links = await main(surface).locator('a').evaluateAll(all => all.map(a => a.getAttribute('href')))
    check(JSON.stringify(links) === '["/store/cart","/store/account/auth/logout"]', 'Conflict offers exactly its two links: ' + links)
    check(await main(surface).locator('button, input, form').count() === 0, 'Conflict has another control')
    const shown = await text(surface)
    check(/Nothing was merged or replaced/.test(shown) && /Signing out disconnects this guest cart/.test(shown), 'Conflict copy is incomplete')
    check(!/PHP|USD|cart_|Walnut|Natural|Desk tray/.test(shown), 'Conflict shows cart data')
    for (const query of ['?state=ready', '?next=https://evil.example/', '?state=denied&redirect=/store/checkout']) {
      await surface.goto(savedCart + query)
      await heading(surface, 'Your account already has an open cart')
      check(await text(surface) === shown && new URL(surface.url()).origin === base, 'A forged query changed the view: ' + query)
    }
  }

  await wire(page.context())
  page.on('pageerror', error => errors.push(String(error)))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1280, height: 900 })

  if (phase === 'bind') {
    await page.context().clearCookies()
    await signIn(page, 'empty')
    await toSavedCart(page)
    await heading(page, 'Items in this cart')
    await signOut(page)
  } else if (phase === 'main') {
    await page.context().clearCookies()
    // Cancel before adoption leaves the guest cart as it was.
    await addCart(page, 'Walnut')
    await page.goto(cartPage)
    const guest = await text(page)
    await signIn(page, null)
    await heading(page, 'Sign-in was cancelled')
    await render(page, 'cancelled')
    await page.goto(account)
    await heading(page, 'Sign in or sign up')
    await page.goto(cartPage)
    check(await text(page) === guest, 'Cancel changed the guest cart')

    // Adopt once, rotate the browser session and freeze the cart in the storefront.
    const before = await sessionToken(page.context())
    await signIn(page, 'a', '/store/account/saved-cart')
    await heading(page, 'Items in this cart')
    await page.getByText(/Your cart is saved to your account/).waitFor()
    await page.getByText('Walnut · Qty 1').waitFor()
    const adopted = await sessionToken(page.context())
    check(before && adopted && before !== adopted, 'The browser session was not rotated')
    await render(page, 'adopted')
    await tabs(page, ['← Back to cart', 'Sign out'])
    const stale = await page.context().browser().newContext()
    try {
      await stale.addCookies([{ name: 'merqloom_session', value: before, url: base }])
      const other = await stale.newPage()
      await discardedCart(other)
    } finally { await stale.close() }
    await page.goto(cartPage)
    await page.getByText(/This cart is saved to your account\./).waitFor()
    await noContents(page)
    check(await main(page).locator('a[href="/store/checkout"]').count() === 0, 'An adopted cart still offers checkout')
    const frozen = await text(page)
    await render(page, 'adopted-cart')
    const variant = 'variant_forged'
    for (const form of [{ action: 'add', handle: 'desk-tray', variant_id: variant, quantity: '1' },
      { action: 'update', line_id: 'line_forged', quantity: '5' }, { action: 'remove', line_id: 'line_forged' }]) {
      const result = await forge('/store/cart/action', form)
      check(result.location.includes('/store/cart?error=account'), 'A forged cart post was not refused: ' + result.location)
    }
    for (const action of ['prepare', 'complete']) {
      const result = await forge('/store/checkout/action', { action })
      check(new URL(result.location, base).pathname === '/store/account/saved-cart', 'A forged checkout post was not refused: ' + result.location)
    }
    await page.goto(base + '/store/checkout')
    check(new URL(page.url()).pathname === '/store/account/saved-cart', 'Checkout is open for an adopted cart')
    await page.goto(cartPage)
    check(await text(page) === frozen, 'A forged post changed the adopted cart')
    // A second sign-in repeats the same intent without a second adoption; wherever it lands, the cart is still saved.
    await signIn(page, 'a', null)
    await toSavedCart(page)
    await page.getByText(/Your cart is saved to your account/).waitFor()

    // Sign-out revokes the sign-in and disconnects the cart. A replayed cookie jar gets nothing.
    const jar = await page.context().cookies()
    await signOut(page)
    await emptyCart(page)
    const replay = await page.context().browser().newContext()
    try {
      await replay.addCookies(jar)
      const other = await replay.newPage()
      await discardedCart(other)
      await other.goto(account)
      await heading(other, 'Sign in or sign up')
      check(!/example\.test|Walnut/.test(await text(other)), 'A replayed cookie jar saw the earlier buyer')
    } finally { await replay.close() }

    // Buyer B on the same device starts empty.
    await signIn(page, 'b')
    await toSavedCart(page)
    await page.getByText('Your cart is empty.').waitFor()
    check(!new RegExp(`${run}-a@|Walnut`).test(await text(page)), 'Buyer B saw buyer A')
    await signOut(page)

    for (const [who, finish] of [['a', 'Natural'], ['empty', 'Walnut']]) {
      await addCart(page, finish)
      const kept = await text(page)
      await signIn(page, who, '/store/account/saved-cart')
      await conflictView(page)
      await render(page, 'conflict-' + (who === 'a' ? 'filled' : 'empty'))
      await page.goto(savedCart)
      await tabs(page, ['Return to this cart', 'Sign out'])
      await noScript(async other => {
        await conflictView(other)
        await other.goto(savedCart)
        await tabs(other, ['Return to this cart', 'Sign out'])
      })
      await page.goto(cartPage)
      check((await text(page)).includes(finish) && await main(page).getByRole('button', { name: 'Update' }).count() === 1,
        'The guest cart is not usable after a conflict')
      check(kept.includes(finish), 'fixture')
      await signOut(page)
      await emptyCart(page)
    }

    // No JavaScript: the whole adoption journey.
    await noScript(async (other, context) => {
      await context.clearCookies()
      await addCart(other, 'Natural')
      await signIn(other, 'plain', '/store/account/saved-cart')
      await other.getByText(/Your cart is saved to your account/).waitFor()
      await other.goto(cartPage)
      check(await main(other).locator('button').count() === 0, 'No-JS adopted cart has controls')
      await signOut(other)
      await emptyCart(other)
    })
  } else if (phase === 'adopt') {
    await page.context().clearCookies()
    await addCart(page, 'Walnut')
    await signIn(page, 'c', '/store/account/saved-cart')
    await page.getByText(/Your cart is saved to your account/).waitFor()
    // A current, valid owner keeps seeing the cart, read-only.
    await page.reload()
    await page.getByText('Walnut · Qty 1').waitFor()
    check(await main(page).locator('button, input, form').count() === 0, 'The owned cart has controls')
  } else if (phase === 'guest-logout') {
    // A link to the logout route must not discard the cart of a guest who never signed in.
    await page.context().clearCookies()
    await addCart(page, 'Walnut')
    await page.goto(base + '/store/account/auth/logout')
    await page.goto(cartPage)
    await page.getByText('Walnut', { exact: true }).waitFor()
  } else if (phase === 'handover-a') {
    // Run with the backend transfer proof off and the fixture armed to lose the next completion.
    await page.context().clearCookies()
    await signIn(page, 'h')
    await addCart(page, 'Walnut')
    await page.goto(base + '/store/checkout')
    for (const [label, value] of [['Email', 'handover@example.test'], ['First name', 'Fixture'], ['Last name', 'Buyer'],
      ['Street address', '1 Sample Road'], ['City', 'Makati'], ['Postal code', '1200']]) await page.getByLabel(label).fill(value)
    await page.getByRole('button', { name: 'Review order' }).click()
    await page.getByRole('button', { name: 'Place test order' }).click()
    await heading(page, 'Check your order')
    // Keep a copy of the token, as a replaying browser would, before signing out.
    await page.context().addCookies([{ name: 'fixture_earlier', value: await sessionToken(page.context()), url: base }])
    await signOut(page)
  } else if (phase === 'handover-b') {
    // Buyer B on the same device. With &locked=1 the fixture holds the earlier session's lock.
    const earlier = (await page.context().cookies()).find(cookie => cookie.name === 'fixture_earlier')?.value
    check(earlier, 'Run handover-a first')
    await signIn(page, 'i')
    check(await sessionToken(page.context()) !== earlier, 'Buyer B kept the earlier session')
    await emptyCart(page)
    await page.goto(base + '/store/confirmation')
    await heading(page, 'No confirmed order in this session')
    await page.goto(base + '/store/checkout')
    check(new URL(page.url()).pathname === '/store/cart', 'Buyer B reached the earlier checkout')
    await signOut(page)
    // A replay of the earlier token shows nothing of buyer A.
    const other = await page.context().browser().newContext()
    try {
      await other.addCookies([{ name: 'merqloom_session', value: earlier, url: base }])
      const surface = await other.newPage()
      for (const route of ['/store/cart', '/store/checkout', '/store/confirmation']) {
        await surface.goto(base + route)
        check(!/Walnut|PHP|Order status pending|Check your order|Test order confirmed/.test(await surface.locator('main').innerText()),
          'A replayed token shows the earlier buyer at ' + route)
      }
    } finally { await other.close() }
  } else if (phase === 'recover') {
    // The fixture dropped the adoption result, as a lost response would. The same intent is repeated, and its answer is
    // shown on the saved-cart page, never skipped past.
    await signIn(page, 'c', '/store/account/saved-cart')
    await page.getByText(/Your cart is saved to your account/).waitFor()
  } else if (phase === 'adopted-revoked') {
    // The fixture revoked this buyer's binding after adoption.
    // A refused sign-in is explained on the saved-cart page, never skipped past.
    await signIn(page, 'c', '/store/account/saved-cart')
    await heading(page, 'This account view is not available')
    check(!/Walnut|PHP/.test(await text(page)), 'Denied shows cart data')
    await noContents(page)
    await emptyCart(page)
  } else if (phase === 'revoked-quiet') {
    // The fixture revoked the binding after adoption. Nobody signs in again.
    await page.goto(cartPage)
    await page.locator('main h1').waitFor()
    await noContents(page)
    await page.goto(savedCart)
    await heading(page, 'This account view is not available')
    await noContents(page)
    await emptyCart(page)
  } else if (phase === 'expired') {
    // The fixture moved this browser session's sign-in expiry into the past.
    await page.goto(account)
    await heading(page, 'Your sign-in expired')
    await render(page, 'expired')
    // An expired cart says so. It is not the same as a genuinely empty cart, and it shows nothing of the buyer.
    await discardedCart(page)
    await page.getByText('This cart has expired or is no longer available.').waitFor()
    await page.getByRole('button', { name: 'Start a new cart' }).waitFor()
    check(!await page.getByRole('heading', { name: 'Your cart is empty' }).count(), 'An expired cart reads as empty')
    check(!new RegExp(`${run}-c@`).test(await text(page)), 'The expired cart names the buyer')
    // Adding from a product page works straight away, without a reset. Tried in a copy of this browser.
    const direct = await page.context().browser().newContext()
    try {
      await direct.addCookies((await page.context().cookies()).filter(cookie => cookie.name === 'merqloom_session'))
      const surface = await direct.newPage()
      await addCart(surface, 'Natural')
      check(!new URL(surface.url()).searchParams.has('error'), 'A direct add was refused after expiry')
      check(!/Walnut/.test(await surface.locator('main').innerText()), 'The new cart carries the expired item')
    } finally { await direct.close() }
    await page.getByRole('button', { name: 'Start a new cart' }).click()
    await page.getByRole('heading', { name: 'Your cart is empty' }).waitFor()
    await page.goto(account)
    await heading(page, 'Sign in or sign up')
    await signIn(page, 'b')
    check(!new RegExp(`${run}-c@|Walnut`).test(await text(page)), 'Buyer B saw the expired buyer')
    await signOut(page)
  } else if (phase === 'receipt') {
    await page.context().clearCookies()
    await signIn(page, 'd')
  } else if (phase === 'receipt-left') {
    // The fixture stored a synthetic completed order in D's browser session.
    await page.goto(base + '/store/confirmation')
    await heading(page, 'Test order confirmed')
    await signOut(page)
    await signIn(page, 'b')
    await page.goto(base + '/store/confirmation')
    await heading(page, 'No confirmed order in this session')
    await signOut(page)
  } else if (phase === 'pending') {
    await page.context().clearCookies()
    await addCart(page, 'Walnut')
  } else if (phase === 'pending-left') {
    // The fixture marked this guest session's completion as uncertain. Whoever signs in does not inherit it.
    const guest = await sessionToken(page.context())
    await signIn(page, 'e')
    check(await sessionToken(page.context()) !== guest, 'The uncertain session was carried into the sign-in')
    await emptyCart(page)
    await signOut(page)
    // Its record is left as it was.
    const other = await page.context().browser().newContext()
    try {
      await other.addCookies([{ name: 'merqloom_session', value: guest, url: base }])
      const surface = await other.newPage()
      await surface.goto(cartPage)
      await heading(surface, 'Order status pending')
    } finally { await other.close() }
  } else if (phase === 'revoked') {
    // The fixture revoked buyer A's binding.
    await page.context().clearCookies()
    await addCart(page, 'Walnut')
    await signIn(page, 'a')
    await heading(page, 'This account view is not available')
    check(!/Walnut|PHP/.test(await text(page)), 'Denied shows cart data')
    await render(page, 'denied')
    await tabs(page, ['Return to cart', 'Sign out'])
    await main(page).getByRole('link', { name: 'Sign out' }).click()
    await heading(page, 'Sign in or sign up')
    await emptyCart(page)
  } else check(false, 'Unknown phase')

  await page.context().unrouteAll({ behavior: 'wait' })
  check(!errors.length, 'Page errors: ' + errors.join(' | '))
  return `phase ${phase} passed`
}
