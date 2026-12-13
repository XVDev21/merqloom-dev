async page => {
  const entry = new URL(page.url())
  const base = entry.origin
  const phase = entry.searchParams.get('phase') === 'before' ? 'before' : 'after'
  const screens = 'docs/verification/screens/ux002-studio'
  const failures = []
  const observations = []
  const check = (ok, message) => { if (!ok) failures.push(message) }
  const headingPosition = async p => p.evaluate(() => ({
    headerBottom: document.querySelector('header').getBoundingClientRect().bottom,
    headingTop: document.querySelector('h1').getBoundingClientRect().top,
    active: document.activeElement.tagName,
  }))

  for (const width of [320, 390]) {
    await page.setViewportSize({width, height:640})
    await page.goto(base)
    await page.locator('#questions').scrollIntoViewIfNeeded()
    await page.locator('header a[href="#studio-content"]').click()
    const brand = await headingPosition(page)
    observations.push({width, action:'brand', ...brand})
    await page.screenshot({path:`${screens}/review-${phase}-brand-${width}.jpg`, type:'jpeg', quality:72})
    check(brand.headingTop >= brand.headerBottom, `Brand obscured headline at ${width}: ${brand.headingTop} < ${brand.headerBottom}`)

    await page.locator('#questions').scrollIntoViewIfNeeded()
    await page.getByRole('link', {name:'Skip to content'}).focus()
    await page.keyboard.press('Enter')
    const skip = await headingPosition(page)
    observations.push({width, action:'skip', ...skip})
    check(skip.headingTop >= skip.headerBottom, `Skip obscured headline at ${width}: ${skip.headingTop} < ${skip.headerBottom}`)
    check(await page.getByText('The order study is simulated. No charges or deliveries.', {exact:true}).isVisible(), 'Requested demo-order disclosure missing')

    const noScript = await page.context().browser().newContext({javaScriptEnabled:false, viewport:{width,height:640}})
    try {
      const fallback = await noScript.newPage()
      for (const [name, hash, selector] of [
        ['Storefront', '#showcase', '#showcase h2'],
        ['Example order', '#example-order', '#example-order h3'],
        ['Questions', '#questions', '#questions h2'],
      ]) {
        await fallback.goto(base)
        const menu = fallback.locator('header details')
        await menu.locator('summary').focus()
        await fallback.keyboard.press('Enter')
        await menu.getByRole('link', {name}).focus()
        await fallback.keyboard.press('Enter')
        const destination = await fallback.evaluate(selector => {
          const heading = document.querySelector(selector)
          const range = document.createRange()
          range.selectNodeContents(heading)
          const nav = document.querySelector('header details nav').getBoundingClientRect()
          const header = document.querySelector('header').getBoundingClientRect()
          const lines = [...range.getClientRects()].map(r => ({left:r.left,right:r.right,top:r.top,bottom:r.bottom}))
          const obscured = lines.some(r => r.top < header.bottom || (r.left < nav.right && r.right > nav.left && r.top < nav.bottom && r.bottom > nav.top))
          return {lines, menuBottom:nav.bottom, obscured, hash:location.hash}
        }, selector)
        observations.push({width, action:'no-js-fragment', name, ...destination})
        if (name === 'Storefront') await fallback.screenshot({path:`${screens}/review-${phase}-nojs-${width}.jpg`, type:'jpeg', quality:72})
        check(destination.hash === hash && !destination.obscured, `No-JS ${name} destination obscured at ${width}`)
      }
    } finally { await noScript.close() }

    await page.goto(base)
    const menu = page.locator('header details')
    await menu.locator('summary').focus()
    await page.keyboard.press('Enter')
    await menu.getByRole('link', {name:'Example order'}).focus()
    await page.keyboard.press('Enter')
    check(await page.evaluate(() => location.hash === '#example-order' && document.activeElement.id === 'example-order' && !document.querySelector('header details').open),
      `Keyboard fragment navigation did not focus its destination at ${width}`)

    await page.goto(base)
    let release
    let requested
    const held = new Promise(resolve => { release = resolve })
    const started = new Promise(resolve => { requested = resolve })
    await page.route('**/store**', async route => {
      if (new URL(route.request().url()).pathname === '/store') {
        requested()
        await held
      }
      await route.continue()
    })
    await menu.locator('summary').focus()
    await page.keyboard.press('Enter')
    const storeLink = menu.getByRole('link', {name:'Explore the store'})
    await storeLink.focus()
    const before = await menu.locator('nav').boundingBox()
    const beforeLink = await storeLink.boundingBox()
    await page.keyboard.press('Enter')
    await Promise.race([started, new Promise((_, reject) => setTimeout(() => reject(new Error('Store request was not intercepted')), 5000))])
    await page.waitForTimeout(250)
    const pending = await page.evaluate(() => {
      const menu = document.querySelector('header details')
      const link = menu.querySelector('a[href="/store"]')
      const status = link.querySelector('[role="status"]')
      const bounds = menu.querySelector('nav').getBoundingClientRect()
      const linkBounds = link.getBoundingClientRect()
      const style = getComputedStyle(link)
      return {open:menu.open, focused:document.activeElement === link, active:document.activeElement.tagName,
        focusVisible:style.outlineStyle === 'solid' && parseFloat(style.outlineWidth) >= 2,
        status:status?.textContent ?? '', menuHeight:bounds.height, menuWidth:bounds.width,
        linkHeight:linkBounds.height, linkWidth:linkBounds.width, linkTop:linkBounds.top}
    })
    observations.push({width, action:'pending', ...pending})
    await page.screenshot({path:`${screens}/review-${phase}-pending-${width}.jpg`, type:'jpeg', quality:72})
    check(pending.open && pending.focused, `Mobile Store action lost focus while pending at ${width}`)
    check(pending.focusVisible, `Mobile Store focus indicator missing while pending at ${width}`)
    check(pending.status.includes('Loading the store'), `Mobile Store pending status missing at ${width}`)
    check(Math.abs(before.width-pending.menuWidth) < 1 && Math.abs(before.height-pending.menuHeight) < 1 &&
      Math.abs(beforeLink.width-pending.linkWidth) < 1 && Math.abs(beforeLink.height-pending.linkHeight) < 1 &&
      Math.abs(beforeLink.y-pending.linkTop) < 1, `Mobile menu changed geometry while pending at ${width}`)
    release()
    await page.waitForURL(base + '/store')
    await page.unrouteAll({behavior:'wait'})
  }
  if (failures.length) throw new Error(JSON.stringify({failures, observations}))
  return {result:'Mobile anchor visibility, no-JS destination, keyboard pending and disclosure passed', observations}
}
