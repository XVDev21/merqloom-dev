// C6-T browser rehearsal (docs/handoffs/C6-JOURNEYS.md). scripts/c6-runner.mjs wraps this function, sets globalThis.C6 to
// { phase, ...facts } and runs one phase at a time with playwright-cli run-code. Screenshots go to /work/out/<phase>/.
// Disposable stack only: the storefront is on 127.0.0.1:8000, the Admin on 127.0.0.1:19001, and sign-in is synthetic.
async page => {
  const C6 = globalThis.C6
  const store = 'http://127.0.0.1:8000', admin = 'http://127.0.0.1:19001'
  const browser = page.context().browser()
  const check = (value, message) => { if (!value) throw new Error(message) }
  const findings = []
  const widths = { 390:844, 1440:900 }

  const open = async ({ width = 390, ...options } = {}) => {
    const context = await browser.newContext({ viewport:{ width, height:widths[width] }, ignoreHTTPSErrors:true, ...options })
    const surface = await context.newPage()
    surface.setDefaultTimeout(30000)
    surface.on('pageerror', error => findings.push(`page error at ${surface.url()}: ${error.message}`))
    return { context, surface }
  }
  const text = surface => surface.locator('main').innerText()
  const look = async (surface, name) => {
    await surface.locator('main h1, main h2').first().waitFor()
    if (await surface.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)) {
      findings.push(`${name}: horizontal overflow`)
    }
    await surface.screenshot({ path:`/work/out/${C6.phase}/${name}.png`, fullPage:true })
    return text(surface)
  }
  // Keyboard only: Tab to the control, require a visible focus indicator, then press the key.
  const press = async (surface, target, name, key = 'Enter') => {
    await target.waitFor()
    for (let i = 0; i < 80; i++) {
      await surface.keyboard.press('Tab')
      if (await target.evaluate(element => element === document.activeElement)) {
        const visible = await target.evaluate(element => {
          const style = getComputedStyle(element)
          return (style.outlineStyle !== 'none' && style.outlineWidth !== '0px') || style.boxShadow !== 'none'
        })
        if (!visible) findings.push(`${name}: no visible focus indicator`)
        await surface.keyboard.press(key)
        return
      }
    }
    throw new Error(`${name}: not reachable by keyboard`)
  }
  const act = (surface, target, keyboard, name) => keyboard ? press(surface, target, name) : target.click()

  // J1a: a guest order, start to session receipt.
  const guestOrder = async (name, { keyboard = false, ...options } = {}) => {
    const { context, surface } = await open(options)
    try {
      await surface.goto(store + '/store/desk-tray')
      const product = await look(surface, `${name}-product`)
      check(/PHP\s*[\d,]+\.\d\d/.test(product), `${name}: no PHP price on the product page`)
      if (!await surface.locator('[data-simulation-notice]').count()) findings.push(`${name}: no simulation notice on the product page`)
      await act(surface, surface.getByRole('button', { name:/^Add .* to cart$/ }), keyboard, `${name}: add to cart`)
      if (options.javaScriptEnabled !== false) await act(surface, surface.locator('[data-cart-toast] a'), keyboard, `${name}: view cart`)
      await surface.waitForURL(url => url.pathname === '/store/cart')
      await look(surface, `${name}-cart`)
      await act(surface, surface.getByRole('link', { name:'Continue to checkout' }), keyboard, `${name}: to checkout`)
      await surface.getByRole('heading', { level:1, name:'Checkout' }).waitFor()
      const fields = { Email:'c6-guest@example.test', 'First name':'Synthetic', 'Last name':'Guest',
        'Street address':'1 Fictional Street', 'City or municipality':'Makati', 'Philippine postal code':'1200' }
      for (const [label, value] of Object.entries(fields)) await surface.getByLabel(label).fill(value)
      const submit = surface.locator('main form button[type=submit], main form button:not([type])').last()
      await act(surface, submit, keyboard, `${name}: review order`)
      await surface.getByRole('button', { name:'Place test order' }).waitFor()
      const review = await look(surface, `${name}-review`)
      check(review.includes('Test mode.'), `${name}: the review does not show the test-mode notice`)
      await act(surface, surface.getByRole('button', { name:'Place test order' }), keyboard, `${name}: place order`)
      await surface.waitForURL(url => url.pathname === '/store/confirmation')
      await look(surface, `${name}-receipt`)
    } finally { await context.close() }
  }

  // Sign-in through the synthetic C1 issuer: the spec answers the redirect to it itself.
  const accountSignIn = async (surface, subject) => {
    await surface.context().route(url => url.pathname === '/store/account/auth/login', async route => {
      const response = await route.fetch({ maxRedirects:0 })
      const authorize = new URL(response.headers().location)
      check(authorize.origin === 'https://buyer.example.test', 'login must go to the synthetic issuer')
      const back = new URL(authorize.searchParams.get('redirect_uri'))
      back.searchParams.set('state', authorize.searchParams.get('state'))
      const claims = JSON.stringify({ sub:'c6|' + subject, email:`c6-${subject}@example.test`, nonce:authorize.searchParams.get('nonce') })
      back.searchParams.set('code', btoa(claims).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'))
      await route.fulfill({ response, status:302, headers:{ ...response.headers(), location:back.href } })
    })
    // SETTINGS: both callers sign in over a guest cart, which moves (or is refused) and is explained on the saved-cart page.
    await surface.goto(store + '/store/account/auth/login')
    await surface.waitForURL(url => url.pathname === '/store/account/saved-cart')
    await surface.getByRole('heading', { level:1 }).waitFor()
  }
  const addDirect = async surface => {
    await surface.goto(store + '/store/desk-tray')
    await surface.getByRole('button', { name:/^Add .* to cart$/ }).click()
    if (!['/store/cart', '/store/checkout'].includes(new URL(surface.url()).pathname)) await surface.locator('[data-cart-toast] a').click()
    await surface.waitForURL(url => url.pathname === '/store/cart')
  }

  const buyerSignIn = async (surface, who, next, keyboard = false) => {
    await surface.goto(`${store}/store/account/sign-in?next=${encodeURIComponent(next)}`)
    await surface.getByLabel('Email').fill(who.email)
    await surface.getByLabel('Password').fill(who.password)
    await act(surface, surface.locator('main form button'), keyboard, 'buyer sign-in')
    await surface.waitForURL(url => url.pathname !== '/store/account/sign-in')
  }
  const orderPath = () => `/store/account/orders/${C6.orderId}`
  const status = async (surface, name) => {
    await surface.goto(store + orderPath())
    const shown = await look(surface, name)
    const state = await surface.locator('[data-order-state]').first().getAttribute('data-order-state', { timeout:3000 }).catch(() => null)
    check(state === C6.key, `${name}: the buyer page shows ${state ?? 'no state'}, expected ${C6.key}`)
    return shown
  }
  const merchant = async (name, width) => {
    const { context, surface } = await open({ width })
    try {
      await surface.goto(admin + '/app/login')
      await surface.locator('input[name=email]').fill(C6.operator.email)
      await surface.locator('input[name=password]').fill(C6.operator.password)
      await surface.locator('button[type=submit]').click()
      await surface.waitForURL(url => !url.pathname.endsWith('/login'))
      await surface.goto(admin + '/app/suppliers')
      const row = surface.locator(`[data-orders-list] [data-order-state="${C6.key}"]`).first()
      await row.waitFor()
      await look(surface, name)
    } finally { await context.close() }
  }

  const phases = {
    // Profile C. Both widths, then one pass each: keyboard, no JavaScript, reduced motion, both colour schemes.
    async j1a() {
      for (const width of [390, 1440]) await guestOrder(`${width}`, { width })
      await guestOrder('keyboard', { keyboard:true })
      await guestOrder('nojs', { javaScriptEnabled:false })
      await guestOrder('reduced', { reducedMotion:'reduce' })
      await guestOrder('dark-preference', { colorScheme:'dark' })
      await guestOrder('light-preference', { colorScheme:'light', width:1440 })
    },
    async support() {
      for (const width of [390, 1440]) {
        const { context, surface } = await open({ width })
        try {
          await surface.goto(store + '/store')
          const link = surface.getByRole('link', { name:'Support and returns' })
          check(await link.count(), 'the store footer does not link the support page')
          await link.first().click()
          await surface.waitForURL(url => url.pathname === '/store/support')
          const shown = await look(surface, `support-${width}`)
          check(shown.includes('This store hasn’t confirmed its support contact and returns policy yet.') ||
            shown.includes("This store hasn't confirmed its support contact and returns policy yet."), 'the support page text differs')
        } finally { await context.close() }
      }
    },
    // J1a, after the operator fulfilled: the receipt of this browser's order is gone once its session is deleted.
    async 'j1a-add'() {
      await addDirect(page)
    },
    async 'j1a-expired'() {
      await page.goto(store + '/store/cart')
      const shown = await text(page)
      check(!/Desk tray/i.test(shown), 'an expired guest session still shows its cart')
    },
    // Profile A.
    async j1b() {
      for (const [name, options] of [['390', {}], ['1440', { width:1440 }], ['nojs', { javaScriptEnabled:false }]]) {
        const { context, surface } = await open(options)
        try {
          await addDirect(surface)
          await accountSignIn(surface, 'j1b-' + name)
          const shown = await look(surface, `${name}-account`)
          check(shown.includes('No order or payment has been submitted'), `${name}: the journey does not end at the cart review`)
          check(/Desk tray/i.test(shown), `${name}: the adopted cart is not shown`)
        } finally { await context.close() }
      }
    },
    async 'stock-add'() {
      await page.context().clearCookies()
      await addDirect(page)
    },
    async 'stock-denied'() {
      await accountSignIn(page, 'drained')
      const shown = await look(page, 'denied')
      check(shown.includes('This account view is not available'), 'the existing denied view is not shown')
      check(shown.includes('Return to your cart to continue.'), 'the denied view does not offer the cart')
    },
    // Profile B. J2 in the storefront: browse, sign in, cart. The runner then completes that cart through the API.
    async 'j2-cart'() {
      // A new profile is a new store: nothing from the earlier profiles' sign-ins or carts may follow the browser into it.
      await page.context().unrouteAll()
      await page.context().clearCookies()
      await buyerSignIn(page, C6.buyer, '/store/organizer-pouch')
      await page.goto(store + '/store/organizer-pouch')
      const product = await look(page, 'product')
      check(/USD\s*[\d,]+\.\d\d/.test(product), 'no USD price on the supplier product')
      check(await page.locator('[data-simulation-notice]').count(), 'no simulation notice on the supplier product')
      await page.getByRole('button', { name:/^Add .* to cart$/ }).click()
      if (!['/store/cart', '/store/checkout'].includes(new URL(page.url()).pathname)) await page.locator('[data-cart-toast] a').click()
      await page.waitForURL(url => url.pathname === '/store/cart')
      check((await look(page, 'cart')).includes('Organizer pouch'), 'the supplier cart does not show the pouch')
    },
    // One D1 state: the buyer's order page and the merchant's Suppliers list, both widths.
    async state() {
      for (const width of [390, 1440]) {
        const { context, surface } = await open({ width })
        try {
          await buyerSignIn(surface, C6.buyer, orderPath())
          const shown = await status(surface, `buyer-${C6.key}-${width}`)
          check(!/\bPHP\b/.test(shown), `${C6.key}: the USD order shows pesos`)
        } finally { await context.close() }
        await merchant(`merchant-${C6.key}-${width}`, width)
      }
    },
    // The buyer status page once each: keyboard sign-in, no JavaScript, reduced motion, both colour schemes.
    async 'status-matrix'() {
      for (const [name, options] of [['keyboard', { keyboard:true }], ['nojs', { javaScriptEnabled:false }],
        ['reduced', { reducedMotion:'reduce' }], ['dark-preference', { colorScheme:'dark' }], ['light-preference', { colorScheme:'light' }]]) {
        const { keyboard, ...rest } = options
        const { context, surface } = await open(rest)
        try {
          await buyerSignIn(surface, C6.buyer, orderPath(), keyboard)
          await status(surface, name)
        } finally { await context.close() }
      }
    },
    // D5 in the browser: another buyer, a signed-out reader, then (after the runner deletes the sessions) an expired one.
    async denials() {
      const other = await open()
      try {
        await buyerSignIn(other.surface, C6.otherBuyer, orderPath())
        await other.surface.goto(store + orderPath())
        check((await look(other.surface, 'other-buyer')).includes('Order unavailable'), 'another buyer is not refused')
      } finally { await other.context.close() }
      await page.context().clearCookies()
      await page.goto(store + orderPath())
      // DX-A: a signed-out reader is sent to sign in, and the form brings them back to this order.
      await look(page, 'signed-out')
      check(new URL(page.url()).pathname === '/store/account/sign-in', 'a signed-out reader is not sent to sign-in')
      await page.getByLabel('Email').fill(C6.buyer.email)
      await page.getByLabel('Password').fill(C6.buyer.password)
      await page.locator('main form button').click()
      await page.waitForURL(url => url.pathname === orderPath())
      await page.goto(store + orderPath())
      check(!(await text(page)).includes('Order unavailable'), 'the owner cannot read the order before expiry')
    },
    async expired() {
      await page.goto(store + orderPath())
      await look(page, 'expired')
      check(new URL(page.url()).pathname === '/store/account/sign-in', 'an expired session is not sent to sign-in')
      check(!await page.locator('[data-order-state]').count(), 'an expired session still reads the order')
    },
  }
  check(phases[C6.phase], `unknown phase ${C6.phase}`)
  await phases[C6.phase]()
  check(!findings.length, `findings: ${findings.join(' | ')}`)
  return { phase:C6.phase, passed:true }
}
