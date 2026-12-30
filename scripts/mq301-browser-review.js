async (page) => {
  const origin = 'http://127.0.0.1:18000'
  const browser = page.context().browser()
  const results = []
  const check = (condition, message) => {
    if (!condition) throw new Error(message)
  }
  const contains = (text, pattern) =>
    check(pattern.test(text), 'Missing ' + pattern)
  async function tabTo(tab, locator) {
    for (let i = 0; i < 30; i++) {
      if (await locator.evaluate((node) => node === document.activeElement))
        return
      await tab.keyboard.press('Tab')
    }
    throw new Error('Keyboard could not reach ' + locator)
  }
  for (const width of [320, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: 844 },
      isMobile: true,
      hasTouch: true,
      reducedMotion: 'reduce',
    })
    try {
      const tab = await context.newPage()
      await tab.goto(origin)
      const skip = tab.getByRole('link', { name: 'Skip to content' })
      await tab.keyboard.press('Tab')
      check(
        await skip.evaluate(
          (node) =>
            node === document.activeElement && node.matches(':focus-visible'),
        ),
        'Studio skip focus',
      )
      await tab.keyboard.press('Enter')
      check(
        await tab
          .locator('#studio-content')
          .evaluate((node) => node === document.activeElement),
        'Studio skip target',
      )
      await tab.goto(origin)
      await tabTo(tab, tab.locator('summary').filter({ hasText: 'Menu' }))
      await tab.keyboard.press('Enter')
      await tabTo(
        tab,
        tab
          .getByRole('navigation', { name: 'Mobile' })
          .getByRole('link', { name: 'Example order' }),
      )
      await tab.keyboard.press('Escape')
      check(
        await tab
          .locator('summary')
          .filter({ hasText: 'Menu' })
          .evaluate(
            (node) =>
              node === document.activeElement && !node.parentElement.open,
          ),
        'Menu Escape did not restore focus',
      )
      check(
        await tab.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        'Studio horizontal overflow',
      )
      await tab.goto(origin + '/store')
      await tab.keyboard.press('Tab')
      check(
        await tab
          .getByRole('link', { name: 'Skip to content' })
          .evaluate((node) => node === document.activeElement),
        'Store skip focus',
      )
      await tab.keyboard.press('Enter')
      check(
        await tab
          .locator('#store-content')
          .evaluate((node) => node === document.activeElement),
        'Store skip target',
      )
      await tabTo(
        tab,
        tab.locator('summary').filter({ hasText: 'Filter products' }),
      )
      await tab.keyboard.press('Enter')
      const search = tab.getByRole('searchbox', { name: 'Search products' })
      await tabTo(tab, search)
      await tab.keyboard.type('desk tray')
      await tab.keyboard.press('Enter')
      await tab.waitForURL(/q=desk\+tray|q=desk%20tray/)
      await tab.getByText('Applied filters:', { exact: true }).waitFor()
      await tab.getByRole('link', { name: /desk tray/i }).waitFor()
      check(
        await tab.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        'Catalog horizontal overflow',
      )
      await tab.getByRole('link', { name: /desk tray/i }).press('Enter')
      await tab.waitForURL(/\/store\/desk-tray/)
      const walnut = tab.getByRole('link', { name: 'Walnut', exact: true })
      await tabTo(tab, walnut)
      await tab.keyboard.press('Enter')
      await tab.waitForURL(/variant=/)
      await tab
        .locator('a[aria-current="true"]')
        .filter({ hasText: 'Walnut' })
        .waitFor()
      contains(await tab.locator('main').innerText(), /PHP\s*520/)
      await tab
        .getByRole('button', { name: 'Add Walnut to cart' })
        .press('Enter')
        if (!['/store/cart', '/store/checkout'].includes(new URL(tab.url()).pathname)) await tab.locator('[data-cart-toast] a').press('Enter')
      await tab.waitForURL(/\/store\/cart/)
      await tab.getByRole('link', { name: /checkout/i }).press('Enter')
      await tab.waitForURL(/\/store\/checkout/)
      await tab.getByRole('button', { name: 'Review order' }).waitFor()
      check(
        await tab.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        'Checkout horizontal overflow',
      )
      results.push({
        width,
        studioSkip: true,
        storeSkip: true,
        escapeRestoration: true,
        filterKeyboard: true,
        finishKeyboard: true,
        cartAndCheckout: true,
        horizontalOverflow: false,
        reducedMotion: true,
      })
    } finally {
      await context.close()
    }
  }
  const noJs = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 390, height: 844 },
    isMobile: true,
  })
  try {
    const tab = await noJs.newPage()
    const catalog = await tab.goto(origin + '/store')
    contains(await tab.locator('main').innerText(), /desk tray/i)
    check(catalog.status() === 200, 'no-JS catalog')
    await tab.goto(origin + '/store/desk-tray')
    await tab.getByRole('link', { name: 'Walnut', exact: true }).click()
    contains(await tab.locator('main').innerText(), /PHP\s*520/)
    const missing = await tab.goto(origin + '/store/mq301-not-a-product')
    const missingVisible = (await tab.locator('body').innerText()).trim()
    const fresh = await tab.goto(origin + '/store/checkout')
    results.push({
      noJS: true,
      catalog: catalog.status(),
      walnut: true,
      missingStatus: missing.status(),
      missingVisibleChars: missingVisible.length,
      freshCheckoutStatus: fresh.status(),
      freshCheckoutPath:
        new URL(tab.url()).pathname + new URL(tab.url()).search,
      freshCartEmpty: /your cart is empty/i.test(
        await tab.locator('body').innerText(),
      ),
      freshCartExpiry: /no longer available|expired/i.test(
        await tab.locator('body').innerText(),
      ),
    })
  } finally {
    await noJs.close()
  }
  return results
}
