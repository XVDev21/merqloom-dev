// QA-01 buyer journey. scripts/qa-01-runner.mjs sets globalThis.QA to { phase } and runs it with playwright-cli run-code.
// Each step records its input, what was expected and what was on screen. A step that does not match is a finding, not a stop.
// Disposable stack only: account mode on 127.0.0.1:8000, synthetic sign-in, no real provider.
async page => {
  const { phase } = globalThis.QA
  const store = 'http://127.0.0.1:8000'
  const browser = page.context().browser()
  const steps = [], problems = []
  const sizes = { 320:700, 390:844, 1280:800 }
  const path = surface => { const url = new URL(surface.url()); return url.pathname + url.search }
  const money = amount => new RegExp(amount.replace(/(\d)(?=\d{3}\.)/, '$1,?').replace('.', '\\.'))

  /* @wire */
  const open = async ({ width = 390, appearance, ...options } = {}) => {
    const context = await browser.newContext({ viewport:{ width, height:sizes[width] }, ...options })
    if (appearance) await context.addInitScript(value => localStorage.setItem('merqloom-appearance', value), appearance)
    await wire(context, store)
    const surface = await context.newPage()
    surface.setDefaultTimeout(15000)
    const at = () => path(surface).split('?')[0]
    surface.on('pageerror', error => problems.push(`page error on ${at()}: ${error.message.slice(0, 120)}`))
    surface.on('console', message => { if (message.type() === 'error' && !(at() === '/store/no-such-thing' && message.text().includes('404'))) problems.push(`console on ${at()}: ${message.text().slice(0, 120)}`) })
    surface.on('response', response => { if (response.status() >= 500) problems.push(`${response.status()} from ${new URL(response.url()).pathname}`) })
    surface.on('requestfailed', request => {
      const reason = request.failure()?.errorText ?? ''
      if (!reason.includes('ERR_ABORTED') && !(options.javaScriptEnabled === false && reason === 'csp')) problems.push(`request failed ${new URL(request.url()).pathname}: ${reason}`)
    })
    return { context, surface }
  }

  let number = 0
  const step = async (surface, title, input, expected, action) => {
    const shot = `${phase}-${String(++number).padStart(2, '0')}`
    let actual, pass = false
    try { [actual, pass] = await action() } catch (error) { actual = 'could not complete: ' + error.message.split('\n')[0].slice(0, 200) }
    const wide = await surface.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth).catch(() => 0)
    if (wide > 0) { actual += ` (page scrolls sideways by ${wide}px)`; pass = false }
    await surface.screenshot({ path:`/work/out/${shot}.png`, fullPage:true, animations:'disabled' })
    steps.push({ shot, mode:phase, title, input, expected, actual:String(actual), pass:Boolean(pass) })
  }

  // Text that runs past the screen edge is cut off even when the page itself does not scroll sideways.
  const cutOff = surface => surface.evaluate(() => {
    const limit = document.documentElement.clientWidth, found = []
    const walker = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim() || !node.parentElement.checkVisibility()) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const rects = [...range.getClientRects()]
      // A box one pixel wide is text kept for screen readers only.
      if (node.parentElement.getBoundingClientRect().width > 1 && rects.some(rect => rect.right > limit + 1 || rect.left < -1)) found.push(node.textContent.trim().slice(0, 30))
    }
    return found
  })
  const main = async surface => (await surface.locator('main').innerText()).replace(/\s+/g, ' ')
  const heading = async surface => (await surface.locator('main h1').first().innerText()).trim()
  const addButton = surface => surface.getByRole('button', { name:/^Add .* to cart$/ })
  const finish = (surface, name) => surface.getByRole('group', { name:'Choose a finish' }).getByRole('link', { name, exact:true })
  const submitAdd = async (surface, quantity) => {
    await surface.getByLabel('Quantity').fill(String(quantity))
    await addButton(surface).click()
    if (!['/store/cart', '/store/checkout'].includes(new URL(surface.url()).pathname)) await surface.locator('[data-cart-toast] a').click()
    await surface.waitForURL(url => url.pathname === '/store/cart')
  }
  // The cart as a shopper reads it: finish, quantity and line total of every line, then the subtotal.
  const cart = async surface => {
    const lines = await surface.locator('main li').evaluateAll(items => items.map(item => {
      const input = item.querySelector('input[name=quantity]')
      return input && `${item.querySelector('h2').textContent} ${item.querySelector('p').textContent} x${input.value} = ${item.querySelector('strong').textContent}`
    }).filter(Boolean))
    if (!lines.length) return (await heading(surface))
    const subtotal = await surface.locator('dl div').filter({ hasText:'Item subtotal' }).locator('dd').innerText()
    const alert = await surface.locator('main [role=alert]').allInnerTexts()
    return `${lines.sort().join('; ')}; subtotal ${subtotal}${alert.length ? '; message: ' + alert.join(' ') : ''}`
  }
  const has = (text, ...patterns) => patterns.every(pattern => typeof pattern === 'string' ? text.includes(pattern) : pattern.test(text))
  const lineOf = (surface, name) => surface.locator('main li').filter({ hasText:name })
  const setQuantity = async (surface, name, value, unchecked) => {
    const input = lineOf(surface, name).getByLabel('Quantity')
    // A hand-made request: the browser's own limits are removed so the server's answer can be seen.
    if (unchecked) await input.evaluate(node => { node.type = 'text'; node.required = false })
    await input.fill(String(value))
    await Promise.all([surface.waitForNavigation(), lineOf(surface, name).getByRole('button', { name:'Update' }).click()])
  }

  // SETTINGS: with the proof on (ownership and the F4 phases), a sign-in that moves a guest cart lands on the protected
  // saved-cart page, and so does a saved cart found at sign-in; any other sign-in, and every sign-in in the account phase (no proof), on the account page, which then
  // shows only the shopper's identity. The account phase reads its signed-in cart on the read-only review page.
  const savedCart = store + '/store/account/saved-cart'
  const signIn = async (context, surface, identity, name = 'Sign in', landing = '/store/account') => {
    context.identity = identity
    await surface.goto(store + '/store/account')
    await surface.getByRole('link', { name, exact:true }).click()
    await surface.waitForURL(url => url.pathname === landing)
    await surface.getByRole('heading', { level:1 }).first().waitFor()
  }
  const signOut = async surface => {
    await surface.goto(store + '/store/account')
    await surface.getByRole('link', { name:'Sign out', exact:true }).first().click()
    await surface.waitForURL(url => url.pathname === '/store/account')
    await surface.getByRole('heading', { level:1 }).first().waitFor()
  }

  const openFilters = async surface => {
    if (!await surface.getByLabel('Search products').isVisible()) await surface.getByText('Filter products').click()
  }

  const phases = {
    async account() {
      const { context, surface } = await open()
      await step(surface, 'Catalog', 'open /store', 'heading, products with prices', async () => {
        await surface.goto(store + '/store')
        const text = await main(surface), count = await surface.locator('main [role=status]').first().innerText()
        return [`${await heading(surface)}; ${count}; Desk tray shown: ${text.includes('Desk tray')}`, has(text, 'Desk tray', money('450.00')) && /product/.test(count)]
      })
      const search = async term => {
        await surface.goto(store + '/store')
        await openFilters(surface)
        await surface.getByLabel('Search products').fill(term)
        await surface.getByRole('button', { name:'Apply filters' }).click()
        await surface.waitForURL(url => url.searchParams.get('q') === term)
        await surface.getByText('Applied filters:').waitFor()
      }
      await step(surface, 'Search', 'type "tray", Apply filters', 'the desk tray and the applied filter', async () => {
        await search('tray')
        const text = await main(surface)
        return [`${path(surface)}; ${await surface.locator('main [role=status]').first().innerText()}; mat listed: ${text.includes('Felt desk mat')}`,
          has(text, 'Search: tray', 'Desk tray') && !text.includes('Felt desk mat')]
      })
      await step(surface, 'Search with no match', 'type "zzzz"', 'says nothing matches and offers all products', async () => {
        await search('zzzz')
        const text = await main(surface)
        return [text.slice(text.indexOf('Applied'), text.indexOf('Applied') + 160), has(text, 'No products match', 'Browse all products')]
      })
      await step(surface, 'Collection filter', 'choose Desk organization, Apply', 'only that collection, named in the filters', async () => {
        await surface.getByRole('link', { name:'Browse all products' }).click()
        await surface.waitForURL(url => url.pathname + url.search === '/store')
        await openFilters(surface)
        await surface.getByLabel('Collection').selectOption({ label:'Desk organization' })
        await surface.getByRole('button', { name:'Apply filters' }).click()
        await surface.getByText('Applied filters:').waitFor()
        const text = await main(surface)
        return [`${path(surface)}; ${await surface.locator('main [role=status]').first().innerText()}`, has(text, 'Collection: Desk organization')]
      })
      await step(surface, 'Unknown collection', 'open /store?collection=nope', 'says the collection is unavailable', async () => {
        await surface.goto(store + '/store?collection=nope')
        const text = await main(surface)
        return [text.includes('Collection unavailable') ? 'Collection unavailable' : text.slice(0, 160), text.includes('Collection unavailable')]
      })
      await step(surface, 'Product page', 'open the desk tray', 'Natural selected, ₱450.00 and a stock figure', async () => {
        await surface.goto(store + '/store')
        await surface.getByRole('link', { name:'Desk tray' }).first().click()
        await surface.waitForURL(url => url.pathname === '/store/desk-tray')
        const status = (await surface.locator('main [role=status]').first().innerText()).replace(/\s+/g, ' ')
        return [`${await finish(surface, 'Natural').getAttribute('aria-current') === 'true' ? 'Natural selected' : 'no selection'}; ${status}`, has(status, money('450.00'), /in stock/)]
      })
      await step(surface, 'Choose Walnut', 'click Walnut', '₱520.00, 6 in stock, variant in the address', async () => {
        await finish(surface, 'Walnut').click()
        await surface.getByRole('button', { name:'Add Walnut to cart' }).waitFor()
        const status = (await surface.locator('main [role=status]').first().innerText()).replace(/\s+/g, ' ')
        return [`${status}; address has a variant: ${/variant=variant_/.test(surface.url())}`, has(status, money('520.00'), '6 in stock') && /variant=variant_/.test(surface.url())]
      })
      const walnut = path(surface)
      await step(surface, 'Unknown finish in the address', 'open ?variant=variant_nope', 'says the finish is unavailable, no add button', async () => {
        await surface.goto(store + '/store/desk-tray?variant=variant_nope')
        const text = await main(surface)
        return [`${has(text, 'This finish is unavailable') ? 'This finish is unavailable' : text.slice(0, 120)}; add buttons ${await addButton(surface).count()}`,
          text.includes('This finish is unavailable') && !await addButton(surface).count()]
      })
      await step(surface, 'Unknown product', 'open /store/no-such-thing', 'a not-found page with a way back', async () => {
        const answer = await surface.goto(store + '/store/no-such-thing')
        const text = await main(surface)
        return [`${answer.status()}; ${text.slice(0, 120)}`, answer.status() === 404 && await surface.locator('main a').count() > 0]
      })
      await surface.goto(store + walnut)
      for (const value of ['0', '7', '1.5', '']) {
        await step(surface, `Quantity "${value}"`, `type "${value}", press Add`, 'the browser refuses and stays on the product', async () => {
          await surface.getByLabel('Quantity').fill(value)
          await addButton(surface).click()
          const message = await surface.getByLabel('Quantity').evaluate(node => node.validationMessage)
          return [`${message || 'no message'}; still on ${path(surface).split('?')[0]}`, Boolean(message) && path(surface) === walnut]
        })
      }
      for (const [value, expected] of [['7', 'no longer available'], ['abc', 'whole quantity']]) {
        await step(surface, `Server refuses quantity "${value}"`, `send "${value}" past the browser checks`, `a message containing "${expected}", nothing added`, async () => {
          await surface.goto(store + walnut)
          await surface.getByLabel('Quantity').evaluate((node, text) => { node.type = 'text'; node.value = text }, value)
          await addButton(surface).click()
          await surface.locator('[data-cart-toast="refused"] a').click()
          const text = await main(surface)
          return [text.slice(0, 160), text.includes(expected) && text.includes('Your cart is empty')]
        })
      }
      await step(surface, 'Request from another site', 'POST /store/cart/action with a foreign Origin', '403 and no change', async () => {
        const answer = await context.request.post(store + '/store/cart/action', { headers:{ origin:'http://evil.example' }, form:{ action:'reset' }, maxRedirects:0 })
        return [`status ${answer.status()}`, answer.status() === 403]
      })
      await step(surface, 'Add two Walnut', 'quantity 2, Add', 'Walnut x2 = ₱1,040.00, subtotal the same', async () => {
        await surface.goto(store + walnut)
        await submitAdd(surface, 2)
        const shown = await cart(surface)
        return [shown, has(shown, 'Walnut x2', money('1040.00'))]
      })
      await step(surface, 'Raise to three', 'quantity 3, Update', 'Walnut x3 = ₱1,560.00', async () => {
        await setQuantity(surface, 'Walnut', 3)
        const shown = await cart(surface)
        return [shown, has(shown, 'Walnut x3', money('1560.00'))]
      })
      await step(surface, 'More than the stock', 'send 99 past the browser checks', 'a message, quantity stays 3', async () => {
        await setQuantity(surface, 'Walnut', 99, true)
        const shown = await cart(surface)
        return [shown, has(shown, 'Walnut x3', 'no longer available')]
      })
      await step(surface, 'Add a Natural too', 'Natural, quantity 1, Add', 'two lines, subtotal ₱2,010.00', async () => {
        await surface.goto(store + '/store/desk-tray')
        await submitAdd(surface, 1)
        const shown = await cart(surface)
        return [shown, has(shown, 'Natural x1', 'Walnut x3', /subtotal \D*2,?010\.00/)]
      })
      await step(surface, 'Remove the Natural', 'Remove on the Natural line', 'only Walnut x3, subtotal ₱1,560.00', async () => {
        await Promise.all([surface.waitForNavigation(), lineOf(surface, 'Natural').getByRole('button', { name:/Remove/ }).click()])
        const shown = await cart(surface)
        return [shown, has(shown, /subtotal \D*1,?560\.00/) && !shown.includes('Natural x')]
      })
      await step(surface, 'Cart survives a reload', 'reload /store/cart', 'the same line and subtotal', async () => {
        await surface.reload()
        const shown = await cart(surface)
        return [shown, has(shown, 'Walnut x3', money('1560.00'))]
      })
      await step(surface, 'On to the account', 'read the Continue to your account address, signed out, then open the account page', 'the hand-off is a sign-in returning to the cart review (followed in c1-account-usd); the account page offers sign in and create account, no order', async () => {
        // SETTINGS: the hand-off is a sign-in that returns to the review. Checked by its address, so nobody is signed in here.
        const handoff = await surface.getByRole('link', { name:'Continue to your account' }).getAttribute('href')
        await surface.goto(store + '/store/account')
        const names = await surface.locator('main a').allInnerTexts()
        return [`hand-off ${handoff}; links: ${names.join(', ')}`, handoff === '/store/account/auth/login?returnTo=%2Fstore%2Fcart%2Freview' && names.includes('Sign in') && names.includes('Create an account')]
      })
      await step(surface, 'Cancelled sign-in', 'Sign in, then cancel at the provider', 'says sign-in did not complete and offers to retry', async () => {
        context.identity = null
        await surface.getByRole('link', { name:'Sign in', exact:true }).click()
        await surface.waitForURL(url => url.pathname === '/store/account')
        const text = await main(surface)
        const said = /Sign-in [^.]*\./.exec(text.slice(text.indexOf('Sign in or sign up') + 18))?.[0]
        return [said ?? text.slice(0, 200), /could not be completed|cancel/i.test(text) && await surface.locator('main a[href^="/store/account/auth/login"]').count() > 0]
      })
      await step(surface, 'Retry and sign in', 'sign in as the first shopper, then review the cart', 'the account names the shopper; the review shows Walnut x3 and ₱1,560.00', async () => {
        context.identity = 'first'
        await surface.locator('main a[href^="/store/account/auth/login"]').first().click()
        await surface.waitForURL(url => url.pathname === '/store/account')
        await surface.getByRole('heading', { level:1, name:'Your account' }).waitFor()
        const account = await main(surface)
        await surface.goto(store + '/store/cart/review')
        const review = await main(surface)
        return [`${account.slice(0, 120)} | review: ${review.slice(0, 200)}`,
          has(account, 'dxa-first@') && has(review, 'Walnut', 'Quantity 3', money('1560.00'), 'No payment is taken.')]
      })
      await step(surface, 'Sign out', 'Sign out', 'signed-out account page, no name and no cart lines', async () => {
        await signOut(surface)
        const text = await main(surface)
        return [text.slice(0, 160), !text.includes('dxa-first@') && !text.includes('Qty 3')]
      })
      await step(surface, 'Back after sign-out', 'browser Back, then reload', 'nothing of the first shopper', async () => {
        await surface.goBack()
        await surface.reload()
        const text = await main(surface)
        return [text.slice(0, 160), !text.includes('dxa-first@')]
      })
      await step(surface, 'Cart after sign-out, same browser', 'open /store/cart', 'the next person does not see the signed-out shopper’s cart', async () => {
        await surface.goto(store + '/store/cart')
        const shown = await cart(surface)
        return [shown, !shown.includes('Walnut x3')]
      })
      await step(surface, 'Second shopper, same browser', 'sign in as another shopper', 'no lines from the first shopper’s cart', async () => {
        await signIn(context, surface, 'second')
        const text = await main(surface)
        return [text.slice(0, 240), text.includes('dxa-second@') && !text.includes('Walnut · Qty 3')]
      })
      await context.close()

      const other = await open()
      await step(other.surface, 'Second shopper, another device', 'new browser, open the cart', 'an empty cart', async () => {
        await other.surface.goto(store + '/store/cart')
        const shown = await cart(other.surface)
        return [shown, shown === 'Your cart is empty']
      })
      await step(other.surface, 'Create an account', 'Create an account on the account page', 'the provider is asked for sign-up; returns signed in', async () => {
        await signIn(other.context, other.surface, 'newcomer', 'Create an account')
        const text = await main(other.surface), hint = other.context.asked?.searchParams.get('screen_hint')
        return [`asked for: ${hint}; ${text.slice(0, 160)}`, hint === 'signup' && text.includes('dxa-newcomer@')]
      })
      await other.context.close()

      const keys = await open({ width:1280 })
      const tabTo = async (surface, target) => {
        for (let i = 0; i < 60; i++) { if (await target.evaluate(node => node === document.activeElement)) return true; await surface.keyboard.press('Tab') }
        return false
      }
      const ring = surface => surface.evaluate(() => { const style = getComputedStyle(document.activeElement); return style.outlineStyle !== 'none' && style.outlineWidth !== '0px' })
      await step(keys.surface, 'Keyboard only', 'Tab to Walnut, Enter; Tab to quantity, type 2; Tab to Add, Enter', 'visible focus each time; Walnut x2 in the cart', async () => {
        await keys.surface.goto(store + '/store/desk-tray')
        const seen = []
        seen.push(await tabTo(keys.surface, finish(keys.surface, 'Walnut')) && await ring(keys.surface))
        await keys.surface.keyboard.press('Enter')
        await keys.surface.getByRole('button', { name:'Add Walnut to cart' }).waitFor()
        await keys.surface.locator('main h1').click()
        seen.push(await tabTo(keys.surface, keys.surface.getByLabel('Quantity')) && await ring(keys.surface))
        await keys.surface.keyboard.press('ControlOrMeta+A')
        await keys.surface.keyboard.type('2')
        seen.push(await tabTo(keys.surface, addButton(keys.surface)) && await ring(keys.surface))
        await keys.surface.keyboard.press('Enter')
        const viewCart = keys.surface.locator('[data-cart-toast] a')
        await viewCart.waitFor()
        seen.push(await tabTo(keys.surface, viewCart) && await ring(keys.surface))
        await keys.surface.keyboard.press('Enter')
        await keys.surface.waitForURL(url => url.pathname === '/store/cart')
        const shown = await cart(keys.surface)
        return [`reached with focus ring: ${seen.join(', ')}; ${shown}`, seen.every(Boolean) && shown.includes('Walnut x2')]
      })
      await keys.context.close()

      const plain = await open({ javaScriptEnabled:false })
      await step(plain.surface, 'Without JavaScript: search and add', 'search form, product link, Walnut link, quantity 2, Add', 'Walnut x2 = ₱1,040.00', async () => {
        await plain.surface.goto(store + '/store?q=tray')
        await plain.surface.getByRole('link', { name:'Desk tray' }).first().click()
        await finish(plain.surface, 'Walnut').click()
        await plain.surface.waitForURL(url => url.searchParams.has('variant'))
        await submitAdd(plain.surface, 2)
        const shown = await cart(plain.surface)
        return [shown, has(shown, 'Walnut x2', money('1040.00'))]
      })
      await step(plain.surface, 'Without JavaScript: update and sign in', 'Update to 1, sign in from the account page, then review the cart', 'the account names the shopper; the review shows Walnut x1 and ₱520.00', async () => {
        await setQuantity(plain.surface, 'Walnut', 1)
        await signIn(plain.context, plain.surface, 'plain')
        const account = await main(plain.surface)
        await plain.surface.goto(store + '/store/cart/review')
        const review = await main(plain.surface)
        return [`${account.slice(0, 120)} | review: ${review.slice(0, 200)}`, has(account, 'dxa-plain@') && has(review, 'Walnut', 'Quantity 1', money('520.00'))]
      })
      await plain.context.close()

      for (const [title, options, zoom] of [['Dark, 320px', { width:320, appearance:'dark' }, false], ['200% text, 320px', { width:320 }, true],
        ['Reduced motion', { reducedMotion:'reduce' }, false]]) {
        const view = await open(options)
        await view.surface.goto(store + '/store/desk-tray')
        await submitAdd(view.surface, 1)
        for (const [name, target] of [['cart', '/store/cart'], ['product', '/store/desk-tray'], ['catalog', '/store']]) {
          await step(view.surface, `${title}: ${name}`, `open ${target}`, 'no text past the screen edge, no sideways scroll', async () => {
            await view.surface.goto(store + target)
            if (zoom) await view.surface.evaluate(() => { document.documentElement.style.fontSize = '200%' })
            const lost = await cutOff(view.surface)
            return [`${await heading(view.surface)}; ${lost.length ? `cut off at the edge: ${lost.slice(0, 5).map(text => `"${text}"`).join(', ')}` : 'no text cut off'}`, !lost.length]
          })
        }
        await view.context.close()
      }
    },

    // Proof-only cart ownership: not part of a default install.
    async ownership() {
      const { context, surface } = await open()
      await step(surface, 'Guest cart', 'add one Walnut while signed out', 'Walnut x1', async () => {
        await surface.goto(store + '/store/desk-tray')
        await finish(surface, 'Walnut').click()
        await surface.getByRole('button', { name:'Add Walnut to cart' }).waitFor()
        await submitAdd(surface, 1)
        const shown = await cart(surface)
        return [shown, shown.includes('Walnut x1')]
      })
      await step(surface, 'Remove a line with the proof on', 'add one Natural, look for Remove on it', 'no Remove on the line; the page says items cannot be removed here; the Natural line stays as it was (F3, #186)', async () => {
        await surface.goto(store + '/store/desk-tray')
        await submitAdd(surface, 1)
        const offered = await lineOf(surface, 'Natural').getByRole('button', { name:/Remove/ }).count()
        const notice = await surface.getByText('Items can’t be removed here. You can change quantities.').count()
        const shown = await cart(surface)
        return [`Remove offered ${offered}; notice ${notice}; ${shown}`, offered === 0 && notice >= 1 && shown.includes('Natural x1')]
      })
      await step(surface, 'Sign in carries the cart', 'sign in as the owner', 'saved to the account, Walnut · Qty 1, ₱520.00', async () => {
        await signIn(context, surface, 'owner', 'Sign in', '/store/account/saved-cart')
        const text = await main(surface)
        return [text.slice(0, 240), has(text, 'saved to your account', 'Walnut · Qty 1', money('520.00'))]
      })
      await step(surface, 'Owned cart on the cart page', 'open /store/cart', 'the owned cart is not editable here', async () => {
        await surface.goto(store + '/store/cart')
        const text = await main(surface)
        return [text.slice(0, 160), text.includes('Saved to your account')]
      })
      await step(surface, 'Sign out, then Back', 'Sign out, Back, reload', 'nothing of the owner', async () => {
        await signOut(surface)
        await surface.goBack()
        await surface.reload()
        const text = await main(surface)
        return [text.slice(0, 160), !text.includes('dxa-owner@') && !text.includes('Qty 1')]
      })
      await step(surface, 'Cart page after sign-out', 'open /store/cart', 'no owned cart for the next person', async () => {
        await surface.goto(store + '/store/cart')
        const text = await main(surface)
        return [text.slice(0, 160), !text.includes('Walnut')]
      })
      await step(surface, 'Another shopper, same browser', 'sign in as someone else', 'none of the owner’s cart', async () => {
        await signIn(context, surface, 'intruder')
        const text = await main(surface)
        await surface.goto(savedCart)
        const saved = await main(surface)
        return [`${text.slice(0, 160)} | saved cart: ${saved.slice(0, 160)}`,
          ![text, saved].some(shown => shown.includes('Walnut · Qty') || shown.includes('dxa-owner@'))]
      })
      await context.close()
      const later = await open()
      await step(later.surface, 'Owner returns on another device', 'sign in as the owner in a new browser', 'the saved Walnut, since sign-in said it was saved to the account', async () => {
        // A saved cart found at sign-in, with no guest cart to move, is shown on the saved-cart page (SETTINGS, Xyrel 30 Dec).
        await signIn(later.context, later.surface, 'owner', 'Sign in', '/store/account/saved-cart')
        const text = await main(later.surface)
        return [text.slice(text.indexOf('Items in this cart'), text.indexOf('Items in this cart') + 120), text.includes('Walnut · Qty 1')]
      })
      await later.context.close()
    },
    // QA-03 · F4 rules, in two phases. The setup keeps a guest cart in its browser. The runner then makes that cart a foreign-owned
    // pointer (foreignFixtureSql) and checks the foreign cart's lines around the rules. The rules phase reads the kept browser.
    // Setup is not a walkthrough step; each rule below is one step.
    async 'saved-cart-setup'() {
      const { context, surface } = await open()
      await surface.goto(store + '/store/desk-tray')
      await finish(surface, 'Walnut').click()
      await surface.getByRole('button', { name:'Add Walnut to cart' }).waitFor()
      await submitAdd(surface, 1)
      await context.storageState({ path:'/work/saved-guest.json' })
      await context.close()
      const later = await open()
      await step(later.surface, 'F4 · Retrieved on a second browser: the owner sees the saved-cart notice and no editable line', 'sign in as the owner in a new browser, open /store/cart', 'heading "Saved to your account"; no quantity input', async () => {
        await signIn(later.context, later.surface, 'owner', 'Sign in', '/store/account/saved-cart')
        await later.surface.goto(store + '/store/cart')
        const heading = (await later.surface.locator('main h1').first().innerText()).replace(/\s+/g, ' ')
        const inputs = await later.surface.locator('main input[name=quantity]').count()
        return [`h1 "${heading}"; quantity inputs ${inputs}`, heading === 'Saved to your account' && inputs === 0]
      })
      await later.context.close()
    },

    async 'saved-cart'() {
      const { context, surface } = await open({ storageState:'/work/saved-guest.json' })
      await step(surface, 'F4 · Foreign pointer: signing in does not show the foreign cart', 'sign in as the drift shopper in the kept browser', 'no owner address and no Walnut line on the account', async () => {
        await signIn(context, surface, 'drift')
        const text = await main(surface)
        await surface.goto(savedCart)
        const saved = await main(surface)
        return [`${text.slice(0, 160)} | saved cart: ${saved.slice(0, 160)}`,
          ![text, saved].some(shown => shown.includes('dxa-owner@') || shown.includes('Walnut · Qty'))]
      })
      await step(surface, 'F4 · Foreign pointer fenced: the cart page shows unavailable, with no lines and no owner details', 'open /store/cart', 'heading "Cart temporarily unavailable"; no line; no owner address', async () => {
        await surface.goto(store + '/store/cart')
        const heading = (await surface.locator('main h1').first().innerText()).replace(/\s+/g, ' ')
        const lines = await surface.locator('main li').count()
        const text = await main(surface)
        return [`h1 "${heading}"; lines ${lines}`, heading === 'Cart temporarily unavailable' && lines === 0 && !text.includes('dxa-owner@')]
      })
      await step(surface, 'F4 · Add is blocked while the lookup is unavailable: the Add is refused and adds no line', 'Add Walnut from the product page while fenced', 'redirect to /store/cart?error=account and no line', async () => {
        await surface.goto(store + '/store/desk-tray')
        await finish(surface, 'Walnut').click()
        await surface.getByRole('button', { name:'Add Walnut to cart' }).waitFor()
        await submitAdd(surface, 1)
        const search = new URL(surface.url()).search
        const lines = await surface.locator('main li').count()
        return [`${path(surface)}; lines ${lines}`, search.includes('error=account') && lines === 0]
      })
      await step(surface, 'F4 · Try again is read-only: Try again returns to the saved cart and the foreign cart is not transferred', 'click Try again on the saved-cart page', 'back on /store/account/saved-cart; no owner address; no Walnut line', async () => {
        await surface.goto(savedCart)
        await surface.getByRole('button', { name:'Try again', exact:true }).click()
        await surface.waitForURL(url => url.pathname === '/store/account/saved-cart')
        const text = await main(surface)
        return [`path ${path(surface)}`, path(surface) === '/store/account/saved-cart' && !text.includes('dxa-owner@') && !text.includes('Walnut · Qty')]
      })
      await step(surface, 'F4 · Add is allowed after Try again answered none: the Add lands and shows Walnut x1', 'check the saved-cart page has no saved cart, then Add Walnut from the product page', 'premise: data-saved-cart="none" and "Your account has no saved cart."; then Walnut x1 and subtotal ₱520.00, no error', async () => {
        await surface.goto(savedCart)
        const none = await surface.locator('[data-saved-cart="none"]').count()
        const sentence = await surface.getByText('Your account has no saved cart.').count()
        if (none !== 1 || sentence !== 1) return [`premise false: saved-cart none ${none}; sentence ${sentence}`, false]
        await surface.goto(store + '/store/desk-tray')
        await finish(surface, 'Walnut').click()
        await surface.getByRole('button', { name:'Add Walnut to cart' }).waitFor()
        await submitAdd(surface, 1)
        const shown = await cart(surface)
        return [shown, !new URL(surface.url()).search.includes('error') && shown.includes('Walnut x1') && money('520.00').test(shown)]
      })
      await context.close()
    },
  }
  await phases[phase]()
  return { steps, problems }
}
