// DX-A and DX-O browser journeys. scripts/dx-a-runner.mjs sets globalThis.DXA to { phase, before } and runs one phase at a time with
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

  // The synthetic buyer issuer is not on the browser's network: the spec answers both redirects to it itself.
  const wire = async context => {
    context.identity = null
    await context.route(url => url.pathname === '/store/account/auth/login', async route => {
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
  const open = async ({ width = 390, appearance, ...options } = {}) => {
    const context = await browser.newContext({ viewport:{ width, height:sizes[width] }, ...options })
    if (appearance) await context.addInitScript(value => localStorage.setItem('merqloom-appearance', value), appearance)
    await wire(context)
    const surface = await context.newPage()
    surface.setDefaultTimeout(30000)
    surface.on('pageerror', error => findings.push(`page error at ${surface.url()}: ${error.message}`))
    return { context, surface }
  }
  // Remembers what was on screen before the context goes, so a failure can say where it stopped.
  const close = async ({ context, surface }) => {
    stopped = `${surface.url()} showing: ${(await surface.locator('main').innerText({ timeout:2000 }).catch(() => '')).slice(0, 300)}`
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
  const addToCart = async surface => {
    await surface.getByRole('button', { name:/^Add .* to cart$/ }).click()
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

        // A guest cart that moves to the account is shown on the account page, not skipped past.
        await surface.goto(store + '/store/desk-tray')
        await addToCart(surface)
        context.identity = 'carrier-' + Date.now()
        await choose(surface, 'Sign in')
        await surface.waitForURL(url => url.pathname === '/store/account')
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
            // The shared store header already overflows narrow screens at this size; the history must add nothing.
            const sideways = () => surface.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
            // Names what reaches past the screen, so a failure says where to look.
            const widest = () => surface.evaluate(() => {
              const edge = document.documentElement.clientWidth, found = []
              const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
              for (let node = walk.nextNode(); node; node = walk.nextNode()) {
                const range = document.createRange(); range.selectNodeContents(node)
                const right = Math.round(range.getBoundingClientRect().right)
                if (right > edge + 1) found.push(`text "${node.textContent.trim().slice(0, 24)}" ${right}`)
              }
              for (const node of document.querySelectorAll('body *')) {
                const right = Math.round(node.getBoundingClientRect().right)
                if (right > edge + 1) found.push(`${node.tagName.toLowerCase()}.${String(node.className).slice(0, 40)} ${right}`)
              }
              return found.slice(0, 14).join('; ')
            })
            const here = await sideways(), mine = await widest()
            await surface.goto(store + '/store')
            await surface.evaluate(() => { document.documentElement.style.fontSize = '200%' })
            const there = await sideways()
            note(`200% text ${width}px, sideways scroll on history and store`, [here, there])
            if (here > there) findings.push(`the history at 200% text, ${width}px: scrolls ${here}px, the store ${there}px. History: ${mine}. Store: ${await widest()}`)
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
