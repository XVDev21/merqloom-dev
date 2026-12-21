// C2-P-U: the private presentation editor and preview against the real backend, in the guarded disposable runtime only.
// One persistent browser session. The runner (scripts/c2-integration-runner.mjs) prepares state and storefront and backend
// profiles for each phase, resets the proxy counters, then runs:
//   playwright-cli goto 'http://127.0.0.1:8000/onboarding?phase=<phase>'   (off-both-off: /sign-in?phase=off-both-off)
//   playwright-cli run-code --filename=scripts/merchant-presentation-browser.js
// Phases, in order: off-both-off, off-setup-only, off-presentation-only, editor-empty, save-and-preview, save-nojs,
// validation, preview-empty, preview-ready, preview-caps, conflict, proxy-failures, public-parity, matrix, expired, revoked.
// Revocation is final for the single assignment, so expired and revoked run last. Preparation per phase is listed in
// docs/verification/C2-PRESENTATION-BROWSER.md.
async page => {
  const start = new URL(page.url())
  const base = start.origin
  const phase = start.searchParams.get('phase')
  const control = 'http://127.0.0.1:19101'
  // Synthetic identities that exist only inside the disposable runtime.
  const merchant = { email: 'merchant@c2.example.test', password: 'c2-synthetic-merchant-pass' }
  const other = { email: 'other@c2.example.test', password: 'c2-synthetic-other-pass' }
  const shop = 'Northlight Studio'
  const tagline = 'Room to think'
  const intro = 'Desk essentials.\nMade for everyday use.'
  const findings = []
  // The surface last used (the main page, or a scriptless or second browser) is photographed at the first finding,
  // before a phase closes it, so the diagnostic describes the page that failed rather than only the main one.
  let focus = page
  const evidence = []
  const snap = async (surface, retry = true) => {
    try {
      const seen = await surface.evaluate(() => ({ h1: document.querySelector('h1')?.innerText.trim().slice(0, 80) ?? '',
        alert: [...document.querySelectorAll('[role=alert]')].map(el => el.innerText.trim().slice(0, 100)).join(' / '),
        status: [...document.querySelectorAll('[role=status]')].map(el => el.innerText.trim().slice(0, 60)).join(' / '),
        main: (document.querySelector('main')?.innerText ?? document.body.innerText).replace(/\s+/g, ' ').slice(0, 300) }))
      await surface.screenshot({ path: `/work/out/${phase}/fail-${phase}-surface.png`, fullPage: true }).catch(() => {})
      return `surface: url=${surface.url()} h1=${JSON.stringify(seen.h1)} alert=${JSON.stringify(seen.alert)} status=${JSON.stringify(seen.status)} main=${JSON.stringify(seen.main)}`
    } catch { if (retry) { await surface.waitForTimeout(500).catch(() => {}); return snap(surface, false) } return 'surface: unreadable' }
  }
  const find = message => { findings.push(message); if (!evidence.length) evidence.push(snap(focus)) }
  const expect = (value, message) => { if (!value) find(message) }

  const proxy = async (path, method = 'GET') => (await fetch(control + path, { method })).json()
  const counts = async () => (await proxy('/state')).counts
  const natives = () => proxy('/natives')
  // A navigation that never arrives reports where the page is and what it says, on one line, plus the call counters.
  const arrive = async (surface, target) => {
    try { await surface.waitForURL(target) } catch (error) {
      const state = await surface.evaluate(() => ({
        alert: [...document.querySelectorAll('[role=alert]')].map(el => el.innerText.trim().slice(0, 120)).join(' / '),
        status: [...document.querySelectorAll('[role=status]')].map(el => el.innerText.trim().slice(0, 80)).join(' / '),
        heading: document.querySelector('h1')?.innerText.trim().slice(0, 60) ?? '' })).catch(() => ({}))
      throw new Error(`waitForURL ${String(target).slice(0, 60)} never arrived: at ${surface.url()} heading=${JSON.stringify(state.heading)} alert=${JSON.stringify(state.alert)} status=${JSON.stringify(state.status)} counts=${JSON.stringify(await counts().catch(() => null))}`)
    }
  }
  const text = async surface => (await surface.locator('main').innerText()).replaceAll('\u00a0', ' ')
  const everything = async surface => (await surface.locator('main').textContent()).replaceAll('\u00a0', ' ')
  const heading = (surface, name) => surface.getByRole('heading', { name, exact: true })
  const shown = async (surface, name) => {
    try { await heading(surface, name).waitFor({ timeout: 15000 }); return true } catch { return false }
  }
  const signIn = async (surface, who = merchant) => {
    await surface.goto(base + '/sign-in')
    await surface.getByLabel('Email address').fill(who.email)
    await surface.getByLabel('Password').fill(who.password)
    await surface.getByRole('button', { name: 'Sign in', exact: true }).click()
    await arrive(surface, '**/onboarding')
  }
  const visit = (surface, path) => { focus = surface; return surface.goto(base + path) }
  const open = async (surface, path) => { await visit(surface, path); await surface.locator('main h1').first().waitFor() }
  const privateHeaders = (response, label) => {
    const headers = response.headers()
    expect(/private/.test(headers['cache-control'] ?? '') && /no-store/.test(headers['cache-control'] ?? ''), label + ': not private no-store')
    expect(/noindex/.test(headers['x-robots-tag'] ?? ''), label + ': no noindex')
    // Storefront documents are same-origin: no referrer leaves the site, and a scriptless form post keeps a real Origin (never null).
    expect(headers['referrer-policy'] === 'same-origin', label + ': referrer policy ' + headers['referrer-policy'])
  }
  const emptyNotFound = async (surface, path, label) => {
    // Chromium turns an error status with an empty body into a failed navigation, so read it as a request with this session.
    const response = await surface.request.get(base + path, { maxRedirects: 0 })
    expect(response.status() === 404, `${label}: ${path} answered ${response.status()}`)
    expect((await response.text()) === '', `${label}: ${path} sent a body`)
    privateHeaders(response, `${label} ${path}`)
    for (const method of ['post', 'head']) {
      const sent = await surface.request[method](base + path, method === 'post' ? { data: 'x', headers: { 'content-type': 'text/plain' } } : {})
      expect(sent.status() === 404, `${label}: ${method.toUpperCase()} ${path} answered ${sent.status()}`)
    }
  }
  const none = async label => {
    const now = await counts()
    expect(now.presentationGet === 0 && now.presentationPost === 0 && now.previewGet === 0, `${label}: presentation calls ${JSON.stringify(now)}`)
  }
  const leaks = async (surface, label, words = [shop, tagline, 'Desk essentials', 'Desk Tray']) => {
    const body = await surface.locator('body').innerText()
    for (const word of words) expect(!body.includes(word), `${label}: shows "${word}"`)
  }
  const field = (surface, label) => surface.getByLabel(label, { exact: true })
  const tag = surface => field(surface, 'Tagline (optional)')
  const body = surface => field(surface, 'Introduction (optional)')
  const fill = async (surface, one, two) => { await tag(surface).fill(one); await body(surface).fill(two) }
  const alerts = surface => surface.locator('main [role=alert]')
  const beyond = surface => surface.evaluate(() => {
    const width = document.documentElement.clientWidth
    const wide = [...document.querySelectorAll('header *, main *')]
      .filter(el => el.checkVisibility() && el.getBoundingClientRect().right > width + 1)
      .slice(0, 4).map(el => `${el.tagName.toLowerCase()}:${Math.round(el.getBoundingClientRect().right)}`)
    return wide.length || document.documentElement.scrollWidth <= width ? wide : ['page scrolls sideways']
  })
  const lowContrast = surface => surface.evaluate(() => {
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
    for (const el of document.querySelectorAll('header *, main *')) {
      if (!el.checkVisibility() || ![...el.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())) continue
      const [a, b] = [luminance(getComputedStyle(el).color), luminance(background(el))].sort((x, y) => y - x)
      if ((a + .05) / (b + .05) < 4.5) low.push(el.textContent.trim().slice(0, 30))
    }
    return low.slice(0, 3)
  })
  const appearance = async choice => {
    await page.locator('header summary').first().click()
    await page.getByRole('group', { name: 'Appearance' }).getByRole('button', { name: choice }).click()
  }
  const shot = (name, surface = page) => surface.screenshot({ path: `/work/out/${phase}/${name}.png`, fullPage: true })
  const fresh = async (options = {}) => page.context().browser().newContext({ viewport: { width: 1280, height: 900 }, ...options })
  const scriptless = async () => fresh({ javaScriptEnabled: false, storageState: await page.context().storageState() })
  const focusWalk = async (surface, target) => {
    const reached = []
    await surface.locator('body').click({ position: { x: 1, y: 1 } }).catch(() => {})
    for (let presses = 0; presses < 40 && !reached.includes(target); presses++) {
      await surface.keyboard.press('Tab')
      const focus = await surface.evaluate(() => {
        const css = getComputedStyle(document.activeElement)
        return { name: (document.activeElement.textContent || document.activeElement.id || '').trim(), ring: css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) >= 2 }
      })
      reached.push(focus.name)
      if (!focus.ring) find('keyboard: no visible focus on ' + focus.name.slice(0, 30))
    }
    expect(reached.includes(target), 'keyboard: ' + target + ' not reached')
  }
  const noRevision = async (surface, label) => expect(!/revision|version \d/i.test(await surface.locator('body').innerText()), label + ': shows a revision')
  // Sign in as a registered applicant that is never assigned. It must see nothing of the merchant's shop.
  const waitingSeesNothing = async label => {
    const context = await fresh()
    try {
      const surface = await context.newPage()
      await signIn(surface, other)
      await surface.locator('main h1').waitFor()
      await leaks(surface, label + ' /onboarding')
      for (const path of ['/onboarding/presentation', '/onboarding/preview']) {
        await open(surface, path)
        expect(await shown(surface, 'Shop access is unavailable.'), `${label}: ${path} did not fail closed`)
        await leaks(surface, `${label} ${path}`)
      }
    } finally { await context.close() }
  }

  const pageErrors = []
  const onError = error => pageErrors.push(String(error))
  page.on('pageerror', onError)
  // Last document response of the main page, so a failure can say what status the page was served with.
  const served = []
  const onResponse = response => {
    if (response.request().resourceType() === 'document' && response.frame() === page.mainFrame()) served.push(`${response.status()} ${new URL(response.url()).pathname}`)
  }
  page.on('response', onResponse)
  page.setDefaultTimeout(20000)

  const phases = {
    async 'off-both-off'() {
      if (new URL(page.url()).pathname === '/sign-in') await signIn(page)
      await open(page, '/onboarding')
      // C2-Products P1: with setup off the workspace keeps the shop details and name editing and gives a short operator
      // explanation instead of an Admin link.
      expect(await page.getByRole('link', { name: 'Edit shop name' }).count(), 'both off: existing workspace missing')
      expect(!await page.getByRole('link', { name: 'Manage products' }).count() && !await page.locator('main a[href*="/app/"]').count(), 'both off: an Admin link is shown')
      expect(/operator/i.test(await text(page)), 'both off: no short operator explanation')
      expect(!await page.getByRole('link', { name: 'Edit presentation' }).count(), 'both off: presentation entry shown')
      await emptyNotFound(page, '/onboarding/presentation', 'both off')
      await emptyNotFound(page, '/onboarding/preview', 'both off')
      await none('both off')
      expect((await counts()).setupGet === 0, 'both off: setup was read')
    },

    async 'off-setup-only'() {
      await open(page, '/onboarding')
      expect(await shown(page, 'Shop checks'), 'setup only: checklist missing')
      expect(!await page.getByRole('link', { name: 'Edit presentation' }).count(), 'setup only: presentation entry shown')
      expect((await everything(page)).includes('Private preview is not available yet.'), 'setup only: preview row text changed')
      await emptyNotFound(page, '/onboarding/presentation', 'setup only')
      await emptyNotFound(page, '/onboarding/preview', 'setup only')
      await none('setup only')
    },

    async 'off-presentation-only'() {
      await open(page, '/onboarding')
      expect(!await page.getByRole('link', { name: 'Edit presentation' }).count(), 'presentation only: entry shown')
      expect(!await page.getByRole('heading', { name: 'Shop checks', exact: true }).count(), 'presentation only: checklist shown')
      await emptyNotFound(page, '/onboarding/presentation', 'presentation only')
      await emptyNotFound(page, '/onboarding/preview', 'presentation only')
      await none('presentation only')
    },

    async 'editor-empty'() {
      await page.setViewportSize({ width: 1280, height: 900 })
      privateHeaders(await visit(page, '/onboarding'), 'workspace')
      privateHeaders(await visit(page, '/onboarding?edit=1'), 'name editor')
      await open(page, '/onboarding')
      expect(await shown(page, 'Shop checks'), 'workspace: checklist missing')
      const entry = page.getByRole('link', { name: 'Edit presentation' })
      expect(await entry.count() === 1 && await entry.getAttribute('href') === '/onboarding/presentation', 'workspace: presentation entry')
      expect((await everything(page)).includes('Private preview'), 'workspace: private preview row missing')
      await proxy('/reset', 'POST')
      await entry.click()
      await arrive(page, '**/onboarding/presentation')
      await heading(page, 'Edit presentation').waitFor()
      const now = await counts()
      expect(now.presentationGet === 1 && now.presentationPost === 0 && now.previewGet === 0, 'editor view made calls ' + JSON.stringify(now))
      const main = await text(page)
      expect(main.includes(shop) && !await page.getByRole('textbox', { name: 'Shop name', exact: true }).count(), 'editor: shop name not read-only')
      expect(await tag(page).inputValue() === '' && await body(page).inputValue() === '', 'editor: fields not empty')
      expect(/Style:\s*Sage/.test(main), 'editor: Sage style not shown')
      expect(!await page.locator('main input[type=radio], main select').count(), 'editor: preset selector shown')
      expect(await page.locator('#presentation-tagline-hint').innerText() === 'Up to 120 characters. Currently 0.', 'editor: tagline counter')
      expect((await page.locator('#presentation-introduction-hint').innerText()).includes('Up to 600 characters'), 'editor: introduction counter')
      expect(await page.locator('[maxlength]').count() === 0, 'editor: maxlength would count UTF-16 units')
      for (const name of ['Save', 'Save and preview']) expect(await page.getByRole('button', { name, exact: true }).count() === 1, 'editor: missing ' + name)
      expect(await page.getByRole('link', { name: 'Back to setup' }).count() === 1, 'editor: no Back to setup')
      expect(await page.getByRole('button', { name: 'Sign out', exact: true }).count() >= 1, 'editor: no Sign out')
      await noRevision(page, 'editor')
      expect(await tag(page).getAttribute('aria-describedby') === 'presentation-tagline-hint', 'editor: tagline not described')
      await focusWalk(page, 'Save and preview')
      const response = await page.reload()
      privateHeaders(response, 'editor')
      await shot('editor-1440')
      await page.setViewportSize({ width: 390, height: 844 })
      await shot('editor-390')
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.getByRole('link', { name: 'Back to setup' }).click()
      await arrive(page, '**/onboarding')
      expect(await shown(page, 'Shop checks'), 'Back to setup: checklist missing')
    },

    async 'save-and-preview'() {
      await open(page, '/onboarding/presentation')
      await fill(page, tagline, intro)
      expect(await page.locator('#presentation-tagline-hint').innerText() === 'Up to 120 characters. Currently 13.', 'save: counter did not follow typing')
      await proxy('/reset', 'POST')
      await page.getByRole('button', { name: 'Save', exact: true }).click()
      await arrive(page, '**/onboarding/presentation?saved=1')
      await page.locator('main [role=status]').waitFor()
      expect((await page.locator('main [role=status]').innerText()) === 'Presentation saved.', 'save: confirmation')
      let now = await counts()
      expect(now.presentationPost === 1, 'save: expected one POST ' + JSON.stringify(now))
      expect(await tag(page).inputValue() === tagline && await body(page).inputValue() === intro, 'save: fields lost after redirect')
      await page.reload()
      expect(await tag(page).inputValue() === tagline && await body(page).inputValue() === intro, 'reload: saved draft lost')

      // Unsaved edits never reach the preview, and the preview is private, saved details only.
      await tag(page).fill('Unsaved words')
      expect(!await page.locator('main [role=status]').count(), 'save: the saved notice stayed after editing')
      await page.getByRole('link', { name: 'Preview saved details' }).click()
      await arrive(page, '**/onboarding/preview')
      await page.locator('main h1').waitFor()
      let main = await text(page)
      expect(!main.includes('Unsaved words'), 'preview: shows unsaved text')
      expect(main.includes(shop) && main.includes(tagline) && main.includes('Desk essentials.') && main.includes('Made for everyday use.'), 'preview: saved details missing')
      expect(main.includes('Nothing has been published from this preview') && main.includes('Buying is off in preview') && main.includes('Saved details'), 'preview: notices missing')
      expect(await heading(page, shop).count() === 1, 'preview: shop name is not the single h1')
      await noRevision(page, 'preview')
      for (const link of ['Edit presentation', 'Back to setup']) expect(await page.getByRole('link', { name: link, exact: true }).count() === 1, 'preview: no ' + link)
      expect(await page.getByText('Private preview', { exact: true }).count() >= 1, 'preview: no private notice')
      expect(!await page.locator('main form, main input, main button').count(), 'preview: purchase or form controls in the page')

      // Save and preview with the same saved content is a no-op that lands on the preview.
      await open(page, '/onboarding/presentation')
      await page.getByRole('button', { name: 'Save and preview', exact: true }).click()
      await arrive(page, '**/onboarding/preview')
      privateHeaders(await page.reload(), 'preview')

      // Sign-out from the preview clears the shop from this browser, including history.
      await page.getByRole('button', { name: 'Sign out', exact: true }).click()
      await arrive(page, '**/sign-in')
      await page.goBack()
      await page.waitForTimeout(1500)
      await leaks(page, 'Back after sign-out')
      for (const path of ['/onboarding/preview', '/onboarding/presentation']) {
        await visit(page, path)
        expect(new URL(page.url()).pathname === '/sign-in', `sign-out: ${path} still opens`)
        await leaks(page, 'signed out ' + path)
      }
      await signIn(page)
    },

    async 'save-nojs'() {
      const context = await scriptless()
      try {
        const surface = await context.newPage()
        const origins = []
        surface.on('request', request => { if (request.method() === 'POST') origins.push(request.headers().origin) })
        await open(surface, '/onboarding/presentation')
        await fill(surface, '  ' + tagline + '  ', intro)
        await surface.getByRole('button', { name: 'Save', exact: true }).click()
        await arrive(surface, '**/onboarding/presentation?saved=1')
        expect(origins.length > 0 && origins.every(origin => origin === base), 'no JS: form post Origin was ' + JSON.stringify(origins))
        expect(await tag(surface).inputValue() === tagline, 'no JS: tagline not trimmed')
        expect((await body(surface).inputValue()).replaceAll('\r\n', '\n') === intro, 'no JS: introduction newlines')
        // The server counts code points and keeps the typed input beside the field.
        await tag(surface).fill('x'.repeat(121))
        await surface.getByRole('button', { name: 'Save', exact: true }).click()
        await alerts(surface).first().waitFor()
        expect(await tag(surface).inputValue() === 'x'.repeat(121), 'no JS: typed tagline lost')
        expect(await tag(surface).getAttribute('aria-invalid') === 'true', 'no JS: field not marked invalid')
        expect(!await surface.locator('main [role=status]').count(), 'no JS: success shown beside an error')
        expect(new URL(surface.url()).pathname === '/onboarding/presentation' && !new URL(surface.url()).search, 'no JS: left the editor on an error')
        await tag(surface).fill(tagline)
        await surface.getByRole('button', { name: 'Save and preview', exact: true }).click()
        await arrive(surface, '**/onboarding/preview')
        expect((await text(surface)).includes(tagline), 'no JS: preview missing saved text')
      } finally { await context.close() }
    },

    async validation() {
      await open(page, '/onboarding/presentation')
      await proxy('/reset', 'POST')
      const errorOf = field => page.locator(`#presentation-${field}-error`)
      const cases = [
        ['tagline', 'x'.repeat(121), /Use up to 120 characters\. This is 121\./],
        ['tagline', '🌱'.repeat(121), /This is 121\./],
        ['tagline', '👩\u200d💻', /invisible or formatting characters/],
        ['tagline', 'a\u200bb', /invisible or formatting characters/],
        ['tagline', 'a\u202eb', /invisible or formatting characters/],
        ['introduction', 'x'.repeat(601), /Use up to 600 characters\. This is 601\./],
        ['introduction', 'a\u200bb', /invisible or formatting characters/],
      ]
      for (const [name, value, message] of cases) {
        const input = name === 'tagline' ? tag(page) : body(page)
        await input.fill(value)
        await errorOf(name).waitFor()
        expect(message.test(await errorOf(name).innerText()), `${name}: wrong message for ${JSON.stringify(value.slice(0, 6))}`)
        expect(await input.getAttribute('aria-invalid') === 'true', name + ': not marked invalid')
        expect((await input.getAttribute('aria-describedby')).includes(`presentation-${name}-error`), name + ': error not described')
        await input.fill('')
        expect(!await errorOf(name).count(), name + ': error stayed after clearing')
      }
      // At the limit, with composed or decomposed letters, an emoji, a variation selector and blank lines: accepted.
      for (const [name, value, count] of [['tagline', '🌱'.repeat(120), 120], ['tagline', 'e\u0301'.repeat(120), 120], ['tagline', '❤\ufe0f', 2],
        ['tagline', '  trimmed  ', 7], ['introduction', 'A\n\n\n\nB', 6]]) {
        const input = name === 'tagline' ? tag(page) : body(page)
        await input.fill(value)
        expect(!await errorOf(name).count(), `${name}: ${JSON.stringify(value.slice(0, 6))} rejected`)
        expect((await page.locator(`#presentation-${name}-hint`).innerText()).endsWith(`Currently ${count}.`), `${name}: count for ${JSON.stringify(value.slice(0, 6))}`)
        await input.fill('')
      }
      // Submitting a rejected value keeps the typed text, names the field, and stores nothing.
      await tag(page).fill('a\u200bb')
      await body(page).fill('Keep this introduction')
      await page.getByRole('button', { name: 'Save', exact: true }).click()
      await errorOf('tagline').waitFor()
      expect(await tag(page).inputValue() === 'a\u200bb' && await body(page).inputValue() === 'Keep this introduction', 'rejected save lost typed input')
      const now = await counts()
      expect(now.presentationPost === 0, 'invalid input reached the API ' + JSON.stringify(now))
      await shot('invalid-1280')
      await open(page, '/onboarding/presentation')
      expect(await tag(page).inputValue() === tagline && await body(page).inputValue() === intro, 'rejected save changed the stored draft')
    },

    async 'preview-empty'() {
      await proxy('/reset', 'POST')
      await open(page, '/onboarding/preview')
      const now = await counts()
      expect(now.previewGet === 1 && now.presentationGet === 0, 'preview view made calls ' + JSON.stringify(now))
      expect(await shown(page, 'Nothing to preview yet'), 'empty: guidance missing')
      const main = await text(page)
      // The contract notice says "Nothing has been published from this preview", so publishing is checked in the guidance block
      // only, and as an instruction or control anywhere on the page.
      const guidance = (await page.getByRole('heading', { name: 'Nothing to preview yet', exact: true }).locator('xpath=..').innerText())
      // C2-Products P1: operator wording, one explanation, a pointer to Back to setup, no template, no code, no instruction to publish.
      expect(guidance.includes('No product has been added to this shop yet. Your operator adds products.') && guidance.includes('Back to setup has a request you can share with your operator.'), 'empty: guidance wording ' + JSON.stringify(guidance.slice(0, 160)))
      expect(!/publish/i.test(guidance) && !/PRODUCT_REQUIRED|Add a product|Product name: __|\bin Products\b|Admin/.test(guidance), 'empty: guidance has a code, a template, Admin or a publish word')
      expect(main.includes('Your shop introduction is private.') && !main.includes('Products shown here are already published'), 'empty: the privacy notice is not the short empty form')
      expect(main.includes('Nothing has been published from this preview'), 'empty: the contract notice changed')
      expect(!/\bpublish (it|them|your|a|the|this)\b/i.test(main) && !await page.getByRole('button', { name: /publish/i }).count() && !await page.getByRole('link', { name: /publish/i }).count(), 'empty: a publish instruction or control')
      expect(!await page.locator('main li').count(), 'empty: products or demonstrations shown')
      expect(main.includes(shop) && main.includes(tagline), 'empty: saved details missing')
      await page.setViewportSize({ width: 390, height: 844 })
      await shot('empty-390')
      for (const link of ['Edit presentation', 'Back to setup']) expect(await page.getByRole('link', { name: link, exact: true }).count() === 1, 'empty: no ' + link)
      await page.getByRole('link', { name: 'Back to setup', exact: true }).click()
      await arrive(page, '**/onboarding')
      await page.setViewportSize({ width: 1280, height: 900 })
    },

    async 'preview-ready'() {
      await proxy('/reset', 'POST')
      await open(page, '/onboarding/preview')
      expect((await counts()).previewGet === 1, 'ready: expected one preview read')
      const main = await text(page)
      for (const word of ['Desk Tray', 'Natural', 'Walnut', 'USD 12.34', 'USD 18.50']) expect(main.includes(word), 'ready: missing ' + word)
      expect((main.match(/Available/g) ?? []).length === 2, 'ready: availability labels')
      expect(!/\d+ in stock|units?\b/i.test(main), 'ready: exact units shown')
      expect(main.includes('Buying is off in preview'), 'ready: buying notice missing')
      // C2-Products P1: a populated preview says its products are already published; the private introduction stays private.
      expect(main.includes('Your shop introduction is private. Products shown here are already published and may be visible to buyers.'), 'ready: populated privacy notice missing')
      expect(!await page.locator('main a, main button, main input, main form').count(), 'ready: links or controls inside the retail composition')
      expect(!await page.locator('main img').count(), 'ready: images shown before rights are approved')
      privateHeaders(await page.reload(), 'ready')
      await page.setViewportSize({ width: 320, height: 800 })
      await shot('preview-320')
      await page.setViewportSize({ width: 390, height: 844 })
      await shot('preview-390')
      await page.setViewportSize({ width: 1440, height: 900 })
      await shot('preview-1440')
      await page.setViewportSize({ width: 1280, height: 900 })
      await focusWalk(page, 'Sign out')
      await waitingSeesNothing('applicant waiting before revoke')
    },

    async 'preview-caps'() {
      await open(page, '/onboarding/preview')
      const cards = page.locator('main section[aria-labelledby="preview-products"] > ul > li')
      expect(await cards.count() === 24, 'caps: expected 24 products, found ' + await cards.count())
      expect((await text(page)).includes('Showing 24 of 25 products.'), 'caps: product count notice')
      const limited = cards.filter({ hasText: 'Showing 4 of 5 options.' })
      expect(await limited.count() === 1 && await limited.first().locator('li').count() === 4, 'caps: variant limit on the five-variant product')
      const titles = async () => cards.locator('h3').allInnerTexts()
      const order = await titles()
      await page.reload()
      expect(JSON.stringify(await titles()) === JSON.stringify(order), 'caps: order changed on reload')
      expect(order.every(Boolean), 'caps: a product has no title')
      await shot('caps-1280')
    },

    async conflict() {
      const second = await fresh()
      try {
        const a = page
        const b = await second.newPage()
        await signIn(b)
        await a.setViewportSize({ width: 1280, height: 900 })
        await open(a, '/onboarding/presentation')
        await open(b, '/onboarding/presentation')
        await a.getByRole('textbox', { name: 'Tagline (optional)' }).fill('A one')
        await a.getByRole('button', { name: 'Save', exact: true }).click()
        await arrive(a, '**/onboarding/presentation?saved=1')

        // B edits an older draft: the saved text is shown, B's text stays, and the choice is explicit.
        await fill(b, 'B one', 'B introduction')
        await b.getByRole('button', { name: 'Save', exact: true }).click()
        await alerts(b).first().waitFor()
        const conflict = await text(b)
        expect(conflict.includes('A one') && /saved somewhere else/.test(conflict), 'conflict: saved version not shown')
        expect(await tag(b).inputValue() === 'B one' && await body(b).inputValue() === 'B introduction', 'conflict: typed input lost')
        expect(await b.getByRole('button', { name: 'Save my version', exact: true }).count() === 1, 'conflict: no Save my version')
        expect(await b.getByRole('link', { name: 'Use the saved version', exact: true }).count() === 1, 'conflict: no way to use the saved version')
        await noRevision(b, 'conflict')
        await b.setViewportSize({ width: 390, height: 844 })
        await shot('conflict-390', b)
        await b.setViewportSize({ width: 1280, height: 900 })

        // Another edit lands first: Save my version conflicts again and still keeps B's text.
        await a.getByRole('textbox', { name: 'Tagline (optional)' }).fill('A two')
        await a.getByRole('button', { name: 'Save', exact: true }).click()
        await arrive(a, '**/onboarding/presentation?saved=1')
        await b.getByRole('button', { name: 'Save my version', exact: true }).click()
        await b.waitForFunction(() => document.querySelector('main')?.innerText.includes('A two'))
        expect(await tag(b).inputValue() === 'B one' && await body(b).inputValue() === 'B introduction', 'second conflict: typed input lost')

        // The name has its own revision: renaming does not conflict with a presentation save.
        await open(a, '/onboarding?edit=1')
        await a.getByRole('textbox', { name: 'Shop name', exact: true }).fill(shop + ' North')
        await a.getByRole('button', { name: 'Save shop name' }).click()
        await arrive(a, url => !url.search)
        await b.getByRole('button', { name: 'Save my version', exact: true }).click()
        await arrive(b, '**/onboarding/presentation?saved=1')
        expect(await tag(b).inputValue() === 'B one', 'retry: saved text missing')
        await b.locator('main [role=status]').waitFor()
        expect(!await alerts(b).count(), 'retry: the conflict stayed after Save my version succeeded')
        await open(a, '/onboarding?edit=1')
        await a.getByRole('textbox', { name: 'Shop name', exact: true }).fill(shop)
        await a.getByRole('button', { name: 'Save shop name' }).click()
        await arrive(a, url => !url.search)
        await open(a, '/onboarding/presentation')
        expect(await tag(a).inputValue() === 'B one', 'conflict: A does not see the retried save')

        // Restore the contract example so later phases have known content.
        await fill(a, tagline, intro)
        await a.getByRole('button', { name: 'Save', exact: true }).click()
        await arrive(a, '**/onboarding/presentation?saved=1')

        // An unchanged re-save that meets a newer draft shows the conflict, never the saved confirmation.
        const third = await fresh()
        try {
          const c = await third.newPage()
          await signIn(c)
          await open(c, '/onboarding/presentation?saved=1')
          await tag(a).fill('Changed elsewhere')
          await a.getByRole('button', { name: 'Save', exact: true }).click()
          await arrive(a, '**/onboarding/presentation?saved=1')
          await c.getByRole('button', { name: 'Save', exact: true }).click()
          await alerts(c).first().waitFor()
          expect((await text(c)).includes('Changed elsewhere'), 'unchanged re-save: the newer saved version is not shown')
          expect(!await c.locator('main [role=status]').count(), 'unchanged re-save: saved confirmation beside a conflict')
          await c.getByRole('button', { name: 'Save my version', exact: true }).click()
          await arrive(c, '**/onboarding/presentation?saved=1')
          await c.locator('main [role=status]').waitFor()
          expect(await tag(c).inputValue() === tagline, 'unchanged re-save: example not restored')
        } finally { await third.close() }
      } finally { await second.close() }

      // Without scripting the stale form keeps its input and names the saved version.
      const one = await scriptless(), two = await scriptless()
      try {
        const x = await one.newPage(), y = await two.newPage()
        await open(x, '/onboarding/presentation')
        await open(y, '/onboarding/presentation')
        await tag(x).fill('Plain one')
        await x.getByRole('button', { name: 'Save', exact: true }).click()
        await arrive(x, '**/onboarding/presentation?saved=1')
        await tag(y).fill('Plain two')
        await y.getByRole('button', { name: 'Save', exact: true }).click()
        await alerts(y).first().waitFor()
        expect((await text(y)).includes('Plain one') && await tag(y).inputValue() === 'Plain two', 'no JS conflict: saved version or typed input')
        await tag(y).fill(tagline)
        await body(y).fill(intro)
        await y.getByRole('button', { name: 'Save my version', exact: true }).click()
        await arrive(y, '**/onboarding/presentation?saved=1')
      } finally { await one.close(); await two.close() }
    },

    async 'proxy-failures'() {
      const modes = ['503', 'Malformed', 'Version2', 'ExtraKey', 'Revision']
      const closed = ['Unavailable', 'Waiting']
      const routes = [['presentation', '/onboarding/presentation', 'Presentation is temporarily unavailable.'], ['preview', '/onboarding/preview', 'Preview is temporarily unavailable.']]
      try {
        for (const [route, path, failure] of routes) {
          for (const mode of modes) {
            await proxy(`/mode?name=${route}${mode}`, 'POST')
            const response = await visit(page, path)
            privateHeaders(response, `${route}${mode}`)
            expect(await shown(page, failure), `${route}${mode}: no failure state`)
            await leaks(page, `${route}${mode}`)
            expect(await page.getByRole('link', { name: 'Try again', exact: true }).count() === 1, `${route}${mode}: no retry`)
            expect(await page.getByRole('button', { name: 'Sign out', exact: true }).count() >= 1, `${route}${mode}: no Sign out`)
          }
          for (const mode of closed) {
            await proxy(`/mode?name=${route}${mode}`, 'POST')
            await visit(page, path)
            expect(await shown(page, 'Shop access is unavailable.'), `${route}${mode}: not failing closed`)
            await leaks(page, `${route}${mode}`)
          }
          // Retry recovers once the service does.
          await proxy(`/mode?name=${route}503`, 'POST')
          await open(page, path)
          await proxy('/mode?name=pass', 'POST')
          await page.getByRole('link', { name: 'Try again', exact: true }).click()
          await arrive(page, '**' + path)
          expect(await shown(page, route === 'preview' ? shop : 'Edit presentation'), `${route}: retry did not recover`)
        }
        // A failed preview can still be left: Sign out works and Back shows nothing.
        await proxy('/mode?name=preview503', 'POST')
        await open(page, '/onboarding/preview')
        await page.getByRole('button', { name: 'Sign out', exact: true }).click()
        await arrive(page, '**/sign-in')
        await page.goBack()
        await page.waitForTimeout(1500)
        await leaks(page, 'Back after a failed preview')
        await proxy('/mode?name=pass', 'POST')
        await signIn(page)
      } finally { await proxy('/mode?name=pass', 'POST') }
    },

    async 'public-parity'() {
      // A buyer browser with no merchant session reads the public store before and after the preview.
      const buyer = await fresh()
      try {
        const store = await buyer.newPage()
        const snapshot = async () => {
          await store.goto(base + '/store')
          await store.locator('main h1').first().waitFor()
          const cards = await store.locator('main ul > li article').evaluateAll(list => list.map(card => ({
            title: card.querySelector('h2')?.textContent?.trim(), price: card.querySelector('[id^="price-"]')?.textContent?.trim() })))
          return { cards, cookies: await buyer.cookies(), natives: await natives() }
        }
        await store.goto(base + '/store/desk-tray')
        await store.locator('main h1').first().waitFor()
        const walnut = store.getByRole('link', { name: 'Walnut', exact: true })
        await walnut.click()
        await arrive(store, /variant=/)
        const choice = store.url()
        const before = await snapshot()
        expect(before.cards.some(card => card.title === 'Desk Tray'), 'parity: Desk Tray not in the public store')

        await open(page, '/onboarding/preview')
        const preview = await text(page)
        const previewPrices = [...preview.matchAll(/(Natural|Walnut)\s*\n?\s*(USD\s[\d,]+\.\d{2})/g)].map(match => [match[1], match[2]])
        expect(previewPrices.length === 2, 'parity: preview variants not readable ' + JSON.stringify(previewPrices))

        // The fully eligible product matches the retail finishes and amounts, variant for variant.
        await store.goto(choice)
        const retail = {}
        for (const label of ['Natural', 'Walnut']) {
          // The page already shows the previous finish's URL, so wait for this link's own target, not for any variant URL.
          const link = store.getByRole('link', { name: label, exact: true })
          const target = new URL(await link.getAttribute('href'), base)
          await link.click()
          await store.waitForURL(url => url.pathname === target.pathname && url.search === target.search, { timeout: 15000 }).catch(() => find(`parity: ${label} link never reached ${target.pathname}${target.search} (at ${store.url()})`))
          await store.waitForLoadState('load')
          retail[label] = (await text(store)).match(/USD\s[\d,]+\.\d{2}/)?.[0]
        }
        for (const [label, amount] of previewPrices) expect(retail[label] === amount, `parity: ${label} preview ${amount} versus retail ${retail[label]}`)
        const priced = before.cards.find(card => card.title === 'Desk Tray')?.price
        expect(priced === 'USD 12.34' || /12\.34/.test(priced ?? ''), 'parity: retail card price ' + priced)

        // The mixed product lists only its eligible variant in the preview; retail may differ and that is expected.
        if (preview.includes('Mixed Organizer')) {
          expect(preview.includes('Priced') && !/Peso|Unstocked/.test(preview), 'parity: preview lists excluded variants')
        } else expect(/Showing \d+ of \d+ products\./.test(preview), 'parity: Mixed Organizer absent without a display limit')

        // The preview changed nothing public: store cards, cookies, record counts and the selected finish.
        const after = await snapshot()
        expect(JSON.stringify(after.cards) === JSON.stringify(before.cards), 'parity: public cards changed')
        expect(JSON.stringify(after.cookies) === JSON.stringify(before.cookies), 'parity: buyer cookies changed')
        for (const key of Object.keys(before.natives)) expect(after.natives[key] === before.natives[key], `parity: native ${key} changed`)
        await store.goto(choice)
        expect(await store.getByRole('link', { name: 'Walnut', exact: true }).getAttribute('aria-current') === 'true', 'parity: selected finish changed')
        expect(!(await store.locator('body').innerText()).includes('Private preview'), 'parity: preview text on the public store')
      } finally { await buyer.close() }
    },

    async matrix() {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      for (const path of ['/onboarding/presentation', '/onboarding/preview']) {
        for (const [system, choice] of [['light', 'System'], ['dark', 'System'], ['dark', 'Light'], ['light', 'Dark']]) {
          const label = `${path} ${choice} on a ${system} system`
          await page.emulateMedia({ colorScheme: system, reducedMotion: 'reduce' })
          await page.setViewportSize({ width: 1280, height: 900 })
          await open(page, path)
          await appearance(choice)
          await page.reload()
          await page.locator('main h1').first().waitFor()
          for (const width of [320, 390, 768, 1280, 1440]) {
            await page.setViewportSize({ width, height: 900 })
            const wide = await beyond(page)
            if (wide.length) find(`${label} ${width}: overflow ${wide.join(' ')}`)
          }
          const low = await lowContrast(page)
          if (low.length) find(`${label}: low contrast ${low.join(', ')}`)
        }
        await page.setViewportSize({ width: 1280, height: 900 })
        await appearance('System')
        await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
        for (const width of [320, 390, 768, 1280]) {
          await page.setViewportSize({ width, height: 900 })
          await open(page, path)
          await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
          const wide = await beyond(page)
          if (wide.length) find(`200% text ${path} ${width}: overflow ${wide.join(' ')}`)
        }
      }
      await page.setViewportSize({ width: 1280, height: 900 })
      await open(page, '/onboarding/presentation')
      const motion = await page.getByRole('button', { name: 'Save', exact: true }).evaluate(el => getComputedStyle(el).transitionDuration)
      expect(parseFloat(motion) <= .001, 'reduced motion: Save still animates ' + motion)

      // No scripting: both pages render their saved content.
      const bare = await scriptless()
      try {
        const surface = await bare.newPage()
        await open(surface, '/onboarding/preview')
        expect((await text(surface)).includes(shop), 'no JS: preview content missing')
        await open(surface, '/onboarding/presentation')
        expect(await tag(surface).count() === 1, 'no JS: editor missing')
      } finally { await bare.close() }

      // Leave a second browser with unsaved text on the editor for the expiry phase.
      const held = await fresh({ storageState: await page.context().storageState() })
      const surface = await held.newPage()
      await open(surface, '/onboarding/presentation')
      await fill(surface, 'Typed before expiry', 'Typed introduction before expiry')
    },

    async expired() {
      await open(page, '/onboarding')
      expect(await shown(page, 'Your session expired.'), 'expired: workspace page missing')
      await leaks(page, 'expired workspace')
      const holder = page.context().browser().contexts().find(context => context !== page.context() && context.pages().some(item => item.url().includes('/onboarding/presentation')))
      expect(!!holder, 'expired: the held editor was not found')
      const typed = ['Typed before expiry', 'Typed introduction before expiry']
      if (holder) {
        const surface = holder.pages()[0]
        expect(await tag(surface).inputValue() === typed[0], 'expired: typed text missing before the save')
        await surface.getByRole('button', { name: 'Save', exact: true }).click()
        await arrive(surface, '**/onboarding/presentation?expired=1')
        expect(await shown(surface, 'Your session expired.'), 'expired: notice missing')
        expect((await text(surface)).includes('Your changes were not saved'), 'expired: unsaved notice missing')
        await leaks(surface, 'expired notice', [shop, ...typed])
        expect(!surface.url().includes('Typed'), 'expired: typed text in the URL')
        const stored = await surface.evaluate(() => JSON.stringify([localStorage, sessionStorage, document.cookie]))
        expect(!stored.includes('Typed'), 'expired: typed text in browser storage')
        await shot('expired-390', surface)
        await surface.goBack()
        await surface.waitForTimeout(1500)
        await leaks(surface, 'Back after expiry', [shop, ...typed])
        await holder.close()
      }
      for (const path of ['/onboarding/presentation', '/onboarding/preview']) {
        await visit(page, path)
        expect(await shown(page, 'Your session expired.'), `expired: ${path} did not show the notice`)
        await leaks(page, 'expired ' + path, [shop, tagline, 'Typed', 'Desk Tray'])
      }
      const history = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, document.cookie]))
      expect(!history.includes('Typed') && !history.includes(tagline), 'expired: text in browser storage')
      await signIn(page)
      expect(await shown(page, 'Shop checks'), 'expired: signing in again did not restore')
    },

    async revoked() {
      for (const path of ['/onboarding', '/onboarding/presentation', '/onboarding/preview']) {
        await open(page, path)
        expect(await shown(page, 'Shop access is unavailable.'), `revoked: ${path} did not fail closed`)
        await leaks(page, 'revoked ' + path, [shop, tagline, 'Desk essentials', 'Desk Tray', 'Natural'])
        expect(!await page.getByRole('textbox').count(), `revoked: ${path} shows an editor`)
      }
      await shot('revoked-1280')
      await waitingSeesNothing('applicant waiting after revoke')
    },
  }

  if (!Object.hasOwn(phases, phase)) throw new Error('unknown phase ' + phase)
  try { await phases[phase]() } catch (error) { find('stopped: ' + String(error.message).split('\n')[0]) }
  page.off('pageerror', onError)
  page.off('response', onResponse)
  if (pageErrors.length) find('page errors: ' + pageErrors.slice(0, 3).join(' | '))
  if (findings.length) {
    // Evidence for the failing page: where it is, what it was served as, what it shows, and a capture.
    const seen = await page.evaluate(() => ({ h1: document.querySelector('h1')?.innerText.trim().slice(0, 80) ?? '',
      main: (document.querySelector('main')?.innerText ?? document.body.innerText).replace(/\s+/g, ' ').slice(0, 400) })).catch(() => ({ h1: '?', main: '?' }))
    await page.screenshot({ path: `/work/out/${phase}/fail-${phase}.png`, fullPage: true }).catch(() => {})
    if (evidence.length) findings.push(await evidence[0])
    find(`diag: url=${page.url()} served=${JSON.stringify(served.slice(-4))} h1=${JSON.stringify(seen.h1)} main=${JSON.stringify(seen.main)} counts=${JSON.stringify(await counts().catch(() => null))}`)
  }
  if (findings.length) throw new Error(`${phase}: ${findings.length} findings\n` + findings.slice(0, 25).join('\n'))
  return `${phase} passed`
}
