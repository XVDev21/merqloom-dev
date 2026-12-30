// C1-EDIT-1 account page journeys. The browser runner sets globalThis.QA = { phase, run } and runs this with playwright-cli run-code,
// which takes one function: the runner must wrap, async page => { globalThis.QA = ...; return await (<this file>)(page) }.
// Disposable stack only: account mode on 127.0.0.1:8000, synthetic sign-in, both proof flags on, no real provider.
// Each step records its input, what was expected and what was on screen. A step that does not match is a finding, not a stop.
//
// Phases, and what the runner does before each one. A phase that says "keeps" leaves its browser context open for the next.
//   before           base storefront and backend (before this change), edit switch off; self-contained
//   edit             nothing (self-contained). Seeded desk tray stock: at least 5 of each finish and under 999
//   fixture-setup    nothing; creates the saved cart the fixtures attach to (keeps)
//   pending          fail the cart refresh after the next committed edit of that cart, ONCE: Update totals must then work
//   unknown          hold that cart's next writer after it has used its lease, past the 20 s request (keeps). Holding only
//                    the line row is not enough: the lease is still unused, so Check again or the job cancels it at once. An
//                    AFTER UPDATE fixture trigger on cart_line_item that waits on an advisory lock holds at the right point
//   other-device     the writer is still held
//   unknown-resolved release the writer
//   read-failed      make the store read of that cart fail for the whole phase (the signed lookup keeps working)
//   visual           any of the above states, for captures of the state it finds
// The runner fills the wire marker in the body. One browser session runs every candidate phase.
//
// Results. The runner saves each phase's returned { steps, problems } as result-<phase>.json in a folder per commit, and copies
// /work/out out of the browser: <phase>-NN.png for steps, <view>-<width>-<look>.png for captures. Order: before (base), then edit,
// fixture-setup, pending, unknown, other-device, unknown-resolved, read-failed. A phase that throws leaves no result file.
// The run passes only if every phase left a result, every step passed, problems is empty and no capture is missing.
async page => {
  const { phase } = globalThis.QA
  const store = 'http://127.0.0.1:8000'
  // SETTINGS: sign-in and its cancelled view stay on the account page; the saved cart and its edits are at /store/account/saved-cart.
  // The `before` phase runs on the base storefront, which predates that route.
  const account = store + '/store/account', saved = store + '/store/account/saved-cart'
  const browser = page.context().browser()
  const steps = [], problems = []
  const sizes = { 320:700, 390:844, 768:900, 1280:800, 1440:900 }
  const MONEY = /(PHP|USD)\s*[\d,]+\.\d{2}/

  /* @wire */
  const open = async ({ width = 390, ...options } = {}) => {
    const context = await browser.newContext({ viewport:{ width, height:sizes[width] }, ...options })
    await wire(context, store)
    const surface = await context.newPage()
    watch(surface, options)
    return { context, surface }
  }
  const watch = (surface, options = {}) => {
    surface.setDefaultTimeout(30000)
    const at = () => new URL(surface.url()).pathname
    surface.on('pageerror', error => problems.push(`page error on ${at()}: ${error.message.slice(0, 120)}`))
    surface.on('console', message => { if (message.type() === 'error') problems.push(`console on ${at()}: ${message.text().slice(0, 120)}`) })
    surface.on('response', response => { if (response.status() >= 500) problems.push(`${response.status()} from ${new URL(response.url()).pathname}`) })
    surface.on('requestfailed', request => {
      const reason = request.failure()?.errorText ?? ''
      if (!reason.includes('ERR_ABORTED') && !(options.javaScriptEnabled === false && reason === 'csp')) problems.push(`request failed ${new URL(request.url()).pathname}: ${reason}`)
    })
  }

  let number = 0
  const step = async (surface, title, input, expected, action) => {
    const shot = `${phase}-${String(++number).padStart(2, '0')}`
    let actual, pass = false
    try { [actual, pass] = await action() } catch (error) { actual = 'could not complete: ' + error.message.split('\n')[0].slice(0, 200) }
    const wide = await surface.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth).catch(() => 0)
    if (wide > 0) { actual += ` (page scrolls sideways by ${wide}px)`; pass = false }
    await surface.screenshot({ path:`/work/out/${shot}.png`, fullPage:true, animations:'disabled' })
    steps.push({ shot, mode:phase, title, input, expected, actual:typeof actual === 'string' ? actual : JSON.stringify(actual), pass:Boolean(pass) })
  }

  // What the panel shows, as a shopper and a screen reader meet it.
  const view = surface => surface.evaluate(() => {
    const panel = document.querySelector('[data-saved-cart]'), main = document.querySelector('main')
    const result = document.querySelector('#saved-cart')
    return {
      state:panel?.dataset.savedCart ?? null, totals:panel?.dataset.totals ?? null,
      result:result?.textContent.trim() ?? null, focused:document.activeElement === result && result !== null,
      quantities:[...main.querySelectorAll('input[name=quantity]')].map(input => input.value),
      lines:[...main.querySelectorAll('[data-saved-cart] li')].map(item => item.querySelector('small')?.textContent ?? ''),
      subtotal:main.querySelector('[data-saved-cart] dl dd')?.textContent ?? null,
      buttons:[...main.querySelectorAll('[data-saved-cart] button')].map(button => button.textContent.trim()),
      text:main.innerText.replace(/\s+/g, ' '),
    }
  })
  const unconfirmed = seen => !MONEY.test(seen.text) && !/Prices were checked/.test(seen.text)

  // `landing` is where the sign-in must arrive: the saved-cart page after a guest cart moves, the account page on the base
  // storefront, or null for a sign-in that finds the saved cart elsewhere (either page). The saved cart is then opened.
  const signIn = async (context, surface, identity, landing = null) => {
    context.identity = identity
    await surface.goto(account)
    await surface.getByRole('link', { name:'Sign in', exact:true }).click()
    await surface.waitForURL(url => landing ? url.pathname === landing : ['/store/account', '/store/account/saved-cart'].includes(url.pathname))
    if (landing !== '/store/account' && new URL(surface.url()).pathname !== '/store/account/saved-cart') await surface.goto(saved)
  }
  const CART = [['Natural', 1], ['Walnut', 2]]
  // A guest fills the cart, then signs in: the cart becomes the account's saved cart.
  const savedCart = async (context, surface, identity, base = false) => {
    context.identity = identity
    for (const [finish, quantity] of CART) {
      await surface.goto(store + '/store/desk-tray')
      await surface.getByRole('group', { name:'Choose a finish' }).getByRole('link', { name:finish, exact:true }).click()
      // The finish link re-renders the page in place. Filling or adding before that adds the previous finish again.
      const add = surface.getByRole('button', { name:`Add ${finish} to cart`, exact:true, disabled:false })
      await add.waitFor()
      await surface.getByLabel('Quantity').fill(String(quantity))
      await add.click()
      if (!['/store/cart', '/store/checkout'].includes(new URL(surface.url()).pathname)) await surface.locator('[data-cart-toast] a').click()
      await surface.waitForURL(url => url.pathname === '/store/cart')
      await surface.locator('main li').filter({ hasText:finish }).waitFor()
    }
    const held = await surface.evaluate(() => [...document.querySelectorAll('main li')].flatMap(item => {
      const quantity = item.querySelector('input[name=quantity]')
      return quantity ? [`${item.querySelector('h2 + p')?.textContent} x${quantity.value}`] : []
    }))
    const wanted = CART.map(([finish, quantity]) => `${finish} x${quantity}`)
    if (held.sort().join() !== wanted.join()) throw new Error(`the guest cart should hold ${wanted.join(' and ')}, found: ${held.join(' and ') || 'nothing'}`)
    await signIn(context, surface, identity, base ? '/store/account' : '/store/account/saved-cart')
  }
  const line = (surface, finish) => surface.locator('[data-saved-cart] li').filter({ hasText:finish })
  const update = async (surface, finish, value, unchecked) => {
    const input = line(surface, finish).getByRole('spinbutton')
    // A hand-made request: the browser's own limits are switched off so the server's answer can be seen. The box stays a number
    // box: changing its type would also change its role, and this locator would no longer find it.
    if (unchecked) await input.evaluate(node => { node.form.noValidate = true })
    await input.fill(String(value))
    const answered = surface.waitForResponse(response => response.request().method() === 'POST')
    await line(surface, finish).getByRole('button', { name:/^Update / }).click()
    await answered
    await surface.waitForFunction(() => !document.querySelector('[data-saved-cart] button:disabled'))
  }

  // Captures of the state on screen at every width in Light, Dark and System (with either OS setting), and at 200% text in Light.
  const capture = async (surface, name) => {
    for (const [width, height] of Object.entries(sizes)) {
      await surface.setViewportSize({ width:Number(width), height })
      const show = async (scheme, appearance) => {
        await surface.emulateMedia({ colorScheme:scheme, reducedMotion:'reduce' })
        await surface.evaluate(value => { document.documentElement.dataset.appearance = value }, appearance)
      }
      for (const [look, scheme, appearance] of [['light', 'light', 'light'], ['dark', 'light', 'dark'],
        ['system-light', 'light', 'system'], ['system-dark', 'dark', 'system']]) {
        await show(scheme, appearance)
        await surface.screenshot({ path:`/work/out/${name}-${width}-${look}.png`, fullPage:true, animations:'disabled' })
      }
      await show('light', 'light')
      const zoom = await surface.addStyleTag({ content:'html { font-size:200% }' })
      const wide = await surface.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      if (wide > 0) problems.push(`${name} scrolls sideways by ${wide}px at ${width}px with 200% text`)
      await surface.screenshot({ path:`/work/out/${name}-${width}-200.png`, fullPage:true, animations:'disabled' })
      await zoom.evaluate(node => node.remove())
    }
    await surface.setViewportSize({ width:390, height:844 })
  }

  // A context a previous phase left open, found by the identity it signed in with.
  const kept = async identity => {
    const context = browser.contexts().find(candidate => candidate.identity === identity)
    if (!context) throw new Error(`no kept context for ${identity}: run fixture-setup first`)
    return { context, surface:context.pages()[0] }
  }

  const phases = {
    async before() {
      const { context, surface } = await open()
      await savedCart(context, surface, 'c1edit-before', true)
      await step(surface, 'The page before this change', 'the same two-line guest cart on the base storefront', 'both lines with amounts and no quantity boxes', async () => {
        const seen = await view(surface)
        // The base account page has no saved-cart panel to read: its lines are the list's own.
        const lines = await surface.evaluate(() => [...document.querySelectorAll('main li small')].map(line => line.textContent))
        const both = lines.sort().join() === CART.map(([finish, quantity]) => `${finish} · Qty ${quantity}`).join()
        return [{ ...seen, lines }, both && !seen.quantities.length && MONEY.test(seen.text)]
      })
      await capture(surface, 'before')
      await context.close()
    },

    async edit() {
      // A context with no identity is refused by the stand-in issuer, which is a cancelled sign-in.
      const guest = await open()
      guest.context.identity = null
      await guest.surface.goto(account)
      await guest.surface.getByRole('link', { name:'Sign in', exact:true }).click()
      await guest.surface.waitForURL(url => url.pathname === '/store/account')
      await step(guest.surface, 'A cancelled sign-in is said once across two tabs', 'cancel sign-in, then open the account in a second tab', 'cancelled view in the first only', async () => {
        const first = await guest.surface.getByRole('heading', { name:'Sign-in was cancelled' }).count()
        const tab = await guest.context.newPage()
        watch(tab)
        await tab.goto(account)
        const again = await tab.getByRole('heading', { name:'Sign-in was cancelled' }).count()
        await tab.close()
        return [{ first, again }, first === 1 && again === 0]
      })
      await guest.context.close()

      const identity = 'c1edit-owner'
      const { context, surface } = await open()
      await savedCart(context, surface, identity)
      await step(surface, 'Saved cart is editable', 'sign in with a two-line guest cart', 'verified totals, two update forms', async () => {
        const seen = await view(surface)
        return [seen, seen.state === 'saved' && seen.totals === 'verified' && seen.quantities.length === 2 && MONEY.test(seen.subtotal)]
      })
      await capture(surface, 'verified')
      await step(surface, 'Update waits, saves and says so', 'Walnut 2 → 3, response delayed', 'busy button, read quantity 3, focus on the result', async () => {
        await surface.route('**/store/account/saved-cart', async route => {
          if (route.request().method() === 'POST') await new Promise(done => setTimeout(done, 1200))
          await route.fallback()
        })
        await line(surface, 'Walnut').getByRole('spinbutton').fill('3')
        await line(surface, 'Walnut').getByRole('button', { name:/^Update / }).click()
        const busy = await surface.locator('[data-saved-cart] button:disabled').first().innerText()
        await surface.getByText('Cart updated.').waitFor()
        await surface.unroute('**/store/account/saved-cart')
        const seen = await view(surface)
        return [{ busy, ...seen }, busy.includes('Updating…') && seen.focused && seen.quantities.includes('3') && MONEY.test(seen.subtotal)]
      })
      for (const [title, value, unchecked, expected] of [
        ['Same quantity changes nothing', 3, false, 'Your cart already has that quantity.'],
        ['A quantity below one is refused', 0, true, 'Enter a whole quantity of at least one.'],
        ['More than stock is refused', 999, false, 'That item or quantity is no longer available.'],
      ]) {
        await step(surface, title, `Walnut → ${value}`, expected, async () => {
          // A freshly loaded page, so that nothing an earlier step typed or left behind is submitted.
          await surface.goto(saved)
          await update(surface, 'Walnut', value, unchecked)
          const seen = await view(surface)
          return [seen, Boolean(seen.result?.startsWith(expected)) && seen.quantities.includes('3')]
        })
      }
      await step(surface, 'An older tab cannot overwrite a newer quantity', 'change in a second tab, then submit the first', 'stale message, newest quantity shown', async () => {
        // The first tab loads here and is then left alone: it is stale only because of the second tab's change.
        await surface.goto(saved)
        const tab = await context.newPage()
        watch(tab)
        await tab.goto(saved)
        await update(tab, 'Walnut', 4)
        await tab.close()
        await update(surface, 'Walnut', 5)
        const seen = await view(surface)
        return [seen, Boolean(seen.result?.startsWith('Nothing was changed')) && seen.quantities.includes('4')]
      })
      await step(surface, 'Keyboard alone updates a line', 'Tab to Natural quantity, type 2, Enter', 'saved, focus on the result', async () => {
        await surface.goto(saved)
        const input = line(surface, 'Natural').getByRole('spinbutton')
        for (let i = 0; i < 40 && !await input.evaluate(node => node === document.activeElement); i++) await surface.keyboard.press('Tab')
        const ring = await input.evaluate(node => getComputedStyle(node).outlineStyle !== 'none')
        await surface.keyboard.press('ControlOrMeta+a')
        await surface.keyboard.type('2')
        await surface.keyboard.press('Enter')
        await surface.getByText('Cart updated.').waitFor()
        const seen = await view(surface)
        return [{ ring, ...seen }, ring && seen.focused && seen.quantities.includes('2')]
      })
      await step(surface, 'Back does not resend or show a stale quantity', 'leave the page, Back', 'current quantities, no second change', async () => {
        await surface.goto(store + '/store')
        await surface.goBack()
        await surface.locator('[data-saved-cart]').waitFor()
        const seen = await view(surface)
        return [seen, seen.quantities.includes('4') && seen.quantities.includes('2')]
      })
      const second = await open()
      await signIn(second.context, second.surface, identity)
      await step(second.surface, 'A second device reads and edits the same cart', 'sign in elsewhere, Walnut → 2', 'same cart, saved', async () => {
        await update(second.surface, 'Walnut', 2)
        const seen = await view(second.surface)
        return [seen, seen.result === 'Cart updated.' && seen.quantities.includes('2')]
      })
      const plain = await open({ javaScriptEnabled:false })
      await signIn(plain.context, plain.surface, identity)
      await step(plain.surface, 'Without script the update posts and returns', 'Natural → 1, Enter', 'saved message, read quantity', async () => {
        await line(plain.surface, 'Natural').getByRole('spinbutton').fill('1')
        await Promise.all([plain.surface.waitForNavigation(), line(plain.surface, 'Natural').getByRole('button', { name:/^Update / }).click()])
        const seen = await view(plain.surface)
        return [seen, seen.result === 'Cart updated.' && seen.quantities.includes('1')]
      })
      await step(surface, 'Two tabs saving at once write only once', 'Natural → 2 in one tab and → 3 in another, together', 'one saved, the other told busy or stale, the saved quantity shown', async () => {
        await surface.goto(saved)
        const tab = await context.newPage()
        watch(tab)
        await tab.goto(saved)
        await Promise.all([update(surface, 'Natural', 2), update(tab, 'Natural', 3)])
        const results = [(await view(surface)).result, (await view(tab)).result]
        const saved = results.filter(result => result === 'Cart updated.')
        const refused = results.filter(result => result?.startsWith('A cart change is already in progress') || result?.startsWith('Nothing was changed'))
        await tab.goto(saved)
        const quantity = await line(tab, 'Natural').getByRole('spinbutton').inputValue()
        await tab.close()
        return [{ results, quantity }, saved.length === 1 && refused.length === 1 && quantity === (results[0] === 'Cart updated.' ? '2' : '3')]
      })
      await step(surface, 'After sign-out an open tab can change nothing', 'sign out in a second tab, then Update in the first', 'no cart, nothing about a change', async () => {
        await surface.goto(saved)
        const tab = await context.newPage()
        watch(tab)
        await tab.goto(saved)
        await tab.getByRole('link', { name:'Sign out' }).click()
        // 'networkidle' is already true of a loaded page: wait for the signed-out page itself, before the tab is closed and
        // again for the old tab's answer.
        const signedOut = surface => surface.getByRole('link', { name:'Sign in', exact:true }).waitFor()
        await signedOut(tab)
        await tab.close()
        await update(surface, 'Walnut', 5)
        await signedOut(surface)
        const seen = await view(surface)
        return [seen, seen.state === null && unconfirmed(seen) && !/quantity change was saved|Cart updated/.test(seen.text)]
      })
      await second.context.close()
      await plain.context.close()
      await context.close()
    },

    async 'fixture-setup'() {
      const { context, surface } = await open()
      await savedCart(context, surface, 'c1edit-fixture')
      await step(surface, 'Saved cart ready for a fixture', 'sign in with a two-line guest cart', 'verified totals', async () => {
        const seen = await view(surface)
        return [seen, seen.totals === 'verified']
      })
    },

    async pending() {
      const { surface } = await kept('c1edit-fixture')
      await step(surface, 'Saved, totals not confirmed', 'Walnut → 3 with the refresh faulted', 'quantity 3, no amount, Update totals and Check again', async () => {
        await update(surface, 'Walnut', 3)
        const seen = await view(surface)
        return [seen, seen.totals === 'pending' && unconfirmed(seen) && seen.subtotal === 'Not confirmed' && seen.quantities.includes('3') &&
          seen.buttons.includes('Update totals') && seen.focused]
      })
      await capture(surface, 'pending')
      await step(surface, 'A reload keeps the amounts hidden', 'Check again', 'still pending', async () => {
        // A plain link: a new document. Wait for that load, not for a state the old page is already in.
        await Promise.all([surface.waitForNavigation(), surface.getByRole('link', { name:'Check again' }).click()])
        const seen = await view(surface)
        return [seen, seen.totals === 'pending' && unconfirmed(seen)]
      })
      await step(surface, 'Update totals confirms without changing quantities', 'Update totals', 'verified, same quantities', async () => {
        const before = (await view(surface)).quantities
        await surface.getByRole('button', { name:'Update totals' }).click()
        await surface.getByText('Totals updated.').waitFor()
        const seen = await view(surface)
        return [seen, seen.totals === 'verified' && MONEY.test(seen.subtotal) && seen.quantities.join() === before.join()]
      })
    },

    async unknown() {
      const { surface } = await kept('c1edit-fixture')
      await step(surface, 'An unconfirmed change allows no other change', 'Walnut → 4 while the writer is held', 'no amount, no quantity box, Check again only', async () => {
        await update(surface, 'Walnut', 4)
        const seen = await view(surface)
        return [seen, seen.totals === 'unknown' && unconfirmed(seen) && !seen.quantities.length && seen.buttons.join() === 'Check again' &&
          Boolean(seen.result?.startsWith('We couldn’t confirm'))]
      })
      await capture(surface, 'unknown')
      await step(surface, 'A reload keeps the unconfirmed outcome', 'reload', 'same view', async () => {
        await surface.goto(saved)
        const seen = await view(surface)
        return [seen, seen.totals === 'unknown' && !seen.quantities.length && seen.buttons.join() === 'Check again']
      })
      await step(surface, 'Check again does not resolve early', 'Check again while still held', 'still unconfirmed, nothing resent', async () => {
        await surface.getByRole('button', { name:'Check again' }).click()
        await surface.waitForFunction(() => !document.querySelector('[data-saved-cart] button:disabled'))
        const seen = await view(surface)
        return [seen, seen.totals === 'unknown' && unconfirmed(seen)]
      })
    },

    async 'other-device'() {
      const { context, surface } = await open()
      await signIn(context, surface, 'c1edit-fixture')
      await step(surface, 'Another device sees only that the cart is updating', 'sign in while the writer is held', 'no lines, no forms, a read-only Check again', async () => {
        const seen = await view(surface)
        const forms = await surface.locator('[data-saved-cart] form').count()
        return [{ forms, ...seen }, seen.state === 'updating' && !forms && !seen.lines.length && unconfirmed(seen) && !/couldn’t confirm|was saved/.test(seen.text)]
      })
      await capture(surface, 'updating')
      await context.close()
    },

    async 'unknown-resolved'() {
      const { surface } = await kept('c1edit-fixture')
      await step(surface, 'Check again settles the outcome', 'release, then Check again', 'a definite answer and the read quantities', async () => {
        await surface.getByRole('button', { name:'Check again' }).click()
        await surface.getByText(/Your quantity change was saved|Your cart has not changed/).first().waitFor()
        const seen = await view(surface)
        return [seen, seen.state === 'saved' && seen.totals !== 'unknown' && seen.quantities.length === 2 && seen.focused]
      })
    },

    async 'read-failed'() {
      const { surface } = await kept('c1edit-fixture')
      await step(surface, 'A failed read shows no cart and no change control', 'reload with the read faulted', 'retry and sign-out only', async () => {
        await surface.goto(saved)
        const seen = await view(surface)
        return [seen, seen.state === 'unavailable' && !seen.quantities.length && !seen.buttons.length && unconfirmed(seen) &&
          await surface.getByRole('link', { name:'Try again' }).count() === 1]
      })
      await capture(surface, 'read-failed')
    },

    async visual() {
      const { surface } = await kept('c1edit-fixture')
      await surface.goto(saved)
      await capture(surface, 'visual')
    },
  }

  if (!phases[phase]) throw new Error('unknown phase ' + phase)
  await phases[phase]()
  return { steps, problems }
}
