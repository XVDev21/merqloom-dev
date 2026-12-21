// C2-U1: the rendered merchant checklist for every assigned contract body. It needs the temporary harness route
// described in docs/verification/C2-SETUP-UI.md, which is never part of the application.
//   playwright-cli goto 'http://127.0.0.1:8000/c2-harness?case=empty'
//   playwright-cli run-code --filename=scripts/merchant-setup-browser.js
async page => {
  const base = new URL(page.url()).origin
  const cases = ['empty', 'draft', 'phpOnly', 'splitPriceStock', 'unverifiedShipping', 'catalogConfigured', 'operatorRegion',
    'sourceUnknown', 'unmanaged', 'backorder', 'noLocation', 'noDelivery', 'deliveryCurrency', 'groupOnlyPrice', 'unlinkedStock',
    'supplierMappingConflict', 'conditionalDelivery', 'missingLevel']
  const shown = ['empty', 'draft', 'missingLevel', 'operatorRegion', 'catalogConfigured']
  const findings = []
  const errors = []
  const find = message => findings.push(message)
  const overflow = surface => surface.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
  const beyond = (surface, selector) => surface.evaluate(query => [...document.querySelectorAll(query)]
    .filter(el => el.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
    .slice(0, 4).map(el => `${el.tagName.toLowerCase()}:${Math.round(el.getBoundingClientRect().right)}`), selector)
  const header = new Set()
  const open = async (surface, name, extra = '') => {
    await surface.goto(`${base}/c2-harness?case=${name}${extra}`)
    await surface.getByRole('heading', { name: 'Shop checks' }).waitFor()
  }
  // Every visible text in the panel against the nearest painted background.
  const contrast = surface => surface.evaluate(() => {
    const channels = color => color.match(/[\d.]+/g).map(Number)
    const luminance = color => channels(color).slice(0, 3).map(v => v / 255)
      .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0)
    const background = el => {
      for (; el; el = el.parentElement) {
        const color = getComputedStyle(el).backgroundColor
        if (channels(color)[3] !== 0) return color
      }
      return 'rgb(255, 255, 255)'
    }
    const low = []
    for (const el of document.querySelectorAll('main *')) {
      if (!el.checkVisibility() || ![...el.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())) continue
      const [a, b] = [luminance(getComputedStyle(el).color), luminance(background(el))].sort((x, y) => y - x)
      const ratio = (a + .05) / (b + .05)
      if (ratio < 4.5) low.push(`"${el.textContent.trim().slice(0, 30)}" ${ratio.toFixed(2)}`)
    }
    return low
  })

  page.on('pageerror', error => errors.push(String(error)))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })

  for (const scheme of ['light', 'dark']) {
    // No appearance choice is stored, so the page follows the system setting.
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    for (const name of cases) {
      await open(page, name)
      for (const width of [320, 390, 768, 1280, 1440]) {
        await page.setViewportSize({ width, height: 900 })
        if (await overflow(page)) find(`${name} ${scheme} ${width}: horizontal overflow`)
        if (shown.includes(name) && (width === 390 || width === 1280)) {
          await page.screenshot({ path: `.playwright-cli/c2-${name}-${scheme}-${width}.png`, fullPage: true })
        }
      }
      const low = await contrast(page)
      if (low.length) find(`${name} ${scheme}: low contrast ${low.slice(0, 3).join(', ')}`)
      await page.locator('main summary').click()
      const opened = await contrast(page)
      if (opened.length) find(`${name} ${scheme} completed: low contrast ${opened.slice(0, 3).join(', ')}`)
      const small = await page.locator('main a, main button, main summary').evaluateAll(all =>
        all.filter(el => el.checkVisibility() && el.getBoundingClientRect().height < 44).map(el => el.textContent.trim()))
      if (small.length) find(`${name}: controls under 44px: ${small.join(', ')}`)
    }
  }
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })

  // 200% text size, with every check open.
  for (const name of cases) {
    await open(page, name)
    await page.locator('main summary').click()
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
      // The panel is judged on its own; the shared merchant header is reported separately.
      const wide = await beyond(page, 'main *')
      if (wide.length) find(`${name} ${width} at 200% text: panel overflow ${wide.join(' ')}`)
      if ((await beyond(page, 'header *')).length) header.add(width)
      if (name === 'missingLevel' && width === 390) await page.screenshot({ path: '.playwright-cli/c2-missingLevel-200-390.png', fullPage: true })
    }
  }

  // The same header on an existing merchant page, without the panel.
  await page.goto(base + '/sign-in')
  await page.locator('main h1').waitFor()
  await page.setViewportSize({ width: 320, height: 900 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  const existing = (await beyond(page, 'header *')).length > 0

  // Keyboard: each control in order shows a focus outline, and Enter opens the completed checks.
  await page.setViewportSize({ width: 1280, height: 900 })
  await open(page, 'missingLevel')
  await page.locator('main h1').click()
  for (const expected of ['Completed checks', 'Refresh checks']) {
    await page.keyboard.press('Tab')
    const focus = await page.evaluate(() => {
      const css = getComputedStyle(document.activeElement)
      return { text: document.activeElement.textContent.trim(), outline: css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) >= 2 }
    })
    if (!focus.text.startsWith(expected) || !focus.outline) find(`keyboard: expected visible focus on ${expected}, got ${focus.text}`)
    if (expected === 'Completed checks') {
      await page.keyboard.press('Enter')
      if (!await page.getByRole('heading', { name: 'Shop name' }).isVisible()) find('keyboard: Enter did not open completed checks')
      await page.keyboard.press('Enter')
    }
  }

  // Motion follows the preference.
  const duration = () => page.getByRole('button', { name: 'Refresh checks' }).evaluate(el => getComputedStyle(el).transitionDuration)
  if (parseFloat(await duration()) > .001) find('reduced motion: action still animates ' + await duration())

  // C2-Products P1: no merchant body shows an Admin destination, with or without an origin in the environment. The old action
  // links are gone, and an operator step carries exactly one request (the guide text), never a form or a link.
  const adminText = /:19000\b|(?<![\w.\-/])\/(?:app|admin)(?=[\/"'\\?#\s<)]|$)/i
  for (const bad of ['<a href="/app/products">', 'http://127.0.0.1:19000/app/login', '/admin']) if (!adminText.test(bad)) find('Admin matcher missed ' + bad)
  for (const fine of ['/_next/static/chunks/app/layout-1.js', 'Open the app today', '/onboarding?app=1']) if (adminText.test(fine)) find('Admin matcher flagged ' + fine)
  for (const name of cases) {
    for (const extra of ['', '&admin=none']) {
      await open(page, name, extra)
      const html = await page.content()
      const hit = html.match(adminText)
      if (hit) find(`${name}${extra}: Admin destination ${JSON.stringify(html.slice(Math.max(0, hit.index - 30), hit.index + 40))}`)
      if (await page.locator('main a[href*="/app/"], main a[href^="http"]').count()) find(`${name}${extra}: external or Admin link shown`)
      if (await page.getByRole('link', { name: /^Open (Products|Inventory)|^Manage products/ }).count()) find(`${name}${extra}: old Admin action shown`)
      if (/Admin/.test(await page.locator('main').innerText())) find(`${name}${extra}: the word Admin is shown to the merchant`)
      if (await page.locator('main form').count() !== 1) find(`${name}${extra}: expected only the Refresh checks form`)
    }
  }

  // No JavaScript: the next step reads and the completed checks open natively.
  const context = await page.context().browser().newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } })
  try {
    const surface = await context.newPage()
    await open(surface, 'missingLevel')
    if (!await surface.getByRole('heading', { name: 'Next step: Stock' }).isVisible()) find('no JS: next step missing')
    if (await surface.getByRole('heading', { name: 'Shop name' }).isVisible()) find('no JS: completed checks start open')
    await surface.locator('main summary').click()
    if (!await surface.getByRole('heading', { name: 'Shop name' }).isVisible()) find('no JS: completed checks did not open')
    if (await surface.locator('main form').getAttribute('action') !== '/onboarding') find('no JS: refresh target')
  } finally { await context.close() }

  if (errors.length) find('page errors: ' + errors.slice(0, 3).join(' | '))
  if (findings.length) throw new Error(`${findings.length} findings\n` + findings.slice(0, 20).join('\n'))
  return `merchant setup: ${cases.length} bodies passed; shared header overflows at 200% text at ${[...header].join(', ') || 'no width'}; same on /sign-in: ${existing}`
}
