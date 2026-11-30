async page => {
  const base = new URL(page.url()).origin
  const products = [
    {name:'Cable keeper', handle:'cable-keeper', finish:'Natural ash', price:190, size:'100 × 28 × 15 mm', alt:/ash cable keeper/i},
    {name:'Felt desk mat', handle:'felt-desk-mat', finish:'Charcoal', price:690, size:'600 × 300 × 3 mm', alt:/charcoal felt desk mat/i},
    {name:'Pen rest', handle:'pen-rest', finish:'Walnut finish', price:290, size:'180 × 32 × 17 mm', alt:/walnut.finish birch pen rest/i},
    {name:'Monitor riser', handle:'monitor-riser', finish:'Natural birch', price:1290, size:'500 × 220 × 90 mm', alt:/birch monitor riser/i},
  ]
  const check = (value, message) => { if (!value) throw new Error(message) }
  const visibleImage = async locator => {
    await locator.waitFor({timeout:4000})
    await locator.scrollIntoViewIfNeeded()
    await locator.evaluate(image => image.decode())
    check(await locator.evaluate(image => image.complete && image.naturalWidth > 0), 'Product image did not load')
  }
  await page.setViewportSize({width:390,height:844})
  await page.goto(base + '/store')
  await page.getByText('6 products',{exact:true}).waitFor()
  for (const item of products) {
    const card = page.getByRole('link',{name:item.name,exact:true})
    await card.getByText(new RegExp(`PHP\\s${item.price.toLocaleString('en-US')}\\.00`)).waitFor()
    await visibleImage(card.getByRole('img',{name:item.alt}))
    await page.goto(base + '/store/' + item.handle)
    await page.getByRole('heading',{name:item.name,exact:true}).waitFor()
    await visibleImage(page.getByRole('img',{name:item.alt}))
    await page.getByText(item.size,{exact:true}).waitFor()
    await page.getByRole('button',{name:`Add ${item.finish} to cart`}).waitFor()
    await page.goto(base + '/store')
  }
  await page.getByText('Filter products',{exact:true}).click()
  await page.getByLabel('Collection').selectOption('workspace-essentials')
  await page.getByRole('button',{name:'Apply filters'}).click()
  await page.waitForURL(url => url.searchParams.get('collection') === 'workspace-essentials')
  await page.getByText('4 products',{exact:true}).waitFor()
  check(await page.getByRole('link',{name:'Organizer pouch',exact:true}).count() === 0, 'Pouch appeared in the new collection')
  if (!(await page.getByRole('searchbox',{name:'Search products'}).isVisible())) await page.getByText('Filter products',{exact:true}).click()
  await page.getByRole('searchbox',{name:'Search products'}).fill('felt')
  await page.getByRole('button',{name:'Apply filters'}).click()
  await page.getByText('1 product',{exact:true}).waitFor()
  await page.getByRole('link',{name:'Felt desk mat',exact:true}).waitFor()
  await page.goto(base + '/store/organizer-pouch')
  await page.getByText('Unavailable to order',{exact:true}).waitFor()
  check(await page.getByRole('button',{name:/Add .* to cart/}).count() === 0, 'Pouch became purchasable')
  for (const width of [320,390,768,1440]) {
    await page.setViewportSize({width,height:width < 500 ? 844 : 900})
    await page.goto(base + '/store')
    check(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth), 'Catalog overflow at ' + width)
    await page.goto(base + '/store/desk-tray')
    check(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth), 'Tray overflow at ' + width)
  }
  const fallback = await page.context().browser().newContext({javaScriptEnabled:false,viewport:{width:390,height:844}})
  try {
    const p = await fallback.newPage()
    await p.goto(base + '/store')
    await p.getByText('Filter products',{exact:true}).click()
    await p.getByLabel('Collection').selectOption('workspace-essentials')
    await p.getByRole('button',{name:'Apply filters'}).click()
    await p.getByText('4 products',{exact:true}).waitFor()
    await p.getByRole('link',{name:'Cable keeper',exact:true}).click()
    await p.getByRole('button',{name:'Add Natural ash to cart'}).waitFor()
  } finally { await fallback.close() }
  return 'Six native products, four images and prices, collection/search, pouch gate, four widths and no-JS browsing passed'
}
