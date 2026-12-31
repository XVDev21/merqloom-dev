async page => {
  const check = (condition, message) => { if (!condition) throw new Error(message) }
  await page.context().clearCookies()
  await page.setViewportSize({width:1280,height:900})
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto('http://127.0.0.1:18000/store/desk-tray')
  await page.getByRole('link', {name:'Natural'}).click()
  await page.getByRole('button', {name:'Add Natural to cart'}).click()
  if (!['/store/cart', '/store/checkout'].includes(new URL(page.url()).pathname)) await page.locator('[data-cart-toast] a').click()
  await page.waitForURL('**/store/cart**')
  await page.getByRole('link', {name:'Continue to checkout'}).click()
  await page.getByLabel('Email').fill('fulfillment@example.test')
  await page.getByLabel('First name').fill('Demo')
  await page.getByLabel('Last name').fill('Shopper')
  await page.getByLabel('Street address').fill('1 Fictional Street')
  await page.getByLabel('City or municipality').fill('Makati')
  await page.getByLabel('Philippine postal code').fill('1200')
  await page.getByRole('button', {name:'Review order'}).click()
  await page.getByRole('heading', {name:'Review your order'}).waitFor()
  await page.getByRole('button', {name:'Place test order'}).click()
  await page.waitForURL('**/store/confirmation')
  await page.getByRole('heading', {name:'Test order confirmed'}).waitFor()
  const text = await page.locator('main').innerText()
  const display = text.match(/Order #(\d+)/)?.[1]
  check(display && /Natural × 1/.test(text) && /PHP\s460\.00/.test(text), 'Expected the one-tray simulated confirmation')
  check(/Orders placed here are tests/.test(text), 'Expected the test-mode notice')
  await page.screenshot({path:'docs/verification/screens/mq104-store-confirmation.png', fullPage:true})
  return `Synthetic demo order #${display}: Natural × 1, total PHP 460; payment and shipping simulated.`
}
