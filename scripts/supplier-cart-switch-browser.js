async (active, credentials) => {
  const origin = 'http://127.0.0.1:18000'
  const direct = {handle:'desk-tray', title:'Desk tray'}
  const supplier = {handle:'organizer-pouch', title:'Organizer pouch'}
  const failures = []

  for (const [first, next] of [[direct,supplier],[supplier,direct]]) {
    const context = await active.context().browser().newContext({viewport:{width:390,height:850},reducedMotion:'reduce'})
    try {
      const page = await context.newPage()
      const add = async product => {
        await page.goto(`${origin}/store/${product.handle}`)
        await page.getByRole('button',{name:'Add Natural to cart',exact:true}).click()
        if (!['/store/cart', '/store/checkout'].includes(new URL(page.url()).pathname)) await page.locator('[data-cart-toast] a').click()
        await page.waitForURL(url => url.pathname === '/store/cart')
      }
      await page.goto(`${origin}/store/account/sign-in`)
      await page.getByLabel('Email',{exact:true}).fill(credentials.email)
      await page.getByLabel('Password',{exact:true}).fill(credentials.password)
      await page.getByRole('button',{name:'Sign in',exact:true}).click()
      await page.waitForURL(`${origin}/store`)
      await add(first)
      await page.getByRole('heading',{name:first.title,exact:true}).waitFor()
      await add(next)
      await page.getByRole('alert').getByText(/requires a separate order/).waitFor()
      await page.getByRole('heading',{name:first.title,exact:true}).waitFor()
      if (await page.getByRole('heading',{name:next.title,exact:true}).count()) throw new Error('Mixed cart accepted a second source')

      await page.getByRole('button',{name:/^Remove/}).click()
      await page.getByRole('heading',{name:'Your cart is empty',exact:true}).waitFor()
      await add(next)
      if (new URL(page.url()).searchParams.get('error') === 'separate') {
        failures.push(`${first.handle} to ${next.handle} still requires a separate order after removal`)
      } else {
        await page.getByRole('heading',{name:next.title,exact:true}).waitFor()
        if (await page.getByRole('heading',{name:first.title,exact:true}).count()) throw new Error('Previous source survived the switch')
      }
    } finally {
      await context.close()
    }
  }
  if (failures.length) throw new Error(failures.join('\n'))
  return {nonemptyMixedDeniedBothWays:true,emptyCartSwitchesBothWays:true}
}
