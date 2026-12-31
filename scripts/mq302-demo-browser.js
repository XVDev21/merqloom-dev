async page => {
  const { stage, actors, order } = __DEMO_INPUT__
  const store = 'http://127.0.0.1:18000'
  const api = 'http://127.0.0.1:19001'
  const browser = page.context().browser()
  const phone = { width: 390, height: 850 }
  const check = (condition, message) => { if (!condition) throw new Error(message) }
  const heading = (tab, name) => tab.getByRole('heading', { name, exact: true })
  const link = (tab, name) => tab.getByRole('link', { name, exact: true })
  const button = (tab, name) => tab.getByRole('button', { name, exact: true })
  const content = async tab => (await tab.getByRole('main').innerText()).replace(/\s+/g, ' ')
  const capture = (tab, name, mask = []) => tab.screenshot({
    path: `/run/mq302/${name}.jpg`, type: 'jpeg', quality: 85, mask, maskColor: '#e8f1ed',
  })

  async function merchant(action) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 940 } })
    try {
      const tab = await context.newPage()
      const login = await tab.request.post(api + '/auth/user/emailpass', { data: actors.admin })
      check(login.ok(), 'Native Admin sign-in failed')
      const { token } = await login.json()
      const session = await tab.request.post(api + '/auth/session', { headers: { authorization: `Bearer ${token}` } })
      check(session.ok(), 'Native Admin session failed')
      await tab.goto(api + '/app/suppliers')
      return await action(tab)
    } finally { await context.close() }
  }

  async function checkout(tab, email, amount, product, name) {
    await link(tab, 'Continue to checkout').click()
    if (email) await tab.getByLabel('Email', { exact: true }).fill(email)
    for (const [label, value] of [
      ['First name', 'Demo'], ['Last name', 'Shopper'], ['Street address', '1 Test Street'],
      ['City or municipality', 'Makati'], ['Philippine postal code', '1200'],
    ]) await tab.getByLabel(label, { exact: true }).fill(value)
    await button(tab, 'Review order').click()
    await heading(tab, 'Review your order').waitFor()
    const review = await content(tab)
    const expectedPrice = amount === 460 ? 450 : 320
    for (const text of [product, 'Natural × 1', `PHP ${expectedPrice}.00`, 'PHP 10.00', 'PHP 0.00',
      `PHP ${amount}.00`, 'Orders placed here are tests']) {
      check(review.includes(text), 'Store review differs from the expected item, totals or disclosure')
    }
    await button(tab, 'Place test order').click()
    await heading(tab, 'Test order confirmed').waitFor()
    const receipt = await content(tab)
    const display = /Order #(\d+) is confirmed/.exec(receipt)?.[1]
    check(display && receipt.includes(`PHP ${amount}.00`) && receipt.includes(product), 'Receipt differs from review')
    const retry = await tab.request.post(store + '/store/checkout/action', {
      form: { action: 'complete' }, headers: { origin: store }, maxRedirects: 0,
    })
    check(retry.status() === 303 && new URL(retry.headers().location, store).pathname === '/store/confirmation', 'Same-cart retry lost the receipt')
    await tab.reload()
    check((await content(tab)).includes(`Order #${display} is confirmed`), 'Same-cart retry changed the receipt')
    await capture(tab, name, [tab.getByRole('heading', { name: /Receipt #/ }), tab.getByText(/Order #\d+ is confirmed/)])
    return display
  }

  if (stage === 'orders') {
    const context = await browser.newContext({ javaScriptEnabled: false, viewport: phone })
    try {
      const guest = await context.newPage()
      await guest.goto(store + '/store/confirmation')
      await heading(guest, 'No confirmed order in this session').waitFor()
      await guest.goto(store + '/store/desk-tray')
      await button(guest, 'Add Natural to cart').click()
      await checkout(guest, 'mq302-guest@example.test', 460, 'Desk tray', 'direct-receipt-390')
      check(!await link(guest, 'View order status').count(), 'The guest receipt exposed an account action')
    } finally { await context.close() }

    await merchant(async tab => {
      await tab.getByText('No stock imports yet.', { exact: true }).waitFor()
      await tab.getByText('Import stock', { exact: true }).click()
      const csv = `external_sku,variant_sku,quantity,observed_at\nPOUCH-NATURAL,MQ-SUPPLIER-POUCH,2,${new Date().toISOString()}\n`
      await tab.getByLabel('Stock CSV', { exact: true }).setInputFiles({
        name: 'approved-stock.csv', mimeType: 'text/csv', buffer: Buffer.from(csv),
      })
      await button(tab, 'Import CSV').click()
      await tab.getByText('Import complete. 1 of 1 rows applied.', { exact: true }).waitFor()
      await tab.getByText('Stock observation is current', { exact: true }).waitFor()
      await capture(tab, 'supplier-import-1440')
    })

    await page.setViewportSize(phone)
    await page.goto(store + '/store')
    await link(page, 'Organizer pouch').click()
    await link(page, 'Natural').press('Enter')
    await page.waitForURL('**/store/organizer-pouch?variant=*')
    const selection = page.url()
    await link(page, 'Sign in to order').click()
    await page.getByLabel('Email', { exact: true }).fill(actors.buyer.email)
    await page.getByLabel('Password', { exact: true }).fill(actors.buyer.password)
    await button(page, 'Sign in').click()
    await page.waitForURL(selection)
    check(await link(page, 'Natural').getAttribute('aria-current') === 'true', 'Sign-in changed the selected finish')
    await page.getByText('2 in stock', { exact: true }).waitFor()
    await button(page, 'Add Natural to cart').click()
    if (!['/store/cart', '/store/checkout'].includes(new URL(page.url()).pathname)) await page.locator('[data-cart-toast] a').click()
    const display = await checkout(page, undefined, 330, 'Organizer pouch', 'supplier-receipt-390')
    await link(page, 'View order status').click()
    await heading(page, 'Preparing with supplier').waitFor()
    check((await content(page)).includes(`Order #${display} · PHP 330.00`), 'Buyer status does not match receipt')
    return { directGuestWithoutJS: true, totalsPHP: [460, 330], sameCartRetries: 2, buyerStatus: 'received' }
  }

  const expected = stage === 'shipped' ? 'On its way' : 'Preparing with supplier'
  await page.goto(store + '/store/account/orders/' + order.id)
  await heading(page, expected).waitFor()
  const text = await content(page)
  check(text.includes(`Order #${order.display_id} · PHP 330.00`), 'Buyer status does not match the native order')
  if (stage === 'shipped') return { buyerStatus: 'shipped', sameNativeOrder: true }
  check(!/\b(shipped|tracking)\b/i.test(text), 'Mock acknowledgment implied shipment')
  await capture(page, 'supplier-preparing-390', [page.getByText(/Order #\d+ · PHP/)])
  await merchant(async tab => {
    const reference = 'Order #' + order.display_id
    const row = tab.getByRole('listitem').filter({ hasText: reference })
    await row.getByText('Mock supplier accepted · 1 attempt', { exact: true }).waitFor()
    await row.getByRole('button', { name: /Inspect request/ }).click()
    check((await link(tab, 'Open order').getAttribute('href')) === '/app/orders/' + order.id, 'Merchant link points to a different native order')
    await capture(tab, 'supplier-merchant-1440', [row.getByText(reference, { exact: true })])
  })
  return { buyerStatus: 'preparing', merchantStatus: 'mock accepted', sameNativeOrder: true, shipped: false }
}
