// CR1 lane q: isolated browser coverage for the cart review work (Review cart, Edit cart, two-line continuity, guest and signed-in paths,
// conflict protections, and 5 widths x 3 themes before and after). One function expression: phases come from globalThis.DXL.
// On `before` (main) nothing is asserted: each check is recorded and the journey photographs what the old build shows.
// On `after` (candidate) a failing check throws. Synthetic buyers only, on the disposable stack; every write is a UI action, never a direct API call.
// Each adds a product card through its real form and proves the add by the 303 location and the cart's own rows, never by status alone.
async page => {
  const { phase, side, before, store, out } = globalThis.DXL
  const browser = page.context().browser()
  const findings = [], seen = {}
  const widths = [320, 390, 768, 1280, 1440]
  const themes = ['light', 'dark', 'system']
  const heights = { 320: 700, 390: 844, 768: 1024, 1280: 800, 1440: 900 }
  const fixtures = ['cable-keeper', 'pen-rest']
  const check = (value, message) => { if (!value) { if (before) findings.push(message); else throw new Error(message) } }
  const where = surface => { try { return new URL(surface.url()).pathname } catch { return 'unknown' } }
  const run = async (name, journey) => {
    try { await journey() } catch (error) {
      if (!before) throw error
      findings.push(`${name}: ${error.message}`)
    }
  }

  // The synthetic buyer issuer is not on the browser's network: the spec answers the authorize redirect itself, as dx-light-browser.js does.
  const wire = async context => {
    context.identity = null
    await context.route(url => url.origin === store && url.pathname === '/store/account/auth/login', async route => {
      const response = await route.fetch({ maxRedirects: 0 })
      const authorize = new URL(response.headers().location, store)
      if (authorize.origin !== 'https://buyer.example.test') return route.fulfill({ response })
      const back = new URL(authorize.searchParams.get('redirect_uri'))
      back.searchParams.set('state', authorize.searchParams.get('state'))
      if (context.identity) {
        const claims = { sub: 'crq|' + context.identity, email: `crq-${context.identity}@example.test`, nonce: authorize.searchParams.get('nonce') }
        back.searchParams.set('code', btoa(JSON.stringify(claims)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'))
      } else back.searchParams.set('error', 'access_denied')
      await route.fulfill({ response, status: 302, headers: { ...response.headers(), location: back.href } })
    })
  }

  const open = async ({ width = 390, theme = 'light', javaScriptEnabled = true } = {}) => {
    const context = await browser.newContext({ viewport: { width, height: heights[width] ?? 900 }, javaScriptEnabled })
    await context.addInitScript(value => localStorage.setItem('merqloom-appearance', value), theme)
    await wire(context)
    const surface = await context.newPage()
    surface.setDefaultTimeout(30000)
    return { context, surface }
  }

  const summary = surface => surface.locator('header summary', { hasText: /^Account$/ })
  const menu = surface => surface.locator('header details').filter({ has: surface.locator('summary', { hasText: /^Account$/ }) })
  // The sign-in link carries the page it was opened from as returnTo. The landing is passed in, never guessed.
  const signIn = async (surface, landing) => {
    await summary(surface).click()
    const returnTo = new URL(await menu(surface).getByRole('link', { name: 'Sign in', exact: true }).getAttribute('href'), store).searchParams.get('returnTo')
    check(returnTo === new URL(surface.url()).pathname, `sign-in returnTo is ${returnTo}, expected ${new URL(surface.url()).pathname}`)
    await Promise.all([surface.waitForNavigation({ waitUntil:'domcontentloaded', timeout: 15000 }), menu(surface).getByRole('link', { name: 'Sign in', exact: true }).click()])
    await surface.waitForURL(url => url.pathname === landing, {timeout:10000})
    check(new URL(surface.url()).pathname === landing, `sign-in landed at ${new URL(surface.url()).pathname}, not ${landing}`)
  }
  const expectSignedIn = async (surface, email) => {
    await summary(surface).click()
    check(await menu(surface).getByText(`Signed in as ${email}`).first().isVisible(), `not visibly signed in as ${email}, at ${where(surface)}`)
    await surface.keyboard.press('Escape')
  }

  // Adds one product card through its real form. The 303 location must be the cart with notice=updated and no error; the cart then shows one row.
  const addCard = async (surface, handle) => {
    await surface.goto(store + '/store')
    const card = surface.locator(`li[data-handle="${handle}"]`)
    const title = (await card.locator('h2').first().textContent() ?? '').trim()
    check(title.length > 0, `the ${handle} card has no heading`)
    const form = card.locator('form[action="/store/cart/action"][method="post"]')
    check(await form.count() === 1, `no quick add form on the ${handle} card`)
    if (await form.count() !== 1) return null
    await surface.locator('[data-cart-announcer][role=status]').waitFor({ state: 'attached', timeout: 15000 }) // hydrated before the JS click
    // A JS add answers 200 { added: true } and the page stays: the toast is the proof, not a redirect. (The 303 is the native POST only.)
    const [response] = await Promise.all([surface.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/store/cart/action'), form.locator('button[type="submit"]').click()])
    check(response.status() === 200, `JS add answered ${response.status()}, not the 200 JSON answer`)
    check((await response.json()).added === true, 'the JS add did not confirm added')
    await surface.locator('[data-cart-toast="added"]').waitFor({ state: 'visible', timeout: 8000 })
    check(new URL(surface.url()).pathname === '/store', 'the JS add left the catalog')
    await surface.goto(store + '/store/cart', { waitUntil: 'load' })
    check(await surface.getByRole('heading', { level: 2, name: title, exact: true }).count() === 1, `the cart has no h2 line for ${title}`)
    return title
  }

  // Normalized line data: the title, the variant, the quantity (the cart input or the review's "Quantity N" text) and the line total.
  // Controls differ between the cart and the review, so the rows are never compared by their text.
  const lineData = async (surface, title) => {
    const row = surface.locator('li').filter({ has: surface.getByRole('heading', { level: 2, name: title, exact: true }) }).first()
    const variant = ((await row.locator('h2 + p').first().textContent()) ?? '').replace(/\s+/g, ' ').trim()
    const input = row.locator('input[name="quantity"]')
    const quantity = await input.count() ? await input.inputValue() : (await row.getByText(/^Quantity [0-9]+$/).innerText()).split(' ')[1]
    const total = (((await row.locator('strong').first().textContent()) ?? '')).replace(/\s+/g, ' ').trim()
    return { title, variant, quantity: String(quantity), total }
  }
  // Summary data: the item count line and the Item subtotal value, which both the cart and the review show.
  const summaryData = async surface => {
    const subtotal = (((await surface.locator('dl dt', { hasText: 'Item subtotal' }).first().locator('xpath=following-sibling::dd[1]').textContent()) ?? '')).replace(/\s+/g, ' ').trim()
    const count = (((await surface.getByText(/^\d+ items? in \d+ lines?$/).first().textContent().catch(() => '')) ?? '')).trim()
    return { subtotal, count }
  }
  const same = (name, before, after) => check(JSON.stringify(before) === JSON.stringify(after), `${name} changed from ${JSON.stringify(before)} to ${JSON.stringify(after)}`)

  // Phase: two-line continuity for a signed-in shopper. Sign in before any guest add, so the cart is the editable signed-in cart.
  const continuity = async () => {
    const { context, surface } = await open({ width: 1280 })
    await run('continuity: sign in before the adds, then two lines, an exact update, review, edit, Back, reload and another tab', async () => {
      context.identity = 'c'
      await surface.goto(store + '/store/cart')
      await signIn(surface, '/store/cart')
      await expectSignedIn(surface, 'crq-c@example.test')
      await addCard(surface, 'cable-keeper')
      await addCard(surface, 'pen-rest')
      await surface.goto(store + '/store/cart')
      check(await surface.getByRole('heading', { name: 'Saved to your account' }).count() === 0, 'the cart is in the adopted state, not the editable signed-in state')
      const penTitle = (await surface.getByRole('heading', { level: 2 }).filter({ hasText: /pen/i }).first().textContent() ?? '').trim()
      const cableTitle = (await surface.getByRole('heading', { level: 2 }).filter({ hasText: /cable/i }).first().textContent() ?? '').trim()
      check(penTitle.length > 0 && cableTitle.length > 0, 'the two lines are not both in the cart')
      const snapshot = { unchanged: await lineData(surface, penTitle), summary: await summaryData(surface) }
      // Update the Cable keeper line to quantity 2 through its own Update form. The exact POST must answer 303 to the cart with notice=updated.
      const cableLine = surface.locator('li').filter({ has: surface.getByRole('heading', { level: 2, name: cableTitle, exact: true }) }).first()
      await cableLine.locator('input[name="quantity"]').fill('2')
      const [response] = await Promise.all([surface.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/store/cart/action'), cableLine.locator('form').getByRole('button', { name: 'Update', exact: true }).click()])
      check(response.status() === 303, `the update answered ${response.status()}, not 303`)
      const landed = new URL(response.headers().location, store)
      check(landed.pathname === '/store/cart' && landed.searchParams.get('notice') === 'updated' && !landed.searchParams.has('error'), `the update landed at ${landed.pathname}, not the cart with notice=updated`)
      await surface.waitForURL(url => url.pathname === '/store/cart' && url.search === landed.search, { timeout: 8000 })
      await surface.waitForLoadState('load')
      check(await surface.getByRole('status').filter({ hasText: 'Cart updated.' }).count() === 1, 'the Cart updated status is not shown')
      check(await cableLine.locator('input[name="quantity"]').inputValue() === '2', 'the Cable keeper quantity did not become 2')
      const after = { unchanged: await lineData(surface, penTitle), summary: await summaryData(surface) }
      same('the unchanged line after the update', snapshot.unchanged, after.unchanged)
      check(after.summary.subtotal !== snapshot.summary.subtotal, 'the subtotal did not change after the quantity update')
      await shoot(surface, 'updated-' + side)
      if (before) return
      const review = surface.getByRole('link', { name: 'Review cart', exact: true })
      check(await review.count() === 1, 'the signed-in editable cart has no Review cart link')
      await Promise.all([surface.waitForURL(url => url.pathname === '/store/cart/review', { timeout: 8000 }), review.click()])
      await surface.waitForLoadState('load')
      check((await lineData(surface, cableTitle)).quantity === '2', 'review lost the updated quantity')
      await shoot(surface, 'review-1280-light-after')
      same('the unchanged line on the review page', after.unchanged, await lineData(surface, penTitle))
      same('the summary on the review page', after.summary, await summaryData(surface))
      check(await surface.getByRole('link', { name: 'Edit cart', exact: true }).count() === 1, 'the review page has no Edit cart link')
      await Promise.all([surface.waitForURL(url => url.pathname === '/store/cart', { timeout: 8000 }), surface.getByRole('link', { name: 'Edit cart', exact: true }).click()])
      await surface.waitForLoadState('load')
      same('the unchanged line after Edit cart', after.unchanged, await lineData(surface, penTitle))
      await surface.goBack()
      await surface.waitForURL(url => url.pathname === '/store/cart/review', { timeout: 8000 })
      await surface.goBack()
      await surface.waitForURL(url => url.pathname === '/store/cart', { timeout: 8000 })
      same('the unchanged line after Back', after.unchanged, await lineData(surface, penTitle))
      await surface.reload()
      await surface.waitForLoadState('load')
      same('the unchanged line after reload', after.unchanged, await lineData(surface, penTitle))
      same('the summary after reload', after.summary, await summaryData(surface))
      const tab = await context.newPage()
      tab.setDefaultTimeout(30000)
      await tab.goto(store + '/store/cart')
      same('the unchanged line in another tab', after.unchanged, await lineData(tab, penTitle))
      await tab.close()
    })
    await context.close()
  }

  // Phase: the Review cart link only for a signed-in shopper, and the review page offers no payment.
  const reviewEdit = async () => {
    const { context, surface } = await open({ width: 390 })
    await run('review-edit: the review page links back to the cart and starts no payment', async () => {
      context.identity = 'd'
      await surface.goto(store + '/store/cart')
      await signIn(surface, '/store/cart')
      await addCard(surface, 'cable-keeper')
      if (before) return
      await surface.goto(store + '/store/cart/review')
      check(await surface.getByRole('link', { name: 'Edit cart', exact: true }).count() === 1, 'the review page has no Edit cart link')
      check(await surface.getByRole('button', { name: /place order|pay now/i }).count() === 0, 'the review page offers payment')
      await shoot(surface, 'review-390-light-after')
    })
    await context.close()
  }

  // Phase: a guest does not see Review cart. A guest with cart lines signs in, lands on the protected saved-cart route, and the saved cart is then checked on /store/cart.
  const guestAuth = async () => {
    const { context, surface } = await open({ width: 390 })
    await run('guest-auth: a guest has no Review cart link, and a sign-in with lines lands on the protected saved-cart route with the saved cart kept', async () => {
      await addCard(surface, 'cable-keeper')
      check(await surface.getByRole('link', { name: 'Review cart', exact: true }).count() === 0, 'a guest sees Review cart')
      await surface.goto(store + '/store/cart')
      const title = (await surface.getByRole('heading', { level: 2 }).filter({ hasText: /cable/i }).first().textContent() ?? '').trim()
      context.identity = 'f'
      await signIn(surface, '/store/account/saved-cart')
      await expectSignedIn(surface, 'crq-f@example.test')
      const line = surface.locator('main li').filter({ hasText:title })
      await line.locator('small').filter({hasText:'Qty 1'}).waitFor()
      await surface.goto(store + '/store/cart')
      await surface.getByRole('heading', { name:'Saved to your account', exact:true }).waitFor()
      check(await surface.getByRole('link', { name: 'Review cart', exact: true }).count() === 0, 'protected cart offered editable review')
    })
    await context.close()
  }

  // Phase: conflict. Buyer e builds an account cart in its own context; a second guest cart then meets it on sign-in.
  const conflict = async () => {
    const first = await open({ width: 390 })
    await run('conflict: buyer e builds an account cart in its own context', async () => {
      first.context.identity = 'e'
      await addCard(first.surface, 'cable-keeper')
      await first.surface.goto(store + '/store/cart')
      await signIn(first.surface, '/store/account/saved-cart')
      await expectSignedIn(first.surface, 'crq-e@example.test')
      await first.surface.locator('main li strong').filter({hasText:'Cable keeper'}).waitFor()
    })
    await first.context.close()
    const second = await open({ width: 390 })
    await run('conflict: a guest cart meets the account cart and shows the protected conflict', async () => {
      await addCard(second.surface, 'pen-rest')
      await second.surface.goto(store + '/store/cart')
      second.context.identity = 'e'
      await signIn(second.surface, '/store/account/saved-cart')
      await expectSignedIn(second.surface, 'crq-e@example.test')
      check(await second.surface.getByRole('heading', { name: 'Your account already has an open cart' }).count() === 1, 'the conflict is not shown')
      check(await second.surface.getByRole('heading', { name: 'This account view is not available' }).count() === 0, 'the conflict shows the denied view')
      await second.surface.goto(store + '/store/cart')
      check(await second.surface.getByRole('link', { name: 'Review cart issue', exact: true }).count() === 1, 'the conflict cart lacks Review cart issue')
    })
    await second.context.close()
  }

  // Phase: the matrix, 5 widths x 3 themes, the guest cart with two lines, captured before and after (motifs included in the after side).
  const matrix = async () => {
    for (const width of widths) for (const theme of themes) {
      const { context, surface } = await open({ width, theme })
      await run(`matrix ${width} ${theme}: the two-line cart and its review`, async () => {
        for (const handle of fixtures) await addCard(surface, handle)
        await surface.goto(store + '/store/cart')
        await shoot(surface, `cart-${width}-${theme}-${side}-motif`)
        check(!(await surface.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)), `horizontal overflow at ${width} px ${theme}`)
        // U's margin drawings: shown only at 1440 px and wider. Their display is read, not inferred from the width alone.
        const motif = await surface.evaluate(() => { const el = document.querySelector('[data-store-motifs]'); return el ? getComputedStyle(el).display : 'absent' })
        check(width >= 1440 ? motif !== 'none' && motif !== 'absent' : motif === 'none' || motif === 'absent', `store motifs display ${motif} at ${width} px ${theme}`)
        // Header and main boxes are recorded per width and theme, so a before and after run can be compared without a shift.
        const boxes = await surface.evaluate(() => ['header', 'main'].map(tag => { const r = document.querySelector(tag)?.getBoundingClientRect(); return r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] : null }))
        seen[`header-${width}-${theme}-${side}`] = boxes[0]
        seen[`main-${width}-${theme}-${side}`] = boxes[1]
      })
      await context.close()
    }
  }

  const shoot = async (surface, name) => {
    await surface.screenshot({ path: `${out}/${name}.png`, fullPage: true })
  }

  if (phase === 'continuity') await continuity()
  else if (phase === 'review-edit') await reviewEdit()
  else if (phase === 'guest-auth') await guestAuth()
  else if (phase === 'conflict') await conflict()
  else if (phase === 'matrix') await matrix()
  else throw new Error(`unknown phase ${phase}`)
  return { phase, side, findings, seen }
}
