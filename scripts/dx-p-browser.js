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
  const measure = surface => surface.evaluate(() => {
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
  const fill = async (surface, email) => {
    await surface.getByLabel('Business name').fill('Synthetic Supply Co')
    await surface.getByLabel('Your name').fill('Test Person')
    await surface.getByLabel('Contact email').fill(email)
    await surface.getByLabel('Country').fill('Philippines')
    await surface.getByLabel('What you supply').fill('Desk accessories')
    await surface.getByLabel('How you fulfil orders').fill('We hold stock and ship in two days.')
  }
  const consent = surface => surface.getByLabel('Merqloom may contact me at this address about this application.')
  const submit = surface => surface.getByRole('button', { name:/^Send application/ })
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
        // With script the form says what is wrong beside each entry, moves focus to the summary and names the field for a screen reader.
        check(await surface.locator('#apply-error').innerText() === 'Check the highlighted entries.', 'the summary is missing')
        check(await surface.locator('#apply-error').evaluate(node => node === document.activeElement), 'focus did not move to the summary')
        check(await surface.locator('#supplier-businessName-error').innerText() === 'Enter business name.', 'no message beside Business name')
        check(await surface.getByLabel('Business name').getAttribute('aria-invalid') === 'true', 'Business name is not marked invalid')
        check((await surface.getByLabel('Business name').getAttribute('aria-describedby')).includes('supplier-businessName-error'), 'the message is not tied to the field')
        check(await surface.locator('#supplier-consent-error').count() === 1, 'no message beside consent')
        await surface.getByLabel('Business name').fill('x')
        await submit(surface).click()
        check(await surface.locator('#supplier-businessName-error').innerText() === 'Use at least 2 characters.', 'no length message')
        await surface.getByLabel('Business name').fill('')
        await surface.getByLabel('Contact email').fill('not-an-address')
        await submit(surface).click()
        check((await surface.locator('#supplier-contactEmail-error').innerText()).startsWith('Enter an email address'), 'no email message')
        await surface.getByLabel('Contact email').fill('')
        check(!posts.length, 'an invalid form was sent')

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
        await surface.keyboard.press('Enter')
        await confirmed(surface)

        // Back shows the form again (the router keeps the page it left, key included). Sending it again is confirmed and stores nothing new,
        // because the backend answers a repeated key and body with the first result. A refresh of the confirmation shows the form, never
        // "received" again (the receipt is single-use).
        await surface.goBack()
        await surface.getByLabel('Business name').waitFor()
        if (await surface.getByLabel('Business name').inputValue() === '') { await fill(surface, 'dxp-keyboard@example.test'); await surface.getByLabel('Anything else (optional)').fill('Synthetic message.'); await consent(surface).check() }
        await submit(surface).click()
        await confirmed(surface)
        await surface.goto(store + apply + '?sent=1')
        await surface.getByLabel('Business name').waitFor()
        check(await surface.getByText('We’ve received your application.').count() === 0, 'a bare ?sent=1 confirmed')
      } finally { await context.close() }

      // Refusals. The browser answers the action route itself (the real backend is not made to refuse), so this checks the page's reaction
      // to the contracted JSON: what was typed stays, the summary and field errors are announced, nothing is stored, and the key rotates
      // after a refusal that saved nothing and stays after an unknown one.
      const answers = [
        ['fields', 400, 'Check the highlighted entries.', true, { contactEmail:'invalid' }],
        ['resent', 409, 'That form was already sent. Review your changes before sending again.', true],
        ['full', 429, 'We can’t take more applications right now. Please try again later.', false],
        ['service', 502, 'We can’t confirm your application was received. You can send it again.', false],
      ]
      for (const [code, status, wording, , fieldErrors] of answers) {
        const refusal = await open({ width:390 })
        try {
          await refusal.context.route('**/start/supplier/apply/action', route => route.fulfill({ status, contentType:'application/json',
            body:JSON.stringify({ ok:false, code, retryable:code !== 'full', ...(fieldErrors ? { fieldErrors } : {}) }) }))
          await refusal.surface.goto(store + apply)
          await fill(refusal.surface, 'dxp-refusal@example.test')
          await consent(refusal.surface).check()
          const before = await refusal.surface.locator('input[name=requestKey]').inputValue()
          await submit(refusal.surface).click()
          await refusal.surface.locator('#apply-error').waitFor()
          check(await refusal.surface.locator('#apply-error').innerText() === wording, `${code}: wording was "${await refusal.surface.locator('#apply-error').innerText()}"`)
          check(await refusal.surface.locator('#apply-error').evaluate(node => node === document.activeElement && node.getAttribute('role') === 'alert'), `${code}: not announced`)
          check(path(refusal.surface) === apply, `${code}: the address changed to ${path(refusal.surface)}`)
          check(await refusal.surface.getByLabel('Business name').inputValue() === 'Synthetic Supply Co', `${code}: the business name was lost`)
          check(await refusal.surface.getByLabel('Contact email').inputValue() === 'dxp-refusal@example.test', `${code}: the email was lost`)
          check(await refusal.surface.getByLabel('How you fulfil orders').inputValue() === 'We hold stock and ship in two days.', `${code}: the text was lost`)
          check(await consent(refusal.surface).isChecked(), `${code}: consent was cleared`)
          const after = await refusal.surface.locator('input[name=requestKey]').inputValue()
          if (code === 'service') check(after === before, 'service: the key changed, so a retry would not be deduplicated')
          else check(after !== before, `${code}: the key was kept`)
          check(await submit(refusal.surface).isEnabled(), `${code}: send stays disabled`)
          if (fieldErrors) {
            check(await refusal.surface.getByLabel('Contact email').getAttribute('aria-invalid') === 'true', 'the refused field is not marked invalid')
            check(await refusal.surface.locator('#supplier-contactEmail-error').isVisible(), 'the refused field has no message')
          }
          const kept = await refusal.surface.evaluate(() => JSON.stringify([localStorage, sessionStorage, document.cookie]))
          check(!/Synthetic|dxp-refusal|Philippines/.test(kept), `${code}: typed entries reached storage or a cookie`)
          await shoot(refusal.surface, `supplier-refusal-${code}-390`)
        } finally { await refusal.context.close() }
      }
      // The same neutral wording on the no-JavaScript path, where the refusal arrives as a redirect.
      const plainWords = { full:'We can’t take more applications right now. Please try again later.', resent:'That form was already sent. Review your changes before sending again.' }
      const redirected = await open({ width:390, javaScriptEnabled:false })
      try {
        for (const [code, wording] of Object.entries(plainWords)) {
          await redirected.surface.goto(store + apply + `?error=${code}`)
          check(await redirected.surface.locator('#apply-error').innerText() === wording, `no script, ${code}: wording was "${await redirected.surface.locator('#apply-error').innerText()}"`)
        }
      } finally { await redirected.context.close() }
      // While a send is waiting the button says so and cannot be pressed twice.
      const slow = await open({ width:390 })
      try {
        let calls = 0
        await slow.context.route('**/start/supplier/apply/action', async route => {
          calls += 1; await new Promise(done => setTimeout(done, 1500))
          await route.fulfill({ status:429, contentType:'application/json', body:JSON.stringify({ ok:false, code:'full', retryable:false }) })
        })
        await slow.surface.goto(store + apply)
        await fill(slow.surface, 'dxp-slow@example.test')
        await consent(slow.surface).check()
        await submit(slow.surface).click()
        await slow.surface.getByRole('button', { name:'Sending…' }).waitFor()
        check(await slow.surface.getByRole('button', { name:'Sending…' }).isDisabled(), 'the button can be pressed while sending')
        check(await slow.surface.locator('form').getAttribute('aria-busy') === 'true', 'the form is not marked busy')
        await shoot(slow.surface, 'supplier-sending-390')
        await slow.surface.locator('#apply-error').waitFor()
        check(calls === 1, `the page sent ${calls} requests`)
      } finally { await slow.context.close() }

      const plain = await open({ javaScriptEnabled:false })
      try {
        await plain.surface.goto(store + apply)
        await fill(plain.surface, 'dxp-nojs@example.test')
        await consent(plain.surface).check()
        await submit(plain.surface).click()
        await confirmed(plain.surface)
      } finally { await plain.context.close() }

      // Every width and theme: the Apply button, the form, a refusal and the confirmation.
      const views = [['supplier', '/start/supplier'], ['form', apply], ['refused', apply + '?error=full']]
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
              const measured = await measure(surface)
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

      // The confirmation, for real, at every width and theme (15 views): a synthetic application is sent and the one-time receipt confirms it.
      // One fixture per width, repeated across the three themes. A bare ?sent=1 never confirms and a refresh never confirms again.
      const themes = [['light', { appearance:'light', colorScheme:'dark' }], ['dark', { appearance:'dark', colorScheme:'light' }], ['system', { colorScheme:'dark' }]]
      for (const [width, theme, options] of [320, 390, 768, 1280, 1440].flatMap(width => themes.map(([theme, options]) => [width, theme, options]))) {
        const { context, surface } = await open({ width, reducedMotion:'reduce', ...options })
        try {
          const name = `supplier-sent-${width}-${theme}`
          await surface.goto(store + apply + '?sent=1')
          await surface.getByLabel('Business name').waitFor()
          check(await surface.getByText('We’ve received your application.').count() === 0, `${name}: a bare ?sent=1 confirmed`)
          await fill(surface, `dxp-sent-${width}@example.test`)
          await consent(surface).check()
          await submit(surface).click()
          await confirmed(surface)
          await surface.locator('main h1').waitFor()
          await shoot(surface, name)
          const measured = await measure(surface)
          for (const item of measured.low) findings.push(`${name}: contrast ${item.ratio.toFixed(2)} on "${item.text}"`)
          if (theme === 'light') {
            await surface.evaluate(() => { document.documentElement.style.fontSize = '200%' })
            await shoot(surface, `${name}-text200`)
          }
          await surface.reload()
          check(await surface.getByText('We’ve received your application.').count() === 0, `${name}: a refresh confirmed again`)
        } finally { await context.close() }
      }
    },
  }
  check(phases[phase], `unknown phase ${phase}`)
  await phases[phase]()
  check(!findings.length, `findings: ${findings.join(' | ')}`)
  return { phase }
}
