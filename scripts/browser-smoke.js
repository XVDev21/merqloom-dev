async page => {
  const base = "http://127.0.0.1:18000"
  const screens = "docs/verification/screens/ux001"
  const check = (condition, message) => { if (!condition) throw new Error(message) }
  const reflow = async width => check(
    await page.evaluate(() => document.documentElement.scrollWidth === innerWidth),
    "Horizontal overflow at " + width
  )
  const focus = async locator => check(await locator.evaluate(el => {
    const style = getComputedStyle(el)
    return el === document.activeElement && style.outlineStyle === "solid" && parseFloat(style.outlineWidth) >= 2
  }), "Expected visible keyboard focus")
  const forbidden = /roadmap|in development|December 7|Next\.js|Medusa|supplier fulfillment is planned/i
  const cleanCopy = async () => check(await page.evaluate(pattern => {
    const content = document.body.innerText + ' ' + document.title + ' ' +
      (document.querySelector('meta[name="description"]')?.getAttribute('content') ?? '')
    return !new RegExp(pattern, 'i').test(content) && !document.querySelector('a[href="/roadmap"]')
  }, forbidden.source), "Public copy or metadata contains retired language")

  for (const width of [360, 390, 768, 1280, 1440]) {
    await page.setViewportSize({ width, height: width <= 390 ? 640 : 900 })
    await page.emulateMedia({ reducedMotion: "reduce" })
    await page.goto(base)
    await page.getByRole("heading", { name: "From storefront to fulfillment." }).waitFor()
    await page.getByText("Fictional products. No charges or deliveries.").first().waitFor()
    await cleanCopy()
    await reflow(width)
    const action = page.getByRole("link", { name: "Try the demo store" }).first()
    check(await action.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight), "Demo action is below the first viewport")
    check(await page.evaluate(() => {
      const h = document.querySelector('h1'), css = getComputedStyle(h)
      return h.getBoundingClientRect().height <= parseFloat(css.lineHeight) * 2.1
    }), "Studio heading wraps beyond two lines")
    check(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches &&
      [...document.querySelectorAll("main *, header *, footer *")].every(el => {
        const css = getComputedStyle(el)
        return css.scrollBehavior === "auto" && css.transitionDuration === "0s" && css.animationName === "none"
      })), "Unexpected motion with reduced motion enabled")
    check(await page.evaluate(() => {
      const luminance = color => color.match(/\d+/g).slice(0, 3).map(value => {
        const channel = Number(value) / 255
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
      }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
      return [...document.querySelectorAll("main a, header a, footer a, summary")].every(el => {
        const color = getComputedStyle(el).color
        let surface = el
        while (getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)") surface = surface.parentElement
        const values = [luminance(color), luminance(getComputedStyle(surface).backgroundColor)]
        return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05) >= 4.5
      })
    }), "Studio action text contrast below 4.5:1")
    await page.screenshot({ path: `${screens}/after-studio-${width}.jpg`, type:"jpeg", quality:72, fullPage:true })
    await page.keyboard.press("Tab")
    await focus(page.getByRole("link", { name: "Skip to content" }))
    await page.keyboard.press("Enter")
    await page.keyboard.press("Tab")
    await focus(action)
    await page.keyboard.press("Enter")
    await page.waitForURL(base + "/store")
    await page.getByRole("heading", { name: "Desk tray" }).waitFor()
    await page.getByRole("heading", { name: "Organizer pouch" }).waitFor()
    await cleanCopy()
    await reflow(width)
    await page.getByRole("link", { name: "Merqloom Studio" }).click()
    await page.waitForURL(base + "/")
  }

  const links = await page.locator("a").evaluateAll(elements => elements.map(el => el.getAttribute("href")))
  for (const [index, href] of links.entries()) {
    await page.goto(base)
    const link = page.locator("a").nth(index)
    if (href === "#studio-content") {
      await page.keyboard.press("Tab")
      await focus(link)
      await page.keyboard.press("Enter")
    } else await link.click()
    if (href.startsWith("#")) {
      await page.waitForURL(base + "/" + href)
      check(await page.locator(href).isVisible(), "Missing anchor " + href)
    } else await page.waitForURL(new URL(href, base).href)
  }
  const redirect = await page.request.get(base + '/roadmap', {maxRedirects:0})
  check(redirect.status() === 308 && new URL(redirect.headers().location, base).pathname === '/', "Old roadmap did not permanently redirect")
  await page.goto(base + '/roadmap')
  await page.waitForURL(base + '/')
  await page.goto(base)
  for (const disclosure of await page.locator("summary").all()) {
    await disclosure.focus()
    await focus(disclosure)
    await page.keyboard.press("Space")
    check(await disclosure.evaluate(el => el.parentElement.open), "Disclosure did not expand")
    await page.keyboard.press("Enter")
    check(await disclosure.evaluate(el => !el.parentElement.open), "Disclosure did not collapse")
  }
  const noScript = await page.context().browser().newContext({ javaScriptEnabled: false })
  try {
    const fallback = await noScript.newPage()
    await fallback.goto(base)
    await fallback.getByText('What can I try?', {exact:true}).click()
    check(await fallback.locator('details[open]').count() === 1, 'FAQ needs JavaScript')
    await fallback.getByRole('link', {name:'Try the demo store'}).first().click()
    await fallback.waitForURL(base + '/store')
    await fallback.getByRole('heading', {name:'Desk tray'}).waitFor()
  } finally { await noScript.close() }

  return "Five widths, " + links.length + " Studio links, 308 redirect, keyboard, no-JS and reduced motion passed"
}
