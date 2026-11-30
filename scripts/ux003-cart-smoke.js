async page => {
  const url = new URL(page.url())
  if (url.origin !== 'http://127.0.0.1:18061' || url.searchParams.get('ux003-disposable') !== 'yes') {
    throw new Error('Run cart writes only against the verified UX-003 disposable Store on port 18061')
  }
  const items = [
    {name:'Cable keeper', handle:'cable-keeper', finish:'Natural ash'},
    {name:'Felt desk mat', handle:'felt-desk-mat', finish:'Charcoal'},
    {name:'Pen rest', handle:'pen-rest', finish:'Walnut finish'},
    {name:'Monitor riser', handle:'monitor-riser', finish:'Natural birch'},
  ]
  const context = await page.context().browser().newContext({viewport:{width:390,height:844}})
  try {
    const p = await context.newPage()
    for (const item of items) {
      await p.goto(url.origin + '/store/' + item.handle)
      await p.getByRole('button',{name:`Add ${item.finish} to cart`}).click()
      await p.waitForURL(next => next.pathname === '/store/cart')
      await p.getByText(item.name,{exact:true}).waitFor()
    }
    await p.reload()
    for (const item of items) await p.getByText(item.name,{exact:true}).waitFor()
    await p.getByText(/PHP\s2,460\.00/).first().waitFor()
    await p.screenshot({path:'docs/verification/screens/ux003/disposable-cart-390.jpg',type:'jpeg',quality:80,fullPage:true})
  } finally { await context.close() }
  const noJs = await page.context().browser().newContext({javaScriptEnabled:false,viewport:{width:390,height:844}})
  try {
    const p = await noJs.newPage()
    await p.goto(url.origin + '/store/cable-keeper')
    await p.getByRole('button',{name:'Add Natural ash to cart'}).click()
    await p.waitForURL(next => next.pathname === '/store/cart')
    await p.getByText('Cable keeper',{exact:true}).waitFor()
  } finally { await noJs.close() }
  return 'Four new variants reached one persistent disposable cart; native no-JS cart form passed'
}
