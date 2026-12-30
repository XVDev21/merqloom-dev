// QA-02 cart privacy. scripts/qa-02-runner.mjs runs this in QA-01's harness, which sets globalThis.QA to { phase }.
// F1 steps: nothing of a signed-out shopper stays behind. Keep steps: behaviour that must not change. F2-F4: reported only.
// Disposable stack only: account mode on 127.0.0.1:8000, synthetic sign-in.
async page => {
  const { phase } = globalThis.QA
  const store = 'http://127.0.0.1:8000'
  const browser = page.context().browser()
  const steps = [], problems = []
  const sizes = { 320:700, 390:844, 1280:800 }
  const path = surface => new URL(surface.url()).pathname

  /* @wire */
  const open = async ({ width = 390, ...options } = {}) => {
    const context = await browser.newContext({ viewport:{ width, height:sizes[width] }, ...options })
    await wire(context, store)
    const tab = async () => {
      const surface = await context.newPage()
      surface.setDefaultTimeout(15000)
      surface.on('pageerror', error => problems.push(`page error on ${path(surface)}: ${error.message.slice(0, 120)}`))
      surface.on('response', response => { if (response.status() >= 500) problems.push(`${response.status()} from ${new URL(response.url()).pathname}`) })
      return surface
    }
    return { context, tab, surface:await tab() }
  }

  let number = 0
  const step = async (surface, title, input, expected, action) => {
    const shot = `${phase}-${String(++number).padStart(2, '0')}`
    let actual, pass = false
    try { [actual, pass] = await action() } catch (error) { actual = 'could not complete: ' + error.message.split('\n')[0].slice(0, 200) }
    await surface.screenshot({ path:`/work/out/${shot}.png`, fullPage:true, animations:'disabled' })
    steps.push({ shot, mode:phase, title, input, expected, actual:String(actual), pass:Boolean(pass) })
  }

  const go = (surface, target) => surface.goto(store + target)
  const text = async surface => (await surface.locator('main').innerText()).replace(/\s+/g, ' ')
  const finish = (surface, name) => surface.getByRole('group', { name:'Choose a finish' }).getByRole('link', { name, exact:true })
  const add = async (surface, name, quantity) => {
    await go(surface, '/store/desk-tray')
    await finish(surface, name).click()
    await surface.getByRole('button', { name:`Add ${name} to cart` }).waitFor()
    await surface.getByLabel('Quantity').fill(String(quantity))
    await surface.getByRole('button', { name:`Add ${name} to cart` }).click()
    if (!['/store/cart', '/store/checkout'].includes(new URL(surface.url()).pathname)) await surface.locator('[data-cart-toast] a').click()
    await surface.waitForURL(url => url.pathname === '/store/cart')
  }
  // What the cart page shows: finish, quantity and line total with its currency, then the subtotal.
  const cartLines = async surface => {
    const lines = await surface.locator('main li').evaluateAll(items => items.map(item => {
      const input = item.querySelector('input[name=quantity]')
      return input && `${item.querySelector('p').textContent} x${input.value} ${item.querySelector('strong').textContent.replace(/\s+/g, ' ')}`
    }).filter(Boolean))
    if (!lines.length) return []
    const subtotal = await surface.locator('dl div').filter({ hasText:'Item subtotal' }).locator('dd').innerText()
    return [...lines.sort(), `subtotal ${subtotal.replace(/\s+/g, ' ')}`]
  }
  const accountLines = async surface => {
    const lines = await surface.locator('main li').evaluateAll(items => items.map(item => {
      const detail = item.querySelector('small')?.textContent
      return detail && `${detail.replace(' · Qty ', ' x')} ${item.querySelector('b').textContent.replace(/\s+/g, ' ')}`
    }).filter(Boolean))
    if (!lines.length) return []
    const subtotal = await surface.locator('dl div').filter({ hasText:'Item subtotal' }).locator('dd').innerText()
    return [...lines.sort(), `subtotal ${subtotal.replace(/\s+/g, ' ')}`]
  }
  // SETTINGS: the read-only review page (/store/cart/review), in the cart page's line format so the two compare directly.
  const reviewLines = async surface => {
    const lines = await surface.locator('main li').evaluateAll(items => items.map(item => {
      const [finish, quantity] = [...item.querySelectorAll('p')].map(node => node.textContent)
      return /^Quantity \d+$/.test(quantity ?? '') && `${finish} x${quantity.slice(9)} ${item.querySelector('strong').textContent.replace(/\s+/g, ' ')}`
    }).filter(Boolean))
    if (!lines.length) return []
    const subtotal = await surface.locator('dl div').filter({ hasText:'Item subtotal' }).locator('dd').innerText()
    return [...lines.sort(), `subtotal ${subtotal.replace(/\s+/g, ' ')}`]
  }
  // Everything this document holds about a shopper who signed out, hidden menus included.
  const left = async (surface, who) => {
    const found = [...await cartLines(surface), ...await accountLines(surface), ...await reviewLines(surface)]
    if ((await surface.evaluate(() => document.body.textContent)).includes(`dxa-${who}@`)) found.push('their address')
    return found
  }
  const clean = async (surface, who) => {
    const found = await left(surface, who)
    return [found.length ? `still shows: ${found.join('; ')}` : `nothing of the signed-out shopper on ${path(surface)}`, !found.length]
  }

  // SETTINGS: without the proof (the account phase) every sign-in lands on the account page, which shows only the shopper's
  // identity; the signed-in cart is read on /store/cart/review. With the proof a moved cart lands on the saved-cart page.
  const signIn = async (context, surface, identity, landing = '/store/account') => {
    context.identity = identity
    await go(surface, '/store/account')
    await surface.locator('main a[href^="/store/account/auth/login"]').first().click()
    await surface.waitForURL(url => url.pathname === landing)
    await surface.getByRole('link', { name:'Sign out', exact:true }).first().waitFor()
  }
  const signOut = async surface => {
    await go(surface, '/store/account')
    await surface.getByRole('link', { name:'Sign out', exact:true }).first().click()
    await surface.waitForURL(url => url.pathname === '/store/account')
    await surface.locator('main h1').first().waitFor()
  }
  const signInCookie = name => /^merqloom_store_account((__|\.)\d+)?$/.test(name)
  const same = (a, b) => a.length > 0 && JSON.stringify(a) === JSON.stringify(b)

  const phases = {
    async account() {
      const device = await open()
      const { context, surface } = device
      let bag = []
      await step(surface, 'Keep · Guest cart', 'add Walnut x2 and Natural x1, then reload', 'both lines and a subtotal, still there', async () => {
        await add(surface, 'Walnut', 2)
        await add(surface, 'Natural', 1)
        await surface.reload()
        bag = await cartLines(surface)
        return [bag.join('; '), bag.length === 3]
      })
      await step(surface, 'Keep · Sign-in shows the same cart', 'sign in as the first shopper, then review the cart', 'same finishes, quantities, currency and subtotal', async () => {
        await signIn(context, surface, 'first')
        await go(surface, '/store/cart/review')
        const shown = await reviewLines(surface)
        return [shown.join('; '), same(shown, bag)]
      })
      // Tabs opened while signed in, left alone until after sign-out.
      const oldCart = await device.tab(), oldProduct = await device.tab(), oldAccount = await device.tab()
      await go(oldCart, '/store/cart')
      await go(oldProduct, '/store/desk-tray')
      await go(oldAccount, '/store/account')
      await go(surface, '/store/cart')
      const stale = (await context.cookies()).filter(cookie => cookie.name === 'merqloom_session').map(cookie => `${cookie.name}=${cookie.value}`).join('')

      await step(surface, 'F1 · Sign out', 'Sign out on the account page', 'signed out, no lines and no address', async () => {
        await signOut(surface)
        return clean(surface, 'first')
      })
      await step(surface, 'F1 · Back before reload', 'browser Back, no reload', 'nothing of the first shopper', async () => {
        await surface.goBack()
        await surface.locator('main h1').first().waitFor()
        return clean(surface, 'first')
      })
      await step(surface, 'F1 · Back, then reload', 'reload', 'nothing of the first shopper', async () => {
        await surface.reload()
        return clean(surface, 'first')
      })
      for (const target of ['/store/cart', '/store/cart/review', '/store/account', '/store/account/saved-cart']) {
        await step(surface, `F1 · Direct ${target}`, `open ${target}`, 'nothing of the first shopper', async () => {
          await go(surface, target)
          return clean(surface, 'first')
        })
      }
      await step(surface, 'F1 · Saved cookie used again', 'GET the cart, review, account and saved cart with the cookie copied before sign-out', 'neither answer holds the cart or address', async () => {
        const seen = []
        for (const target of ['/store/cart', '/store/cart/review', '/store/account', '/store/account/saved-cart']) {
          const body = await (await context.request.get(store + target, { headers:{ cookie:stale }, maxRedirects:0 })).text()
          seen.push(`${target} holds ${/name="quantity"|Qty |Quantity (<!-- -->)?\d|dxa-first@/.test(body) ? 'the cart or address' : 'neither'}`)
        }
        return [`${stale ? 'cookie replayed' : 'no cookie to replay'}; ${seen.join('; ')}`, Boolean(stale) && seen.every(line => line.endsWith('neither'))]
      })
      for (const [name, tab] of [['cart', oldCart], ['account', oldAccount]]) {
        await step(tab, `F1 · Old ${name} tab, reloaded`, `reload the ${name} tab opened before sign-out`, 'nothing of the first shopper', async () => {
          await tab.reload()
          return clean(tab, 'first')
        })
      }
      await step(oldCart, 'F1 · Late write from an old tab', 'open a fresh copy of the old cart page, then press its Update', 'the old lines do not come back', async () => {
        // A second old tab: its form was drawn before sign-out.
        const late = await device.tab()
        await signIn(context, late, 'late')
        await add(late, 'Walnut', 3)
        const writer = await device.tab()
        await go(writer, '/store/cart')
        await signOut(late)
        await writer.locator('input[name=quantity]').first().fill('5')
        await Promise.all([writer.waitForNavigation(), writer.getByRole('button', { name:'Update' }).first().click()])
        await go(oldCart, '/store/cart')
        const answer = await clean(oldCart, 'late')
        await late.close()
        await writer.close()
        return answer
      })
      await step(oldProduct, 'F1 · Add from an old product tab', 'press Add on the product tab opened before sign-out', 'only the newly added item, none of the old cart', async () => {
        await oldProduct.getByRole('button', { name:/^Add .* to cart$/ }).click()
        if (!['/store/cart', '/store/checkout'].includes(new URL(oldProduct.url()).pathname)) await oldProduct.locator('[data-cart-toast] a').click()
        await oldProduct.waitForURL(url => url.pathname === '/store/cart')
        const shown = await cartLines(oldProduct)
        return [shown.join('; ') || 'empty cart', shown.length <= 2 && !shown.some(line => / x2 | x3 | x5 /.test(line))]
      })
      await context.clearCookies()

      const shared = await open()
      await step(shared.surface, 'F1 · Second shopper, same browser', 'first shopper adds, signs in and out; second signs in', 'the second sees an empty cart and no other address', async () => {
        await add(shared.surface, 'Walnut', 2)
        await signIn(shared.context, shared.surface, 'first')
        await signOut(shared.surface)
        await signIn(shared.context, shared.surface, 'second')
        const found = await left(shared.surface, 'first')
        return [found.length ? `second shopper sees: ${found.join('; ')}` : 'second shopper has no lines from the first', !found.length]
      })
      await step(shared.surface, 'Keep · Fresh Add after sign-out', 'sign out, add one Walnut', 'exactly Walnut x1 and its price as subtotal', async () => {
        await signOut(shared.surface)
        await add(shared.surface, 'Walnut', 1)
        const shown = await cartLines(shared.surface)
        return [shown.join('; '), shown.length === 2 && shown[0].startsWith('Walnut x1') && shown[1].includes('520.00')]
      })
      await step(shared.surface, 'F1 · Sign out from the header menu', 'sign in, then Account menu, Sign out', 'nothing of that shopper', async () => {
        await signIn(shared.context, shared.surface, 'menu')
        await go(shared.surface, '/store/desk-tray')
        await shared.surface.locator('header summary', { hasText:/^Account$/ }).click()
        await shared.surface.locator('header').getByRole('link', { name:'Sign out', exact:true }).click()
        await shared.surface.waitForURL(url => url.pathname === '/store/account')
        await go(shared.surface, '/store/cart')
        return clean(shared.surface, 'menu')
      })
      await shared.context.close()

      const other = await open()
      await step(other.surface, 'Keep · Separate browser', 'open the cart in a new browser', 'empty, nothing of anyone', async () => {
        await go(other.surface, '/store/cart')
        const found = await left(other.surface, 'first')
        return [found.join('; ') || 'empty', !found.length]
      })
      await other.context.close()

      const guest = await open()
      await step(guest.surface, 'Keep · Cancelled sign-in keeps the guest cart', 'add, try to sign in, cancel', 'the same guest cart', async () => {
        await add(guest.surface, 'Walnut', 2)
        const before = await cartLines(guest.surface)
        guest.context.identity = null
        await go(guest.surface, '/store/account')
        await guest.surface.locator('main a[href^="/store/account/auth/login"]').first().click()
        await guest.surface.waitForURL(url => url.pathname === '/store/account')
        await go(guest.surface, '/store/cart')
        const after = await cartLines(guest.surface)
        return [after.join('; ') || 'empty', same(before, after)]
      })
      await step(guest.surface, 'Keep · Guest browsing', 'move through catalog and product, come back', 'the guest cart is unchanged', async () => {
        const before = await cartLines(guest.surface)
        await go(guest.surface, '/store')
        await go(guest.surface, '/store/desk-tray')
        await go(guest.surface, '/store/cart')
        const after = await cartLines(guest.surface)
        return [after.join('; '), same(before, after)]
      })
      await step(guest.surface, 'Keep · Guest follows the sign-out link', 'as a guest, open the sign-out address', 'the guest cart is kept', async () => {
        const before = await cartLines(guest.surface)
        await go(guest.surface, '/store/account/auth/logout')
        await go(guest.surface, '/store/cart')
        const after = await cartLines(guest.surface)
        return [after.join('; ') || 'empty', same(before, after)]
      })
      await guest.context.close()

      // Control, a separate documented limit: a browser that already discarded the sign-in cookie cannot be told from a guest.
      const lapsed = await open()
      await step(lapsed.surface, 'Keep · Sign out after the sign-in cookie is gone (documented limit)', 'sign in, remove the sign-in cookie, press the Sign out already on screen', 'the cart stays, as for a guest; no address', async () => {
        await add(lapsed.surface, 'Walnut', 2)
        await signIn(lapsed.context, lapsed.surface, 'lapsed')
        const dropped = (await lapsed.context.cookies()).filter(cookie => signInCookie(cookie.name))
        for (const cookie of dropped) await lapsed.context.clearCookies({ name:cookie.name })
        await lapsed.surface.getByRole('link', { name:'Sign out', exact:true }).first().click()
        await lapsed.surface.waitForURL(url => url.pathname === '/store/account')
        await go(lapsed.surface, '/store/cart')
        const kept = await cartLines(lapsed.surface)
        const address = (await lapsed.surface.evaluate(() => document.body.textContent)).includes('dxa-lapsed@')
        return [`sign-in cookies dropped: ${dropped.length}; cart afterwards: ${kept.join('; ') || 'empty'}; address shown: ${address}`, dropped.length > 0 && kept.length === 2 && !address]
      })
      await lapsed.context.close()

      // Addendum A: a sign-in cookie that is still sent but cannot be read must not keep the cart on an explicit sign-out.
      for (const shape of ['whole', 'chunked']) {
        const garbled = await open()
        await step(garbled.surface, `F1 · Sign out with an unreadable ${shape} sign-in cookie`, 'sign in, damage the sign-in cookie, press the Sign out already on screen', 'the real empty cart, no address, no cart cookie', async () => {
          await add(garbled.surface, 'Walnut', 2)
          await signIn(garbled.context, garbled.surface, 'garbled')
          const parts = (await garbled.context.cookies()).filter(cookie => signInCookie(cookie.name))
          for (const cookie of parts) await garbled.context.clearCookies({ name:cookie.name })
          await garbled.context.addCookies(parts.map((cookie, index) => ({ ...cookie, value:'unreadable',
            name:shape === 'whole' ? cookie.name : `merqloom_store_account__${index}` })))
          const sent = (await garbled.context.cookies()).filter(cookie => signInCookie(cookie.name) && cookie.value === 'unreadable').map(cookie => cookie.name)
          await garbled.surface.getByRole('link', { name:'Sign out', exact:true }).first().click()
          await garbled.surface.waitForURL(url => url.pathname === '/store/account')
          await go(garbled.surface, '/store/cart')
          const title = await garbled.surface.locator('main h1').innerText()
          const alerts = await garbled.surface.locator('main [role=alert]').count()
          const found = await left(garbled.surface, 'garbled')
          const carts = (await garbled.context.cookies()).filter(cookie => cookie.name === 'merqloom_session').length
          return [`damaged and sent: ${sent.join(', ') || 'none'}; cart page says "${title}"; left: ${found.join('; ') || 'nothing'}; error messages: ${alerts}; cart cookies: ${carts}`,
            sent.length > 0 && title.replace(/\s+/g, ' ') === 'Your cart is empty' && !found.length && !alerts && !carts]
        })
        await step(garbled.surface, `F1 · Next shopper after an unreadable ${shape} cookie`, 'another shopper signs in on the same browser', 'no lines and no address of the first', async () => {
          await signIn(garbled.context, garbled.surface, 'after')
          const found = await left(garbled.surface, 'garbled')
          return [found.join('; ') || 'nothing of the first shopper', !found.length]
        })
        await garbled.context.close()
      }

      const plain = await open({ javaScriptEnabled:false })
      await step(plain.surface, 'F1 · Without JavaScript', 'add, sign in, sign out, Back, open the cart', 'nothing of that shopper on either page', async () => {
        await add(plain.surface, 'Walnut', 2)
        await signIn(plain.context, plain.surface, 'plain')
        await signOut(plain.surface)
        await plain.surface.goBack()
        const back = await left(plain.surface, 'plain')
        await go(plain.surface, '/store/cart')
        const cart = await left(plain.surface, 'plain')
        return [back.length || cart.length ? `after Back: ${back.join('; ') || 'nothing'}; cart page: ${cart.join('; ') || 'nothing'}` : 'nothing after Back or on the cart page', !back.length && !cart.length]
      })
      await step(plain.surface, 'Keep · Without JavaScript, fresh Add', 'add one Walnut', 'exactly Walnut x1', async () => {
        await add(plain.surface, 'Walnut', 1)
        const shown = await cartLines(plain.surface)
        return [shown.join('; '), shown.length === 2 && shown[0].startsWith('Walnut x1')]
      })
      await plain.context.close()

      const zoom = await open({ width:320 })
      await step(zoom.surface, 'F2 · Catalog at 320px, 200% text', 'open /store with doubled text size', 'no text cut off at the edge', async () => {
        await go(zoom.surface, '/store')
        await zoom.surface.evaluate(() => { document.documentElement.style.fontSize = '200%' })
        const cut = await zoom.surface.evaluate(() => [...document.querySelectorAll('main h1, main h2, main p')].filter(node => {
          const range = document.createRange()
          range.selectNodeContents(node)
          return [...range.getClientRects()].some(rect => rect.width > 1 && rect.right > document.documentElement.clientWidth + 1)
        }).map(node => node.textContent.slice(0, 30)))
        return [cut.length ? `cut off: ${cut.join(', ')}` : 'nothing cut off', !cut.length]
      })
      await zoom.context.close()
    },

    // Proof-only ownership: privacy must hold here too; F3 and F4 are reported apart.
    async ownership() {
      const device = await open()
      const { context, surface } = device
      await step(surface, 'F3 · Remove a line with the proof on', 'add two lines, Remove one', 'removed, or told it cannot be', async () => {
        await add(surface, 'Walnut', 1)
        await add(surface, 'Natural', 1)
        await Promise.all([surface.waitForNavigation(), surface.locator('main li').filter({ hasText:'Natural' }).getByRole('button', { name:/Remove/ }).click()])
        const shown = await cartLines(surface)
        return [`${shown.join('; ')}; ${(await surface.locator('main [role=alert]').allInnerTexts()).join(' ')}`, !shown.some(line => line.startsWith('Natural'))]
      })
      await step(surface, 'Keep · Proof mode adopts the cart', 'sign in as the owner', 'saved to the account with its lines', async () => {
        await signIn(context, surface, 'owner', '/store/account/saved-cart')
        const shown = await accountLines(surface)
        return [shown.join('; ') || (await text(surface)).slice(0, 160), shown.length > 1 && (await text(surface)).includes('saved to your account')]
      })
      await step(surface, 'F1 · Proof mode sign-out and Back', 'Sign out, Back, then open the cart', 'nothing of the owner', async () => {
        await signOut(surface)
        await surface.goBack()
        const back = await left(surface, 'owner')
        await go(surface, '/store/cart')
        const cart = await left(surface, 'owner')
        return [back.concat(cart).join('; ') || 'nothing of the owner', !back.length && !cart.length]
      })
      await step(surface, 'F1 · Proof mode, another shopper', 'sign in as someone else', 'none of the owner’s cart', async () => {
        await signIn(context, surface, 'intruder')
        const [account] = await clean(surface, 'owner')
        await go(surface, '/store/account/saved-cart')
        const [saved] = await clean(surface, 'owner')
        return [`${account}; ${saved}`, [account, saved].every(message => !message.includes('their address') && !message.includes('Walnut'))]
      })
      await context.close()
      const later = await open()
      await step(later.surface, 'F4 · Owner returns on another device', 'sign in as the owner in a new browser', 'the saved cart', async () => {
        // A saved cart found at sign-in, with no guest cart to move, is shown on the saved-cart page (SETTINGS, Xyrel 30 Dec).
        await signIn(later.context, later.surface, 'owner', '/store/account/saved-cart')
        const shown = await accountLines(later.surface)
        return [shown.join('; ') || 'Your cart is empty', shown.length > 0]
      })
      await later.context.close()
    },
  }
  await phases[phase]()
  return { steps, problems }
}
