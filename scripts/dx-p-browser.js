// DX-P browser journeys. scripts/dx-a-runner.mjs --supplier sets globalThis.DXA to { phase } and runs one phase at a time with
// playwright-cli run-code. Disposable stack only: the storefront is on 127.0.0.1:8000 and every entry is synthetic.
async page => {
  const { phase } = globalThis.DXA
  const store = 'http://127.0.0.1:8000'
  const browser = page.context().browser()
  const findings = []
  const check = (value, message) => { if (!value) throw new Error(message) }
  const sizes = { 320:700, 390:844, 768:1024, 1280:800, 1440:900 }
  const apply = '/start/supplier/apply'
  const path = surface => { const url = new URL(surface.url()); return url.pathname + url.search }

  const open = async ({ width = 390, appearance, ...options } = {}) => {
    const context = await browser.newContext({ viewport:{ width, height:sizes[width] }, ...options })
    if (appearance) await context.addInitScript(value => localStorage.setItem('merqloom-appearance', value), appearance)
    const surface = await context.newPage()
    surface.setDefaultTimeout(30000)
    surface.on('pageerror', error => findings.push(`page error at ${surface.url()}: ${error.message}`))
    return { context, surface }
  }
  const shoot = async (surface, name) => {
    const over = await surface.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    if (over > 0) findings.push(`${name}: scrolls ${over}px sideways`)
    await surface.screenshot({ path:`/work/out/${name}.png`, fullPage:true, animations:'disabled' })
  }
  const fill = async (surface, email) => {
    await surface.getByLabel('Business name').fill('Synthetic Supply Co')
    await surface.getByLabel('Your name').fill('Test Person')
    await surface.getByLabel('Contact email').fill(email)
    await surface.getByLabel('Country').fill('Philippines')
    await surface.getByLabel('What you supply').fill('Desk accessories')
    await surface.getByLabel('How you fulfil orders').fill('We hold stock and ship in two days.')
  }
  const consent = surface => surface.getByLabel('Merqloom may contact me at this address about this application.')
  const submit = surface => surface.getByRole('button', { name:'Send application' })
  const confirmed = async surface => {
    await surface.waitForURL(url => url.search === '?sent=1')
    await surface.getByText('We’ve received your application. An operator will review it.').waitFor()
  }

  const phases = {
    // Without the flag there is nothing to find or send.
    async off() {
      const { context, surface } = await open()
      try {
        await surface.goto(store + '/start/supplier')
        check(await surface.locator(`a[href="${apply}"]`).count() === 0, 'the supplier page links to the form')
        check(await surface.getByRole('link', { name:/^Apply/ }).count() === 0, 'the supplier page offers to apply')
        await shoot(surface, 'off-supplier-390')
        const gone = await surface.goto(store + apply)
        check(gone.status() === 404 && await surface.locator('form[action="/start/supplier/apply/action"]').count() === 0, 'the form answered ' + gone.status())
        const sent = await context.request.post(store + apply + '/action', { headers:{ origin:store }, form:{ requestKey:'x' } })
        check(sent.status() === 404, 'the handler answered ' + sent.status())
      } finally { await context.close() }
    },

    async on() {
      const { context, surface } = await open()
      try {
        await surface.goto(store + '/start/supplier')
        await surface.getByRole('link', { name:/^Apply/ }).click()
        await surface.waitForURL(url => url.pathname === apply)
        await surface.getByRole('heading', { level:1, name:'Apply as a supplier' }).waitFor()

        // An empty form stays in the browser: nothing is posted.
        const posts = []
        surface.on('request', request => { if (request.method() === 'POST') posts.push(request.url()) })
        await submit(surface).click()
        await surface.waitForTimeout(500)
        check(path(surface) === apply && !posts.length, 'an empty form was sent')
        check(await surface.locator(':invalid').count() > 0, 'no field is marked invalid')

        // Keyboard only: Tab through the fields in order, Space for consent, Enter to send.
        await surface.getByLabel('Business name').focus()
        const values = ['Synthetic Supply Co', 'Test Person', 'dxp-keyboard@example.test', 'Philippines', 'Desk accessories',
          'We hold stock and ship in two days.', 'Synthetic message.']
        for (const value of values) {
          await surface.keyboard.type(value)
          await surface.keyboard.press('Tab')
        }
        check(await consent(surface).evaluate(node => node === document.activeElement), 'consent is not next in the tab order')
        check(await consent(surface).evaluate(node => parseFloat(getComputedStyle(node).outlineWidth) >= 2), 'no visible focus on consent')
        await surface.keyboard.press('Space')
        await surface.keyboard.press('Tab')
        check(await submit(surface).evaluate(node => node === document.activeElement), 'send is not after consent')
        const sentKey = await surface.locator('input[name=requestKey]').inputValue()
        await surface.keyboard.press('Enter')
        await confirmed(surface)

        // Back loads the form again, filled in, with a new one-time key. Sending it again is confirmed and stores nothing new.
        await surface.goBack()
        await surface.getByLabel('Business name').waitFor()
        check(await surface.locator('input[name=requestKey]').inputValue() !== sentKey, 'Back kept the sent form key')
        await submit(surface).click()
        await confirmed(surface)
      } finally { await context.close() }

      const plain = await open({ javaScriptEnabled:false })
      try {
        await plain.surface.goto(store + apply)
        await fill(plain.surface, 'dxp-nojs@example.test')
        await consent(plain.surface).check()
        await submit(plain.surface).click()
        await confirmed(plain.surface)
      } finally { await plain.context.close() }

      // Every width and theme: the Apply button, the form, a refusal and the confirmation.
      const views = [['supplier', '/start/supplier'], ['form', apply], ['refused', apply + '?error=full'], ['sent', apply + '?sent=1']]
      for (const width of [320, 390, 768, 1280, 1440]) {
        for (const [theme, options] of [['light', { appearance:'light', colorScheme:'dark' }], ['dark', { appearance:'dark', colorScheme:'light' }],
          ['system', { colorScheme:'dark' }]]) {
          const { context, surface } = await open({ width, reducedMotion:'reduce', ...options })
          try {
            for (const [view, address] of views) {
              const name = `supplier-${view}-${width}-${theme}`
              await surface.goto(store + address)
              await surface.locator('main h1').waitFor()
              await shoot(surface, name)
              const measured = await surface.evaluate(() => {
                const parse = value => { const parts = value.match(/[\d.]+/g).map(Number); return value.startsWith('color(') ? parts.slice(0, 3).map(n => n * 255).concat(parts[3] ?? 1) : parts.concat(1).slice(0, 4) }
                const light = rgb => { const [r, g, b] = rgb.slice(0, 3).map(n => { const c = n / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
                const behind = node => { for (let at = node; at; at = at.parentElement) { const colour = parse(getComputedStyle(at).backgroundColor); if (colour[3] > 0.99) return colour } return parse(getComputedStyle(document.body).backgroundColor) }
                const scope = 'main section:first-of-type h1, main section:first-of-type p, main form label, main form small, main form button, main [role=status], main [role=alert]'
                const low = [...document.querySelectorAll(scope)].map(node => {
                  const front = light(parse(getComputedStyle(node).color)), back = light(behind(node))
                  return { text:node.textContent.slice(0, 30), ratio:(Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05) }
                }).filter(item => item.ratio < 4.5)
                const small = [...document.querySelectorAll('main form input:not([type=hidden]):not([type=checkbox]), main form textarea, main form button, main form label[for=supplier-consent], a[href="/start/supplier/apply"]')]
                  .filter(node => Math.round(node.getBoundingClientRect().height) < 44).length
                return { low, small }
              })
              for (const item of measured.low) findings.push(`${name}: contrast ${item.ratio.toFixed(2)} on "${item.text}"`)
              if (measured.small) findings.push(`${name}: ${measured.small} targets under 44px`)
              if (theme === 'light' && view !== 'supplier') {
                await surface.evaluate(() => { document.documentElement.style.fontSize = '200%' })
                // At 200% text no heading word may break inside itself and the page may not scroll sideways (the form's own h1 had no cap).
                const wide = await surface.evaluate(() => {
                  const broken = []
                  for (const heading of document.querySelectorAll('main h1, main h2, main h3')) {
                    if (!heading.getBoundingClientRect().width) continue
                    const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT)
                    for (let node = walker.nextNode(); node; node = walker.nextNode()) for (const match of node.textContent.matchAll(/\S+/g)) {
                      const range = document.createRange(); range.setStart(node, match.index); range.setEnd(node, match.index + match[0].length)
                      if (new Set([...range.getClientRects()].map(rect => Math.round(rect.top / 8))).size > 1) broken.push(match[0])
                    }
                  }
                  return { broken:[...new Set(broken)], over:document.documentElement.scrollWidth - document.documentElement.clientWidth }
                })
                for (const word of wide.broken) findings.push(`${name}: at 200% text a heading breaks inside the word "${word}"`)
                if (wide.over > 0) findings.push(`${name}: at 200% text the page scrolls sideways by ${wide.over}px`)
                await shoot(surface, `${name}-text200`)
              }
            }
          } finally { await context.close() }
        }
      }
    },
  }
  check(phases[phase], `unknown phase ${phase}`)
  await phases[phase]()
  check(!findings.length, `findings: ${findings.join(' | ')}`)
  return { phase }
}
