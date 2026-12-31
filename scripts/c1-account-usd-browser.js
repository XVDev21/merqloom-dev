// C1-P4: a commercial PH/USD direct product, in account mode, from the catalog to the signed-in cart summary.
// Setup is in docs/verification/C1-ACCOUNT-USD-BROWSER.md. On the disposable store:
//   playwright-cli goto 'http://127.0.0.1:8000/store'
//   playwright-cli run-code --filename=scripts/c1-account-usd-browser.js
// It runs a phone and a desktop journey with JavaScript and a phone journey without it, then reports every finding.
async page => {
  const base = new URL(page.url()).origin
  const check = (value, message) => { if (!value) throw new Error(message) }
  const findings = []
  const seen = []
  const unit = /USD\s*12\.34/
  const two = /USD\s*24\.68/
  const peso = /(PHP|₱)\s*\d/

  const journey = async ({ name, width, height, javaScriptEnabled }) => {
    const context = await page.context().browser().newContext({ viewport: { width, height }, javaScriptEnabled })
    const surface = await context.newPage()
    surface.setDefaultTimeout(30000)
    const find = message => findings.push(`${name}: ${message}`)
    const main = () => surface.locator('main').innerText()
    const at = () => { const url = new URL(surface.url()); return url.pathname + url.search }
    const look = async label => {
      await surface.locator('main h1').first().waitFor()
      const text = await main()
      if (peso.test(text)) find(`${label}: showed a peso amount "${text.match(peso)[0]}"`)
      if (await surface.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)) {
        find(`${label}: horizontal overflow at ${width}px`)
      }
      await surface.screenshot({ path: `.playwright-cli/p4-${name}-${label}.png`, fullPage: true })
      return text
    }
    const open = async (route, label) => { await surface.goto(base + route); return look(label) }
    try {
      await context.route(target => target.pathname === '/store/account/auth/login', async route => {
        const response = await route.fetch({ maxRedirects: 0 })
        const authorize = new URL(response.headers().location)
        check(authorize.origin === 'https://buyer.example.test', 'Login must go to the synthetic issuer')
        const back = new URL(authorize.searchParams.get('redirect_uri'))
        back.searchParams.set('state', authorize.searchParams.get('state'))
        const claims = JSON.stringify({ sub: 'p4|' + name, email: `p4-${name}@example.test`, nonce: authorize.searchParams.get('nonce') })
        back.searchParams.set('code', base64url(claims))
        await route.fulfill({ response, status: 302, headers: { ...response.headers(), location: back.href } })
      })

      await open('/store', 'catalog')
      const card = handle => surface.locator(`main li a[href*="/store/receipt-fixture-${handle}"]`)
      const usdCard = await card('usd').innerText()
      if (!unit.test(usdCard)) find(`catalog card for the USD product reads "${usdCard.replace(/\s+/g, ' ')}"`)
      if (!(await card('php').innerText()).includes('Price unavailable')) find('catalog priced the PHP-only product')

      await open('/store/receipt-fixture-php', 'php-only-product')
      if (await surface.getByRole('button', { name: /^Add .* to cart$/ }).count()) find('PHP-only product offers Add')

      const product = await open('/store/receipt-fixture-usd', 'product')
      const add = surface.getByRole('button', { name: 'Add Natural to cart' })
      if (!unit.test(product) || !await add.count()) {
        find(`USD product page is not sellable: "${product.replace(/\s+/g, ' ').slice(0, 160)}"`)
        return
      }
      await surface.getByLabel('Quantity').fill('2')
      await add.click()
      if (!['/store/cart', '/store/checkout'].includes(new URL(surface.url()).pathname)) await surface.locator('[data-cart-toast] a').click()
      await surface.waitForURL(target => target.pathname === '/store/cart')
      const cart = await look('cart')
      const quantity = surface.getByRole('spinbutton', { name: 'Quantity' })
      const quantityNow = await quantity.count() ? await quantity.inputValue() : 'none'
      seen.push(`${name} add: ${at()} quantity=${quantityNow}`)
      if (new URL(surface.url()).searchParams.has('error') || quantityNow !== '2' || !cart.includes('Natural') || !two.test(cart)) {
        find(`cart after Add: ${at()} quantity=${quantityNow} "${cart.replace(/\s+/g, ' ').slice(0, 200)}"`)
        return
      }
      if (await surface.getByRole('link', { name: 'Continue to checkout' }).count()) find('account-mode cart offers checkout')
      check(await surface.getByRole('link', { name: 'Continue to your account' }).count(), 'Account handoff link is missing')

      // SETTINGS: in account mode checkout sends a signed-out guest to sign-in, returning to the cart review. Read without
      // following, so the guest is not signed in here.
      const reviewSignIn = '/store/account/auth/login?returnTo=%2Fstore%2Fcart%2Freview'
      const checkout = await surface.request.get(base + '/store/checkout', { maxRedirects: 0 })
      const checkoutTo = checkout.headers().location ?? ''
      if (checkout.status() < 300 || checkout.status() > 399 || new URL(checkoutTo, base).href !== base + reviewSignIn) {
        find(`checkout page answered ${checkout.status()} ${checkoutTo}`)
      }
      // The action answers with a redirect before it reads the cart.
      const completion = await surface.request.post(base + '/store/checkout/action',
        { form: { action: 'complete' }, headers: { origin: base }, maxRedirects: 0 })
      const location = completion.headers().location ?? ''
      if (completion.status() !== 303 || new URL(location, base).href !== base + reviewSignIn) {
        find(`completion answered ${completion.status()} ${location}`)
      }

      await open('/store/cart', 'cart-again')
      await surface.getByRole('link', { name: 'Continue to your account' }).click()
      await surface.waitForURL(target => target.pathname === '/store/cart/review')
      const review = await look('review')
      // The account page names the shopper and shows no cart.
      const account = await open('/store/account', 'account')
      if (!account.includes(`p4-${name}@example.test`)) find('account does not name the synthetic buyer')
      if (/Natural|Qty|USD/.test(account)) find('account page shows cart contents')
      const signedInCheckout = await surface.request.get(base + '/store/checkout', { maxRedirects: 0 })
      if (new URL(signedInCheckout.headers().location ?? '', base).pathname !== '/store/cart/review') {
        find(`signed-in checkout answered ${signedInCheckout.status()} ${signedInCheckout.headers().location}`)
      }
      if (!review.includes('Natural') || !review.includes('Quantity 2')) find('review lost the variant or quantity')
      if ((review.match(new RegExp(two, 'g')) ?? []).length < 2) find('review line and subtotal are not USD 24.68')
      check(review.includes('No payment is taken.'), 'Review-only statement is missing')

      const after = await open('/store/cart', 'cart-signed-in')
      if (!after.includes('Natural') || !two.test(after)) find('cart changed after sign-in')
      seen.push(`${name}: finished`)
    } catch (error) {
      find(`stopped at ${at()}: ${error.message.split('\n')[0]}`)
    } finally { await context.close() }
  }

  // the issuer reads the code as base64url JSON.
  function base64url(text) { return btoa(text).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_') }

  await journey({ name: 'phone', width: 390, height: 844, javaScriptEnabled: true })
  await journey({ name: 'desktop', width: 1280, height: 900, javaScriptEnabled: true })
  await journey({ name: 'phone-nojs', width: 390, height: 844, javaScriptEnabled: false })
  check(!findings.length, `${findings.length} findings\n` + findings.concat(seen).join('\n'))
  return 'account USD journeys passed\n' + seen.join('\n')
}
