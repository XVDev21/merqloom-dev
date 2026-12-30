// DX-LIGHT disposable journeys for scripts/dx-light-runner.mjs (Addendum E). One function expression: phases come from globalThis.DXL.
// On `before` (main) nothing is asserted: each check is recorded and the journey photographs what the old build shows.
// On `after` (candidate) a failing check throws. Synthetic buyers only, on the disposable stack; every write is a UI action, never a direct API call.
async page => {
  const { phase, side, before, store, out } = globalThis.DXL
  const browser = page.context().browser()
  const findings = [], seen = {}
  const widths = [320, 390, 768, 1280, 1440]
  const themes = ['light', 'dark']
  const heights = { 320: 700, 390: 844, 650: 900, 651: 900, 768: 1024, 850: 1024, 1000: 1024, 1100: 1024, 1280: 800, 1440: 900, 1920: 1000 }
  const check = (value, message) => { if (!value) { if (before) findings.push(message); else throw new Error(message) } }
  // Waits 2 s at most for a control; an absent control is recorded and the journey skips it, so the baseline never waits 30 s.
  const present = async (locator, message) => {
    let found = true
    try { await locator.first().waitFor({ state: 'attached', timeout: 2000 }) } catch { found = false }
    check(found, message)
    return found
  }
  const note = (name, value) => { seen[name] = value }
  const run = async (name, journey) => {
    try { await journey() } catch (error) {
      if (!before) throw error
      findings.push(`${name}: ${error.message}`)
    }
  }

  // The synthetic buyer issuer is not on the browser's network: the spec answers the authorize redirect itself, as dx-a-browser.js does.
  const wire = async context => {
    context.identity = null
    await context.route(url => url.origin === store && url.pathname === '/store/account/auth/login', async route => {
      const response = await route.fetch({ maxRedirects: 0 })
      const authorize = new URL(response.headers().location, store)
      if (authorize.origin !== 'https://buyer.example.test') return route.fulfill({ response })
      const back = new URL(authorize.searchParams.get('redirect_uri'))
      back.searchParams.set('state', authorize.searchParams.get('state'))
      if (context.identity) {
        const claims = { sub: 'dxl|' + context.identity, email: `dxl-${context.identity}@example.test`, nonce: authorize.searchParams.get('nonce') }
        back.searchParams.set('code', btoa(JSON.stringify(claims)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'))
      } else back.searchParams.set('error', 'access_denied')
      await route.fulfill({ response, status: 302, headers: { ...response.headers(), location: back.href } })
    })
  }
  const open = async ({ width = 390, theme = 'light', javaScriptEnabled = true, refuseStorage = false } = {}) => {
    const context = await browser.newContext({ viewport: { width, height: heights[width] ?? 900 }, javaScriptEnabled })
    await context.addInitScript(value => localStorage.setItem('merqloom-appearance', value), theme)
    if (refuseStorage) await context.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error('quota') } })
    await wire(context)
    const surface = await context.newPage()
    surface.setDefaultTimeout(8000)
    return { context, surface }
  }
  // Sanitized location for diagnostics: the path only, never a query or hash.
  const where = surface => { try { return new URL(surface.url()).pathname } catch { return 'unknown' } }
  const shoot = (surface, name) => surface.screenshot({ path: `${out}/${name}.png`, animations: 'disabled' })
  const cards = surface => surface.locator('ul li[data-handle]')
  const saveButtons = surface => surface.locator('button[aria-label^="Save "]')
  const summary = surface => surface.locator('header summary', { hasText: /^Account$/ })
  const menu = surface => surface.locator('header details').filter({ has: surface.locator('summary', { hasText: /^Account$/ }) })
  // The sign-in link carries the page it was opened from as returnTo. Adoption moves a guest with lines to the account page;
  // an empty guest cart stays on the page it was opened from. The landing is passed in, never guessed.
  const choose = async (surface, name, landing) => {
    await summary(surface).click()
    const returnTo = new URL(await menu(surface).getByRole('link', { name, exact: true }).getAttribute('href'), store).searchParams.get('returnTo')
    check(returnTo === new URL(surface.url()).pathname, `sign-in returnTo is ${returnTo}, expected ${new URL(surface.url()).pathname}`)
    await Promise.all([surface.waitForURL(url => url.pathname.startsWith(landing) && !url.pathname.includes('/auth/'), { timeout: 10000 }), menu(surface).getByRole('link', { name, exact: true }).click()])
  }
  // The signed-in state is read from the header menu after a sign-in, as the synthetic buyer's email.
  const expectSignedIn = async (surface, email) => {
    await summary(surface).click()
    check(await menu(surface).getByText(`Signed in as ${email}`).count() === 1, `not signed in as ${email}, at ${where(surface)}`)
    await surface.keyboard.press('Escape')
  }
  // The fixture product for every add on this stack: the catalog has no quick-add form, so the shopper adds from the product page.
  const fixture = 'cable-keeper'
  // A cart action answers 303 even when it refuses, so an add is proven by a final URL with no error and a line in the cart.
  const addFromProduct = async (surface, handle) => {
    await surface.goto(store + '/store/' + handle)
    const title = (await surface.getByRole('heading', { level: 1 }).first().innerText()).trim()
    check(title.length > 0, `no product title on ${handle}`)
    const add = surface.locator('form[action="/store/cart/action"] button[type="submit"]').first()
    check(await add.count() === 1, `no add control on ${handle}`)
    if (await add.count() !== 1) return
    const [response] = await Promise.all([surface.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/store/cart/action'), add.click()])
    // The cart action redirects with 303 on success and on refusal: the location is read for an error, and the page waits there.
    check(response.status() === 303, `cart action answered ${response.status()}, not the 303 redirect`)
    const location = new URL(response.headers().location, store)
    // Success is a 303 to the same-origin cart with notice=updated and no error. A refusal is never read as success.
    check(location.origin === new URL(store).origin && location.pathname === '/store/cart' && location.searchParams.get('notice') === 'updated' && !location.searchParams.has('error'), `cart action redirected to ${location.pathname}, not the cart with notice=updated, error key present ${location.searchParams.has('error')}`)
    await surface.waitForURL(url => url.origin === location.origin && url.pathname === location.pathname && url.search === location.search, { timeout: 8000 })
    await surface.waitForLoadState('load')
    check(await surface.getByRole('heading', { level: 2, name: title, exact: true }).count() === 1, `the cart has no h2 line for ${title}`)
    const lines = surface.locator('form[action="/store/cart/action"]').filter({ has: surface.locator('input[name="action"][value="update"]') })
    check(await lines.count() === 1, `expected one cart line after the add, found ${await lines.count()}`)
    check(await lines.first().locator('input[name="quantity"]').inputValue() === '1', `the cart line for ${title} is not quantity 1`)
  }
  // Header amendment F, by geometry. Class names are CSS-module hashes in a built app, so only structure and attributes are used.
  // The header is the one whose navigation is the store nav; its outer edges are flush and it has no top gap. The utility band is the
  // header's first block and holds the Help link. The full header box sits 1.25rem (650 px and below) or clamp(1.75rem, 2.5vw, 2rem) above the featured desk tray section.
  const headerGeometry = async (surface, width) => {
    const header = await surface.locator('header:has(nav[aria-label="Store"])').first().boundingBox()
    check(header && Math.abs(header.x) < 0.5 && Math.abs(header.x + header.width - width) < 0.5, `header is not edge to edge at ${width} px`)
    check(header && header.y < 0.5, `header has a top gap at ${width} px`)
    const band = surface.locator('header > div:first-child')
    check(await band.locator('a[href="/help"]').count() === 1, 'the utility band lacks Help Center')
    const bandBox = await band.boundingBox()
    check(bandBox && bandBox.y < 0.5 && bandBox.height > 0, `the utility band is not at the top at ${width} px`)
    const featured = await surface.locator('section[aria-label="Featured desk tray"]').first().boundingBox()
    check(featured, `no featured desk tray section at ${width} px`)
    const gap = header && featured ? featured.y - (header.y + header.height) : Number.NaN
    const rem = await surface.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))
    const expected = width <= 650 ? 1.25 * rem : Math.min(Math.max(1.75 * rem, width * 0.025), 2 * rem)
    check(Math.abs(gap - expected) <= 1, `gap ${gap} px is not 1.25rem at 650 px and below or clamp(1.75rem, 2.5vw, 2rem), ${expected.toFixed(1)} px, at ${width} px`)
    for (const target of await surface.locator('header a:visible, header button:visible, header summary:visible').all()) {
      const box = await target.boundingBox()
      check(!box || (box.width >= 44 && box.height >= 44), `a header control is under 44 px at ${width} px`)
    }
    for (const name of ['bell', 'facebook', 'instagram']) {
      const icon = surface.locator(`header svg[data-action-icon="${name}"]`).first()
      check(await icon.count() === 1, `${name} placeholder is missing from the header`)
      // The coming-soon label is a sibling item, so the check reads the whole list the icon sits in.
      const inert = await icon.evaluate(node => {
        const list = node.closest('ul')
        return { focusInList: list ? list.querySelector('a, button, [tabindex]') !== null : true, comingSoon: /coming soon/i.test(list?.textContent ?? '') }
      })
      check(!inert.focusInList, `${name} placeholder sits beside something focusable`)
      check(inert.comingSoon, `${name} placeholder is not in a list marked coming soon`)
    }
  }
  const catalog = async (surface, width = 390, theme = 'light') => {
    await surface.goto(store + '/store')
    if (!await present(cards(surface), 'no product cards')) return
    check(await cards(surface).count() > 0, `catalog at ${width} ${theme} lists no products`)
  }

  const guest = async () => {
    for (const width of widths) for (const theme of themes) {
      const { context, surface } = await open({ width, theme })
      await run(`guest ${width} ${theme}`, async () => {
        await catalog(surface, width, theme)
        await shoot(surface, `guest-${width}-${theme}`)
        if (!await present(saveButtons(surface), 'no Save control')) return
        await headerGeometry(surface, width)
        await shoot(surface, `guest-${width}-${theme}-after`)
      })
      await context.close()
    }
  }

  const favorites = async () => {
    const { context, surface } = await open({ width: 390 })
    await run('favorites: save persists across reload', async () => {
      await catalog(surface)
      await shoot(surface, 'favorites-390-light')
      const first = saveButtons(surface).first()
      if (!await present(first, 'no Save control')) return
      await first.click()
      check(await first.getAttribute('aria-pressed') === 'true', 'Save does not press')
      await surface.reload()
      if (!await present(saveButtons(surface), 'no Save control')) return
      check(await saveButtons(surface).first().getAttribute('aria-pressed') === 'true', 'saved state lost on reload')
    })
    await run('favorites: saved filter shows only this page saved cards and says how many', async () => {
      if (!await present(surface.getByRole('button', { name: 'Saved on this page', exact: true }), 'no Saved on this page control')) return
      await surface.getByRole('button', { name: 'Saved on this page', exact: true }).click()
      // Two status nodes exist on this page: the product count above the grid and this filter's count. The filter's own status is the
      // first status after its button, and the expected text is built from the saved buttons and the cards, never a fixed number.
      const saved = await surface.locator('ul li[data-handle] button[aria-label^="Save "][aria-pressed="true"]').count()
      const total = await cards(surface).count()
      const status = await surface.getByRole('button', { name: 'Saved on this page', exact: true }).locator('xpath=following-sibling::p[@role="status"][1]').innerText()
      check(saved >= 1 && status === `Showing ${saved} of ${total} products on this page.`, `filtered count reads "${status}", expected ${saved} of ${total}`)
      check(await surface.locator('ul li[data-handle]:not([hidden])').count() === saved, 'the filter shows a different number of cards than are saved')
      await shoot(surface, 'favorites-filtered-390-light')
    })
    await run('favorites: Back after a product link keeps the saved list and resets the filter', async () => {
      if (!await present(surface.getByRole('button', { name: 'Saved on this page', exact: true }), 'no Saved on this page control')) return
      // The filter was turned on by the step before. This step must not click it again, or it would turn it off before leaving the page.
      const filter = () => surface.getByRole('button', { name: 'Saved on this page', exact: true })
      check(await filter().getAttribute('aria-pressed') === 'true', `filter is not on before the product click, at ${where(surface)}`)
      const link = surface.locator('ul li[data-handle]:not([hidden]) a').first()
      const pdp = new URL(await link.getAttribute('href'), store).pathname
      const handle = await link.evaluate(a => a.closest('li[data-handle]').dataset.handle)
      await Promise.all([surface.waitForURL(url => url.pathname === pdp, { timeout: 8000 }), link.click()])
      check(where(surface) === pdp, `product click did not reach ${pdp}, at ${where(surface)}`)
      await surface.getByRole('heading', { level: 1 }).first().waitFor({ state: 'visible', timeout: 8000 })
      await surface.goBack()
      await surface.waitForURL(url => url.pathname === '/store', { timeout: 8000 })
      if (!await present(cards(surface), 'no product cards after Back')) return
      // Poll the same saved product by handle until it is hydrated and pressed.
      const saved = surface.locator(`ul li[data-handle="${handle}"] button[aria-label^="Save "]`)
      let pressed = false
      for (let attempt = 0; attempt < 40 && !pressed; attempt++) {
        pressed = await saved.first().getAttribute('aria-pressed') === 'true'
        if (!pressed) await surface.waitForTimeout(200)
      }
      check(pressed, `saved product ${handle} is not pressed after Back, at ${where(surface)}`)
      check(await filter().getAttribute('aria-pressed') === 'false', `filter stays on after Back, at ${where(surface)}`)
      await surface.reload()
      await surface.waitForURL(url => url.pathname === '/store', { timeout: 8000 })
      await filter().waitFor({ state: 'visible', timeout: 8000 })
      // After reload, the same saved handle is polled until pressed after hydration.
      const savedAfterReload = surface.locator(`ul li[data-handle="${handle}"] button[aria-label^="Save "]`)
      let pressedAfterReload = false
      for (let attempt = 0; attempt < 40 && !pressedAfterReload; attempt++) {
        pressedAfterReload = await savedAfterReload.first().getAttribute('aria-pressed') === 'true'
        if (!pressedAfterReload) await surface.waitForTimeout(200)
      }
      check(pressedAfterReload, `saved product ${handle} is not pressed after reload, at ${where(surface)}`)
      check(await filter().getAttribute('aria-pressed') === 'false', `filter is not off after reload, at ${where(surface)}`)
    })
    await context.close()
    const refused = await open({ width: 390, refuseStorage: true })
    await run('favorites: a refused storage write still presses Save for the view', async () => {
      await catalog(refused.surface)
      const first = saveButtons(refused.surface).first()
      if (!await present(first, 'no Save control')) return
      await first.click()
      check(await first.getAttribute('aria-pressed') === 'true', 'Save reverts when storage refuses')
    })
    await refused.context.close()
  }

  const keyboard = async () => {
    const { context, surface } = await open({ width: 1280 })
    await run('keyboard: Save is reachable, shows focus and toggles with Enter', async () => {
      await catalog(surface, 1280)
      await shoot(surface, 'keyboard-1280-light')
      if (!await present(saveButtons(surface), 'no Save control')) return
      let reached = false
      for (let step = 0; step < 60 && !reached; step++) {
        await surface.keyboard.press('Tab')
        reached = await surface.evaluate(() => document.activeElement?.getAttribute('aria-label')?.startsWith('Save ') ?? false)
      }
      check(reached, 'Tab never reaches a Save control')
      check(await surface.evaluate(() => getComputedStyle(document.activeElement).outlineStyle !== 'none'), 'focused Save has no visible outline')
      await shoot(surface, 'keyboard-1280-light-focus')
      await surface.keyboard.press('Enter')
      check(await surface.evaluate(() => document.activeElement.getAttribute('aria-pressed')) === 'true', 'Enter does not press Save')
    })
    await context.close()
  }

  // Addendum J: the actual cable-keeper card button, submitted as a shopper does. The exact POST, a landing with no error, one cart line
  // for the product with quantity 1, and a capture. Proven by the cart, never by status alone.
  const cardAdd = async (surface, mode) => {
    await surface.goto(store + '/store')
    const card = surface.locator('li[data-handle="cable-keeper"]')
    // The title is the card's heading: the product link's text also carries the price.
    const title = (await card.locator('h2').first().textContent() ?? '').trim()
    check(title.length > 0, `the cable-keeper card has no product title, mode ${mode}`)
    const form = card.locator('form[action="/store/cart/action"][method="post"]')
    check(await form.count() === 1, `no quick add form on the cable-keeper card, mode ${mode}`)
    if (await form.count() !== 1) return
    check(await form.locator('input[name="quantity"]').inputValue() === '1', `the card form does not post quantity 1, mode ${mode}`)
    const [response] = await Promise.all([surface.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/store/cart/action'), form.locator('button[type="submit"]').click()])
    // The cart action redirects with 303 on success and on refusal, so the location is read for an error and the page waits there.
    check(response.status() === 303, `card cart action answered ${response.status()}, not the 303 redirect, mode ${mode}`)
    const location = new URL(response.headers().location, store)
    check(location.origin === new URL(store).origin && location.pathname === '/store/cart' && location.searchParams.get('notice') === 'updated' && !location.searchParams.has('error'), `card add redirected to ${location.pathname}, not the cart with notice=updated, error key present ${location.searchParams.has('error')}, mode ${mode}`)
    await surface.waitForURL(url => url.origin === location.origin && url.pathname === location.pathname && url.search === location.search, { timeout: 8000 })
    await surface.waitForLoadState('load')
    await shoot(surface, `card-add-390-${mode}`)
    check(await surface.getByRole('heading', { level: 2, name: title, exact: true }).count() === 1, `the cart has no h2 line for ${title}, mode ${mode}`)
    const lines = surface.locator('form[action="/store/cart/action"]').filter({ has: surface.locator('input[name="action"][value="update"]') })
    check(await lines.count() === 1, `expected one cart line after the card add, found ${await lines.count()}, mode ${mode}`)
    check(await lines.first().locator('input[name="quantity"]').inputValue() === '1', `the card cart line is not quantity 1, mode ${mode}`)
  }

  // The no-JS phase runs three independent contexts: the card with script off, the card with script on, and the product-page control.
  const noJs = async () => {
    const { context, surface } = await open({ width: 390, javaScriptEnabled: false })
    await run('no-js: Save and Saved hidden, and the cable-keeper card form submits as a plain form', async () => {
      await surface.goto(store + '/store')
      await shoot(surface, 'no-js-390-light')
      if (!await present(surface.locator('ul li[data-handle]'), 'no product cards')) return
      for (const control of [saveButtons(surface).first(), surface.getByRole('button', { name: 'Saved on this page', exact: true })]) {
        check(await control.count() === 0 || !(await control.isVisible()), 'a favourite control shows without script')
      }
      await cardAdd(surface, 'js-off')
    })
    await context.close()
    const scripted = await open({ width: 390 })
    await run('catalog card add with script on, in a fresh context', async () => {
      await cardAdd(scripted.surface, 'js-on')
    })
    await scripted.context.close()
    const pdp = await open({ width: 390, javaScriptEnabled: false })
    await run('pdp control: the product page add, independent of the card', async () => {
      await addFromProduct(pdp.surface, fixture)
    })
    await pdp.context.close()
  }

  const zoom = async () => {
    for (const width of [320, 1280]) {
      const { context, surface } = await open({ width })
      await run(`zoom ${width}: 200% text does not overflow`, async () => {
        await catalog(surface, width)
        await surface.evaluate(() => { document.documentElement.style.fontSize = '200%' })
        const overflow = await surface.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
        check(!overflow, `horizontal overflow at 200% text, ${width} px`)
        await shoot(surface, `zoom-${width}-light`)
      })
      await context.close()
    }
  }

  const desktop = async () => {
    for (const width of [850, 1000, 1100, 1440]) {
      const { context, surface } = await open({ width })
      await run(`desktop ${width}: header wraps without overflow`, async () => {
        await catalog(surface, width)
        await shoot(surface, `desktop-${width}-light`)
        check(!(await surface.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)), `overflow at ${width} px`)
        await headerGeometry(surface, width)
      })
      await context.close()
    }
  }

  const signedIn = async () => {
    const { context, surface } = await open({ width: 390 })
    await run('signed-in: a guest cart with lines signs in, lands on the account page, and shows the identity', async () => {
      await addFromProduct(surface, fixture)
      await surface.goto(store + '/store/cart')
      await shoot(surface, 'signed-in-guest-390-light')
      context.identity = 'a'
      await choose(surface, 'Sign in', '/store/account')
      check(new URL(surface.url()).pathname === '/store/account', `sign-in with lines landed on ${new URL(surface.url()).pathname}`)
      await expectSignedIn(surface, 'dxl-a@example.test')
      await surface.goto(store + '/store/cart')
      await shoot(surface, 'signed-in-390-light')
      await surface.getByRole('heading', { name: 'Your cart' }).waitFor()
      check(await surface.getByText('You can change quantities here. No payment is taken.').count() === 1, 'signed-in summary lacks its copy')
      check(await surface.getByRole('link', { name: 'Continue to your account' }).count() === 0, 'signed-in summary still offers Continue to your account')
      await summary(surface).click()
      await shoot(surface, 'signed-in-390-light-menu')
      check(await menu(surface).getByRole('link', { name: 'Your account', exact: true }).isVisible(), 'Your account is not reachable from the menu')
    })
    await context.close()
  }

  const conflict = async () => {
    // Buyer a has an open account cart; a second, guest session with its own lines then signs in as the same buyer.
    const first = await open({ width: 390 })
    await run('conflict: buyer a opens an account cart', async () => {
      await addFromProduct(first.surface, fixture)
      await first.surface.goto(store + '/store/cart')
      first.context.identity = 'a'
      await choose(first.surface, 'Sign in', '/store/account')
      await expectSignedIn(first.surface, 'dxl-a@example.test')
    })
    await first.context.close()
    const second = await open({ width: 390 })
    await run('conflict: a guest cart meets an account cart and the review link appears', async () => {
      await addFromProduct(second.surface, fixture)
      await second.surface.goto(store + '/store/cart')
      await shoot(second.surface, 'conflict-390-light-before')
      second.context.identity = 'a'
      await choose(second.surface, 'Sign in', '/store/account')
      await expectSignedIn(second.surface, 'dxl-a@example.test')
      await shoot(second.surface, 'conflict-390-light')
      if (!await present(second.surface.getByRole('heading', { name: 'Your account already has an open cart' }), 'no conflict view')) return
      check(await second.surface.getByRole('heading', { name: 'This account view is not available' }).count() === 0, 'conflict shows the denied view')
      await second.surface.goto(store + '/store/cart')
      await second.surface.getByRole('heading', { name: 'Your cart' }).waitFor()
      const review = second.surface.getByRole('link', { name: 'Review cart issue', exact: true })
      check(await review.count() === 1, 'conflict cart lacks Review cart issue')
      check(await review.getAttribute('href') === '/store/account', 'review link does not go to the account page')
      await shoot(second.surface, 'conflict-390-light-cart')
    })
    // Denied is not driven here: the access-denied answer does not make a signed-in session, so the Addendum D link cannot show.
    note('denied', 'not driven: no verified trigger for a signed-in denied state')
    await second.context.close()
  }

  const journeys = { guest, favorites, keyboard, 'no-js': noJs, zoom, desktop, 'signed-in': signedIn, conflict }
  if (!journeys[phase]) throw new Error(`unknown phase ${phase}`)
  await run(phase, journeys[phase])
  return { phase, side, findings, seen }
}
