async page => {
  const origin = 'http://127.0.0.1:18000'
  const browser = page.context().browser()
  const failures = []
  const result = []

  const check = (condition, message) => { if (!condition) failures.push(message) }
  for (const javascriptEnabled of [false, true]) {
    const context = await browser.newContext({ javaScriptEnabled: javascriptEnabled, viewport: { width: 390, height: 844 } })
    try {
      const tab = await context.newPage()
      const missing = await tab.goto(origin + '/store/mq301-missing-product')
      const heading = tab.getByRole('heading', { name: 'Product not found', exact: true })
      const recovery = tab.getByRole('link', { name: 'Browse the catalog', exact: true })
      const headingVisible = await heading.waitFor({ state: 'visible', timeout: 2500 }).then(() => true, () => false)
      const linkVisible = await recovery.isVisible()
      check(missing.status() === 404, 'Unknown product must return HTTP 404')
      check(headingVisible && linkVisible, `Missing recovery content with JavaScript ${javascriptEnabled ? 'on' : 'off'}`)
      if (linkVisible) {
        await recovery.click()
        await tab.waitForURL(origin + '/store')
        await tab.getByRole('heading', { name: 'Desk accessories' }).waitFor({ timeout: 5000 })
      }

      const product = await tab.goto(origin + '/store/desk-tray')
      check(product.status() === 200, 'Known product must return HTTP 200')
      check(await tab.title() === 'Desk tray | Merqloom Store', 'Known product title must be preserved')
      check(await tab.getByRole('heading', { name: 'Desk tray', exact: true }).isVisible(), 'Known product heading must be visible')

      const fresh = await tab.goto(origin + '/store/checkout')
      const freshPath = new URL(tab.url()).pathname + new URL(tab.url()).search
      check(freshPath === '/store/cart', 'Fresh checkout must lead to the clean cart URL')
      check(await tab.getByRole('heading', { name: 'Your cart is empty' }).isVisible(), 'Fresh checkout must display the empty cart')
      check(await tab.getByText('This cart is no longer available.', { exact: false }).count() === 0, 'Fresh cart must not display the expired-cart message')
      check(fresh.headers()['cache-control']?.includes('private') && fresh.headers()['cache-control']?.includes('no-store'), 'Cart response must stay private and no-store')

      await context.addCookies([{ name: 'merqloom_session', value: 'a'.repeat(64), url: origin }])
      await tab.goto(origin + '/store/checkout')
      const expiredPath = new URL(tab.url()).pathname + new URL(tab.url()).search
      check(expiredPath === '/store/cart?error=expired', 'Expired prior checkout must keep the expiry route')
      check(await tab.getByRole('heading', { name: 'Cart unavailable' }).isVisible(), 'Expired cart must show a clear recovery message')
      check(await tab.getByRole('button', { name: 'Start a new cart' }).isVisible(), 'Expired cart must offer reset')
      result.push({ javascriptEnabled, status: missing.status(), headingVisible, linkVisible, freshPath, expiredPath })
    } finally { await context.close() }
  }
  if (failures.length) throw new Error(JSON.stringify({ result, failures }))
  return result
}
