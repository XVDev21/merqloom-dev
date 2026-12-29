// DX-LIGHT disposable journeys for scripts/dx-light-runner.mjs (Addendum E). One function expression: phases come from globalThis.DXL.
// On `before` (main) nothing is asserted: each check is recorded and the journey photographs what the old build shows.
// On `after` (candidate) a failing check throws. Synthetic buyers only, on the disposable stack; every write is a UI action, never a direct API call.
async page => {
  const { phase, side, before, store, out } = globalThis.DXL
  const browser = page.context().browser()
  const findings = [], seen = {}
  const widths = [320, 390, 768, 1280, 1440]
  const themes = ['light', 'dark']
  const heights = { 320: 700, 390: 844, 768: 1024, 1280: 800, 1440: 900 }
  const check = (value, message) => { if (!value) { if (before) findings.push(message); else throw new Error(message) } }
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
    const context = await browser.newContext({ viewport: { width, height: heights[width] }, javaScriptEnabled })
    await context.addInitScript(value => localStorage.setItem('merqloom-appearance', value), theme)
    if (refuseStorage) await context.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error('quota') } })
    await wire(context)
    const surface = await context.newPage()
    surface.setDefaultTimeout(30000)
    return { context, surface }
  }
  const shoot = (surface, name) => surface.screenshot({ path: `${out}/${name}.png`, animations: 'disabled' })
  const cards = surface => surface.locator('ul li[data-handle]')
  const saveButtons = surface => surface.locator('button[aria-label^="Save "]')
  const quickAdds = surface => surface.locator('form[action="/store/cart/action"] button[type="submit"]')
  const summary = surface => surface.locator('header summary', { hasText: /^Account$/ })
  const menu = surface => surface.locator('header details').filter({ has: surface.locator('summary', { hasText: /^Account$/ }) })
  const choose = async (surface, name) => { await summary(surface).click(); await menu(surface).getByRole('link', { name, exact: true }).click() }
  // Header amendment F, by geometry, with the hooks from DX-STORE-HEADER (bf0cea7): flush outer edges, no top gap, hero gap in range,
  // 44 px targets, and the inert Bell, Facebook and Instagram icons with no focus target and a coming-soon label.
  const headerGeometry = async (surface, width) => {
    const header = await surface.locator('header > .band').first().boundingBox()
    check(header && Math.abs(header.x) < 0.5 && Math.abs(header.x + header.width - width) < 0.5, `header is not edge to edge at ${width} px`)
    check(header && header.y < 0.5, `header has a top gap at ${width} px`)
    const hero = await surface.locator('.browse > section:first-child').first().boundingBox()
    const gap = header && hero ? hero.y - (header.y + header.height) : Number.NaN
    const phone = width < 768
    check(gap >= (phone ? 18 : 28) && gap <= (phone ? 24 : 36), `hero gap ${gap} px is outside its range at ${width} px`)
    for (const target of await surface.locator('header a:visible, header button:visible, header summary:visible').all()) {
      const box = await target.boundingBox()
      check(!box || (box.width >= 44 && box.height >= 44), `a header control is under 44 px at ${width} px`)
    }
    for (const name of ['bell', 'facebook', 'instagram']) {
      const icon = surface.locator(`header svg[data-action-icon="${name}"]`).first()
      check(await icon.count() === 1, `${name} placeholder is missing from the header`)
      const inert = await icon.evaluate(node => ({
        focusTarget: node.closest('a, button, [tabindex]') !== null,
        comingSoon: /coming soon/i.test(node.closest('li')?.textContent ?? ''),
      }))
      check(!inert.focusTarget, `${name} placeholder can take focus`)
      check(inert.comingSoon, `${name} placeholder does not say it is coming soon`)
    }
  }
  const catalog = async (surface, width = 390, theme = 'light') => {
    await surface.goto(store + '/store')
    await cards(surface).first().waitFor()
    check(await cards(surface).count() > 0, `catalog at ${width} ${theme} lists no products`)
  }

  const guest = async () => {
    for (const width of widths) for (const theme of themes) {
      const { context, surface } = await open({ width, theme })
      await run(`guest ${width} ${theme}`, async () => {
        await catalog(surface, width, theme)
        await saveButtons(surface).first().waitFor()
        await headerGeometry(surface, width)
        await shoot(surface, `guest-${width}-${theme}`)
      })
      await context.close()
    }
  }

  const favorites = async () => {
    const { context, surface } = await open({ width: 390 })
    await run('favorites: save persists across reload', async () => {
      await catalog(surface)
      const first = saveButtons(surface).first()
      await first.waitFor()
      await first.click()
      check(await first.getAttribute('aria-pressed') === 'true', 'Save does not press')
      await surface.reload()
      await saveButtons(surface).first().waitFor()
      check(await saveButtons(surface).first().getAttribute('aria-pressed') === 'true', 'saved state lost on reload')
    })
    await run('favorites: saved filter shows only this page saved cards and says how many', async () => {
      await surface.getByRole('button', { name: 'Saved on this page', exact: true }).click()
      const status = await surface.locator('p[role="status"]').innerText()
      check(/^Showing 1 of \d+ products on this page\.$/.test(status), `filtered count reads "${status}"`)
      check(await cards(surface).filter({ hasNot: surface.locator('[hidden]') }).count() === 1, 'filter leaves other cards showing')
      await shoot(surface, 'favorites-filtered-390-light')
    })
    await run('favorites: Back after a product link keeps the saved list and resets the filter', async () => {
      await surface.getByRole('button', { name: 'Saved on this page', exact: true }).click()
      await cards(surface).first().locator('a').first().click()
      await surface.goBack()
      await cards(surface).first().waitFor()
      check(await surface.getByRole('button', { name: 'Saved on this page', exact: true }).getAttribute('aria-pressed') === 'false', 'filter stays on after Back')
      check(await saveButtons(surface).first().getAttribute('aria-pressed') === 'true', 'saved list lost after Back')
    })
    await context.close()
    const refused = await open({ width: 390, refuseStorage: true })
    await run('favorites: a refused storage write still presses Save for the view', async () => {
      await catalog(refused.surface)
      const first = saveButtons(refused.surface).first()
      await first.waitFor()
      await first.click()
      check(await first.getAttribute('aria-pressed') === 'true', 'Save reverts when storage refuses')
    })
    await refused.context.close()
  }

  const keyboard = async () => {
    const { context, surface } = await open({ width: 1280 })
    await run('keyboard: Save is reachable, shows focus and toggles with Enter', async () => {
      await catalog(surface, 1280)
      await saveButtons(surface).first().waitFor()
      let reached = false
      for (let step = 0; step < 60 && !reached; step++) {
        await surface.keyboard.press('Tab')
        reached = await surface.evaluate(() => document.activeElement?.getAttribute('aria-label')?.startsWith('Save ') ?? false)
      }
      check(reached, 'Tab never reaches a Save control')
      check(await surface.evaluate(() => getComputedStyle(document.activeElement).outlineStyle !== 'none'), 'focused Save has no visible outline')
      await surface.keyboard.press('Enter')
      check(await surface.evaluate(() => document.activeElement.getAttribute('aria-pressed')) === 'true', 'Enter does not press Save')
      await shoot(surface, 'keyboard-1280-light')
    })
    await context.close()
  }

  const noJs = async () => {
    const { context, surface } = await open({ width: 390, javaScriptEnabled: false })
    await run('no-js: Save and Saved hidden, quick add still posts as a plain form', async () => {
      await surface.goto(store + '/store')
      await surface.locator('ul li[data-handle]').first().waitFor()
      for (const control of [saveButtons(surface).first(), surface.getByRole('button', { name: 'Saved on this page', exact: true })]) {
        check(await control.count() === 0 || !(await control.isVisible()), 'a favourite control shows without script')
      }
      const form = surface.locator('form[action="/store/cart/action"][method="post"]').first()
      if (await form.count()) check(await form.locator('input[name="quantity"]').inputValue() === '1', 'quick add form does not post quantity 1')
      else findings.push('no-js: no quick add form renders for this catalog')
      await shoot(surface, 'no-js-390-light')
    })
    await context.close()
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
        check(!(await surface.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)), `overflow at ${width} px`)
        await headerGeometry(surface, width)
        await shoot(surface, `desktop-${width}-light`)
      })
      await context.close()
    }
  }

  const signedIn = async () => {
    const { context, surface } = await open({ width: 390 })
    await run('signed-in: unlinked guest cart keeps its prompt-free summary and account menu', async () => {
      await catalog(surface)
      const add = quickAdds(surface).first()
      if (await add.count()) { await add.click(); await surface.waitForLoadState() }
      context.identity = 'a'
      await choose(surface, 'Sign in')
      await surface.goto(store + '/store/cart')
      await surface.getByRole('heading', { name: 'Your cart' }).waitFor()
      check(await surface.getByText('You can change quantities here. No payment is taken.').count() === 1, 'signed-in summary lacks its copy')
      check(await surface.getByRole('link', { name: 'Continue to your account' }).count() === 0, 'signed-in summary still offers Continue to your account')
      await summary(surface).click()
      check(await menu(surface).getByRole('link', { name: 'Your account', exact: true }).isVisible(), 'Your account is not reachable from the menu')
      await shoot(surface, 'signed-in-390-light')
    })
    await context.close()
  }

  const conflict = async () => {
    // Buyer a has an open account cart; a second, guest session with its own lines then signs in as the same buyer.
    const first = await open({ width: 390 })
    await run('conflict: buyer a opens an account cart', async () => {
      first.context.identity = 'a'
      await choose(first.surface, 'Sign in')
      await catalog(first.surface)
      const add = quickAdds(first.surface).first()
      if (await add.count()) { await add.click(); await first.surface.waitForLoadState() }
    })
    await first.context.close()
    const second = await open({ width: 390 })
    await run('conflict: a guest cart meets an account cart and the review link appears', async () => {
      await catalog(second.surface)
      const add = quickAdds(second.surface).first()
      if (await add.count()) { await add.click(); await second.surface.waitForLoadState() }
      second.context.identity = 'a'
      await choose(second.surface, 'Sign in')
      await second.surface.getByRole('heading', { name: 'Your account already has an open cart' }).waitFor()
      check(await second.surface.getByRole('heading', { name: 'This account view is not available' }).count() === 0, 'conflict shows the denied view')
      await second.surface.goto(store + '/store/cart')
      await second.surface.getByRole('heading', { name: 'Your cart' }).waitFor()
      const review = second.surface.getByRole('link', { name: 'Review cart issue', exact: true })
      check(await review.count() === 1, 'conflict cart lacks Review cart issue')
      check(await review.getAttribute('href') === '/store/account', 'review link does not go to the account page')
      await shoot(second.surface, 'conflict-390-light')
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
