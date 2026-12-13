async page => {
  const base = new URL(page.url()).origin
  const check = (condition, message) => { if (!condition) throw new Error(message) }
  const focusRing = async locator => check(await locator.evaluate(el => {
    const style = getComputedStyle(el)
    return el === document.activeElement && style.outlineStyle === 'solid' && parseFloat(style.outlineWidth) >= 2
  }), 'Expected visible focus')
  const backToTop = async surface => {
    await surface.getByRole('link', {name:'Back to top'}).focus()
    await surface.keyboard.press('Enter')
    await surface.waitForFunction(() => scrollY < 1 && document.querySelector('header').getBoundingClientRect().top >= -.5)
  }

  for (const width of [360, 390, 768, 1280, 1440]) {
    await page.setViewportSize({width, height:width <= 390 ? 640 : 900})
    await page.emulateMedia({reducedMotion:'reduce'})
    await page.goto(base, {waitUntil:'load'})
    await page.getByRole('heading', {name:'Keep stock and orders in step.'}).waitFor()
    check(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth), 'Horizontal overflow at ' + width)
    check(await page.evaluate(() => {
      const content = document.body.innerText + ' ' + document.title + ' ' +
        (document.querySelector('meta[name="description"]')?.getAttribute('content') ?? '')
      return !/roadmap|in development|December 7|Next\.js|Medusa|supplier fulfillment is planned/i.test(content) &&
        [...document.querySelectorAll('a[href^="#"]')].every(link => document.querySelector(link.getAttribute('href')))
    }), 'Retired copy or an invalid Studio anchor at ' + width)
    check(await page.evaluate(() => {
      const luminance = color => color.match(/\d+/g).slice(0, 3).map(value => {
        const channel = Number(value) / 255
        return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4
      }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0)
      return [...document.querySelectorAll('main a, main button, header a, footer a, summary, label')]
        .filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
        .every(el => {
          const color = getComputedStyle(el).color
          let surface = el
          while (surface.parentElement && getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)') surface = surface.parentElement
          const values = [luminance(color), luminance(getComputedStyle(surface).backgroundColor)]
          return (Math.max(...values) + .05) / (Math.min(...values) + .05) >= 4.5
        })
    }), 'Visible action text contrast below 4.5:1 at ' + width)
    const primary = page.getByRole('link', {name:'Explore the store'}).first()
    check(await primary.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight), 'Store action below first viewport at ' + width)
    check(await page.evaluate(() => [...document.querySelectorAll('main *, header *, footer *')].every(el => {
      const style = getComputedStyle(el)
      return style.transitionDuration === '0s' && style.animationName === 'none' && style.scrollBehavior === 'auto'
    })), 'Motion remains with reduced motion at ' + width)
    const concept = page.locator('figure[aria-label*="fulfillment sheet"] img')
    await concept.scrollIntoViewIfNeeded()
    await concept.evaluate(img => img.decode())
    await page.evaluate(() => window.scrollTo(0, 0))
  }

  await page.setViewportSize({width:390, height:844})
  await page.goto(base)
  await page.keyboard.press('Tab')
  await focusRing(page.getByRole('link', {name:'Skip to content'}))
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await focusRing(page.getByRole('link', {name:/Start your shop/}).first())
  await page.goto(base)
  const menu = page.locator('header details').filter({hasText:'Menu'})
  const trigger = menu.locator('summary')
  const appearance = page.locator('header details').filter({has:page.locator('summary[aria-label^="Appearance"]')})
  for (const [first, second, target] of [
    [menu, appearance, appearance.getByRole('button', {name:'Light'})],
    [appearance, menu, menu.getByRole('link', {name:'Order study'})],
  ]) {
    await first.locator('summary').click()
    await second.locator('summary').click()
    check(!await first.evaluate(el => el.open) && await second.evaluate(el => el.open), 'Header panels overlap')
    await target.click({trial:true})
    await page.keyboard.press('Escape')
    check(await second.locator('summary').evaluate(el => el === document.activeElement && !el.parentElement.open), 'Header dismissal lost focus')
  }
  await trigger.focus()
  await focusRing(trigger)
  await page.keyboard.press('Enter')
  check(await menu.evaluate(el => el.open), 'Mobile menu did not open from keyboard')
  await page.keyboard.press('Tab')
  await focusRing(menu.getByRole('link', {name:'How it works'}))
  await page.keyboard.press('Escape')
  check(!await menu.evaluate(el => el.open) && await trigger.evaluate(el => el === document.activeElement), 'Escape did not close menu and restore focus')
  await trigger.click()
  await menu.getByRole('link', {name:'Order study'}).click()
  check(!await menu.evaluate(el => el.open) && new URL(page.url()).hash === '#example-order', 'Menu anchor did not close and navigate')

  const record = page.getByRole('link', {name:/Open fulfillment record/})
  await record.focus()
  await page.keyboard.press('Tab')
  await focusRing(page.getByRole('link', {name:/See the merchant setup guide/}))
  const perspectives = page.getByRole('group', {name:'Illustrative shop conversations'})
  for (const [key, name] of [['Tab', /Mara Santos/], ['ArrowRight', /Eli Rivera/], ['ArrowRight', /Nina Flores/]]) {
    await page.keyboard.press(key)
    const review = perspectives.getByRole('radio', {name})
    check(await review.evaluate(input => {
      const rect = input.getBoundingClientRect()
      return input === document.activeElement && input.checked && rect.top >= 0 && rect.bottom <= innerHeight
    }), 'Selected testimonial control is outside the keyboard viewport')
  }
  await perspectives.getByRole('button', {name:'Previous', exact:true}).click()
  check(await perspectives.getByRole('radio', {name:/Eli Rivera/}).isChecked(), 'Previous did not select the preceding perspective')
  await perspectives.getByRole('button', {name:'Next', exact:true}).click()
  check(await perspectives.getByRole('radio', {name:/Nina Flores/}).isChecked(), 'Next did not select the following perspective')
  await perspectives.getByRole('radio', {name:/Mara Santos/}).click()
  check(await perspectives.getByText('Mara Santos', {exact:true}).isVisible(), 'Direct selection did not reveal the perspective')

  const faq = page.locator('section#questions details')
  check(await faq.count() === 5, 'Expected five FAQ questions')
  for (const details of await faq.all()) {
    await details.locator('summary').focus()
    await page.keyboard.press('Space')
    check(await details.evaluate(el => el.open), 'FAQ did not open')
    check(await details.evaluate(el => {
      const last = el.lastElementChild.lastElementChild
      return el.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom >= 22
    }), 'Open FAQ needs bottom inset after its answer')
    await page.keyboard.press('Enter')
    check(!await details.evaluate(el => el.open), 'FAQ did not close')
  }
  await backToTop(page)
  const oldRoute = await page.request.get(base + '/roadmap', {maxRedirects:0})
  check(oldRoute.status() === 308 && new URL(oldRoute.headers().location, base).pathname === '/', 'Old route redirect changed')

  const noScript = await page.context().browser().newContext({javaScriptEnabled:false, viewport:{width:390,height:844}})
  try {
    const fallback = await noScript.newPage()
    await fallback.goto(base)
    const noScriptMenu = fallback.locator('header details').filter({hasText:'Menu'})
    await noScriptMenu.locator('summary').click()
    check(await noScriptMenu.evaluate(el => el.open), 'Mobile menu requires JavaScript')
    await noScriptMenu.locator('summary').click()
    const nativePerspectives = fallback.getByRole('group', {name:'Illustrative shop conversations'})
    await nativePerspectives.getByRole('radio', {name:/Nina Flores/}).click()
    check(await nativePerspectives.getByText('Nina Flores', {exact:true}).isVisible(), 'Direct perspective selection requires JavaScript')
    await fallback.getByText('Will trying the public Store charge me or send a parcel?').click()
    check(await fallback.getByText(/No charge or delivery occurs/).isVisible(), 'FAQ requires JavaScript')
    await backToTop(fallback)
    await fallback.getByRole('link', {name:/Compare tray finishes/}).click()
    await fallback.waitForURL(base + '/store/desk-tray')
    await fallback.getByRole('heading', {name:'Desk tray'}).waitFor()
    await fallback.goto(base)
    await fallback.getByRole('link', {name:'Explore the store'}).first().click()
    await fallback.waitForURL(base + '/store')
    await fallback.getByRole('heading', {name:'Desk tray'}).waitFor()
    await fallback.getByText('Unavailable to order').waitFor()
  } finally { await noScript.close() }

  for (const useMenu of [false, true]) {
    await page.goto(base)
    let delayed = false
    await page.route('**/store**', async route => {
      if (new URL(route.request().url()).pathname === '/store' && !delayed) {
        delayed = true
        await new Promise(resolve => setTimeout(resolve, 1000))
      }
      await route.continue()
    })
    if (useMenu) await trigger.click()
    const action = (useMenu ? menu : page.locator('main')).getByRole('link', {name:'Explore the store'}).first()
    const before = useMenu ? await menu.locator('nav').boundingBox() : null
    const widthBefore = await action.evaluate(el => el.getBoundingClientRect().width)
    await action.click({noWaitAfter:true})
    await action.getByText('Loading the store…').waitFor({state:'visible', timeout:2000})
    check(Math.abs((await action.evaluate(el => el.getBoundingClientRect().width)) - widthBefore) < 1, 'Pending feedback changed action width')
    if (before) {
      const pending = await menu.locator('nav').boundingBox()
      check(['x','y','width','height'].every(key => Math.abs(before[key] - pending[key]) < 1), 'Pending navigation moved the menu')
    }
    await page.waitForURL(base + '/store')
    await page.unrouteAll({behavior:'wait'})
    check(delayed, 'Navigation was not delayed')
    await page.getByRole('heading', {name:'Desk tray'}).waitFor()
  }

  await page.goto(base)
  let failed = false
  await page.route('**/store**', async route => {
    const request = route.request()
    if (!failed && new URL(request.url()).pathname === '/store' && request.headers().rsc === '1') {
      failed = true
      await route.abort('failed')
    } else await route.continue()
  })
  await page.getByRole('link', {name:'Explore the store'}).first().click({noWaitAfter:true})
  await page.waitForTimeout(2000)
  const landed = new URL(page.url()).pathname === '/store'
  const studioVisible = await page.getByRole('heading', {name:'Keep stock and orders in step.'}).isVisible()
  await page.unrouteAll({behavior:'wait'})
  check(failed, 'No Store navigation request was failed')
  if (!landed) {
    check(studioVisible, 'Failed navigation left neither Store nor retryable Studio visible')
    await page.getByRole('link', {name:'Explore the store'}).first().click()
    await page.waitForURL(base + '/store')
  }
  await page.getByRole('heading', {name:'Desk tray'}).waitFor()
  return 'Five widths, keyboard menu and scenario links, focus, reduced motion, no-JS, redirect, delayed and failed navigation passed'
}
