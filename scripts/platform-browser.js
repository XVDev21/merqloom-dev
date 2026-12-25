// C3-U browser specification: the Platform page `/` and the quote request journey, in the guarded disposable runtime only.
// The combined runner (scripts/c3-runner.mjs, Opus) sets the backend and storefront profile for the phase, then runs
//   playwright-cli run-code --filename=/work/scripts/platform-browser.js
// with globalThis.C3 = { phase, base, control }. `base` is http://127.0.0.1:8000. `control` is the runner's JSON endpoint,
// http://127.0.0.1:19102: /applicant, /operator, /fault, /window, /expire, /revoke, /attempt-ttl, /state. Only synthetic data is used.
//
// Phases and profiles (off = no quote proof anywhere; on = proof on both sides; storefront-only = storefront flag on, backend off):
//   platform-off      off              The public page with the proof off: content, removals, destinations, one action, render matrix,
//                                      the quote route answering 404.
//   platform-on       on               The public page with the proof on: the quote action, the synthetic offer, destinations, matrix.
//   quote-journey     on               The form, field errors, success, status, two states of the page at every width and theme,
//                                      the operator `contacted` step, a withdraw, a no-JavaScript submit and withdraw.
//   quote-outcomes    on               Each closed outcome in plain words (quoted, declined, no-response), and a new request after one.
//   quote-limit       on               The rolling limit: three requests, then no form and the time; a moved window brings the form back.
//   quote-uncertain   on               A lost reply whose request landed (the status is the truth, no retry record), a 503 before the
//                                      server (the retry screen, the five-minute key, one request after the retry), a lost withdraw,
//                                      the view down.
//   quote-conflict    on               Two tabs, and a stale withdraw after the operator moved the request.
//   quote-expiry      on               An expired session, then sign-out and Back.
//   quote-service     storefront-only  The service problem panel, with no stale data.
//   quote-revoked     on               Last phase: a revoked applicant sees that shop access is unavailable. It is final.
async page => {
  const { phase, base, control } = globalThis.C3
  const findings = []
  const find = message => findings.push(message)
  const expect = (value, message) => { if (!value) find(message) }
  const requests = []
  const onRequest = request => requests.push({ url: request.url(), method: request.method(), type: request.resourceType() })
  const onError = error => find('page error: ' + String(error.message).slice(0, 120))
  page.on('request', onRequest)
  page.on('pageerror', onError)

  const ctl = async (path, data) => {
    const response = data === undefined ? await page.request.get(control + path) : await page.request.post(control + path, { data })
    return response.json()
  }
  const open = async (path, target = page) => {
    const response = await target.goto(base + path)
    await target.locator('h1').first().waitFor()
    return response
  }
  const bodyText = async (target = page) => (await target.locator('body').innerText()).replaceAll('\u00a0', ' ').replace(/\s+/g, ' ')
  const heading = async (target = page) => (await target.locator('h1').first().innerText()).trim()
  const signIn = async applicant => {
    await open('/sign-in')
    await page.getByLabel('Email address').fill(applicant.email)
    await page.getByLabel('Password', { exact: true }).fill(applicant.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    try { await page.waitForURL(/\/onboarding/) } catch { find(`${phase}: sign-in did not reach onboarding (at ${page.url()})`) }
  }
  const freshApplicant = async () => { const applicant = await ctl('/applicant', {}); await page.context().clearCookies(); await signIn(applicant); return applicant }
  const listed = {
    businessName: 'Halo Desk Goods',
    productSummary: 'Small-batch timber desk accessories in two finishes.',
    catalogSize: '1-10', stockSource: 'held', launchWindow: '1-3-months', note: 'First line\nSecond line',
  }
  const fill = async (target, values = {}, { consent = true } = {}) => {
    const v = { ...listed, ...values }
    await target.getByLabel('Business name').fill(v.businessName)
    await target.getByLabel('What do you sell?').fill(v.productSummary)
    // A fresh form starts on the disabled placeholder, which cannot be selected; an empty value leaves it there.
    if (v.catalogSize) await target.getByLabel('How many products do you expect to list?').selectOption(v.catalogSize)
    if (v.stockSource) await target.getByLabel('Where does your stock come from?').selectOption(v.stockSource)
    if (v.launchWindow) await target.getByLabel('When would you like to open?').selectOption(v.launchWindow)
    await target.getByLabel(/Anything else we should know/).fill(v.note)
    if (consent) await target.getByLabel(/Merqloom may contact me at this address/).check()
  }
  const send = async (target = page) => target.getByRole('button', { name: 'Send request', exact: true }).click()
  const submitRequest = async (values, target = page) => {
    await open('/onboarding/quote', target)
    await fill(target, values)
    await send(target)
    await target.getByRole('heading', { level: 1, name: 'Request received' }).waitFor()
  }
  const state = async () => (await ctl('/state')).requests

  // --- Shared checks ---------------------------------------------------------------------------------------------------
  const luminance = rgb => { const [r, g, b] = rgb.map(value => { const s = value / 255; return s <= .03928 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4 }); return .2126 * r + .7152 * g + .0722 * b }
  const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + .05) / (y + .05) }
  const widths = [320, 390, 768, 1280, 1440]
  // Colour transitions run after a theme or width change; measuring mid-fade reads a blend. Wait for every running animation and transition.
  const settle = async () => {
    // A hidden tab never fires animation frames, so this wait is capped too.
    await page.evaluate(() => new Promise(resolve => { setTimeout(resolve, 1000); requestAnimationFrame(() => requestAnimationFrame(resolve)) }))
    // Only finite, running animations can settle; an infinite or paused one never would. The wait is capped, and the cap is a finding.
    const capped = await page.evaluate(() => {
      const finite = document.getAnimations().filter(animation => animation.playState === 'running' && Number.isFinite(animation.effect?.getComputedTiming().endTime))
      const name = animation => (animation.animationName ?? animation.transitionProperty ?? 'animation') + ' on ' + (animation.effect?.target?.tagName ?? '?').toLowerCase() + ' "' + (animation.effect?.target?.textContent ?? '').trim().slice(0, 30) + '"'
      return Promise.race([
        Promise.all(finite.map(animation => animation.finished.catch(() => {}))).then(() => []),
        new Promise(resolve => setTimeout(() => resolve(finite.filter(animation => animation.playState === 'running').map(name)), 2000)),
      ])
    })
    expect(capped.length === 0, `${phase}: still running after 2 s: ${capped.slice(0, 5).join('; ')}`)
  }
  // Every width, light, dark and system: no horizontal overflow, text contrast, 44px targets. Reduced motion and 200% text follow.
  const matrix = async label => {
    const start = page.viewportSize()
    // Content inside a closed <details> is not rendered, so its colour transitions never advance and read as a frozen blend.
    // Open the page's own disclosures so what a reader can open is measured as rendered.
    await page.evaluate(() => document.querySelectorAll('main details').forEach(details => { details.open = true }))
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme })
      for (const mode of ['system', 'light', 'dark']) {
        await page.evaluate(value => { document.documentElement.dataset.appearance = value }, mode)
        await settle()
        const effective = mode === 'system' ? scheme : mode
        // The explicit modes ignore the system scheme, so test each once.
        if (mode !== 'system' && scheme !== (mode === 'light' ? 'light' : 'dark')) continue
        for (const width of widths) {
          await page.setViewportSize({ width, height: 900 })
          await settle()
          const result = await page.evaluate(() => {
            const parse = value => (value.match(/[\d.]+/g) ?? []).slice(0, 4).map(Number)
            const opaque = node => { const bg = parse(getComputedStyle(node).backgroundColor); return bg.length === 3 || bg[3] > 0.99 ? bg.slice(0, 3) : null }
            // What is painted behind the text: the first opaque background under its centre, topmost first. Ancestors alone are wrong for an
            // overlay (the header is not inside the hero band it lies over, so its ancestors read the page canvas), and right for everything else.
            // The element's own descendants are skipped because they are its text; its own background counts. The ancestor walk is the fallback.
            const backdrop = element => {
              element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
              const box = element.getBoundingClientRect()
              const stack = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2)
              // Only when the element is itself painted at that point. A clipped element (the skip link before it takes focus) is not, and
              // the stack would then show whatever lies under it, so it falls back to its own and its ancestors' backgrounds.
              if (stack.some(node => element.contains(node))) {
                for (const node of stack) {
                  if (node !== element && element.contains(node)) continue
                  const bg = opaque(node)
                  if (bg) return bg
                }
              }
              for (let node = element; node; node = node.parentElement) { const bg = opaque(node); if (bg) return bg }
              return [255, 255, 255]
            }
            const rows = []
            for (const element of document.querySelectorAll('h1,h2,h3,p,li,a,button,label,small,summary,dt,dd,legend,figcaption')) {
              const box = element.getBoundingClientRect()
              const style = getComputedStyle(element)
              if (!box.width || !box.height || style.visibility === 'hidden' || style.display === 'none' || element.closest('[aria-hidden="true"]') || parseFloat(style.opacity) === 0) continue
              const closed = element.closest('details:not([open])')
              if (closed && !(element.tagName === 'SUMMARY' && element.parentElement === closed)) continue
              if (!element.textContent.trim() || element.matches('button:disabled')) continue
              rows.push({ tag: element.tagName.toLowerCase(), text: element.textContent.trim().slice(0, 40), color: parse(style.color).slice(0, 3), bg: backdrop(element), size: parseFloat(style.fontSize), weight: parseInt(style.fontWeight, 10) })
            }
            window.scrollTo({ top: 0, behavior: 'instant' })
            const targets = [...document.querySelectorAll('button:not(:disabled),summary,select,input:not([type=hidden]):not([type=checkbox]),textarea,a.button')]
              .filter(element => { const box = element.getBoundingClientRect(); return box.width && box.height })
              .map(element => ({ text: (element.textContent || element.name || '').trim().slice(0, 30), height: Math.round(element.getBoundingClientRect().height) })).filter(row => row.height < 44)
            return { over: document.documentElement.scrollWidth - document.documentElement.clientWidth, rows, targets }
          })
          expect(result.over <= 0, `${label} ${width}px ${effective}: horizontal overflow of ${result.over}px`)
          for (const row of result.rows) {
            const large = row.size >= 24 || (row.size >= 18.66 && row.weight >= 700)
            const ratio = contrast(row.color, row.bg)
            expect(ratio >= (large ? 3 : 4.5), `${label} ${width}px ${effective}: contrast ${ratio.toFixed(2)} for "${row.text}"`)
          }
          for (const row of result.targets) find(`${label} ${width}px ${effective}: target under 44px (${row.height}px) "${row.text}"`)
        }
      }
    }
    await page.evaluate(() => { delete document.documentElement.dataset.appearance })
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.reload()
    // Not settled on purpose: under reduced motion nothing may be running even right after the load.
    await page.evaluate(() => new Promise(resolve => { setTimeout(resolve, 1000); requestAnimationFrame(() => requestAnimationFrame(resolve)) }))
    const running = await page.evaluate(() => document.getAnimations().filter(animation => animation.playState !== 'finished').length)
    expect(running === 0, `${label}: ${running} animations run under reduced motion`)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await page.addStyleTag({ content: 'html{font-size:200% !important}' })
      await settle()
      const found = await page.evaluate(() => {
        const edge = document.documentElement.clientWidth
        const wide = [...document.body.querySelectorAll('*')].map(element => ({ element, box: element.getBoundingClientRect() }))
          .filter(row => row.box.width && row.box.right > edge + 0.5).sort((x, y) => y.box.right - x.box.right).slice(0, 3)
          .map(row => `${row.element.tagName.toLowerCase()}.${String(row.element.className).slice(0, 40)} right=${Math.round(row.box.right)} "${row.element.textContent.trim().slice(0, 30)}"`)
        return { over: document.documentElement.scrollWidth - edge, wide }
      })
      expect(found.over <= 0, `${label} ${width}px at 200% text: horizontal overflow of ${found.over}px; widest: ${found.wide.join(' | ')}`)
      await page.reload()
    }
    await page.setViewportSize(start ?? { width: 1280, height: 900 })
    await page.emulateMedia({ colorScheme: null })
  }
  // Keyboard: every focus stop shows a visible ring, and nothing gets trapped.
  const keyboard = async label => {
    await page.reload()
    const stops = []
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('Tab')
      const stop = await page.evaluate(() => { const element = document.activeElement; if (!element || element === document.body) return null; const style = getComputedStyle(element); return { name: element.getAttribute('name') || element.tagName.toLowerCase(), ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2 } })
      if (!stop) break
      stops.push(stop)
    }
    expect(stops.length > 3, `${label}: keyboard reached only ${stops.length} stops`)
    for (const stop of stops) expect(stop.ring, `${label}: no visible focus ring on ${stop.name}`)
  }

  // --- The public page -------------------------------------------------------------------------------------------------
  const removed = /Illustrative|composite|PHP|Order study|order study|Recorded order|Fulfillment|fulfillment sheet|example-order|\/studio\/|Mara Santos|Eli Rivera|Nina Flores/
  const wording = /\bdemo\b|fictional|simulat|\bsample\b|not (?:yet )?available|coming soon|\bnot yet\b|testimonial|Studio/i
  // DX-1: the Light and Dark switch changes the page, also against the operating system, and nothing overrides the scheme on its own.
  const themeSwitch = async (label, path) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const surface = () => page.evaluate(() => ({ appearance: document.documentElement.dataset.appearance, canvas: getComputedStyle(document.querySelector('#site-top')).backgroundColor, hero: getComputedStyle(document.querySelector('main section')).backgroundImage.slice(0, 60), rogue: [...document.querySelectorAll('*')].filter(el => getComputedStyle(el).colorScheme !== getComputedStyle(document.documentElement).colorScheme).slice(0, 3).map(el => el.tagName + '.' + el.className) }))
    for (const os of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: os })
      await open(path)
      await page.evaluate(() => { localStorage.removeItem('merqloom-appearance'); document.documentElement.dataset.appearance = 'system' })
      const system = await surface()
      for (const choice of ['Dark', 'Light']) {
        await page.locator('header details').filter({ hasText: 'Appearance' }).locator('summary').click()
        await page.getByRole('button', { name: choice, exact: true }).click()
        const now = await surface()
        const want = choice === 'Dark' ? 'rgb(13, 25, 23)' : 'rgb(251, 250, 245)'
        expect(now.appearance === choice.toLowerCase() && now.canvas === want, `${label} ${path}: with the system on ${os}, choosing ${choice} gives ${now.canvas} (${now.appearance}), expected ${want}`)
        expect(now.rogue.length === 0, `${label} ${path}: an element sets its own colour scheme: ${now.rogue.join(', ')}`)
      }
      expect(system.canvas === (os === 'dark' ? 'rgb(13, 25, 23)' : 'rgb(251, 250, 245)'), `${label} ${path}: System does not follow the ${os} system: ${system.canvas}`)
    }
    await page.emulateMedia({ colorScheme: null })
  }
  const publicPage = async proof => {
    const label = `${phase} /`
    const response = await open('/')
    expect(response.status() === 200, `${label}: status ${response.status()}`)
    const text = await bodyText()
    const html = await page.content()
    expect(await page.locator('h1').count() === 1, `${label}: expected one h1`)
    expect(/Sell without holding stock\./.test(text), `${label}: the headline is missing`)
    expect(!removed.test(text) && !removed.test(html), `${label}: removed content is still on the page or in its markup`)
    expect(!/testimonial/i.test(html), `${label}: testimonial markup is present`)
    expect(!wording.test(text.replace(/Example terms for testing only/g, '')), `${label}: demo, simulated or future-only wording is on the page`)
    expect(await page.locator('main svg[role="img"]').count() >= 5, `${label}: expected the hero, story and reason drawings`)
    expect(await page.locator('main img').count() === 0, `${label}: expected no raster picture`)
    const sections = await page.locator('main section[aria-labelledby]').evaluateAll(all => all.map(section => section.id))
    const wanted = ['story', 'why', 'how-it-works', 'features', 'trust', ...(proof ? ['offer'] : []), 'questions', 'closing']
    expect(JSON.stringify(sections) === JSON.stringify(wanted), `${label}: sections ${JSON.stringify(sections)}`)
    // One primary action: one label and one destination, repeated in the hero and the closing section.
    const primary = await page.locator('main a[class*="button"]').evaluateAll(all => all.map(a => [a.textContent.replace(/→/, '').trim(), a.getAttribute('href')]))
    const labels = [...new Set(primary.map(row => row[0]))], targets = [...new Set(primary.map(row => row[1]))]
    expect(primary.length >= 2 && labels.length === 1 && targets.length === 1, `${label}: primary action is not one label and one destination: ${JSON.stringify(primary)}`)
    if (proof) {
      expect(labels[0] === 'Request a quote' && targets[0] === '/sign-in?mode=create', `${label}: proof on, signed out: ${JSON.stringify(primary)}`)
      expect(/You’ll create a merchant account first\./.test(text), `${label}: the account line is missing`)
      expect(/Example terms for testing only/.test(text), `${label}: the synthetic offer is not labelled`)
      expect(!/\bPHP\b|\$|₱/.test(text), `${label}: a currency amount is on the page`)
    } else {
      expect(labels[0] === 'Start your shop' && targets[0] === '/sign-in?mode=create', `${label}: proof off, signed out: ${JSON.stringify(primary)}`)
      expect(!/Request a quote|Example terms|business days|You’ll create a merchant account first/.test(text), `${label}: quote content shows with the proof off`)
    }
    // Live destination check: every link and form action answers, nothing is mail, phone or external, every anchor has a target.
    const found = await page.locator('a[href],form[action]').evaluateAll(all => all.map(element => element.getAttribute('href') ?? element.getAttribute('action')))
    const approvedExternal = []
    for (const destination of new Set(found)) {
      if (/^(mailto|tel|sms):/i.test(destination)) { find(`${label}: ${destination} is a mail or phone link`); continue }
      if (/^[a-z][a-z0-9+.-]*:/i.test(destination) || destination.startsWith('//')) { expect(approvedExternal.includes(destination), `${label}: external destination ${destination}`); continue }
      if (destination.startsWith('#')) { expect(await page.locator(destination).count() === 1, `${label}: anchor ${destination} has no target`); continue }
      const answer = await page.request.get(base + destination, { maxRedirects: 0 })
      if (['/onboarding', '/onboarding/quote'].includes(destination)) expect([302, 303, 307, 308].includes(answer.status()) && new URL(answer.headers().location, base).pathname === '/sign-in', `${label}: ${destination} answered ${answer.status()}`)
      else expect(answer.status() === 200, `${label}: ${destination} answered ${answer.status()}`)
    }
    // The page reads no quote data and sets nothing of its own.
    const quoteCalls = requests.filter(request => /quote-request|\/merchant\/applicant/.test(request.url))
    expect(quoteCalls.length === 0, `${label}: the public page called ${quoteCalls.length} applicant or quote endpoint(s)`)
    const cookies = await page.context().cookies(base)
    expect(!cookies.some(cookie => /quote|attempt/i.test(cookie.name)), `${label}: a quote cookie exists on the public page`)
    // The mobile menu keeps the shared header behaviour.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    const menu = page.locator('header details').filter({ hasText: 'Menu' })
    await menu.locator('summary').focus()
    await page.keyboard.press('Enter')
    expect(await menu.evaluate(el => el.open), `${label}: the menu did not open from the keyboard`)
    const items = await menu.locator('nav a').evaluateAll(all => all.map(a => a.textContent.replace(/\s+/g, ' ').trim()))
    expect(!items.some(item => /Order study/.test(item)) && items.includes('How it works') && items.some(item => /Explore the store/.test(item)), `${label}: menu items ${JSON.stringify(items)}`)
    await page.keyboard.press('Escape')
    expect(await menu.locator('summary').evaluate(el => el === document.activeElement && !el.parentElement.open), `${label}: Escape did not close the menu and restore focus`)
    await menu.locator('summary').click()
    await menu.getByRole('link', { name: 'How it works' }).click()
    expect(!await menu.evaluate(el => el.open) && new URL(page.url()).hash === '#how-it-works', `${label}: the menu anchor did not close the menu and navigate`)
    await page.setViewportSize({ width: 1280, height: 900 })
    await open('/')
    await themeSwitch(label, '/')
    for (const path of ['/start', '/start/merchant', '/start/supplier']) {
      const response = await open(path)
      expect(response.status() === 200, `${label} ${path}: status ${response.status()}`)
      expect(await page.locator('h1').count() === 1 && !wording.test((await bodyText()).replace(/Example terms for testing only/g, '')), `${label} ${path}: heading count or wording`)
      await themeSwitch(label, path)
      await matrix(`${label} ${path}`)
    }
    await open('/')
    await keyboard(label)
    await matrix(label)
  }

  // --- The quote journey ---------------------------------------------------------------------------------------------------
  const authorizedHeaders = response => {
    const headers = response.headers()
    return /no-store/.test(headers['cache-control'] ?? '')
  }
  const phases = {
    'platform-off': async () => {
      await publicPage(false)
      // Signed in with the proof off, the quote route does not exist and the public page offers no way to it.
      await freshApplicant()
      // Checked without navigating: Chrome replaces an empty 404 page with its own error page, which would interrupt the next load.
      const closed = await page.request.get(base + '/onboarding/quote', { maxRedirects: 0 })
      expect(closed.status() === 404, `${phase}: /onboarding/quote answered ${closed.status()} with the proof off`)
      await open('/')
      const text = await bodyText()
      expect(/Resume shop setup/.test(text) && !/Request a quote/.test(text), `${phase}: the signed-in page does not resume setup`)
      expect(await page.locator('main a[class*="button"]').first().getAttribute('href') === '/onboarding', `${phase}: signed in, the action does not go to /onboarding`)
    },
    'platform-on': async () => {
      await publicPage(true)
      await freshApplicant()
      await open('/')
      const primary = await page.locator('main a[class*="button"]').evaluateAll(all => [...new Set(all.map(a => a.getAttribute('href')))])
      expect(JSON.stringify(primary) === JSON.stringify(['/onboarding/quote']), `${phase}: signed in, the action goes to ${JSON.stringify(primary)}`)
      expect(!/create a merchant account first/i.test(await bodyText()), `${phase}: a signed-in visitor is told to create an account`)
      await page.locator('main a[class*="button"]').first().click()
      await page.waitForURL(/\/onboarding\/quote/)
      expect(await heading() === 'Request a quote', `${phase}: the action did not open the quote form`)
    },
    'quote-journey': async () => {
      await freshApplicant()
      // The onboarding card, then the form.
      await open('/onboarding')
      const card = page.locator('section[aria-labelledby="quote-card"]')
      expect(await card.count() === 1, `${phase}: the onboarding Quote card is missing`)
      expect(/Ask for a quote for assisted setup\./.test(await card.innerText()), `${phase}: the card does not offer a quote`)
      await card.getByRole('link', { name: 'Request a quote' }).click()
      await page.waitForURL(/\/onboarding\/quote$/)
      const response = await open('/onboarding/quote')
      expect(authorizedHeaders(response), `${phase}: the quote page is cacheable`)
      expect(await page.locator('meta[name="robots"][content*="noindex"]').count() === 1, `${phase}: the quote page is indexable`)
      expect(await page.title() === 'Quote request | Merqloom', `${phase}: title ${await page.title()}`)
      let text = await bodyText()
      expect(/A quote request doesn’t assign a store, publish anything, take payment or create a commitment\./.test(text), `${phase}: the non-commitment sentence is missing`)
      expect(/We’ll use your account email address: \S+@\S+/.test(text), `${phase}: the contact address is missing`)
      await matrix(`${phase} none`)
      await keyboard(`${phase} none`)
      // Field errors come from the server: turn off the browser's own validation so the server's rules are exercised.
      await open('/onboarding/quote')
      await page.evaluate(() => { document.querySelector('#quote-businessName').form.noValidate = true })
      await fill(page, { businessName: 'H', productSummary: 'short', catalogSize: '', stockSource: '', launchWindow: '' }, { consent: false })
      await send()
      await page.getByText('Check these fields').waitFor()
      text = await bodyText()
      expect(/Enter your business name, 2 to 80 characters\./.test(text) && /Describe what you sell in 10 to 280 characters\./.test(text) && /Tick the box so we know we may contact you\./.test(text), `${phase}: field messages are missing`)
      // The three selects were left on the placeholder: the action sends '' and the server names each one.
      for (const select of ['catalogSize', 'stockSource', 'launchWindow']) {
        const message = await page.locator(`#quote-${select}-error`).innerText().catch(() => '')
        expect(/Choose one\./.test(message), `${phase}: ${select} has no "Choose one." message (got ${JSON.stringify(message)})`)
      }
      expect(await page.getByRole('alert').filter({ hasText: 'Check these fields' }).evaluate(el => el === document.activeElement || el.contains(document.activeElement)), `${phase}: the summary did not take focus`)
      expect(await page.getByLabel('Business name').inputValue() === 'H' && await page.getByLabel('What do you sell?').inputValue() === 'short', `${phase}: typed input was lost`)
      expect(await page.getByLabel('Business name').getAttribute('aria-invalid') === 'true', `${phase}: the field is not marked invalid`)
      await page.getByRole('link', { name: 'Business name' }).click()
      expect(await page.getByLabel('Business name').evaluate(el => el === document.activeElement), `${phase}: the summary link did not reach its field`)
      await matrix(`${phase} errors`)
      // A valid request: pending state keeps the button size, then the status.
      await open('/onboarding/quote')
      await fill(page)
      const before = await page.getByRole('button', { name: 'Send request' }).boundingBox()
      await ctl('/fault', { mode: 'slow', route: 'submit' })
      await send()
      await page.getByRole('button', { name: /Sending/ }).waitFor({ timeout: 4000 }).catch(() => find(`${phase}: no pending label while waiting`))
      const during = await page.getByRole('button', { name: /Sending/ }).boundingBox()
      expect(during && before && Math.abs(during.width - before.width) < 1 && Math.abs(during.height - before.height) < 1, `${phase}: the button changed size while pending`)
      expect(await page.getByRole('button', { name: /Sending/ }).isDisabled(), `${phase}: the pending button is not disabled`)
      await page.getByRole('heading', { level: 1, name: 'Request received' }).waitFor({ timeout: 30000 })
      text = await bodyText()
      expect(/Submitted \d{1,2} [A-Z][a-z]+ \d{4}\./.test(text) && /Halo Desk Goods/.test(text) && /1 to 10 products/.test(text), `${phase}: the status summary is missing`)
      expect(!/mqr_|revision/i.test(text), `${phase}: an identifier or revision is visible`)
      expect(JSON.stringify((await state()).map(row => row.status)) === '["open"]', `${phase}: state ${JSON.stringify(await state())}`)
      expect(await page.getByLabel('Business name').count() === 0, `${phase}: the form shows beside an open request`)
      await matrix(`${phase} open`)
      // The operator contacts the applicant between page loads.
      await ctl('/operator', { action: 'contacted' })
      await page.reload()
      expect(await heading() === 'We contacted you' && /We contacted you on \d{1,2} [A-Z][a-z]+ \d{4}\./.test(await bodyText()), `${phase}: the contacted state is not shown`)
      await matrix(`${phase} contacted`)
      // Withdraw: a native confirmation, then final.
      const details = page.locator('details', { hasText: 'Withdraw this request' })
      expect(!await details.evaluate(el => el.open), `${phase}: the withdraw confirmation starts open`)
      await details.locator('summary').click()
      expect(/Withdrawing closes this request for good\. A later request counts toward the limit of three requests in 24 hours\./.test(await details.innerText()), `${phase}: the withdraw warning is missing`)
      await details.getByRole('button', { name: 'Withdraw request' }).click()
      await page.getByRole('heading', { level: 1, name: 'Request closed' }).waitFor()
      expect(/You withdrew this request\./.test(await bodyText()), `${phase}: the withdrawn outcome is missing`)
      expect(JSON.stringify((await state()).map(row => [row.status, row.closeReason])) === '[["closed","withdrawn"]]', `${phase}: state after withdraw ${JSON.stringify(await state())}`)
      expect(await page.getByLabel('Business name').count() === 1, `${phase}: no new form after a closed request`)
      await matrix(`${phase} closed`)
      // No JavaScript: the same submit and withdraw work as plain forms.
      const browser = page.context().browser()
      if (browser) {
        const plain = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() })
        const bare = await plain.newPage()
        await submitRequest({ businessName: 'Halo Plain Goods' }, bare)
        expect(/Halo Plain Goods/.test(await bodyText(bare)), `${phase} no-JS: the status does not show the request`)
        await bare.locator('summary', { hasText: 'Withdraw this request' }).click()
        await bare.getByRole('button', { name: 'Withdraw request' }).click()
        await bare.getByRole('heading', { level: 1, name: 'Request closed' }).waitFor()
        // No-JS field errors keep the typed input.
        await open('/onboarding/quote', bare)
        await bare.getByLabel('Business name').fill('H')
        await bare.getByLabel('What do you sell?').fill('Small-batch timber desk accessories.')
        await bare.getByRole('button', { name: 'Send request', exact: true }).click()
        const stayed = await bare.getByLabel('Business name').inputValue().catch(() => '')
        expect(stayed === 'H' || /Request received/.test(await bodyText(bare)), `${phase} no-JS: the form lost its input (${JSON.stringify(stayed)})`)
        await plain.close()
      } else find(`${phase}: no-JavaScript context unavailable from this runner, so the no-JS submit and withdraw did not run`)
    },
    'quote-outcomes': async () => {
      const words = { quoted: /We replied with a quote\./, declined: /We couldn’t take this request on\./, 'no-response': /We closed this request because we didn’t hear back from you\./ }
      for (const [reason, pattern] of Object.entries(words)) {
        await freshApplicant()
        await submitRequest({ businessName: `Halo ${reason} Goods` })
        if (reason === 'no-response') await ctl('/operator', { action: 'contacted' })
        await ctl('/operator', { action: 'close', reason })
        await page.reload()
        expect(await heading() === 'Request closed' && pattern.test(await bodyText()), `${phase}: ${reason}: ${await heading()}`)
        expect(await page.getByLabel('Business name').count() === 1, `${phase}: ${reason}: no form after the outcome`)
        const onboarding = await (async () => { await open('/onboarding'); return bodyText() })()
        expect(/Quote/.test(onboarding) && pattern.test(onboarding), `${phase}: ${reason}: the onboarding card does not show the outcome`)
        await open('/onboarding/quote')
        await fill(page, { businessName: `Halo again ${reason}` })
        await send()
        await page.getByRole('heading', { level: 1, name: 'Request received' }).waitFor()
      }
    },
    'quote-limit': async () => {
      await freshApplicant()
      for (let i = 1; i <= 3; i++) {
        await submitRequest({ businessName: `Halo limit ${i}` })
        await page.locator('details', { hasText: 'Withdraw this request' }).locator('summary').click()
        await page.getByRole('button', { name: 'Withdraw request' }).click()
        await page.getByRole('heading', { level: 1, name: 'Request closed' }).waitFor()
      }
      await page.reload()
      const text = await bodyText()
      expect(/You’ve reached the limit of three requests in 24 hours\./.test(text) && /You can send another after \d{1,2} [A-Z][a-z]+ \d{4}, \d{1,2}:\d{2} [ap]m \(Asia\/Manila\)\./.test(text), `${phase}: the limit message is missing`)
      expect(!/tomorrow/i.test(text) && await page.getByLabel('Business name').count() === 0, `${phase}: the form shows at the limit, or the message promises tomorrow`)
      await open('/onboarding')
      expect(/You’ve reached the limit of three requests in 24 hours\./.test(await bodyText()) && await page.getByRole('link', { name: 'View your request' }).count() === 1, `${phase}: the onboarding card does not show the limit`)
      await matrix(`${phase} limit`)
      await ctl('/window', { hours: 25 })
      await open('/onboarding/quote')
      expect(await page.getByLabel('Business name').count() === 1, `${phase}: the form did not return after the window moved`)
    },
    'quote-uncertain': async () => {
      await freshApplicant()
      // A lost reply: the request committed. The follow-up read already shows it, so the status is the truth, nothing is uncertain
      // and the retry record is gone.
      await open('/onboarding/quote')
      await fill(page)
      await ctl('/fault', { mode: 'lose', route: 'submit' })
      await send()
      await page.getByRole('heading', { level: 1, name: 'Request received' }).waitFor()
      let text = await bodyText()
      expect(!/We couldn’t confirm your request\./.test(text), `${phase}: a request that landed still says it could not be confirmed`)
      expect((await state()).length === 1, `${phase}: a lost reply left ${(await state()).length} requests`)
      const landed = new URL(page.url()).searchParams.get('attempt')
      expect(!landed || !/Halo|applicant|@/.test(landed), `${phase}: the handle carries request or account data`)
      const cleared = await ctl('/attempt-ttl')
      expect(cleared.count === 0, `${phase}: ${cleared.count} retry record(s) remain after the request landed`)
      await page.locator('details', { hasText: 'Withdraw this request' }).locator('summary').click()
      await page.getByRole('button', { name: 'Withdraw request' }).click()
      await page.getByRole('heading', { level: 1, name: 'Request closed' }).waitFor()
      // A 503 before the request reaches the server: nothing committed, the page says so and the retry creates exactly one request.
      await open('/onboarding/quote')
      await fill(page, { businessName: 'Halo Second Goods' })
      await ctl('/fault', { mode: 'down', route: 'submit' })
      await send()
      await page.getByText('We couldn’t confirm your request.').waitFor()
      text = await bodyText()
      expect(/Sending it again is safe: it will not create a second request\./.test(text) && /Halo Second Goods/.test(text), `${phase}: the retry recap is missing`)
      expect(await page.locator('textarea, select').count() === 0, `${phase}: the retry shows editable fields`)
      const handle = new URL(page.url()).searchParams.get('attempt')
      expect(!!handle && !/Halo|applicant|@/.test(handle), `${phase}: the handle is missing or carries request or account data`)
      const ttl = await ctl('/attempt-ttl')
      expect(ttl.max > 0 && ttl.max <= 300, `${phase}: the attempt key lives ${ttl.max}s`)
      await matrix(`${phase} uncertain`)
      await page.getByRole('button', { name: 'Send the same request again' }).click()
      await page.getByRole('heading', { level: 1, name: 'Request received' }).waitFor()
      expect(JSON.stringify((await state()).map(row => row.status).sort()) === '["closed","open"]', `${phase}: state ${JSON.stringify(await state())}`)
      // A lost withdraw: it committed, so the status shows the truth and nothing is left to retry.
      await ctl('/fault', { mode: 'lose', route: 'withdraw' })
      await page.locator('details', { hasText: 'Withdraw this request' }).locator('summary').click()
      await page.getByRole('button', { name: 'Withdraw request' }).click()
      await page.getByRole('heading', { level: 1, name: 'Request closed' }).waitFor()
      expect(/You withdrew this request\./.test(await bodyText()), `${phase}: a lost withdraw did not show the closed request`)
      // The view down: a plain problem panel, no stale data.
      await ctl('/fault', { mode: 'down', route: 'view' })
      await page.reload()
      text = await bodyText()
      expect(/Quote requests are temporarily unavailable\./.test(text) && !/Halo|@/.test(text), `${phase}: the view-down panel shows data or is missing`)
      await page.getByRole('link', { name: 'Try again' }).click()
      await page.waitForURL(/\/onboarding\/quote/)
      expect(await heading() !== 'Quote requests are temporarily unavailable.', `${phase}: Try again did not recover`)
    },
    'quote-conflict': async () => {
      await freshApplicant()
      const second = await page.context().newPage()
      await open('/onboarding/quote')
      await open('/onboarding/quote', second)
      await fill(page, { businessName: 'Halo Tab One' })
      await fill(second, { businessName: 'Halo Tab Two' })
      await send()
      await page.getByRole('heading', { level: 1, name: 'Request received' }).waitFor()
      await send(second)
      await second.getByRole('heading', { level: 1, name: 'Request received' }).waitFor()
      expect(/This page was out of date\. Here is where your request stands\./.test(await bodyText(second)) && /Halo Tab One/.test(await bodyText(second)), `${phase}: the second tab did not reload the truth`)
      expect((await state()).length === 1, `${phase}: two tabs made ${(await state()).length} requests`)
      // A stale withdraw: the operator moves the request after the page loaded.
      await ctl('/operator', { action: 'contacted' })
      await page.locator('details', { hasText: 'Withdraw this request' }).locator('summary').click()
      await page.getByRole('button', { name: 'Withdraw request' }).click()
      await page.getByText('Your request changed before we could withdraw it. Check the status below.').waitFor()
      expect(await heading() === 'We contacted you', `${phase}: after a stale withdraw the heading is ${await heading()}`)
      expect(JSON.stringify((await state()).map(row => row.status)) === '["contacted"]', `${phase}: state ${JSON.stringify(await state())}`)
      await second.close()
    },
    'quote-expiry': async () => {
      await freshApplicant()
      await open('/onboarding/quote')
      await fill(page)
      await ctl('/expire', {})
      await send()
      // The action's redirect is a client-side transition, so no load event fires: wait for the outcome itself.
      await Promise.race([page.getByRole('heading', { level: 1, name: 'Your session expired.' }).waitFor({ timeout: 20000 }), page.waitForURL(/\/sign-in/, { timeout: 20000 })])
      const text = await bodyText()
      expect(/Your session expired\./.test(text) || /\/sign-in/.test(page.url()), `${phase}: an expired session shows neither the expired panel nor sign-in`)
      expect(!/Halo Desk Goods|@/.test(text) || /\/sign-in/.test(page.url()), `${phase}: expired page shows request data`)
      expect((await state()).length === 0, `${phase}: a request was created with an expired session`)
      // Sign-out then Back never shows the quote page from the cache.
      await freshApplicant()
      await open('/onboarding/quote')
      await page.getByRole('button', { name: 'Sign out' }).click()
      await page.waitForURL(url => !/\/onboarding/.test(url.pathname))
      await page.goBack()
      // A private page is never restored from the cache: the server answers again, with sign-in or an empty shell. Wait for either.
      await page.waitForURL(url => /\/onboarding\/quote|\/sign-in/.test(url.pathname), { timeout: 20000 }).then(() => page.waitForLoadState('load', { timeout: 20000 })).then(() => page.locator('h1').first().waitFor({ timeout: 20000 })).catch(() => find(`${phase}: Back after sign-out settled on nothing`))
      const back = await bodyText()
      expect(!/Request a quote|Request received|@\S+\.test/.test(back) || /\/sign-in/.test(page.url()), `${phase}: Back after sign-out shows the quote page`)
    },
    'quote-service': async () => {
      await freshApplicant()
      await open('/onboarding/quote')
      const text = await bodyText()
      expect(/Quote requests are temporarily unavailable\./.test(text) && !/Halo|@\S+\.test/.test(text), `${phase}: the service panel is missing or shows data`)
      expect(await page.getByRole('link', { name: 'Try again' }).count() === 1, `${phase}: no Try again link`)
      await matrix(`${phase} service`)
    },
    'quote-revoked': async () => {
      await freshApplicant()
      await ctl('/revoke', {})
      await open('/onboarding/quote')
      const text = await bodyText()
      expect(/Shop access is unavailable\./.test(text) && !/Halo|@\S+\.test/.test(text), `${phase}: a revoked applicant sees ${JSON.stringify(text.slice(0, 80))}`)
    },
  }

  if (!Object.hasOwn(phases, phase)) throw new Error('unknown phase ' + phase)
  try { await phases[phase]() } catch (error) { find('stopped: ' + String(error.message).split('\n')[0]) }
  page.off('request', onRequest)
  page.off('pageerror', onError)
  if (findings.length) {
    await page.screenshot({ path: `/work/out/${phase}/fail-${phase}.png`, fullPage: true }).catch(() => {})
    throw new Error(`${phase}: ${findings.length} finding${findings.length === 1 ? '' : 's'}\n` + findings.slice(0, 30).join('\n'))
  }
  return `${phase} passed`
}
