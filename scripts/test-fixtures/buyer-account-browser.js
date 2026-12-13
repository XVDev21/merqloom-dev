// Run against the unpublished buyer-oidc fixture and a public-mode Store.
async page => {
  const store = 'http://localhost:18452'
  const context = await page.context().browser().newContext({ignoreHTTPSErrors:true, viewport:{width:390,height:844}})
  const tab = await context.newPage()
  const check = (ok, message) => { if (!ok) throw new Error(message) }
  try {
    await tab.goto(store + '/store/desk-tray')
    await tab.getByRole('button',{name:'Add Natural to cart'}).click()
    await tab.getByRole('link',{name:'Continue to your account'}).click()
    for (const [label, param, expected] of [
      ['Create an account','screen_hint','signup'],
      ['Continue with Google','connection','google-oauth2'],
      ['Continue with Apple','connection','apple'],
      ['Sign in',null,null],
    ]) {
      await tab.getByRole('link',{name:label,exact:true}).click()
      await tab.getByRole('heading',{name:'Disposable identity fixture'}).waitFor({timeout:6000})
      if (param) check(new URL(tab.url()).searchParams.get(param) === expected, 'Missing provider authorization parameter')
      await tab.getByRole('link',{name:'Continue as fixture buyer'}).click()
      await tab.getByRole('heading',{name:'Your cart summary'}).waitFor({timeout:6000})
      const text = await tab.getByRole('main').innerText()
      check(text.includes('Desk tray') && text.includes('Qty 1') && text.includes('450.00'), 'Cart lost after authorization')
      await tab.reload()
      await tab.getByRole('heading',{name:'Your cart summary'}).waitFor()
      await tab.getByRole('link',{name:'Sign out'}).click()
      await tab.getByRole('heading',{name:'Continue with your account'}).waitFor({timeout:6000})
    }
    const response = await tab.request.post(store + '/store/checkout/action', {headers:{origin:store},form:{action:'complete'},maxRedirects:0})
    check(response.status() === 303 && new URL(response.headers().location,store).pathname === '/store/account','Public checkout action remained available')
    return {localhostAdd:true, signup:true, login:true, socialRouting:['Google','Apple'], cartPersisted:true, signout:true, publicPlacementRedirect:true}
  } finally { await context.close() }
}
