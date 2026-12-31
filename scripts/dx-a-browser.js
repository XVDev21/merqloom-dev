// DX-A, DX-O and AUTH-01 browser journeys. scripts/dx-a-runner.mjs sets globalThis.DXA to { phase, before } and runs one phase at a time with
// playwright-cli run-code. With `before`, nothing is asserted: the phases record and photograph what the old build shows.
// Disposable stack only: the storefront is on 127.0.0.1:8000 and both sign-ins are synthetic.
async page => {
  const { phase, before, seeded } = globalThis.DXA
  const store = 'http://127.0.0.1:8000'
  const browser = page.context().browser()
  const findings = [], seen = {}
  let stopped = ''
  const check = (value, message) => { if (!value) throw new Error(message) }
  const note = (name, value) => { seen[name] = value }
  const sizes = { 320:700, 390:844, 768:1024, 1280:800, 1440:900 }
  const path = surface => { const url = new URL(surface.url()); return url.pathname + url.search }
  // An address for diagnostics: origin and path only, never a query or hash.
  const bare = address => { try { const url = new URL(address); return /^https?:$/.test(url.protocol) ? url.origin + url.pathname : url.protocol + url.pathname } catch { return 'unparseable address' } }

  // The synthetic buyer issuer is not on the browser's network: the spec answers both redirects to it itself. Only the
  // configured address's sign-in route is mocked; a sign-in link at an alias gets the store's own answer, untouched.
  const wire = async (context, configured) => {
    context.identity = null
    await context.route(url => url.origin === configured && url.pathname === '/store/account/auth/login', async route => {
      const response = await route.fetch({ maxRedirects:0 })
      const location = response.headers().location
      const authorize = new URL(location, store)
      if (authorize.origin !== 'https://buyer.example.test') return route.fulfill({ response })
      context.asked = authorize
      const back = new URL(authorize.searchParams.get('redirect_uri'))
      back.searchParams.set('state', authorize.searchParams.get('state'))
      if (context.identity) back.searchParams.set('code', btoa(JSON.stringify({ sub:'dxa|' + context.identity,
        email:`dxa-${context.identity}@example.test`, nonce:authorize.searchParams.get('nonce') })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'))
      else back.searchParams.set('error', 'access_denied')
      await route.fulfill({ response, status:302, headers:{ ...response.headers(), location:back.href } })
    })
    await context.route(url => url.pathname === '/store/account/auth/logout', async route => {
      const response = await route.fetch({ maxRedirects:0 })
      const issuer = new URL(response.headers().location)
      const back = issuer.searchParams.get('post_logout_redirect_uri') ?? issuer.searchParams.get('returnTo')
      await route.fulfill({ response, status:302, headers:{ ...response.headers(), location:back } })
    })
  }
  const open = async ({ width = 390, appearance, configured = store, ...options } = {}) => {
    const context = await browser.newContext({ viewport:{ width, height:sizes[width] }, ...options })
    if (appearance) await context.addInitScript(value => localStorage.setItem('merqloom-appearance', value), appearance)
    await wire(context, configured)
    const surface = await context.newPage()
    // Each document answer as status and address without its query, to show where a journey stopped.
    context.chain = []
    surface.on('response', answer => { if (answer.request().isNavigationRequest() && answer.frame() === surface.mainFrame()) {
      const url = new URL(answer.url()); context.chain.push(`${answer.status()} ${url.origin}${url.pathname}`) } })
    surface.setDefaultTimeout(30000)
    surface.on('pageerror', error => findings.push(`page error at ${bare(surface.url())}: ${error.message}`))
    return { context, surface }
  }
  // Remembers what was on screen before the context goes, so a failure can say where it stopped.
  const close = async ({ context, surface }) => {
    stopped = `${bare(surface.url())} showing: ${(await surface.locator('main').innerText({ timeout:2000 }).catch(() => '')).slice(0, 300)}`
    await context.close()
  }
  const shoot = async (surface, name, fullPage = false) => {
    if (await surface.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)) {
      findings.push(`${name}: horizontal overflow`)
    }
    await surface.screenshot({ path:`/work/out/${name}.png`, fullPage, animations:'disabled' })
  }
  const headerLinks = surface => surface.locator('header').first().evaluate(header =>
    [...header.querySelectorAll('a, summary')].map(node => node.textContent.trim()).filter(Boolean))
  const summary = surface => surface.locator('header summary', { hasText:/^Account$/ })
  const menu = surface => surface.locator('header details').filter({ has:surface.locator('summary', { hasText:/^Account$/ }) })
  const choose = async (surface, name) => { await summary(surface).click(); await menu(surface).getByRole('link', { name, exact:true }).click() }
  const openMenu = async surface => { await summary(surface).click(); await menu(surface).getByRole('link', { name:'Your account' }).waitFor() }
  const menuText = async surface => { await openMenu(surface); const value = await menu(surface).innerText(); await summary(surface).click(); return value }
  // The document hops of one navigation, from its redirect chain: "status url" each.
  const hopsOf = async response => {
    const chain = []
    for (let request = response.request(); request; request = request.redirectedFrom()) chain.unshift(request)
    return Promise.all(chain.map(async request => `${(await request.response())?.status()} ${request.url()}`))
  }
  // A fresh sign-in link at an alias, as a browser takes it: the store's one private 303 to the same link at the configured
  // address (checked raw), then that address. Playwright routes only a navigation's first request, never a redirect it
  // follows, so the synthetic issuer is answered only when the browser itself opens the configured sign-in link.
  const viaAlias = async (context, surface, path, from, to) => {
    const hop = await context.request.get(from + path, { maxRedirects:0 })
    const where = hop.headers().location ?? '', cache = hop.headers()['cache-control'] ?? ''
    check(hop.status() === 303 && where.startsWith(to + '/store/account/auth/login') && /private/.test(cache) && /no-store/.test(cache)
      && !/[a-f0-9]{64}/.test(JSON.stringify(hop.headers())), `the alias sign-in link ${path} answered ${hop.status()} ${where} ${cache}`)
    await surface.goto(where)
  }
  // A sign-in at an alias that holds store state, natively: exactly 303 to the recovery page at the same address, then 200.
  // On failure the document chain (status and address, no query) says where it stopped.
  const toRecovery = async (context, surface, from, act) => {
    context.chain.length = 0
    try {
      const [answer] = await Promise.all([surface.waitForResponse(answer => answer.request().isNavigationRequest()
        && answer.url().startsWith(from + '/store/account/recovery')), act()])
      const hops = (await hopsOf(answer)).map(hop => hop.replace(/\?.*$/, ''))
      check(hops.join(' > ') === `303 ${from}/store/account/auth/login > 200 ${from}/store/account/recovery`, `held sign-in hops: ${hops.join(' > ')}`)
      check(answer.status() === 200, `the recovery page answered ${answer.status()}`)
      return hops
    } catch (error) { throw new Error(`${error.message.split('\n')[0]}; document chain: ${context.chain.join(' > ') || 'none'}`) }
  }
  // Every direct request for the move's handler, GET and HEAD, with and without a page a fresh shopper could ask for.
  const directRefused = async (context, origins) => {
    for (const origin of origins) {
      for (const path of ['/shopper-redirect?page=%2Fstore%2Fcart', '/shopper-redirect?page=%2Fstore%2Fdesk-tray%3Fq%3Dtray', '/shopper-redirect',
        '/shopper-redirect?page=%2F%2Fevil.test', '/shopper-redirect?page=%2Fstore&page=%2Fstore%2Fcart']) {
        for (const [method, headers] of [['get', {}], ['head', {}], ['get', { 'x-merqloom-origin-pass':'a'.repeat(64) }]]) {
          const answer = await context.request[method](origin + path, { maxRedirects:0, headers })
          const cache = answer.headers()['cache-control'] ?? ''
          check(answer.status() === 404 && !answer.headers().location && /private/.test(cache) && /no-store/.test(cache),
            `direct ${method} ${origin}${path} answered ${answer.status()} ${answer.headers().location ?? ''} ${cache}`)
        }
      }
    }
  }
  const addToCart = async surface => {
    await surface.getByRole('button', { name:/^Add .* to cart$/ }).click()
    if (!['/store/cart', '/store/checkout'].includes(new URL(surface.url()).pathname)) await surface.locator('[data-cart-toast] a').click()
    await surface.waitForURL(url => url.pathname === '/store/cart')
  }

  const phases = {
    async shopper() {
      const { context, surface } = await open()
      try {
        await surface.goto(store + '/')
        note('landing header, signed out', await headerLinks(surface))
        await surface.goto(store + '/store/desk-tray')
        note('store header, signed out', await headerLinks(surface))
        const wide = {}
        for (const width of [320, 390, 768]) {
          await surface.setViewportSize({ width, height:sizes[width] })
          await surface.goto(store + '/store')
          await surface.evaluate(() => { document.documentElement.style.fontSize = '200%' })
          wide[width] = await surface.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        }
        note('store sideways scroll in pixels at 200% text', wide)
        await surface.setViewportSize({ width:390, height:sizes[390] })
        await surface.goto(store + '/store/desk-tray')
        if (before) {
          // What the old build offers a shopper who wants to sign in: no header route, only the account page by address.
          await surface.goto(store + '/store/account')
          context.identity = 'shopper'
          await surface.getByRole('link', { name:'Sign in', exact:true }).click()
          await surface.getByRole('heading', { level:1, name:'Your cart summary' }).waitFor()
          await surface.goto(store + '/store')
          note('store header, signed-in shopper', await headerLinks(surface))
          await surface.goto(store + '/')
          note('landing header, signed-in shopper', await headerLinks(surface))
          return
        }
        // Signing in from a product page returns to it, and the header says who it is.
        context.identity = 'shopper'
        await choose(surface, 'Sign in')
        await surface.waitForURL(url => url.pathname === '/store/desk-tray')
        check((await menuText(surface)).includes('Signed in as dxa-shopper@example.test'), 'the header does not name the shopper')
        await choose(surface, 'Sign out')
        await surface.waitForURL(url => url.pathname === '/store/account')
        check((await menuText(surface)).includes('Create account'), 'the header still looks signed in after sign-out')
        await surface.goBack()
        await surface.reload()
        check(!(await surface.locator('header').first().textContent()).includes('dxa-shopper@'), 'Back shows the signed-out shopper again')

        // Create account asks the provider for sign-up and returns to the same page with its query.
        await surface.goto(store + '/store?q=tray')
        context.identity = 'newcomer'
        await choose(surface, 'Create account')
        await surface.waitForURL(url => url.pathname === '/store' && url.search === '?q=tray')
        check(context.asked.searchParams.get('screen_hint') === 'signup', 'Create account did not ask for sign-up')
        await context.clearCookies()

        // A cancelled sign-in is explained on the account page.
        await surface.goto(store + '/store/desk-tray')
        context.identity = null
        await choose(surface, 'Sign in')
        await surface.getByRole('heading', { level:2, name:'Sign-in was cancelled' }).waitFor()
        await context.clearCookies()

        // A guest cart that moves to the account is shown on the protected saved-cart page (SETTINGS), not skipped past.
        await surface.goto(store + '/store/desk-tray')
        await addToCart(surface)
        context.identity = 'carrier-' + Date.now()
        await choose(surface, 'Sign in')
        await surface.waitForURL(url => url.pathname === '/store/account/saved-cart')
        await surface.getByText('Your cart is saved to your account.').waitFor()
        await context.clearCookies()

        // Nobody can send the shopper anywhere else.
        for (const target of ['https://evil.example/', '//evil.example', '/sign-in']) {
          context.identity = 'shopper'
          await surface.goto(store + '/store/account/auth/login?returnTo=' + encodeURIComponent(target))
          await surface.waitForURL(url => url.origin === store && url.pathname === '/store')
          await context.clearCookies()
        }

        // Keyboard: open, reach Sign in, Escape closes and returns focus to the control.
        await surface.goto(store + '/store/desk-tray')
        for (let i = 0; i < 40 && !await summary(surface).evaluate(node => node === document.activeElement); i++) await surface.keyboard.press('Tab')
        check(await summary(surface).evaluate(node => node === document.activeElement), 'the menu is not reachable by keyboard')
        const ring = () => surface.evaluate(() => { const style = getComputedStyle(document.activeElement); return style.outlineStyle !== 'none' && style.outlineWidth !== '0px' })
        check(await ring(), 'no visible focus on the menu control')
        await surface.keyboard.press('Enter')
        await surface.keyboard.press('Tab')
        check(await surface.evaluate(() => document.activeElement.textContent) === 'Sign in', 'Tab does not move into the menu')
        check(await ring(), 'no visible focus on a menu link')
        await surface.keyboard.press('Escape')
        check(!await menu(surface).evaluate(node => node.open), 'Escape does not close the menu')
        check(await summary(surface).evaluate(node => node === document.activeElement), 'Escape does not return focus')
        // A click elsewhere closes it, and it never stays open beside Appearance.
        await openMenu(surface)
        await surface.mouse.click(5, 700) // the page gutter, well below the panel
        check(!await menu(surface).evaluate(node => node.open), 'a click outside does not close the menu')
      } finally { await close({ context, surface }) }

      if (before) return
      const plain = await open({ javaScriptEnabled:false })
      try {
        await plain.surface.goto(store + '/store/desk-tray')
        await openMenu(plain.surface)
        const href = await menu(plain.surface).getByRole('link', { name:'Sign in', exact:true }).getAttribute('href')
        check(href === '/store/account/auth/login?returnTo=%2Fstore%2Fdesk-tray', 'without JavaScript the return page is lost: ' + href)
      } finally { await close(plain) }
      const still = await open({ reducedMotion:'reduce' })
      try {
        await still.surface.goto(store + '/store')
        await openMenu(still.surface)
        check(await menu(still.surface).locator('a').first().evaluate(node => getComputedStyle(node.parentElement).animationName) === 'none',
          'the menu animates with reduced motion')
      } finally { await close(still) }
    },

    // Header and menu at every width, in light, dark and system (the system run uses a dark device).
    // AUTH-01: the same stack reached at its loopback alias. A fresh shopper is moved to the configured address before a cart or
    // sign-in exists; a browser that already holds store cookies at the alias keeps its cart there and, on sign-in, is shown where
    // sign-in works (addendum A). With `before`, the same pages are only recorded and photographed.
    async auth01() {
      const alias = 'http://localhost:8000'
      const host = surface => new URL(surface.url()).host
      // The cart's line and totals, without the parts that change with sign-in.
      const cartLine = async surface => [await surface.locator('main li, main tr').filter({ has:surface.getByLabel('Quantity') }).first().innerText(),
        await surface.getByLabel('Quantity').first().inputValue(), await surface.locator('main dl').first().innerText()].join(' | ')
      // A cart's lines and item subtotal as structured fields, from the guest cart page or the account page's summary.
      const linesOf = (surface, where) => surface.evaluate(where => {
        const amount = text => { const clean = (text ?? '').replace(/\s+/g, ' ').trim(); const match = clean.match(/^([A-Z]{3}) ?([0-9.,]+)$/); return match ? { currency:match[1], amount:match[2] } : { currency:null, amount:clean } }
        const items = [...document.querySelectorAll('main ul li')].filter(node => where === 'cart' ? node.querySelector('input[name=quantity]') : node.querySelector('small'))
        const lines = items.map(node => {
          if (where === 'cart') {
            const total = amount(node.querySelector('strong')?.textContent)
            return { title:node.querySelector('h2')?.textContent.trim(), finish:node.querySelector('h2 + p')?.textContent.trim(),
              quantity:Number(node.querySelector('input[name=quantity]').value), currency:total.currency, total:total.amount }
          }
          const [finish, quantity] = (node.querySelector('small')?.textContent ?? '').split(' · ')
          const total = amount(node.querySelector('b')?.textContent)
          return { title:node.querySelector('strong')?.textContent.trim(), finish:finish?.trim(), quantity:/^Qty \d+$/.test(quantity ?? '') ? Number(quantity.slice(4)) : null,
            currency:total.currency, total:total.amount }
        })
        const term = [...document.querySelectorAll('main dl dt')].find(node => ['Item subtotal', 'Items'].includes(node.textContent.trim()))
        return { lines, subtotal:term ? amount(term.nextElementSibling?.textContent) : null }
      }, where)
      const themes = [['light', { appearance:'light', colorScheme:'dark' }], ['dark', { appearance:'dark', colorScheme:'light' }], ['system', { colorScheme:'dark' }]]
      const sideways = surface => surface.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

      // A populated guest cart: the last variant offered, quantity 2. Its cookies are then handed to the alias only.
      let { context, surface } = await open()
      let held, cart, variant
      try {
        await surface.goto(store + '/store/desk-tray')
        const links = await surface.locator('main a[href*="variant="]').evaluateAll(nodes => nodes.map(node => new URL(node.href).searchParams.get('variant')))
        variant = links.at(-1) ?? await surface.locator('input[name=variant_id]').first().inputValue()
        await surface.goto(store + '/store/desk-tray?variant=' + encodeURIComponent(variant))
        await addToCart(surface)
        await surface.getByLabel('Quantity').first().fill('2')
        await surface.getByRole('button', { name:'Update' }).first().click()
        await surface.waitForURL(url => url.pathname === '/store/cart')
        await surface.getByLabel('Quantity').first().waitFor()
        cart = await cartLine(surface)
        check(cart.includes(' | 2 | '), 'the synthetic cart does not hold quantity 2')
        note('populated synthetic cart', cart)
        held = (await context.cookies(store)).map(({ name, value }) => ({ name, value, url:alias }))
      } finally { await close({ context, surface }) }

      if (before) {
        ;({ context, surface } = await open())
        try {
          await surface.goto(alias + '/store/desk-tray?variant=' + encodeURIComponent(variant))
          note('fresh deep product link at the alias lands on', surface.url())
          const answer = await context.request.get(alias + '/store/account/auth/login?returnTo=%2Fstore%2Fdesk-tray', { maxRedirects:0 })
          note('fresh sign-in at the alias answers', [answer.status(), (await answer.text()).slice(0, 120)])
        } finally { await close({ context, surface }) }
      } else {
        // Addendum B: the raw answers. One absolute hop from the alias, and the target is not moved again.
        ;({ context, surface } = await open())
        try {
          const deep = '/store/desk-tray?variant=' + encodeURIComponent(variant)
          for (const method of ['get', 'head']) {
            const hop = await context.request[method](alias + deep, { maxRedirects:0 })
            check(hop.status() === 303 && hop.headers().location === store + deep, `${method} at the alias answered ${hop.status()} ${hop.headers().location}`)
            check(/private/.test(hop.headers()['cache-control']) && /no-store/.test(hop.headers()['cache-control']), `${method} move is not private, no-store`)
            // The one-use pass travels only inside the server: nothing that looks like one comes back to the browser.
            check(!/[a-f0-9]{64}/.test(JSON.stringify(hop.headers())), `${method} move shows a pass-like value: ${JSON.stringify(hop.headers())}`)
            const there = await context.request[method](store + deep, { maxRedirects:0 })
            check(there.status() === 200, `${method} at the configured address answered ${there.status()}`)
          }
          const login = await context.request.get(alias + '/store/account/auth/login?mode=signup&returnTo=%2Fstore%2Fcart&connection=x', { maxRedirects:0 })
          check(login.headers().location === store + '/store/account/auth/login?mode=signup&returnTo=%2Fstore%2Fcart', `the alias login moved to ${login.headers().location}`)
          // Direct requests that name the handler: a private 404 with no Location at either address, even with a valid page.
          await directRefused(context, [alias, store])
          // Recorded, not asserted: Next's own trailing-slash rule answers before the proxy for every path.
          const slash = await context.request.get(alias + '/shopper-redirect/?page=%2Fstore', { maxRedirects:0 })
          note('direct /shopper-redirect/ at the alias (Next trailing-slash rule)', [slash.status(), slash.headers().location ?? null])
          const posted = await context.request.post(alias + '/store/cart/action', { form:{ action:'probe' }, maxRedirects:0 })
          check(!String(posted.headers().location ?? '').startsWith(store), `a write at the alias was moved: ${posted.status()} ${posted.headers().location}`)
          // In the browser: exactly one move, then the page.
          const hops = await hopsOf(await surface.goto(alias + deep))
          check(hops.join(' > ') === `303 ${alias + deep} > 200 ${store + deep}`, `document hops: ${hops.join(' > ')}`)
          note('raw alias move', hops)
        } finally { await close({ context, surface }) }

        // Astra's review of 612be1f: a product link that names its variant twice or badly is not moved, and the page shows that
        // a choice is needed, with no Add; the valid last variant (Walnut in the synthetic data) moves and is the one chosen.
        for (const [name, query] of [['duplicate', '?variant=' + encodeURIComponent(variant) + '&variant=' + encodeURIComponent(variant)],
          ['malformed', '?variant=v%2F1'], ['empty', '?variant=']]) {
          ;({ context, surface } = await open())
          try {
            const hops = await hopsOf(await surface.goto(alias + '/store/desk-tray' + query))
            check(hops.length === 1 && hops[0] === `200 ${alias}/store/desk-tray${query}`, `the ${name} variant link moved: ${hops.join(' > ')}`)
            await surface.getByText('This finish is unavailable. Choose a listed finish to see its price and stock.').waitFor()
            check(await surface.getByRole('button', { name:/^Add .* to cart$/ }).count() === 0, `the ${name} variant link offers Add`)
            check(await surface.locator('main [aria-current="true"]').count() === 0, `the ${name} variant link shows a finish as chosen`)
            note(`${name} variant link at the alias`, [hops[0], 'choice needed, no Add'])
            await shoot(surface, `auth01-variant-${name}`)
          } finally { await close({ context, surface }) }
        }
        // Astra's decision on fd0afa8: a single over-long search or a refused collection on the catalog is not moved either, so the
        // page keeps its own reading (the search cut to 100 characters, the collection unavailable) instead of showing every product.
        for (const [name, query, shows] of [['long-search', '?q=' + 'desk'.repeat(26), null], ['bad-collection', '?collection=a%2Fb', 'Collection unavailable']]) {
          ;({ context, surface } = await open())
          try {
            const hops = await hopsOf(await surface.goto(alias + '/store' + query))
            check(hops.length === 1 && hops[0] === `200 ${alias}/store${query}`, `the ${name} catalog link moved: ${hops.join(' > ')}`)
            if (shows) await surface.getByRole('heading', { name:shows }).waitFor()
            else check((await surface.locator('input[name=q]').inputValue()).length === 100, `the ${name} catalog link lost its search`)
            note(`${name} catalog link at the alias`, [hops[0].replace(/q=(desk)+/, 'q=<104 characters>'), shows ?? 'search kept, cut to 100'])
            await shoot(surface, `auth01-catalog-${name}`)
          } finally { await close({ context, surface }) }
        }
        ;({ context, surface } = await open())
        try {
          await surface.goto(alias + '/store/desk-tray?variant=' + encodeURIComponent(variant))
          const chosen = await surface.locator('main [aria-current="true"]').getAttribute('aria-label')
          check(await surface.getByRole('button', { name:/^Add .* to cart$/ }).count() === 1, 'the valid variant link offers no Add')
          note('valid variant link moves and is chosen', [surface.url().replace(variant, '<variant>'), chosen])
          await shoot(surface, 'auth01-variant-valid')
        } finally { await close({ context, surface }) }

        // A fresh deep link keeps its page and variant, and the cart made there carries to the account on sign-in.
        ;({ context, surface } = await open())
        try {
          await surface.goto(alias + '/store/desk-tray?variant=' + encodeURIComponent(variant))
          check(surface.url() === store + '/store/desk-tray?variant=' + encodeURIComponent(variant), 'the deep link lost its address or variant')
          const finish = await surface.locator('main [aria-current="true"]').getAttribute('aria-label')
          check(await surface.locator('input[name=variant_id]').first().inputValue() === variant, 'the chosen variant is not the one offered')
          await addToCart(surface)
          await surface.getByLabel('Quantity').first().fill('2')
          await surface.getByRole('button', { name:'Update' }).first().click()
          await surface.waitForURL(url => url.pathname === '/store/cart')
          await surface.getByLabel('Quantity').first().waitFor()
          const guest = await linesOf(surface, 'cart')
          context.identity = 'alias-cart-' + Date.now()
          await choose(surface, 'Sign in')
          await surface.waitForURL(url => url.pathname === '/store/account/saved-cart')
          await surface.getByText('Your cart is saved to your account.', { exact:false }).waitFor()
          // An adopted cart is shown on the saved-cart page only (C1-S2c, SETTINGS); the cart page says where it is.
          // Field by field: one line, the Desk tray in the finish chosen at the alias, quantity exactly 2, and the same currency,
          // line total and item subtotal as the guest cart in this stable synthetic fixture.
          const owned = await linesOf(surface, 'account')
          const expected = { title:'Desk tray', finish, quantity:2 }
          for (const [name, read] of [['guest cart', guest], ['account', owned]]) {
            check(read.lines.length === 1, `${name} has ${read.lines.length} lines`)
            const [line] = read.lines
            check(line && line.title === expected.title && line.finish === expected.finish && line.quantity === expected.quantity,
              `${name} line ${JSON.stringify(line)} is not ${JSON.stringify(expected)}`)
            check(/^[A-Z]{3}$/.test(line?.currency ?? '') && line.currency === read.subtotal?.currency, `${name} currency ${line?.currency} / ${read.subtotal?.currency}`)
          }
          check(owned.lines[0]?.currency === guest.lines[0]?.currency && owned.lines[0]?.total === guest.lines[0]?.total && owned.subtotal?.amount === guest.subtotal?.amount,
            `the account cart ${JSON.stringify(owned)} differs from the guest cart ${JSON.stringify(guest)}`)
          note('alias guest cart, then the account after sign-in (structured)', [guest, owned])
          await shoot(surface, 'auth01-cart-saved-to-account')
          await surface.goto(store + '/store/cart')
          await surface.getByRole('heading', { name:'Saved to your account' }).waitFor()
          const toAccount = await surface.getByRole('link', { name:'Go to your account' }).getAttribute('href')
          check(new URL(toAccount, store).href === store + '/store/account/saved-cart', `the saved cart links to ${toAccount}`)
          check(await surface.getByLabel('Quantity').count() === 0, 'the cart page still offers the adopted cart for editing')
          check(host(surface) === '127.0.0.1:8000', 'the shopper left the configured address')
        } finally { await close({ context, surface }) }

        // A fresh sign-in link at the alias: return page, sign-up, cancel, retry, sign-out and Back.
        ;({ context, surface } = await open())
        try {
          context.identity = 'alias'
          await viaAlias(context, surface, '/store/account/auth/login?returnTo=%2Fstore%2Fdesk-tray', alias, store)
          await surface.waitForURL(url => url.origin === store && url.pathname === '/store/desk-tray')
          check((await menuText(surface)).includes('Signed in as dxa-alias@example.test'), 'the alias sign-in did not sign the shopper in')
          await choose(surface, 'Sign out')
          await surface.waitForURL(url => url.pathname === '/store/account')
          // Back lands on the product page it came from, at the configured address, before the reload; otherwise the
          // document chain says where it went.
          context.chain.length = 0
          await surface.goBack()
          try { await surface.waitForURL(url => url.origin === store && url.pathname === '/store/desk-tray') }
          catch (error) { throw new Error(`Back did not return to the product page (${bare(surface.url())}); document chain: ${context.chain.join(' > ') || 'none'}`) }
          // The page Back restored, before any reload: its account menu is signed out (a reload alone could hide a stale identity).
          const restored = await menuText(surface)
          check(restored.includes('Sign in') && !restored.includes('Sign out') && !restored.includes('dxa-alias@'),
            `the page Back restored still shows the signed-in menu (${bare(surface.url())}): ${restored.replace(/dxa-[a-z0-9-]+@example\.test/g, '<synthetic identity>').replace(/\s+/g, ' ')}`)
          await surface.reload()
          check(!(await surface.locator('header').first().textContent()).includes('dxa-alias@'), 'Back shows the signed-out shopper again')
          await context.clearCookies()
          context.identity = 'alias-new'
          await viaAlias(context, surface, '/store/account/auth/login?mode=signup&returnTo=%2Fstore%3Fq%3Dtray', alias, store)
          await surface.waitForURL(url => url.origin === store && url.pathname === '/store' && url.search === '?q=tray')
          check(context.asked.searchParams.get('screen_hint') === 'signup', 'the alias sign-up did not ask for sign-up')
          await context.clearCookies()
          context.identity = null
          await viaAlias(context, surface, '/store/account/auth/login?returnTo=%2Fstore%2Fdesk-tray', alias, store)
          await surface.getByRole('heading', { level:2, name:'Sign-in was cancelled' }).waitFor()
          check(host(surface) === '127.0.0.1:8000', 'the cancelled sign-in left the configured address')
          context.identity = 'alias-retry'
          await choose(surface, 'Sign in')
          await surface.waitForURL(url => url.origin === store && !url.pathname.startsWith('/store/account/auth'))
          check((await menuText(surface)).includes('Signed in as dxa-alias-retry@example.test'), 'the retry did not sign the shopper in')
          await context.clearCookies()
          for (const target of ['https://evil.example/', '//evil.example', '/sign-in']) {
            context.identity = 'alias'
            await viaAlias(context, surface, '/store/account/auth/login?returnTo=' + encodeURIComponent(target), alias, store)
            await surface.waitForURL(url => url.origin === store && url.pathname === '/store')
            await context.clearCookies()
          }
          // The callback, sign-out and the merchant pages are not moved.
          for (const target of ['/store/account/auth/callback?code=x&state=y', '/store/account/auth/logout']) {
            const answer = await context.request.get(alias + target, { maxRedirects:0 })
            check(answer.status() === 503, `${target} at the alias answered ${answer.status()}`)
          }
          for (const target of ['/sign-in', '/merchant-auth', '/']) {
            const answer = await context.request.get(alias + target, { maxRedirects:0 })
            check(!String(answer.headers().location ?? '').startsWith(store), `${target} at the alias was moved`)
          }
        } finally { await close({ context, surface }) }

        // The populated cart at the alias stays there; the header's Sign in explains, and both actions do what they say.
        ;({ context, surface } = await open())
        try {
          await context.addCookies(held)
          await surface.goto(alias + '/store/cart')
          check(host(surface) === 'localhost:8000', 'a browser with a cart at the alias was moved away from it')
          check(await cartLine(surface) === cart, 'the cart at the alias is not the one the browser holds')
          note('held-cart menu sign-in at the alias', await toRecovery(context, surface, alias, () => choose(surface, 'Sign in')))
          check(new URL(surface.url()).searchParams.get('returnTo') === '/store/cart', 'the recovery page lost the return page')
          await surface.getByRole('heading', { level:1, name:'Sign in at the store’s address' }).waitFor()
          const text = await surface.locator('main').innerText()
          check(text.includes('Any cart you started at localhost:8000 stays at this address. It does not move to 127.0.0.1:8000 when you sign in there.'), 'the recovery page does not explain the cart')
          check(!/x{16}|merqloom_|cart_[A-Za-z0-9]/.test(surface.url()), 'an identifier is in the recovery address')
          // Keyboard: both actions are reached in order and show their focus.
          const order = []
          for (let i = 0; i < 40 && order.length < 2; i++) {
            await surface.keyboard.press('Tab')
            const focused = await surface.evaluate(() => {
              const node = document.activeElement
              return node?.closest('main') ? [node.textContent.trim(), getComputedStyle(node).outlineStyle] : null
            })
            if (focused && ['Continue to sign in', 'Return to cart'].includes(focused[0])) order.push(focused)
          }
          check(order.map(([name]) => name).join(',') === 'Continue to sign in,Return to cart', `keyboard order ${JSON.stringify(order)}`)
          check(order.every(([, outline]) => outline !== 'none'), 'an action shows no focus outline')
          check(await surface.getByRole('link', { name:'Continue to sign in' }).getAttribute('href') ===
            store + '/store/account/auth/login?returnTo=%2Fstore%2Fcart', 'Continue to sign in does not start at the configured address')
          // Return to cart keeps this address and its cart.
          await surface.getByRole('link', { name:'Return to cart' }).click()
          await surface.waitForURL(url => url.host === 'localhost:8000' && url.pathname === '/store/cart')
          check(await cartLine(surface) === cart, 'the alias cart changed after Return to cart')
          // Back returns to the explanation, not to a sign-in.
          await surface.goBack()
          await surface.waitForURL(url => url.host === 'localhost:8000' && url.pathname === '/store/account/recovery')
          // Cancelled at the configured address: the alias cart is untouched.
          context.identity = null
          await surface.getByRole('link', { name:'Continue to sign in' }).click()
          await surface.getByRole('heading', { level:2, name:'Sign-in was cancelled' }).waitFor()
          check(host(surface) === '127.0.0.1:8000', 'the cancelled sign-in is not on the configured address')
          // Signed in at the configured address: it lands on the return page there, and nothing crosses either way.
          context.identity = 'alias-holder'
          await surface.goto(alias + '/store/account/recovery?returnTo=%2Fstore%2Fcart')
          await surface.getByRole('link', { name:'Continue to sign in' }).click()
          await surface.waitForURL(url => url.origin === store && url.pathname === '/store/cart')
          check((await menuText(surface)).includes('Signed in as dxa-alias-holder@example.test'), 'the sign-in did not complete at the configured address')
          check(!(await surface.locator('main').innerText()).includes(cart.split(' | ')[0]), 'the alias cart appeared at the configured address')
          await surface.goto(alias + '/store/cart')
          check(await cartLine(surface) === cart, 'the alias cart changed after signing in elsewhere')
          check(!(await surface.locator('header').first().textContent()).includes('dxa-alias-holder@'), 'the alias shows the sign-in made elsewhere')
          const aliasNames = (await context.cookies(alias)).map(({ name }) => name).sort().join(',')
          check(aliasNames === held.map(({ name }) => name).sort().join(','), `the alias cookies changed: ${aliasNames}`)
          // Fresh browsers asking for the page by address are not shown it.
          await context.clearCookies()
          await surface.goto(alias + '/store/account/recovery')
          await surface.waitForURL(url => url.origin === store && url.pathname === '/store/account')
        } finally { await close({ context, surface }) }

        // Without script both actions are plain links that work.
        ;({ context, surface } = await open({ javaScriptEnabled:false }))
        try {
          await context.addCookies(held)
          note('held-cart sign-in link at the alias without script', await toRecovery(context, surface, alias, () => surface.goto(alias + '/store/account/auth/login?returnTo=%2Fstore%2Fcart')))
          await surface.getByRole('heading', { level:1, name:'Sign in at the store’s address' }).waitFor()
          await surface.getByRole('link', { name:'Return to cart' }).click()
          await surface.waitForURL(url => url.host === 'localhost:8000' && url.pathname === '/store/cart')
          check(await cartLine(surface) === cart, 'without script the alias cart changed')
        } finally { await close({ context, surface }) }

        // Enlarged text: 200% at 320, 390 and 768 does not scroll sideways.
        ;({ context, surface } = await open({ width:320 }))
        try {
          await context.addCookies(held)
          const wide = {}
          for (const width of [320, 390, 768]) {
            await surface.setViewportSize({ width, height:sizes[width] })
            await surface.goto(alias + '/store/account/recovery?returnTo=%2Fstore%2Fcart')
            await surface.evaluate(() => { document.documentElement.style.fontSize = '200%' })
            wide[width] = await sideways(surface)
            if (width === 320) await shoot(surface, 'alias-recovery-320-light-200', true)
          }
          note('recovery page sideways scroll in pixels at 200% text', wide)
          check(Object.values(wide).every(value => value <= 0), `the recovery page scrolls sideways at 200% text: ${JSON.stringify(wide)}`)
        } finally { await close({ context, surface }) }
      }

      // Before and after, every width and theme: the alias product page for a fresh shopper, and the alias sign-in with a cart held.
      for (const width of [320, 390, 768, 1280, 1440]) {
        for (const [theme, options] of themes) {
          ;({ context, surface } = await open({ width, ...options }))
          try {
            await surface.goto(alias + '/store/desk-tray')
            if (!before) check(host(surface) === '127.0.0.1:8000', `the ${width}px ${theme} fresh visit stayed at the alias`)
            await shoot(surface, `alias-product-${width}-${theme}`)
            await context.clearCookies()
            await context.addCookies(held)
            if (before) await surface.goto(alias + '/store/account/auth/login?returnTo=%2Fstore%2Fcart')
            else {
              await toRecovery(context, surface, alias, () => surface.goto(alias + '/store/account/auth/login?returnTo=%2Fstore%2Fcart'))
              await surface.getByRole('heading', { level:1, name:'Sign in at the store’s address' }).waitFor()
            }
            await shoot(surface, `alias-held-sign-in-${width}-${theme}`, true)
          } finally { await close({ context, surface }) }
        }
      }
    },
    // AUTH-01 with the names reversed: APP_BASE_URL is localhost:8000 while the server listens on 127.0.0.1:8000.
    async 'auth01-reversed'() {
      const configured = 'http://localhost:8000'
      let { context, surface } = await open({ configured })
      try {
        const hop = await context.request.get(store + '/store/desk-tray?q=tray', { maxRedirects:0 })
        check(hop.status() === 303 && hop.headers().location === configured + '/store/desk-tray?q=tray', `reversed move answered ${hop.status()} ${hop.headers().location}`)
        const hops = await hopsOf(await surface.goto(store + '/store/desk-tray'))
        check(hops.join(' > ') === `303 ${store}/store/desk-tray > 200 ${configured}/store/desk-tray`, `reversed document hops: ${hops.join(' > ')}`)
        note('reversed alias move', hops)
        await directRefused(context, [store, configured])
        context.identity = 'reversed'
        await viaAlias(context, surface, '/store/account/auth/login?returnTo=%2Fstore%2Fdesk-tray', store, configured)
        await surface.waitForURL(url => url.origin === configured && url.pathname === '/store/desk-tray')
        check((await menuText(surface)).includes('Signed in as dxa-reversed@example.test'), 'the reversed sign-in did not sign the shopper in')
      } finally { await close({ context, surface }) }
      // A browser holding a cart at 127.0.0.1 keeps it, and its sign-in shows the recovery page with the right addresses.
      ;({ context, surface } = await open({ configured }))
      try {
        await surface.goto(configured + '/store/desk-tray')
        await addToCart(surface)
        const line = await surface.locator('main dl').first().innerText()
        const held = (await context.cookies(configured)).map(({ name, value }) => ({ name, value, url:store }))
        await context.clearCookies()
        await context.addCookies(held)
        await surface.goto(store + '/store/cart')
        check(new URL(surface.url()).host === '127.0.0.1:8000' && await surface.locator('main dl').first().innerText() === line, 'the held cart moved or changed')
        note('reversed held-cart sign-in link', await toRecovery(context, surface, store, () => surface.goto(store + '/store/account/auth/login?returnTo=%2Fstore%2Fcart')))
        check((await surface.locator('main').innerText()).includes('Any cart you started at 127.0.0.1:8000 stays at this address. It does not move to localhost:8000 when you sign in there.'), 'the reversed recovery text is wrong')
        check(await surface.getByRole('link', { name:'Continue to sign in' }).getAttribute('href') === configured + '/store/account/auth/login?returnTo=%2Fstore%2Fcart', 'the reversed Continue link is wrong')
        await surface.getByRole('link', { name:'Return to cart' }).click()
        await surface.waitForURL(url => url.host === '127.0.0.1:8000' && url.pathname === '/store/cart')
      } finally { await close({ context, surface }) }
    },
    async matrix() {
      for (const width of [320, 390, 768, 1280, 1440]) {
        for (const [theme, options] of [['light', { appearance:'light', colorScheme:'dark' }], ['dark', { appearance:'dark', colorScheme:'light' }],
          ['system', { colorScheme:'dark' }]]) {
          const { context, surface } = await open({ width, ...options })
          try {
            for (const who of ['signed-out', 'signed-in']) {
              if (who === 'signed-in') {
                context.identity = 'matrix'
                await surface.goto(store + '/store/account/auth/login?returnTo=%2Fstore')
                await surface.waitForURL(url => url.pathname === '/store')
              } else await surface.goto(store + '/store')
              const name = `${who}-${width}-${theme}`
              if (who === 'signed-out') {
                await shoot(surface, `header-${width}-${theme}`)
                // The two sign-in pages changed too: they no longer show a button that cannot be used.
                for (const [shot, target] of [['shopper-sign-in', '/store/account'], ['merchant-sign-in', '/sign-in']]) {
                  await surface.goto(store + target)
                  await surface.getByRole('heading', { level:1 }).first().waitFor()
                  await shoot(surface, `${shot}-${width}-${theme}`, true)
                }
                await surface.goto(store + '/store')
              }
              // The old build has no menu, so its pictures end here.
              if (before) break
              await openMenu(surface)
              const box = await menu(surface).locator('a').first().evaluate(node => {
                const rect = node.parentElement.getBoundingClientRect()
                return { left:rect.left, right:rect.right, limit:document.documentElement.clientWidth }
              })
              if (box.left < 0 || box.right > box.limit) findings.push(`${name}: the menu leaves the screen (${Math.round(box.left)} to ${Math.round(box.right)} of ${box.limit})`)
              const low = await menu(surface).locator('a').first().evaluate(node => {
                const parse = value => { const parts = value.match(/[\d.]+/g).map(Number); return value.startsWith('color(') ? parts.slice(0, 3).map(n => n * 255).concat(parts[3] ?? 1) : parts.concat(1).slice(0, 4) }
                const light = rgb => { const [r, g, b] = rgb.slice(0, 3).map(n => { const c = n / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
                const panel = node.parentElement
                const back = light(parse(getComputedStyle(panel).backgroundColor))
                return [...panel.querySelectorAll('a, p')].map(item => {
                  const front = light(parse(getComputedStyle(item).color))
                  return { text:item.textContent, ratio:(Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05) }
                }).filter(item => item.ratio < 4.5)
              })
              for (const item of low) findings.push(`${name}: contrast ${item.ratio.toFixed(2)} on "${item.text}"`)
              const small = await menu(surface).locator('a').evaluateAll(nodes => nodes.filter(node => Math.round(node.getBoundingClientRect().height) < 44).map(node => node.textContent))
              if (small.length) findings.push(`${name}: targets under 44px: ${small.join(', ')}`)
              await shoot(surface, `menu-${name}`)
            }
            // 200% text must not push the menu off the screen. The store page itself already scrolls sideways at this size,
            // with or without the menu; the shopper phase records that for the old and the new build.
            if (theme === 'light' && !before) {
              await surface.evaluate(() => { document.documentElement.style.fontSize = '200%' })
              const out = await menu(surface).locator('a').evaluateAll(nodes => nodes.filter(node => {
                const rect = node.getBoundingClientRect()
                return rect.left < 0 || rect.right > document.documentElement.clientWidth + 1
              }).map(node => node.textContent))
              if (out.length) findings.push(`menu at 200% text, ${width}px: off screen: ${out.join(', ')}`)
              await surface.screenshot({ path:`/work/out/menu-text200-${width}.png`, animations:'disabled' })
            }
          } finally { await close({ context, surface }) }
        }
      }
    },

    async merchant() {
      const { context, surface } = await open()
      const email = 'dxa-merchant@example.test', password = 'dxa-merchant-password'
      const submit = async () => {
        await surface.getByLabel('Email address').fill(email)
        await surface.getByLabel('Password', { exact:true }).fill(password)
        await surface.locator('main form button[type=submit], main form button:not([type])').last().click()
      }
      try {
        await surface.goto(store + '/onboarding/quote')
        note('signed out on /onboarding/quote', path(surface))
        if (!before) check(path(surface) === '/sign-in?return=%2Fonboarding%2Fquote', 'no return path: ' + path(surface))
        await surface.getByRole('link', { name:'Create account', exact:true }).click()
        await surface.getByRole('button', { name:'Create merchant account' }).waitFor()
        if (!before) check(path(surface) === '/sign-in?mode=create&return=%2Fonboarding%2Fquote', 'switching modes lost the return path: ' + path(surface))
        await submit()
        await surface.waitForURL(url => url.pathname !== '/sign-in')
        note('after creating the account', path(surface))
        if (!before) check(path(surface) === '/onboarding/quote', 'not returned after sign-up: ' + path(surface))

        // The "I signed in but cannot see my shop" path: a new merchant account is waiting, and the store header matters.
        await surface.goto(store + '/onboarding')
        await surface.getByRole('heading', { level:1 }).waitFor()
        note('new merchant workspace', (await surface.locator('main h1, main h1 + p').allInnerTexts()).join(' | '))
        await shoot(surface, 'merchant-waiting', true)
        await surface.goto(store + '/store')
        note('store header, signed-in merchant', await headerLinks(surface))
        if (before) return
        check((await menuText(surface)).includes('Shop setup'), 'a signed-in merchant has no route to their shop')
        await choose(surface, 'Shop setup')
        await surface.waitForURL(url => url.pathname === '/onboarding')

        for (const [target, expected] of [['/onboarding/presentation', '/onboarding/presentation'], ['/onboarding?edit=1', '/onboarding?edit=1'],
          ['/onboarding/publish/versions', '/onboarding/publish/versions'], ['/onboarding/preview', '/onboarding/preview']]) {
          await context.clearCookies()
          await surface.goto(store + target)
          check(path(surface).startsWith('/sign-in?return='), `${target}: no sign-in redirect, at ${path(surface)}`)
          await submit()
          await surface.waitForURL(url => url.pathname !== '/sign-in')
          check(path(surface) === expected, `${target}: returned to ${path(surface)}`)
        }
        for (const target of ['https://evil.example/', '//evil.example', '/store']) {
          await context.clearCookies()
          await surface.goto(store + '/sign-in?return=' + encodeURIComponent(target))
          await submit()
          await surface.waitForURL(url => url.pathname !== '/sign-in')
          check(surface.url() === store + '/onboarding', `${target}: left for ${surface.url()}`)
        }
      } finally { await close({ context, surface }) }
    },

    // Runs after the operator assigned the shop: what the merchant now sees.
    async assigned() {
      for (const [theme, width] of [['light', 390], ['light', 1280], ['dark', 390], ['dark', 1280]]) {
        const { context, surface } = await open({ width, appearance:theme })
        try {
          await surface.goto(store + '/sign-in')
          await surface.getByLabel('Email address').fill('dxa-merchant@example.test')
          await surface.getByLabel('Password', { exact:true }).fill('dxa-merchant-password')
          await surface.locator('main form button[type=submit], main form button:not([type])').last().click()
          await surface.waitForURL(url => url.pathname === '/onboarding')
          await surface.getByRole('heading', { level:1 }).waitFor()
          // The first visit after the assignment asks for a shop name.
          if (await surface.getByRole('button', { name:'Save and continue' }).count()) {
            note('assigned merchant, first visit', (await surface.locator('main h1, main h1 + p').allInnerTexts()).join(' | '))
            await shoot(surface, `merchant-name-${width}-${theme}`, true)
            await surface.getByLabel('Shop name').fill('DX-A desk shop')
            await surface.getByRole('button', { name:'Save and continue' }).click()
          }
          await surface.getByText('Shop details').waitFor()
          if (!before) await surface.getByText('Your operator manages your products with a separate operator sign-in.').waitFor()
          check(!await surface.locator('main a[href*="/app"], main a[href*="/admin"]').count(), 'an Admin destination is shown')
          await shoot(surface, `merchant-assigned-${width}-${theme}`, true)
        } finally { await close({ context, surface }) }
      }
    },
  }
  // DX-O. A new buyer signs in: the menu offers Orders and the history says there is nothing yet.
  const signInAs = async (context, surface, identity, target) => {
    context.identity = identity
    await surface.goto(store + '/store/account/auth/login?returnTo=' + encodeURIComponent(target))
    await surface.waitForURL(url => url.pathname + url.search === target)
  }
  const history = '/store/account/orders'
  // Playwright does not intercept a redirected request, so the server's redirect to sign-in is read here and then visited.
  const signInLink = async context => {
    const answer = await context.request.get(store + history, { maxRedirects:0 })
    const location = answer.headers().location ?? ''
    check(answer.status() === 307 && location === '/store/account/auth/login?returnTo=' + encodeURIComponent(history),
      `signed out, the history answered ${answer.status()} ${location}`)
    return store + location
  }
  phases['orders-empty'] = async () => {
    const { context, surface } = await open()
    try {
      // Signed out, the address leads to sign-in and back.
      context.identity = 'history'
      await surface.goto(await signInLink(context))
      await surface.waitForURL(url => url.pathname === history)
      await surface.getByRole('heading', { level:1, name:'Order history' }).waitFor()
      await surface.getByText('You have no orders yet.').waitFor()
      await shoot(surface, 'orders-empty-390', true)
    } finally { await close({ context, surface }) }
  }
  phases.orders = async () => {
    const { context, surface } = await open()
    try {
      await signInAs(context, surface, 'history', '/store/desk-tray')
      await choose(surface, 'Orders')
      await surface.waitForURL(url => url.pathname === history)
      const rows = surface.locator('main li a')
      await rows.first().waitFor()
      check(await rows.count() === 10, 'expected ten orders on the first page, got ' + await rows.count())
      check(await surface.getByRole('link', { name:'Newer orders' }).count() === 0, 'the first page offers newer orders')
      await surface.getByRole('link', { name:'Older orders' }).click()
      await surface.waitForURL(url => url.search === '?page=2')
      await surface.waitForFunction(() => document.querySelectorAll('main li a').length === 1)
      await surface.getByRole('link', { name:'Newer orders' }).click()
      await surface.waitForURL(url => url.pathname === history && !url.search)

      // Keyboard: the first order opens with Enter, shows its status and leads back.
      await surface.locator(`main li a[href="${history}/${seeded.newest}"]`).focus()
      await surface.keyboard.press('Enter')
      await surface.locator('[data-order-state]').waitFor()
      check(path(surface) === `${history}/${seeded.newest}`, 'the order link led to ' + path(surface))
      await shoot(surface, 'order-status-390', true)
      await surface.getByRole('link', { name:'Back to order history' }).click()
      await surface.waitForURL(url => url.pathname === history)

      // Another buyer's order says nothing about it.
      await surface.goto(`${store}${history}/${seeded.other}`)
      await surface.getByRole('heading', { level:1, name:'Order unavailable' }).waitFor()
      check(await surface.locator('[data-order-state]').count() === 0 && !(await surface.locator('main').innerText()).includes('PHP'),
        "another buyer's order shows something")

      // After sign-out the history asks for sign-in again, and Back does not bring the list back.
      await surface.goto(store + history)
      await choose(surface, 'Sign out')
      await surface.waitForURL(url => url.pathname === '/store/account')
      await signInLink(context)
      // Back asks the server again, which redirects; a list restored from memory would still show its rows.
      await surface.goBack().catch(() => {})
      await surface.waitForTimeout(1000)
      check(await surface.locator('main li a').count() === 0, 'Back shows the list again after sign-out')
    } finally { await close({ context, surface }) }

    const plain = await open({ javaScriptEnabled:false })
    try {
      await signInAs(plain.context, plain.surface, 'history', history)
      check(await plain.surface.locator('main li a').count() === 10, 'no list without JavaScript')
      await plain.surface.locator(`main li a[href="${history}/${seeded.newest}"]`).click()
      await plain.surface.locator('[data-order-state]').waitFor()
    } finally { await close(plain) }

    // Every width and theme: the menu entry and the list.
    for (const width of [320, 390, 768, 1280, 1440]) {
      for (const [theme, options] of [['light', { appearance:'light', colorScheme:'dark' }], ['dark', { appearance:'dark', colorScheme:'light' }],
        ['system', { colorScheme:'dark' }]]) {
        const { context, surface } = await open({ width, ...options })
        try {
          const name = `${width}-${theme}`
          await signInAs(context, surface, 'history', '/store')
          await openMenu(surface)
          await menu(surface).getByRole('link', { name:'Orders', exact:true }).waitFor()
          await shoot(surface, `orders-menu-${name}`)
          await surface.goto(store + history)
          await surface.locator('main li a').first().waitFor()
          await shoot(surface, `orders-list-${name}`, true)
          const measured = await surface.evaluate(() => {
            const parse = value => { const parts = value.match(/[\d.]+/g).map(Number); return value.startsWith('color(') ? parts.slice(0, 3).map(n => n * 255).concat(parts[3] ?? 1) : parts.concat(1).slice(0, 4) }
            const light = rgb => { const [r, g, b] = rgb.slice(0, 3).map(n => { const c = n / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
            const behind = node => { for (let at = node; at; at = at.parentElement) { const colour = parse(getComputedStyle(at).backgroundColor); if (colour[3] > 0.99) return colour } return parse(getComputedStyle(document.body).backgroundColor) }
            const low = [...document.querySelectorAll('main h1, main li span, main p, main nav a')].map(node => {
              const front = light(parse(getComputedStyle(node).color)), back = light(behind(node))
              return { text:node.textContent.slice(0, 30), ratio:(Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05) }
            }).filter(item => item.ratio < 4.5)
            const small = [...document.querySelectorAll('main li a, main nav a')].filter(node => Math.round(node.getBoundingClientRect().height) < 44).length
            return { low, small }
          })
          for (const item of measured.low) findings.push(`orders-list-${name}: contrast ${item.ratio.toFixed(2)} on "${item.text}"`)
          if (measured.small) findings.push(`orders-list-${name}: ${measured.small} targets under 44px`)
          if (theme === 'light') {
            await surface.evaluate(() => { document.documentElement.style.fontSize = '200%' })
            const out = await surface.locator('main li a, main li span, main nav a').evaluateAll(nodes => nodes.filter(node => {
              const rect = node.getBoundingClientRect()
              return rect.left < 0 || rect.right > document.documentElement.clientWidth + 1
            }).length)
            if (out) findings.push(`the list at 200% text, ${width}px: ${out} parts off screen`)
            await surface.screenshot({ path:`/work/out/orders-text200-${width}.png`, fullPage:true, animations:'disabled' })
            // The shared store header already overflows narrow screens at this size. Nothing in the history's own content may,
            // and the page may scroll no further than the account page that has the same header.
            const sideways = () => surface.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
            const past = await surface.evaluate(() => {
              const edge = document.documentElement.clientWidth, found = []
              const main = document.querySelector('main'), walk = document.createTreeWalker(main, NodeFilter.SHOW_TEXT)
              for (let node = walk.nextNode(); node; node = walk.nextNode()) {
                const range = document.createRange(); range.selectNodeContents(node)
                if (range.getBoundingClientRect().right > edge + 1) found.push(node.textContent.trim().slice(0, 24))
              }
              return found.join('; ')
            })
            if (past) findings.push(`the history at 200% text, ${width}px: past the screen: ${past}`)
            const here = await sideways()
            await surface.goto(store + '/store/account')
            await surface.evaluate(() => { document.documentElement.style.fontSize = '200%' })
            const there = await sideways()
            note(`200% text ${width}px, sideways scroll on history and account`, [here, there])
            if (here > there) findings.push(`the history at 200% text, ${width}px: scrolls ${here}px, the account page ${there}px`)
          }
        } finally { await close({ context, surface }) }
      }
    }
  }
  check(phases[phase], `unknown phase ${phase}`)
  try { await phases[phase]() } catch (error) {
    throw new Error(`${error.message.split('\n')[0]} at ${stopped}`)
  }
  // The old build is being described, not accepted: what is wrong with it is part of the record.
  if (before && findings.length) seen['findings on the old build'] = findings
  else check(!findings.length, `findings: ${findings.join(' | ')}`)
  return { phase, seen }
}
