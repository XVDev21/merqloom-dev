async page => {
  const base = new URL(page.url()).origin
  const screens = 'docs/verification/screens/ux002-browse'
  const check = (condition, message) => { if (!condition) throw new Error(message) }
  const focusRing = locator => locator.evaluate(el => {
    const style = getComputedStyle(el)
    return document.activeElement === el && style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2
  })
  for (const width of [320, 360, 390, 768, 1280, 1440]) {
    await page.setViewportSize({width, height:width <= 390 ? 844 : 900})
    await page.emulateMedia({reducedMotion:'reduce'})
    await page.goto(base + '/store')
    await page.getByRole('heading', {name:'Desk accessories'}).waitFor()
    check(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth), 'Catalog overflow at ' + width)
    const search = page.getByRole('searchbox', {name:'Search products'})
    if (width <= 650) await page.getByText('Filter products',{exact:true}).click()
    await search.focus()
    check(await focusRing(search), 'Search has no visible focus at ' + width)
    const tray = page.getByRole('link', {name:'Desk tray', exact:true})
    const price = tray.getByText(/From PHP\s450\.00/)
    await price.waitFor()
    if (width === 390) {
      check(await price.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight), 'First product price is below the initial phone viewport')
      check(await tray.getByRole('heading', {name:'Desk tray'}).evaluate(el => el.getBoundingClientRect().bottom <= innerHeight), 'First product name is below the initial phone viewport')
    }
    await page.goto(base + '/store/desk-tray')
    await page.getByRole('heading', {name:'Desk tray'}).waitFor()
    check(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth), 'Product overflow at ' + width)
    await page.getByText(/PHP\s450\.00/).waitFor()
    await page.getByRole('button', {name:'Add Natural to cart'}).waitFor()
    const finish = page.getByRole('link', {name:'Walnut',exact:true})
    await finish.focus()
    check(await focusRing(finish), 'Finish has no visible focus at ' + width)
    check(await finish.evaluate(el => {
      const box = el.getBoundingClientRect()
      return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight
    }), 'Focused finish is clipped at ' + width)
  }

  await page.setViewportSize({width:390,height:844})
  await page.goto(base + '/store?q=unmatched-fixture')
  await page.getByRole('heading', {name:'No products match'}).waitFor()
  await page.getByText(/Applied filters/).waitFor()
  await page.screenshot({path:`${screens}/state-empty-390.jpg`,type:'jpeg',quality:72,fullPage:true})
  await page.getByRole('link', {name:'Browse all products'}).click()
  await page.waitForURL(base + '/store')
  await page.goto(base + '/store/organizer-pouch')
  await page.getByText('Unavailable to order', {exact:true}).waitFor()
  check(await page.getByRole('button', {name:/Add .* to cart/}).count() === 0, 'Pouch has a purchase action')
  await page.screenshot({path:`${screens}/state-pouch-390.jpg`,type:'jpeg',quality:72,fullPage:true})

  await page.goto(base + '/store/desk-tray')
  const natural = page.getByRole('link', {name:'Natural',exact:true})
  const walnut = page.getByRole('link', {name:'Walnut',exact:true})
  const naturalId = new URL(await natural.getAttribute('href'), base).searchParams.get('variant')
  const walnutId = new URL(await walnut.getAttribute('href'), base).searchParams.get('variant')
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/store/desk-tray**', async route => {
    const request = route.request()
    if (new URL(request.url()).searchParams.get('variant') === walnutId && request.headers().rsc === '1') await held
    try { await route.continue() } catch { /* A superseded request can already be cancelled. */ }
  })
  try {
    await walnut.focus()
    check(await focusRing(walnut), 'Finish has no visible keyboard focus')
    await page.keyboard.press('Enter')
    await page.getByText('Loading finish…', {exact:true}).waitFor({state:'attached'})
    check(await natural.getAttribute('aria-current') === 'true', 'Pending request replaced the confirmed finish')
    check(await page.locator('article figure').evaluate(el => getComputedStyle(el,'::after').content !== 'none'), 'Pending image indicator missing')
    await page.screenshot({path:`${screens}/state-pending-390.jpg`,type:'jpeg',quality:72,fullPage:true})
    await natural.click({noWaitAfter:true})
    await page.waitForURL(url => url.searchParams.get('variant') === naturalId)
    await natural.and(page.locator('[aria-current=true]')).waitFor()
    await page.getByText(/PHP\s450\.00/).waitFor()
  } finally {
    release()
    await page.unrouteAll({behavior:'wait'})
  }
  await page.waitForTimeout(400)
  check(new URL(page.url()).searchParams.get('variant') === naturalId && await natural.getAttribute('aria-current') === 'true',
    'An older finish response replaced the latest selection')
  await page.getByRole('img', {name:/pale birch desk tray/}).waitFor()

  await page.goto(base + '/store/desk-tray')
  let aborted = false
  await page.route('**/store/desk-tray**', async route => {
    const request = route.request()
    if (!aborted && new URL(request.url()).searchParams.get('variant') === walnutId && request.headers().rsc === '1') {
      aborted = true
      await route.abort('failed')
    } else await route.continue()
  })
  await page.getByRole('link', {name:'Walnut',exact:true}).click({noWaitAfter:true})
  await page.waitForTimeout(1500)
  await page.unrouteAll({behavior:'wait'})
  check(aborted, 'The finish request was not interrupted')
  if (new URL(page.url()).searchParams.get('variant') !== walnutId) {
    await page.getByRole('link', {name:'Walnut',exact:true}).click()
    await page.waitForURL(url => url.searchParams.get('variant') === walnutId)
  }
  await page.getByRole('link', {name:'Walnut',exact:true}).and(page.locator('[aria-current=true]')).waitFor()
  await page.getByText(/PHP\s520\.00/).waitFor()

  const noScript = await page.context().browser().newContext({javaScriptEnabled:false,viewport:{width:390,height:844}})
  try {
    const fallback = await noScript.newPage()
    await fallback.goto(base + '/store')
    await fallback.getByText('Filter products',{exact:true}).click()
    await fallback.getByRole('searchbox', {name:'Search products'}).fill('desk')
    await fallback.getByLabel('Collection').selectOption('desk-organization')
    await fallback.getByRole('button', {name:'Apply filters'}).click()
    await fallback.waitForURL(url => url.searchParams.get('q') === 'desk' && url.searchParams.get('collection') === 'desk-organization')
    await fallback.getByText(/Applied filters/).waitFor()
    await fallback.getByRole('link', {name:'Desk tray',exact:true}).click()
    await fallback.getByRole('link', {name:'Walnut',exact:true}).click()
    await fallback.getByRole('link', {name:'Walnut',exact:true}).and(fallback.locator('[aria-current=true]')).waitFor()
    await fallback.getByText(/PHP\s520\.00/).waitFor()
    await fallback.getByRole('link', {name:'Back to catalog'}).click()
    check(new URL(fallback.url()).searchParams.get('q') === 'desk', 'No-JS catalog return lost the query')
  } finally { await noScript.close() }
  return 'Six widths, phone product and price, empty and unavailable states, rapid and interrupted finish navigation, and no-JS filters passed'
}
