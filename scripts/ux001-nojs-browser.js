async page => {
  const base = 'http://127.0.0.1:18000'
  const context = await page.context().browser().newContext({javaScriptEnabled:false, viewport:{width:390,height:844}})
  const check = (value, message) => { if (!value) throw new Error(message) }
  try {
    const shopper = await context.newPage()
    await shopper.goto(base)
    await shopper.getByRole('link', {name:'Explore the store'}).first().click()
    await shopper.getByRole('link', {name:'Desk tray',exact:true}).click()
    await shopper.getByRole('link', {name:'Walnut'}).click()
    await shopper.getByRole('button', {name:'Add Walnut to cart'}).click()
    await shopper.waitForURL(url => url.pathname === '/store/cart')
    await shopper.getByText('Walnut',{exact:true}).waitFor()
    await shopper.reload()
    await shopper.getByText('Walnut',{exact:true}).waitFor()
    await shopper.getByRole('link',{name:'Continue to checkout'}).click()
    await shopper.getByRole('button',{name:'Review order'}).click()
    await shopper.getByText('Enter a valid email address.').waitFor()
    check(await shopper.getByLabel('Email').getAttribute('aria-invalid') === 'true', 'Server validation was not rendered')
    await shopper.getByLabel('Email').fill('shopper@example.test')
    await shopper.getByLabel('First name').fill('Demo')
    await shopper.getByLabel('Last name').fill('Shopper')
    await shopper.getByLabel('Street address').fill('1 Sample Street')
    await shopper.getByLabel('City or municipality').fill('Makati')
    await shopper.getByLabel('Philippine postal code').fill('1200')
    await shopper.getByRole('button',{name:'Review order'}).click()
    await shopper.getByRole('heading',{name:'Review your order'}).waitFor()
    await shopper.getByText(/You won’t be charged and nothing will be delivered/).waitFor()
    await shopper.getByRole('button',{name:'Place test order'}).click()
    await shopper.waitForURL(base + '/store/confirmation')
    await shopper.getByRole('heading',{name:'Test order confirmed'}).waitFor()
    await shopper.getByText(/no charge or delivery will take place/i).waitFor()
    await shopper.screenshot({path:'docs/verification/screens/ux005/nojs-confirmation-390.jpg',type:'jpeg',quality:72,fullPage:true})
    await shopper.reload()
    await shopper.getByRole('heading',{name:'Test order confirmed'}).waitFor()
    const other = await page.context().browser().newContext({javaScriptEnabled:false})
    try {
      const stranger = await other.newPage()
      await stranger.goto(base + '/store/confirmation')
      await stranger.getByRole('heading',{name:'No confirmed order in this session'}).waitFor()
    } finally { await other.close() }
    return 'No-JS browse, finish, cart persistence, validation, review, confirmation and isolation passed'
  } finally { await context.close() }
}
