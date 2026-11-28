async page => {
  const base = new URL(page.url()).origin
  const screens = 'docs/verification/screens/ux002-studio'
  const check = (condition, message) => { if (!condition) throw new Error(message) }
  const focusRing = async locator => check(await locator.evaluate(el => {
    const style = getComputedStyle(el)
    return el === document.activeElement && style.outlineStyle === 'solid' && parseFloat(style.outlineWidth) >= 2
  }), 'Expected visible focus')

  for (const width of [360, 390, 768, 1280, 1440]) {
    await page.setViewportSize({width, height:width <= 390 ? 640 : 900})
    await page.emulateMedia({reducedMotion:'reduce'})
    await page.goto(base, {waitUntil:'load'})
    await page.getByRole('heading', {name:'Every order. In view.'}).waitFor()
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
      return [...document.querySelectorAll('main a, header a, footer a, summary, label')]
        .filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
        .every(el => {
          const color = getComputedStyle(el).color
          let surface = el
          while (surface.parentElement && getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)') surface = surface.parentElement
          const values = [luminance(color), luminance(getComputedStyle(surface).backgroundColor)]
          return (Math.max(...values) + .05) / (Math.min(...values) + .05) >= 4.5
        })
    }), 'Visible action text contrast below 4.5:1 at ' + width)
    const primary = page.getByRole('link', {name:'Try the demo store'}).first()
    check(await primary.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight), 'Demo action below first viewport at ' + width)
    check(await page.evaluate(() => {
      const h = document.querySelector('h1'), style = getComputedStyle(h)
      return h.getBoundingClientRect().height <= parseFloat(style.lineHeight) * 2.1
    }), 'Headline wraps beyond two lines at ' + width)
    check(await page.evaluate(() => [...document.querySelectorAll('main *, header *, footer *')].every(el => {
      const style = getComputedStyle(el)
      return style.transitionDuration === '0s' && style.animationName === 'none' && style.scrollBehavior === 'auto'
    })), 'Motion remains with reduced motion at ' + width)
    const concept = page.locator('img[src="/studio/concept-visualization.webp"]')
    await concept.scrollIntoViewIfNeeded()
    await concept.evaluate(img => img.decode())
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.screenshot({path:`${screens}/after-${width}.jpg`, type:'jpeg', quality:72, fullPage:true})
  }

  await page.setViewportSize({width:390, height:844})
  await page.goto(base)
  await page.keyboard.press('Tab')
  await focusRing(page.getByRole('link', {name:'Skip to content'}))
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await focusRing(page.getByRole('link', {name:'Try the demo store'}).first())
  await page.goto(base)
  const menu = page.locator('header details')
  const trigger = menu.locator('summary')
  await trigger.focus()
  await focusRing(trigger)
  await page.keyboard.press('Enter')
  check(await menu.evaluate(el => el.open), 'Mobile menu did not open from keyboard')
  await page.keyboard.press('Tab')
  await focusRing(menu.getByRole('link', {name:'Storefront'}))
  await page.screenshot({path:`${screens}/menu-focus-390.jpg`, type:'jpeg', quality:72})
  await page.keyboard.press('Escape')
  check(!await menu.evaluate(el => el.open) && await trigger.evaluate(el => el === document.activeElement), 'Escape did not close menu and restore focus')
  await trigger.click()
  await menu.getByRole('link', {name:'Operations'}).click()
  check(!await menu.evaluate(el => el.open) && new URL(page.url()).hash === '#operations', 'Menu anchor did not close and navigate')

  const natural = page.getByRole('radio', {name:/Natural/})
  const walnut = page.getByRole('radio', {name:/Walnut/})
  await natural.focus()
  await page.keyboard.press('ArrowRight')
  check(await walnut.isChecked(), 'Keyboard did not select Walnut')
  check(await page.getByText('Walnut · PHP 520', {exact:true}).isVisible(), 'Walnut recorded price missing')
  check(await page.locator('img[src="/catalog/tray-walnut.webp"]').evaluate(el => getComputedStyle(el).opacity === '1'), 'Walnut illustration missing')
  check(await walnut.evaluate(el => getComputedStyle(el.nextElementSibling).outlineStyle === 'solid'), 'Finish focus is not visible')
  await page.keyboard.press('ArrowLeft')
  check(await natural.isChecked() && await page.getByText('Natural · PHP 450', {exact:true}).isVisible(), 'Natural selection did not recover')

  for (const details of await page.locator('section#questions details').all()) {
    await details.locator('summary').focus()
    await page.keyboard.press('Space')
    check(await details.evaluate(el => el.open), 'FAQ did not open')
    await page.keyboard.press('Enter')
    check(!await details.evaluate(el => el.open), 'FAQ did not close')
  }
  const oldRoute = await page.request.get(base + '/roadmap', {maxRedirects:0})
  check(oldRoute.status() === 308 && new URL(oldRoute.headers().location, base).pathname === '/', 'Old route redirect changed')

  const noScript = await page.context().browser().newContext({javaScriptEnabled:false, viewport:{width:390,height:844}})
  try {
    const fallback = await noScript.newPage()
    await fallback.goto(base)
    const noScriptMenu = fallback.locator('header details')
    await noScriptMenu.locator('summary').click()
    check(await noScriptMenu.evaluate(el => el.open), 'Mobile menu requires JavaScript')
    await noScriptMenu.locator('summary').click()
    await fallback.locator('label[for="finish-walnut"]').click()
    check(await fallback.getByRole('radio', {name:/Walnut/}).isChecked(), 'Finish label did not select Walnut')
    check(await fallback.getByText('Walnut · PHP 520', {exact:true}).isVisible(), 'Finish preview requires JavaScript')
    await fallback.getByText('Will I be charged?').click()
    check(await fallback.getByText('No. Payment and shipping are simulated. No payment is collected and nothing ships.').isVisible(), 'FAQ requires JavaScript')
    await fallback.getByRole('link', {name:/View product in Store/}).click()
    await fallback.waitForURL(base + '/store/desk-tray')
    await fallback.getByRole('heading', {name:'Desk tray'}).waitFor()
    await fallback.goto(base)
    await fallback.getByRole('link', {name:'Try the demo store'}).first().click()
    await fallback.waitForURL(base + '/store')
    await fallback.getByRole('heading', {name:'Desk tray'}).waitFor()
    await fallback.getByText('Not available to order in this demo').waitFor()
  } finally { await noScript.close() }

  await page.goto(base)
  let delayed = false
  await page.route('**/store**', async route => {
    if (new URL(route.request().url()).pathname === '/store' && !delayed) {
      delayed = true
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
    await route.continue()
  })
  const action = page.getByRole('link', {name:'Try the demo store'}).first()
  const widthBefore = await action.evaluate(el => el.getBoundingClientRect().width)
  await action.click({noWaitAfter:true})
  await page.getByText('Loading the store…').first().waitFor({state:'visible', timeout:2000})
  check(Math.abs((await action.evaluate(el => el.getBoundingClientRect().width)) - widthBefore) < 1, 'Pending feedback changed action width')
  await page.waitForURL(base + '/store')
  await page.unrouteAll({behavior:'wait'})
  check(delayed, 'Navigation was not delayed')
  await page.getByRole('heading', {name:'Desk tray'}).waitFor()

  await page.goto(base)
  let failed = false
  await page.route('**/store**', async route => {
    const request = route.request()
    if (!failed && new URL(request.url()).pathname === '/store' && request.headers().rsc === '1') {
      failed = true
      await route.abort('failed')
    } else await route.continue()
  })
  await page.getByRole('link', {name:'Try the demo store'}).first().click({noWaitAfter:true})
  await page.waitForTimeout(2000)
  const landed = new URL(page.url()).pathname === '/store'
  const studioVisible = await page.getByRole('heading', {name:'Every order. In view.'}).isVisible()
  await page.unrouteAll({behavior:'wait'})
  check(failed, 'No Store navigation request was failed')
  if (!landed) {
    check(studioVisible, 'Failed navigation left neither Store nor retryable Studio visible')
    await page.getByRole('link', {name:'Try the demo store'}).first().click()
    await page.waitForURL(base + '/store')
  }
  await page.getByRole('heading', {name:'Desk tray'}).waitFor()
  return 'Five widths, keyboard menu and finishes, focus, reduced motion, no-JS, redirect, delayed and failed navigation passed'
}
