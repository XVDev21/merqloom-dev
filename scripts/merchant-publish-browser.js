// C2-PUB-U: merchant publish, versions and restore, and the public introduction, against the real backend, in the guarded
// disposable runtime only. One persistent browser session. The runner (scripts/c2-integration-runner.mjs, Opus) prepares state and
// storefront and backend profiles for each phase, resets the proxy counters, then runs:
//   playwright-cli goto 'http://127.0.0.1:8000/onboarding?phase=<phase>'
//   playwright-cli run-code --filename=scripts/merchant-publish-browser.js
// Browsers: M is the merchant (this page, signed in), B is a buyer (a fresh guest context, never watched as a merchant surface, its
// cookies kept in /work/out/pub-buyer.json between phases), and operator changes are runner prep only (never browser actions).
// Storefront profile publish-retail (both-retail plus MERQLOOM_C2_PUBLICATION_PROOF=yes); publish-off for pub-off.
// Phases (runner prep in brackets, each starts from kit-pub-ready): pub-gate [kit-pub-policy-off], pub-ready [kit-pub-policy-on],
// pub-selection [kit-pub-policy-on], pub-availability [kit-pub-walnut-zero, kit-pub-walnut-price], pub-restore, pub-restore-blocked
// [kit-pub-policy-off], pub-history [kit-pub-history12], pub-replay [fresh install, policy-on], pub-stale [same], pub-nojs [same],
// pub-matrix [kit-pub-history12], pub-failures [state as pub-matrix, proxy modes set by the spec], pub-off [storefront publish-off, live
// version present], pub-expired [expire], pub-revoke [kit-pub-revoke]. Revocation is final, so expired and revoked run
// last. Exact copy and routes: docs/handoffs/C2-PUBLICATION.md. Preparation per phase: docs/verification/C2-PUBLICATION-BROWSER.md.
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
  const fresh = async (options = {}) => { const context = await page.context().browser().newContext({ viewport: { width: 1280, height: 900 }, ...options }); watchContext(context); return context }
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


  // ---- C2-Products P1 helpers ----
  const admin = 'http://127.0.0.1:19000'
  const operator = { email: 'admin@c2.example.test', password: 'c2-synthetic-admin-pass' }
  // One Admin matcher, the contract's: the Admin origin, or a path equal to /app or /admin or below either. Next framework assets
  // such as /_next/static/chunks/app/ are not Admin routes. The serialized page (including its RSC payload) is searched as well
  // as links and form targets. The same matcher is used in merchant-setup-integrated-browser.js.
  const adminText = /:19000\b|(?<![\w.\-/])\/(?:app|admin)(?=[\/"'\\?#\s<)]|$)/i
  const adminControl = () => {
    for (const bad of ['<a href="/app/products">', 'http://127.0.0.1:19000/app/login', '\\"/admin\\"', '"/app?x=1"', '/app'])
      expect(adminText.test(bad), 'Admin matcher missed ' + bad)
    for (const fine of ['/_next/static/chunks/app/layout-1.js', '"/onboarding/presentation"', 'Open the app today', '/onboarding?app=1', '/store/app', '/_next/static/css/app/x.css'])
      expect(!adminText.test(fine), 'Admin matcher flagged ' + fine)
  }
  const adminUrl = raw => { try { const url = new URL(raw, base); return url.origin === admin || /^\/(app|admin)(\/|$)/.test(url.pathname) } catch { return false } }
  const noAdmin = async (surface, label) => {
    const html = await surface.content()
    const hit = html.match(adminText)
    expect(!hit, `${label}: Admin destination in the page or its serialized data (${hit ? JSON.stringify(html.slice(Math.max(0, hit.index - 30), hit.index + 40)) : ''})`)
    // Parsed from the serialized page, so it also works with scripting off.
    for (const match of html.matchAll(/\s(?:href|action|src)="([^"]*)"/g)) if (adminUrl(match[1].replaceAll('&amp;', '&'))) find(`${label}: link or form to ${match[1]}`)
    expect(!/\bAdmin\b/.test(await surface.locator('body').innerText()), `${label}: the word Admin is shown to the merchant`)
    expect(!/(?:href|action)="(?:mailto|tel):/i.test(html), `${label}: a mailto or tel link`)
  }
  // Every request and every response header the merchant side makes or receives: nothing reaches Admin or another origin.
  const net = []
  const watch = surface => {
    surface.on('request', request => net.push({ url: request.url(), method: request.method() }))
    surface.on('response', response => { const headers = response.headers(); net.push({ url: response.url(), location: headers.location, link: headers.link, cookie: headers['set-cookie'] }) })
  }
  const watchContext = context => { context.on('page', watch); for (const surface of context.pages()) watch(surface) }
  const networkCheck = label => {
    for (const entry of net) {
      expect(!adminUrl(entry.url), `${label}: request to ${entry.url}`)
      expect(new URL(entry.url).origin === base || /^(data|blob):/.test(entry.url), `${label}: request left the storefront: ${entry.url}`)
      for (const header of [entry.location, entry.link, entry.cookie]) expect(!header || !adminText.test(header), `${label}: header names Admin: ${String(header).slice(0, 80)}`)
    }
  }


  // ---- C2-PUB-U helpers ----
  const squash = value => value.replaceAll('\u00a0', ' ').replace(/\s+/g, ' ').trim()
  const policySentence = 'Your shop policies haven’t been verified. Publication stays off until they’re approved.'
  const synthetic = 'Synthetic policy approval for testing only.'
  const buyerState = '/work/out/pub-buyer.json'
  watchContext(page.context())
  const ensureSignedIn = async () => {
    await visit(page, '/onboarding')
    if (/\/sign-in/.test(page.url())) await signIn(page)
    await page.locator('main h1').first().waitFor()
  }
  const reviewPath = '/onboarding/publish', versionsPath = '/onboarding/publish/versions'
  const status = surface => surface.locator('main [role=status]')
  // A buyer: a fresh guest context with no merchant cookie. Its session is kept between phases so the cart survives.
  const buyerContext = async () => {
    const options = { viewport: { width: 1280, height: 900 } }
    try { return await page.context().browser().newContext({ ...options, storageState: buyerState }) } catch { return page.context().browser().newContext(options) }
  }
  const asBuyer = async work => {
    const context = await buyerContext()
    try { const surface = await context.newPage(); await work(surface); await context.storageState({ path: buyerState }) } finally { await context.close() }
  }
  const storeHeadings = async surface => squash((await surface.locator('main h1').allInnerTexts()).join(' | '))
  const introOnStore = async (surface, expected, label) => {
    const response = await surface.goto(base + '/store')
    await surface.locator('main h1').first().waitFor()
    const introduction = surface.locator('section[aria-labelledby="shop-introduction-heading"]')
    if (expected) {
      expect(await introduction.count() === 1, `${label}: /store shows no introduction`)
      if (await introduction.count()) {
        const words = squash(await introduction.innerText())
        for (const piece of [expected.name, expected.tagline, expected.introduction.split('\n')[0]]) expect(words.includes(piece), `${label}: introduction lacks "${piece}": ${words.slice(0, 160)}`)
        expect(await introduction.locator('h2').count() === 1, `${label}: introduction heading is not one h2`)
      }
      expect(await surface.locator('main h1').count() === 1, `${label}: /store has ${await surface.locator('main h1').count()} h1 elements`)
    } else {
      expect(await introduction.count() === 0, `${label}: /store shows an introduction`)
      expect(!(await surface.locator('body').innerText()).includes('Northlight'), `${label}: /store shows the merchant name`)
    }
    const cache = response?.headers()['cache-control'] ?? ''
    expect(!/s-maxage|public/.test(cache), `${label}: /store is publicly cacheable: ${cache}`)
    return response
  }
  const draftText = { name: 'Northlight Studio', tagline: 'Room to think', introduction: 'Desk essentials.\nMade for everyday use.' }
  // The saved draft is edited through the existing presentation editor, as a merchant does.
  const saveDraft = async (tag1, body1) => {
    await open(page, '/onboarding/presentation')
    await fill(page, tag1, body1)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Presentation saved.').waitFor()
  }
  const confirm = async (surface, name) => { await surface.getByRole('button', { name, exact: true }).click() }
  const liveNotice = async (surface, pattern, label) => {
    try { await status(surface).filter({ hasText: pattern }).first().waitFor({ timeout: 15000 }) } catch { find(`${label}: no status matching ${pattern}`); return null }
    const notice = status(surface).filter({ hasText: pattern }).first()
    expect(await notice.evaluate(el => document.activeElement === el), `${label}: focus is not on the status banner`)
    expect(await notice.evaluate(el => { const css = getComputedStyle(el); return css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) >= 2 }), `${label}: the focused banner has no visible focus ring`)
    return squash(await notice.innerText())
  }
  const versionNumbers = async surface => {
    await open(surface, versionsPath)
    return (await surface.locator('main ul a').evaluateAll(links => links.map(a => Number(a.getAttribute('href').split('/').pop()))))
  }
  const noRaw = async (surface, label) => {
    const body = await surface.locator('body').innerText()
    expect(!/[A-Z]{3,}_[A-Z_]{3,}/.test(body), `${label}: shows a raw code`)
    expect(!/requestId|nameRevision|draftRevision|liveRevision/i.test(body), `${label}: shows request internals`)
  }
  const walnut = async surface => {
    await surface.goto(base + '/store/desk-tray')
    await surface.locator('main h1').first().waitFor()
    await surface.getByRole('link', { name: 'Walnut', exact: true }).click()
    await surface.waitForURL(/variant=/)
    return surface.url()
  }
  const cartLine = async surface => {
    await surface.goto(base + '/store/cart')
    await surface.locator('main h1').first().waitFor()
    const item = surface.locator('main ul li').filter({ hasText: 'Walnut' })
    const count = await item.count()
    if (!count) return null
    return { quantity: await item.first().getByLabel('Quantity').inputValue(), total: squash(await item.first().locator('strong').first().innerText()) }
  }
  const pageHeadings = surface => surface.locator('main h1').count()
  const matrixCheck = async (path, label, themeShot) => {
    for (const [system, choice] of [['light', 'System'], ['dark', 'System'], ['dark', 'Light'], ['light', 'Dark']]) {
      await page.emulateMedia({ colorScheme: system, reducedMotion: 'reduce' })
      await page.setViewportSize({ width: 1280, height: 900 })
      await open(page, path)
      await appearance(choice)
      await page.reload()
      await page.locator('main h1').first().waitFor()
      for (const width of [320, 390, 768, 1280, 1440]) {
        await page.setViewportSize({ width, height: 900 })
        const wide = await beyond(page); if (wide.length) find(`${label} ${choice}/${system} ${width}: overflow ${wide.join(' ')}`)
        const low = await lowContrast(page); if (low.length) find(`${label} ${choice}/${system} ${width}: low contrast ${low.join(', ')}`)
        if (themeShot && width === 390 && choice === 'System' && system === 'dark') await shot(themeShot + '-390-dark')
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 }); await appearance('System')
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 }); await open(page, path)
      await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
      const wide = await beyond(page); if (wide.length) find(`200% text ${label} ${width}: overflow ${wide.join(' ')}`)
    }
    await page.setViewportSize({ width: 1280, height: 900 })
  }

  const phases = {
    async 'pub-gate'() {
      adminControl()
      await ensureSignedIn()
      await open(page, reviewPath)
      expect(await shown(page, 'Publish your shop introduction'), 'gate: the review page did not open')
      const words = squash(await text(page))
      for (const piece of [draftText.name, draftText.tagline, 'Desk essentials.']) expect(words.includes(piece), `gate: the review does not show the saved "${piece}"`)
      expect(words.includes(policySentence), 'gate: the policy sentence is missing')
      expect(await page.getByRole('button', { name: 'Publish to buyers', exact: true }).count() === 0, 'gate: a publish control is shown while policy is unverified')
      // The rail's Sign out form stays (shared devices); no other form, and no publish, restore or retry control, may exist.
      const publication = page.locator('main form').filter({ hasNot: page.getByRole('button', { name: 'Sign out', exact: true }) })
      expect(await publication.count() === 0, 'gate: the blocked review has ' + await publication.count() + ' publication forms')
      expect(await page.getByRole('button', { name: /Publish|Restore|Check previous submission/ }).count() === 0, 'gate: a publish, restore or retry control is shown')
      expect(await page.getByRole('button', { name: 'Sign out', exact: true }).count() === 1, 'gate: Sign out is missing')
      expect(/Not published yet\./.test(words), 'gate: the unpublished state is not named')
      expect(/purchasing are managed separately/.test(words), 'gate: products and purchasing are not described as separate')
      await noRaw(page, 'gate review'); await noAdmin(page, 'gate review')
      await open(page, versionsPath)
      expect(/Nothing has been published yet\./.test(squash(await text(page))), 'gate: the versions page does not say nothing is published')
      await asBuyer(async buyer => introOnStore(buyer, null, 'gate guest'))
      networkCheck('gate')
    },

    async 'pub-ready'() {
      await ensureSignedIn()
      await open(page, reviewPath)
      const words = squash(await text(page))
      expect(words.includes(synthetic), 'ready: the review does not say "' + synthetic + '"')
      const button = page.getByRole('button', { name: 'Publish to buyers', exact: true })
      expect(await button.count() === 1, 'ready: no single publish control')
      expect(!!(await button.getAttribute('aria-describedby')), 'ready: the publish control has no consequence text')
      await shot('review-ready')
      await confirm(page, 'Publish to buyers')
      const banner = await liveNotice(page, /Version 1 is live\./, 'ready')
      expect(banner === 'Version 1 is live.', 'ready: banner reads ' + JSON.stringify(banner))
      expect(await page.getByRole('button', { name: 'Publish to buyers', exact: true }).count() === 0, 'ready: the matching version still offers publishing')
      expect(/This presentation matches the live version\./.test(squash(await text(page))), 'ready: the matching sentence is missing')
      await noAdmin(page, 'ready status')
      await asBuyer(async buyer => { await introOnStore(buyer, draftText, 'ready guest'); await shot('store-introduction-1280', buyer) })
      networkCheck('ready')
    },

    async 'pub-selection'() {
      await ensureSignedIn()
      let url = '', before = null
      await asBuyer(async buyer => {
        url = await walnut(buyer)
        expect(await buyer.getByRole('link', { name: 'Walnut', exact: true }).getAttribute('aria-current') === 'true', 'selection: Walnut is not marked selected')
        expect(/USD\s?18\.50/.test(squash(await status(buyer).first().innerText())), 'selection: Walnut is not USD 18.50')
        await buyer.getByLabel('Quantity').fill('2')
        await buyer.getByRole('button', { name: /^Add .* to cart$/ }).click()
        if (!['/store/cart', '/store/checkout'].includes(new URL(buyer.url()).pathname)) await buyer.locator('[data-cart-toast] a').click()
        await buyer.waitForURL('**/store/cart**')
        before = await cartLine(buyer)
        expect(before?.quantity === '2', 'selection: the guest cart does not hold Walnut x2: ' + JSON.stringify(before))
      })
      await saveDraft('A little more room', 'From Manila.\nFor your desk.')
      await open(page, reviewPath)
      expect(/Changed since the live version: name|Changed since the live version: tagline|Changed since the live version:/.test(squash(await text(page))), 'selection: changed fields are not named')
      await confirm(page, 'Publish to buyers')
      expect(await liveNotice(page, /Version 2 is live\./, 'selection') !== null, 'selection: version 2 is not live')
      await asBuyer(async buyer => {
        await introOnStore(buyer, { name: draftText.name, tagline: 'A little more room', introduction: 'From Manila.\nFor your desk.' }, 'selection guest')
        await buyer.goto(url)
        await buyer.locator('main h1').first().waitFor()
        expect(await buyer.getByRole('link', { name: 'Walnut', exact: true }).getAttribute('aria-current') === 'true', 'selection: Walnut is not selected after the publish: ' + buyer.url())
        expect(buyer.url() === url, 'selection: the URL changed from ' + url + ' to ' + buyer.url())
        const after = await cartLine(buyer)
        expect(after?.quantity === '2' && after.total === before.total, `selection: the cart line changed ${JSON.stringify(before)} -> ${JSON.stringify(after)}`)
        evidence.push(Promise.resolve('cart ' + JSON.stringify(after)))
      })
      networkCheck('selection')
    },

    async 'pub-availability'() {
      await ensureSignedIn()
      await asBuyer(async buyer => {
        await buyer.goto(base + '/store/desk-tray')
        await buyer.getByRole('link', { name: 'Walnut', exact: true }).click(); await buyer.waitForURL(/variant=/)
        const facts = squash(await status(buyer).first().innerText())
        expect(/Out of stock/.test(facts), 'availability: the PDP does not say Out of stock: ' + facts)
        expect(/USD\s?21\.00/.test(facts), 'availability: the PDP does not show the new USD 21.00 price: ' + facts)
        expect(await buyer.getByRole('button', { name: /^Add .* to cart$/ }).count() === 0, 'availability: an add control is shown at zero stock')
        const line = await cartLine(buyer)
        expect(line?.quantity === '2', 'availability: the Walnut line is gone or changed: ' + JSON.stringify(line))
        await buyer.locator('main ul li').filter({ hasText: 'Walnut' }).first().getByLabel('Quantity').fill('3')
        await buyer.locator('main ul li').filter({ hasText: 'Walnut' }).first().getByRole('button', { name: /Update/ }).click()
        await buyer.locator('main [role=alert]').first().waitFor()
        expect(/no longer available/.test(await buyer.locator('main [role=alert]').first().innerText()), 'availability: no unavailable alert on an over-stock update')
        const again = await cartLine(buyer)
        expect(again?.quantity === '2', 'availability: the quantity changed to ' + again?.quantity)
        evidence.push(Promise.resolve('cart before ' + JSON.stringify(line) + ' after ' + JSON.stringify(again)))
      })
      await open(page, reviewPath)
      const words = squash(await text(page))
      expect(words.includes('A priced product variant has no available quantity.'), 'availability: the stock reason is not shown')
      expect(words.includes('Your current live version stays visible'), 'availability: no live-stays-visible warning')
      expect(await page.getByRole('button', { name: 'Publish to buyers', exact: true }).count() === 0, 'availability: publishing is offered at zero stock')
      expect(await page.locator('main p').filter({ hasText: /^Please / }).count() <= 1, 'availability: more than one operator request')
      await noRaw(page, 'availability review')
      await asBuyer(async buyer => introOnStore(buyer, { name: draftText.name, tagline: 'A little more room', introduction: 'From Manila.\nFor your desk.' }, 'availability guest'))
      networkCheck('availability')
    },

    async 'pub-restore'() {
      await ensureSignedIn()
      const numbers = await versionNumbers(page)
      expect(numbers[0] === 2, 'restore: the versions page does not start at 2: ' + numbers)
      await open(page, versionsPath + '/1')
      expect(await shown(page, 'Version 1'), 'restore: version 1 did not open')
      expect(squash(await text(page)).includes('Room to think'), 'restore: version 1 does not show its text')
      await shot('version-detail-1280')
      expect(/creates a new version/.test(squash(await text(page))), 'restore: the new-version explanation is missing')
      await confirm(page, 'Restore this version')
      expect(await liveNotice(page, /Version 3 is live\. It restores version 1\./, 'restore') !== null, 'restore: version 3 is not live')
      await open(page, '/onboarding/presentation')
      expect(await tag(page).inputValue() === 'A little more room', 'restore: the working draft changed')
      await asBuyer(async buyer => {
        await introOnStore(buyer, draftText, 'restore guest')
        const line = await cartLine(buyer)
        expect(line?.quantity === '2', 'restore: the guest cart changed: ' + JSON.stringify(line))
        await buyer.goto(base + '/store/desk-tray'); await buyer.getByRole('link', { name: 'Walnut', exact: true }).click(); await buyer.waitForURL(/variant=/)
        expect(/Out of stock/.test(squash(await status(buyer).first().innerText())), 'restore: availability is not current native state')
      })
      await open(page, versionsPath + '/1')
      expect(await page.getByRole('button', { name: 'Restore this version', exact: true }).count() === 0, 'restore: restore is offered for text that is already live')
      expect(/This presentation matches the live version\./.test(squash(await text(page))), 'restore: no matching sentence')
      networkCheck('restore')
    },

    async 'pub-restore-blocked'() {
      await ensureSignedIn()
      await open(page, versionsPath + '/1')
      const words = squash(await text(page))
      expect(words.includes('Room to think') || words.includes(policySentence), 'restore-blocked: neither the text nor the policy sentence is shown')
      expect(words.includes(policySentence), 'restore-blocked: the policy sentence is missing')
      expect(await page.getByRole('button', { name: 'Restore this version', exact: true }).count() === 0, 'restore-blocked: a restore control is shown while policy is unverified')
      await noRaw(page, 'restore-blocked'); await noAdmin(page, 'restore-blocked')
      await asBuyer(async buyer => introOnStore(buyer, draftText, 'restore-blocked guest'))
      networkCheck('restore-blocked')
    },

    async 'pub-history'() {
      await ensureSignedIn()
      const numbers = await versionNumbers(page)
      expect(JSON.stringify(numbers) === JSON.stringify([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]), 'history: versions ' + JSON.stringify(numbers))
      const words = squash(await text(page))
      expect(/most recent 10 versions/.test(words) && (words.match(/Live now/g) ?? []).length === 1, 'history: limit sentence or live label wrong')
      expect(!/Desk collection|Northlight/.test(words), 'history: the list shows version text')
      expect(await page.getByRole('link', { name: 'View version 7', exact: true }).count() === 1, 'history: no accessible "View version 7" link')
      await page.getByRole('link', { name: 'View version 7', exact: true }).click()
      expect(await shown(page, 'Version 7'), 'history: version 7 did not open')
      expect(squash(await text(page)).includes('Desk collection 7'), 'history: the detail does not show its own text')
      expect(!/Desk collection (6|8)\b/.test(squash(await text(page))), 'history: the detail shows a neighbour')
      await noAdmin(page, 'history detail')
      // Full history is kept: version 2 is outside the ten shown but still readable, with its own text and no neighbour.
      await open(page, versionsPath + '/2')
      expect(await shown(page, 'Version 2'), 'history: the older version 2 did not open')
      expect(!/Desk collection/.test(squash(await text(page))), 'history: version 2 shows another version\'s text')
      await open(page, versionsPath + '/13')
      expect(await shown(page, 'Version not found.'), 'history: an unknown version is not refused')
      expect(!/Desk collection|Introduction for version/.test(await page.locator('body').innerText()), 'history: the refusal shows version text')
      networkCheck('history')
    },

    async 'pub-replay'() {
      await ensureSignedIn()
      await open(page, reviewPath)
      const id = await page.locator('main form input[name=requestId]').inputValue()
      expect(/^[0-9a-f-]{36}$/.test(id), 'replay: no request id on the form')
      await confirm(page, 'Publish to buyers')
      expect(await liveNotice(page, /Version 1 is live\./, 'replay') !== null, 'replay: not live')
      await page.goBack()
      await page.locator('main h1').first().waitFor()
      const again = page.getByRole('button', { name: 'Publish to buyers', exact: true })
      if (await again.count()) {
        const same = await page.locator('main form input[name=requestId]').inputValue()
        expect(same === id, 'replay: Back shows a different request id')
        await again.click()
        await page.locator('main h1').first().waitFor()
      }
      const numbers = await versionNumbers(page)
      expect(JSON.stringify(numbers) === '[1]', 'replay: resubmitting created versions ' + JSON.stringify(numbers))
      await open(page, reviewPath); await noRaw(page, 'replay')
      networkCheck('replay')
    },

    async 'pub-stale'() {
      await ensureSignedIn()
      await open(page, reviewPath); await confirm(page, 'Publish to buyers')
      expect(await liveNotice(page, /Version 1 is live\./, 'stale') !== null, 'stale: version 1 not live')
      await saveDraft('Second tagline', 'Second introduction.')
      const other = await page.context().newPage(); watch(other)
      await open(page, reviewPath); await open(other, reviewPath)
      await confirm(other, 'Publish to buyers')
      expect(await liveNotice(other, /Version 2 is live\./, 'stale second tab') !== null, 'stale: the second tab did not publish')
      await confirm(page, 'Publish to buyers')
      await page.locator('main [role=alert]').first().waitFor()
      expect(/changed while you were reviewing|already live|already used/.test(squash(await alerts(page).first().innerText())), 'stale: the conflict is not explained: ' + await alerts(page).first().innerText())
      expect(await page.getByRole('button', { name: 'Check previous submission', exact: true }).count() === 0, 'stale: a definitive conflict offers a retry')
      const numbers = await versionNumbers(page)
      expect(JSON.stringify(numbers) === '[2,1]', 'stale: versions ' + JSON.stringify(numbers))
      await noRaw(page, 'stale'); await other.close()
      networkCheck('stale')
    },

    async 'pub-nojs'() {
      await ensureSignedIn()
      const context = await scriptless()
      try {
        const surface = await context.newPage(); focus = surface
        await surface.goto(base + reviewPath)
        await surface.getByRole('button', { name: 'Publish to buyers', exact: true }).click()
        await surface.locator('main [role=status]').filter({ hasText: /Version 1 is live\./ }).first().waitFor()
        await surface.goto(base + versionsPath)
        expect(await surface.locator('main ul a').count() === 1, 'nojs: the versions list does not show one version')
        await surface.goto(base + versionsPath + '/1')
        expect(await shown(surface, 'Version 1'), 'nojs: the detail did not open')
        await noAdmin(surface, 'nojs detail')
      } finally { await context.close() }
      await asBuyer(async buyer => introOnStore(buyer, draftText, 'nojs guest'))
      networkCheck('nojs')
    },

    async 'pub-matrix'() {
      await ensureSignedIn()
      await matrixCheck(reviewPath, 'review', 'review')
      await matrixCheck(versionsPath, 'versions', 'versions')
      await matrixCheck(versionsPath + '/7', 'detail', null)
      await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
      await open(page, versionsPath)
      await focusWalk(page, 'Version 12')
      networkCheck('matrix')
    },

    async 'pub-failures'() {
      // Run with live version 12 and policy on (after kit-pub-history12). Modes are set here through the proxy control and cleared after each case.
      const mode = name => proxy('/mode?name=' + name, 'POST')
      const guestStore = async (label, expectIntro) => asBuyer(async buyer => {
        const started = Date.now()
        await buyer.goto(base + '/store'); await buyer.locator('main h1').first().waitFor()
        expect(Date.now() - started < 18000, `${label}: /store took ${Date.now() - started} ms`)
        const body = await buyer.locator('body').innerText()
        expect(expectIntro || !/Desk collection|Northlight/.test(body), `${label}: /store shows merchant text`)
        expect(await buyer.locator('section[aria-labelledby="shop-introduction-heading"]').count() === (expectIntro ? 1 : 0), `${label}: introduction count`)
        expect(!/temporarily unavailable|SERVICE_UNAVAILABLE/i.test(body), `${label}: /store shows an error banner`)
      })
      await ensureSignedIn()
      for (const kind of ['503', 'Malformed', 'Lost', 'Slow']) { await mode('pubPublic' + kind); await guestStore('public ' + kind, false); await mode('pass') }
      await guestStore('public clear', true)
      for (const [target, path] of [['Overview', reviewPath], ['Overview', versionsPath], ['Detail', versionsPath + '/7']]) {
        for (const kind of ['503', 'Malformed']) {
          await mode('pub' + target + kind)
          await visit(page, path); await page.locator('main h1').first().waitFor()
          const words = squash(await text(page))
          expect(/Publication is temporarily unavailable\./.test(words), `${target} ${kind} ${path}: no unavailable heading: ${words.slice(0, 120)}`)
          expect(!/Desk collection|Introduction for version|Publish to buyers|Restore this version/.test(words), `${target} ${kind} ${path}: shows stale content or a control`)
          await noRaw(page, `${target} ${kind} ${path}`)
          await mode('pass')
        }
      }
      const before = (await versionNumbers(page))[0]
      expect(before === 12, 'failures: live version is ' + before)
      // A write that does not commit: 503 is not forwarded. The same request is checked, then applied once.
      await saveDraft('Failure tagline one', 'Failure introduction one.')
      await open(page, reviewPath); await mode('pubPublish503'); await confirm(page, 'Publish to buyers')
      await page.getByRole('button', { name: 'Check previous submission', exact: true }).waitFor()
      expect(/couldn.t confirm the result/.test(await alerts(page).first().innerText()), 'publish 503: no service alert')
      await mode('pass')
      // Nothing was forwarded, so nothing committed; checking the same request then applies it exactly once.
      await page.getByRole('button', { name: 'Check previous submission', exact: true }).click()
      expect(await liveNotice(page, /Version 13 is live\./, 'publish 503 check') !== null, 'publish 503: the check did not apply the request once')
      // A write that commits and loses its answer: the check returns the receipt, and exactly one version is created.
      await saveDraft('Failure tagline two', 'Failure introduction two.')
      await open(page, reviewPath); await mode('pubPublishLost'); await confirm(page, 'Publish to buyers')
      await page.getByRole('button', { name: 'Check previous submission', exact: true }).waitFor()
      expect(/may still take effect/.test(await text(page)), 'publish lost: no explanation')
      await mode('pass')
      await page.getByRole('button', { name: 'Check previous submission', exact: true }).click()
      expect(await liveNotice(page, /Version 14 is live\./, 'publish lost check') !== null, 'publish lost: the check did not return version 14')
      const numbers = await versionNumbers(page)
      expect(numbers[0] === 14 && numbers.length === 10, 'publish lost: versions ' + JSON.stringify(numbers))
      // Restore, not committed (503 is not forwarded): history is unchanged as seen from a second tab, then the original request is
      // retried from this page and applied exactly once.
      const check = page.getByRole('button', { name: 'Check previous submission', exact: true })
      await open(page, versionsPath + '/5'); await mode('pubRestore503'); await confirm(page, 'Restore this version')
      await check.waitFor(); await mode('pass')
      const second = await page.context().newPage(); watch(second)
      expect(JSON.stringify(await versionNumbers(second)) === JSON.stringify([14, 13, 12, 11, 10, 9, 8, 7, 6, 5]), 'restore 503: history changed before the retry')
      await second.close(); focus = page
      await check.click()
      expect(await liveNotice(page, /Version 15 is live\. It restores version 5\./, 'restore 503 check') !== null, 'restore 503: the retry did not apply the request once')
      expect((await versionNumbers(page)).slice(0, 2).join() === '15,14', 'restore 503: versions ' + (await versionNumbers(page)).join())
      // Restore whose answer is lost after commit, from a different source (version 5 now matches the live text): the retry returns the receipt.
      await open(page, versionsPath + '/6'); await mode('pubRestoreLost'); await confirm(page, 'Restore this version')
      await check.waitFor(); await mode('pass')
      await check.click()
      expect(await liveNotice(page, /Version 16 is live\. It restores version 6\./, 'restore lost check') !== null, 'restore lost: the retry did not return version 16')
      expect((await versionNumbers(page)).slice(0, 2).join() === '16,15', 'restore lost: exactly one version was not created: ' + (await versionNumbers(page)).join())
      await noAdmin(page, 'failures'); networkCheck('failures')
    },

    async 'pub-off'() {
      // Storefront profile publish-off, started with a live version present: every publication surface is an empty 404, data is kept.
      await ensureSignedIn()
      for (const path of [reviewPath, versionsPath, versionsPath + '/1']) await emptyNotFound(page, path, 'off')
      for (const path of ['/onboarding', '/onboarding/preview']) {
        await open(page, path)
        const links = await page.evaluate(() => [...document.querySelectorAll('a[href], form[action]')].map(el => el.getAttribute('href') ?? el.getAttribute('action'))
          .filter(raw => { try { const p = new URL(raw, location.href).pathname; return p === '/onboarding/publish' || p.startsWith('/onboarding/publish/') } catch { return false } }))
        expect(links.length === 0, `off: ${path} has links or forms to publication: ${links.join(', ')}`)
        expect(!/Publish your shop|Review publication|Previous versions|Live now|Version \d+ is live/.test(squash(await text(page))), `off: ${path} mentions publication`)
      }
      await asBuyer(async buyer => introOnStore(buyer, null, 'off guest'))
      networkCheck('off')
    },

    async 'pub-expired'() {
      await visit(page, reviewPath)
      expect(await shown(page, 'Your session expired.') || /\/sign-in/.test(page.url()), 'expired: neither the expiry notice nor sign-in: ' + page.url())
      await leaks(page, 'expired review', ['Northlight', 'Room to think', 'Desk essentials', 'Version'])
      expect(await page.locator('main form').filter({ has: page.getByRole('button', { name: /Publish|Restore/ }) }).count() === 0, 'expired: a publish or restore control is shown')
      networkCheck('expired')
    },

    async 'pub-revoke'() {
      // The runner starts this phase in a new browser session (pub-expired deletes the old one), so sign in as the revoked merchant first.
      await ensureSignedIn()
      for (const path of [reviewPath, versionsPath, versionsPath + '/1']) {
        await open(page, path)
        expect(await shown(page, 'Shop access is unavailable.'), `revoke: ${path} did not fail closed`)
        await leaks(page, 'revoke ' + path, ['Northlight', 'Room to think', 'Desk essentials', 'Version 1'])
        expect(await page.getByRole('button', { name: /Publish|Restore/ }).count() === 0, `revoke: ${path} shows a control`)
      }
      await asBuyer(async buyer => introOnStore(buyer, null, 'revoke guest'))
      networkCheck('revoke')
    },
  }

  if (!Object.hasOwn(phases, phase)) throw new Error('unknown phase ' + phase)
  try { await phases[phase]() } catch (error) { find('stopped: ' + String(error.message).split('\n')[0]) }
  page.off('pageerror', onError)
  page.off('response', onResponse)
  if (pageErrors.length) find('page errors: ' + pageErrors.slice(0, 3).join(' | '))
  // The count in the header is of real findings. The surface snapshot and the diag line below are evidence for them, not findings.
  const real = findings.length
  if (findings.length) {
    // Evidence for the failing page: where it is, what it was served as, what it shows, and a capture.
    const seen = await page.evaluate(() => ({ h1: document.querySelector('h1')?.innerText.trim().slice(0, 80) ?? '',
      main: (document.querySelector('main')?.innerText ?? document.body.innerText).replace(/\s+/g, ' ').slice(0, 400) })).catch(() => ({ h1: '?', main: '?' }))
    await page.screenshot({ path: `/work/out/${phase}/fail-${phase}.png`, fullPage: true }).catch(() => {})
    if (evidence.length) findings.push(await evidence[0])
    find(`diag: url=${page.url()} served=${JSON.stringify(served.slice(-4))} h1=${JSON.stringify(seen.h1)} main=${JSON.stringify(seen.main)} counts=${JSON.stringify(await counts().catch(() => null))}`)
  }
  if (findings.length) throw new Error(`${phase}: ${real} finding${real === 1 ? '' : 's'} (evidence lines follow)\n` + findings.slice(0, 25).join('\n'))
  return `${phase} passed`
}
