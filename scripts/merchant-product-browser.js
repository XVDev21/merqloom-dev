// C2-Products P1-U: operator-assisted product guidance, against the real backend, in the guarded disposable runtime only.
// One persistent browser session. The runner (scripts/c2-integration-runner.mjs, Opus) prepares state and storefront and backend
// profiles for each phase, resets the proxy counters, then runs:
//   playwright-cli goto 'http://127.0.0.1:8000/onboarding?phase=<phase>'   (guide-product: /sign-in?phase=guide-product)
//   playwright-cli run-code --filename=scripts/merchant-product-browser.js
// The storefront runs with MERQLOOM_MERCHANT_ADMIN_ORIGIN set to the local Admin origin as an adversarial input; merchant pages
// must never show it. Operator state changes are runner prep through native Admin, never browser actions in the merchant context.
// Phases, in order (prep in brackets): guide-product [kit-clear], guide-nojs, guide-matrix, guide-env-set, guide-env-unset
// [storefront profile both-admin-unset], guide-draft [kit-draft], guide-price [op-publish], guide-unmanaged [kit-unmanaged],
// guide-backorder [kit-backorder], guide-nostock [kit-nostock], guide-location [kit-nolocation], guide-source [kit-source],
// guide-region [kit-region], guide-shipping-php [kit-p1-shipping-php], guide-shipping [kit-clear, kit-ready], guide-preview, guide-unpublished [op-unpublish],
// guide-failures, guide-setup-down [kit], guide-setup-malformed [restore, proxy version2], guide-operator-context,
// guide-expired [expire], guide-revoked [revoke]. Revocation is final, so expired and revoked run last. Every kit-* step starts
// with kit-clear. Preparation per phase is in docs/verification/C2-PRODUCT-BROWSER.md.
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

  // Exact copy from docs/handoffs/C2-PRODUCT.md (the unit test pins this table to the contract).
  const lead = 'Share this text with your operator. This page does not send it.'
  const requests = {
    PRODUCT_REQUIRED: 'Please prepare my first product. Product name: __. Variant: __. Price in USD: __. Available quantity: __.',
    REGION_NOT_PH_USD: 'Please check that my shop is set up for the Philippines with prices in USD.',
    DRAFT_ONLY: 'Please review my catalog. There are no published variants to check yet.',
    PRICE_MISSING_USD: 'Please add a base price in USD for my product variant.',
    SOURCE_NOT_DIRECT: 'Please verify which variants use my shop’s own inventory.',
    STOCK_UNMANAGED: 'Please turn on inventory tracking for my product variant.',
    STOCK_BACKORDER: 'Please turn off backorders for my product variant.',
    STOCK_NO_LOCATION: 'Please link a stock location to my shop’s sales channel.',
    STOCK_NONE: 'Please check the available quantity for my priced variant at a linked stock location.',
    SHIPPING_NONE_PH: 'Please set up a delivery option for the Philippines.',
    SHIPPING_PRICE_NOT_USD: 'Please add a price in USD for Philippine delivery.',
  }
  // What an empty valid preview says about the same reason (preview-catalog.tsx), and whether it points to Back to setup.
  const emptyCopy = {
    REGION_NOT_PH_USD: 'This shop’s Philippine USD setup is not ready. Your operator checks it.',
    PRODUCT_REQUIRED: 'No product has been added to this shop yet. Your operator adds products.',
    DRAFT_ONLY: 'There are no published variants to check yet.',
    PRICE_MISSING_USD: 'A product variant needs a base price in USD before it can appear here.',
    SOURCE_NOT_DIRECT: 'A variant’s inventory is not verified as this shop’s own yet.',
    STOCK_UNMANAGED: 'A priced variant is not tracking inventory yet.',
    STOCK_BACKORDER: 'A priced variant still allows backorders. Preview needs tracked stock without them.',
    STOCK_NO_LOCATION: 'No stock location is linked to this shop’s sales channel yet.',
    STOCK_NONE: 'A priced variant has no available quantity at a linked stock location yet.',
  }
  const pointer = 'Back to setup has a request you can share with your operator.'
  const publishInstruction = /\b(un)?publish (it|them|your|a|the|this|that)\b/i
  const squash = value => value.replaceAll('\u00a0', ' ').replace(/\s+/g, ' ').trim()
  const nextCard = surface => surface.locator('section[aria-labelledby="setup-next"]')
  const promises = /\bwithin\b|\bhours?\b|\bdays?\b|we will|ticket|contact us|support|e-?mail|phone|call us/i

  // The guide on the setup page: one request, exact text, the fixed lead line, selectable with one click, nothing to press.
  const guide = async (surface, reason, label, { refresh = true } = {}) => {
    const wanted = requests[reason]
    const card = nextCard(surface)
    await card.waitFor()
    const words = squash(await card.innerText())
    expect(await card.getByRole('heading', { name: 'Ask your operator', exact: true }).count() === 1, `${label}: no "Ask your operator" heading in the next step`)
    expect(words.split(lead).length === 2, `${label}: the lead line is not shown exactly once: ${words.slice(0, 160)}`)
    expect(words.split(wanted).length === 2, `${label}: the ${reason} request is not shown exactly once: ${words.slice(0, 200)}`)
    expect(!promises.test(words.replace(wanted, '')), `${label}: the next step promises a channel or a time: ${words.slice(0, 160)}`)
    expect(!publishInstruction.test(words), `${label}: the next step instructs the merchant to publish: ${words.slice(0, 160)}`)
    const sent = (await surface.locator('main p').allInnerTexts()).map(squash).filter(item => /^Please /.test(item))
    expect(sent.length === 1 && sent[0] === wanted, `${label}: requests on the page ${JSON.stringify(sent)}`)
    const request = card.locator('p', { hasText: wanted }).last()
    await request.click()
    const picked = squash(await request.evaluate(() => getSelection().toString()))
    expect(picked === wanted, `${label}: one click selects ${JSON.stringify(picked.slice(0, 80))}`)
    expect(await request.evaluate(el => getComputedStyle(el).userSelect) === 'all', `${label}: the request is not user-select all`)
    // The request must read as its own block inside the card, with or without :has() support: the card and the request never share a background.
    const surfaces = await request.evaluate(el => ({ request: getComputedStyle(el).backgroundColor, card: getComputedStyle(el.closest('section')).backgroundColor }))
    expect(surfaces.request !== surfaces.card, `${label}: the request and its card share the background ${surfaces.card}`)
    expect(await request.locator('xpath=..').locator('a, button, input, textarea, select, form').count() === 0, `${label}: a control sits in the guide`)
    expect(await surface.getByRole('button', { name: 'Refresh checks', exact: true }).count() === 1, `${label}: no Refresh checks`)
    await noAdmin(surface, label)
    if (refresh) {
      await proxy('/reset', 'POST')
      await surface.getByRole('button', { name: 'Refresh checks', exact: true }).click()
      for (let waited = 0; waited < 40 && (await counts()).setupGet < 1; waited++) await surface.waitForTimeout(250)
      expect((await counts()).setupGet >= 1, `${label}: Refresh checks did not read setup again`)
      await card.waitFor()
      const again = (await surface.locator('main p').allInnerTexts()).map(squash).filter(item => /^Please /.test(item))
      expect(again.length === 1 && again[0] === wanted, `${label}: after Refresh the requests are ${JSON.stringify(again)}`)
    }
  }
  // The preview for a catalog that is valid and empty: one explanation, a pointer for reasons that have a request, the short privacy
  // sentence only, no template, no instruction to publish.
  const emptyPreview = async (surface, reason, label) => {
    await open(surface, '/onboarding/preview')
    expect(await shown(surface, 'Nothing to preview yet'), `${label}: preview is not the valid-empty state`)
    const block = squash(await heading(surface, 'Nothing to preview yet').locator('xpath=..').innerText())
    const wanted = 'Nothing to preview yet ' + emptyCopy[reason] + (requests[reason] ? ' ' + pointer : '')
    expect(block === wanted, `${label}: empty preview says ${JSON.stringify(block)}`)
    expect(!publishInstruction.test(block) && !/Add a product|Product name: __|\bin Products\b|Admin|[A-Z]{3,}_[A-Z_]+/.test(block), `${label}: empty preview has an instruction, a template, Admin or a code`)
    const main = squash(await text(surface))
    expect(main.includes('Your shop introduction is private.') && !main.includes('Products shown here are already published'), `${label}: the empty preview does not use the short privacy sentence`)
    expect(!/^Please /m.test(await text(surface)), `${label}: a request template on the preview`)
    expect(!await surface.locator('main li').count(), `${label}: products or demonstrations shown`)
    expect(!await surface.locator('main a[href]').filter({ hasNotText: /Edit presentation|Back to setup|Sign out/ }).count(), `${label}: an unexpected link in the preview`)
    await noAdmin(surface, label + ' preview')
  }
  // Failed, expired and revoked reads show no request, no explanation and no shop data.
  const noGuidance = async (surface, label) => {
    const body = squash(await surface.locator('body').innerText())
    for (const word of ['Please ', 'Share this text', 'Ask your operator', 'Nothing to preview yet', 'Products shown here', 'Next step', shop, 'Desk Tray'])
      expect(!body.includes(word), `${label}: shows "${word}"`)
    await noAdmin(surface, label)
  }
  const reasonPhase = (reason, titles, { preview = true } = {}) => async () => {
    await open(page, '/onboarding')
    const heading1 = squash(await page.locator('#setup-next').innerText())
    expect(titles.some(title => heading1 === 'Next step: ' + title), `${reason}: next step heading is ${JSON.stringify(heading1)}, wanted one of ${titles.join(' / ')}`)
    await guide(page, reason, reason)
    if (preview) await emptyPreview(page, reason, reason)
    networkCheck(reason)
  }
  const holder = () => page.context().browser().contexts().find(context => context !== page.context() && context.pages().some(item => item.url().includes('/onboarding')))
  const normalize = html => html
    .replace(/\$ACTION[_A-Z]*[:\w.-]*/g, '$ACTION')
    .replace(/\b[0-9a-f]{32,}\b/g, 'H')
    .replace(/:R[0-9a-z]+:/g, ':R:')
  const envRoutes = ['/onboarding', '/onboarding/presentation', '/onboarding/preview']
  const snapshot = async () => {
    const out = {}
    for (const path of envRoutes) { await open(page, path); out[path] = normalize(await page.content()) }
    return out
  }
  // Retail product pages. A missing product is a confirmed 404 from the proxy's own page (proxy.ts missingPage): HTML, private no-store,
  // the "Product not found" heading, its message and one recovery link, and nothing about the product. A 503, a redirect or a generic 200
  // outage page is not absence and is reported as such. The published control is a real 200 for the same route.
  const plain = html => html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
  const facts = (status, headers, html) => `status=${status} type=${headers['content-type'] ?? ''} title=${JSON.stringify((html.match(/<title>([^<]*)<\/title>/) ?? [])[1] ?? '')} h1=${JSON.stringify((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) ?? [])[1]?.replace(/<[^>]+>/g, '').trim() ?? '')} body=${JSON.stringify(plain(html).slice(0, 300))}`
  const retailMissing = async (handle, title, label) => {
    const response = await page.request.get(base + '/store/' + handle, { maxRedirects: 0 })
    const html = await response.text()
    const seen = facts(response.status(), response.headers(), html)
    expect(response.status() === 404, `${label}: /store/${handle} answered ${response.status()}, not a confirmed 404: ${seen}`)
    expect(/text\/html/.test(response.headers()['content-type'] ?? ''), `${label}: /store/${handle} 404 is not an HTML page: ${seen}`)
    expect(/private/.test(response.headers()['cache-control'] ?? '') && /no-store/.test(response.headers()['cache-control'] ?? ''), `${label}: /store/${handle} 404 is cacheable`)
    expect(/<h1>Product not found<\/h1>/.test(html) && html.includes('That product is unavailable in the catalog.'), `${label}: /store/${handle} is not the Product not found page: ${seen}`)
    expect(/<a href="\/store">Browse the catalog<\/a>/.test(html), `${label}: /store/${handle} has no readable recovery link to the catalog`)
    expect(!html.includes(title) && !/USD\s?\d|Buying is off|Add to cart/i.test(html), `${label}: /store/${handle} 404 shows product details`)
  }
  // The published control is read the way a buyer does: a fresh context with no merchant session, a real navigation, and the rendered
  // heading (the same way C2-P public-parity reads it), so streaming and hydration are not mistaken for absence or presence.
  const retailPublished = async (handle, title, label) => {
    // Not watched: the buyer's public pages are not merchant surfaces, so they stay out of the merchant network log.
    const buyer = await page.context().browser().newContext({ viewport: { width: 1280, height: 900 } })
    try {
      const store = await buyer.newPage()
      const response = await store.goto(base + '/store/' + handle)
      let shownTitle = ''
      try { await store.locator('main h1').first().waitFor({ timeout: 15000 }); shownTitle = squash(await store.locator('main h1').first().innerText()) } catch {}
      const seen = facts(response?.status() ?? 0, response?.headers() ?? {}, await store.content().catch(() => ''))
      expect(response?.status() === 200 && shownTitle === title, `${label}: /store/${handle} does not show the heading ${JSON.stringify(title)} (heading ${JSON.stringify(shownTitle)}): ${seen}`)
      expect(!/Product not found|temporarily unavailable/.test(squash(await store.locator('main').innerText().catch(() => ''))), `${label}: /store/${handle} shows an error state`)
    } finally { await buyer.close() }
  }
  const failureStates = [['presentation', '/onboarding/presentation', 'Presentation is temporarily unavailable.'], ['preview', '/onboarding/preview', 'Preview is temporarily unavailable.']]
  watchContext(page.context())

  const phases = {
    async 'guide-product'() {
      adminControl()
      if (new URL(page.url()).pathname === '/sign-in') await signIn(page)
      await open(page, '/onboarding')
      expect(await shown(page, 'Next step: Products'), 'product: next step is not Products')
      const main = squash(await text(page))
      expect(main.includes('Your operator adds products to this shop. Share the details below with them, then refresh your checks.'), 'product: the operator explanation is missing')
      expect(main.includes('No product has been added yet.') && !/Create your first product|Open Products|Manage products/.test(main), 'product: old self-service wording is shown')
      expect(await shown(page, 'Ask your operator'), 'product: no Ask your operator heading')
      // Publication instructions are checked only where they could be given: the next-step card (bare word, since this card has no disclosure)
      // and every control. The checklist's own "Publishing" row and "do not publish" sentence are disclosures and are not instructions.
      expect(!/publish/i.test(squash(await nextCard(page).innerText())), 'product: the next step mentions publishing')
      const controls = (await page.locator('main a, main button').allInnerTexts()).map(squash)
      expect(!controls.some(label => /publish/i.test(label)), 'product: a control offers publishing: ' + JSON.stringify(controls))
      await guide(page, 'PRODUCT_REQUIRED', 'product')
      await page.setViewportSize({ width: 390, height: 844 })
      await shot('product-390')
      await page.setViewportSize({ width: 1280, height: 900 })
      await emptyPreview(page, 'PRODUCT_REQUIRED', 'product')
      await page.getByRole('link', { name: 'Back to setup', exact: true }).click()
      await arrive(page, '**/onboarding')
      await guide(page, 'PRODUCT_REQUIRED', 'product after Back to setup', { refresh: false })
      networkCheck('product')
    },

    async 'guide-nojs'() {
      const context = await scriptless()
      try {
        const surface = await context.newPage()
        await open(surface, '/onboarding')
        await guide(surface, 'PRODUCT_REQUIRED', 'no JS product')
        await emptyPreview(surface, 'PRODUCT_REQUIRED', 'no JS product')
      } finally { await context.close() }
    },

    async 'guide-matrix'() {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      for (const path of ['/onboarding', '/onboarding/preview']) {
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
            const low = await lowContrast(page)
            if (low.length) find(`${label} ${width}: low contrast ${low.join(', ')}`)
            if (path === '/onboarding' && (width === 320 || width === 1280) && system === 'dark' && choice === 'System') await shot(`product-${width}-dark`)
          }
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
          if (path === '/onboarding' && width === 320) await shot('product-200-320')
        }
      }
      await page.setViewportSize({ width: 1280, height: 900 })
      await open(page, '/onboarding')
      const motion = await page.getByRole('button', { name: 'Refresh checks', exact: true }).evaluate(el => getComputedStyle(el).transitionDuration)
      expect(parseFloat(motion) <= .001, 'reduced motion: Refresh checks still animates ' + motion)
      await focusWalk(page, 'Refresh checks')
      networkCheck('matrix')
    },

    async 'guide-env-set'() {
      const set = await snapshot()
      for (const path of envRoutes) expect(!adminText.test(set[path]), `env set: ${path} shows the configured Admin origin`)
      await page.evaluate(value => localStorage.setItem('c2-env-set', value), JSON.stringify(set))
      networkCheck('env set')
    },

    async 'guide-env-unset'() {
      const unset = await snapshot()
      const stored = JSON.parse(await page.evaluate(() => localStorage.getItem('c2-env-set')) ?? 'null')
      expect(!!stored, 'env unset: no snapshot from the configured-origin phase')
      for (const path of envRoutes) {
        if (!stored) break
        const a = stored[path], b = unset[path]
        let at = 0
        while (at < a.length && at < b.length && a[at] === b[at]) at++
        expect(a === b, `env unset: ${path} differs from the configured-origin HTML at ${at}: ${JSON.stringify(a.slice(at - 20, at + 60))} vs ${JSON.stringify(b.slice(at - 20, at + 60))}`)
        expect(!adminText.test(b), `env unset: ${path} shows an Admin destination`)
      }
      await page.evaluate(() => localStorage.removeItem('c2-env-set'))
      networkCheck('env unset')
    },

    async 'guide-draft'() {
      await reasonPhase('DRAFT_ONLY', ['USD price'])()
      // A draft counts toward setup but is absent from retail (and from the preview, checked above).
      await retailMissing('p1-lamp', 'P1 Lamp', 'draft')
      // Leave a second browser on the stale setup page for the Refresh journey in the next phase.
      const held = await fresh({ storageState: await page.context().storageState() })
      watchContext(held)
      const surface = await held.newPage()
      await open(surface, '/onboarding')
      await guide(surface, 'DRAFT_ONLY', 'held draft', { refresh: false })
    },

    async 'guide-price'() {
      const other = holder()
      expect(!!other, 'price: the held browser was not found')
      if (other) {
        const surface = other.pages()[0]
        expect(squash(await text(surface)).includes(requests.DRAFT_ONLY), 'price: the held page lost its earlier request before Refresh')
        await proxy('/reset', 'POST')
        await surface.getByRole('button', { name: 'Refresh checks', exact: true }).click()
        for (let waited = 0; waited < 40 && (await counts()).setupGet < 1; waited++) await surface.waitForTimeout(250)
        await nextCard(surface).waitFor()
        for (let waited = 0; waited < 20 && !squash(await text(surface)).includes(requests.PRICE_MISSING_USD); waited++) await surface.waitForTimeout(250)
        expect(!squash(await text(surface)).includes(requests.DRAFT_ONLY), 'price: Refresh kept the earlier request')
        await guide(surface, 'PRICE_MISSING_USD', 'refreshed after the operator published', { refresh: false })
        await other.close()
      }
      await reasonPhase('PRICE_MISSING_USD', ['USD price'])()
    },

    async 'guide-unmanaged'() { await reasonPhase('STOCK_UNMANAGED', ['Stock'])() },
    async 'guide-backorder'() { await reasonPhase('STOCK_BACKORDER', ['Stock'])() },
    async 'guide-nostock'() { await reasonPhase('STOCK_NONE', ['Stock'])() },
    async 'guide-location'() { await reasonPhase('STOCK_NO_LOCATION', ['Stock'])() },
    async 'guide-source'() { await reasonPhase('SOURCE_NOT_DIRECT', ['Stock', 'Products', 'USD price'])() },
    async 'guide-region'() { await reasonPhase('REGION_NOT_PH_USD', ['Selling region'])() },
    // A priced product that is eligible, and a Philippine delivery option priced only in PHP: delivery is the first unmet step and the request
    // asks for a USD price. The preview is populated (the product is eligible), so it carries no empty-state explanation or request.
    async 'guide-shipping-php'() {
      await reasonPhase('SHIPPING_PRICE_NOT_USD', ['Delivery settings'], { preview: false })()
      await open(page, '/onboarding/preview')
      const main = squash(await text(page))
      expect(!main.includes('Nothing to preview yet') && main.includes('P1 Lamp') && main.includes('USD 12.00'), 'shipping php: the preview is not populated with P1 Lamp USD 12.00')
      expect(!/^Please /m.test(await text(page)), 'shipping php: a request template on the preview')
      await open(page, '/onboarding')
      expect(!squash(await text(page)).includes(requests.SHIPPING_NONE_PH), 'shipping php: the no-delivery request is shown beside a PHP-only option')
    },

    // With the region restored and Desk Tray eligible, delivery is the primary step; the preview is populated, not empty.
    async 'guide-shipping'() {
      await reasonPhase('SHIPPING_NONE_PH', ['Delivery settings'], { preview: false })()
      await open(page, '/onboarding/preview')
      const main = squash(await text(page))
      expect(!main.includes('Nothing to preview yet') && main.includes('Desk Tray'), 'shipping: the preview is not populated')
    },

    async 'guide-preview'() {
      await open(page, '/onboarding/preview')
      const main = squash(await text(page))
      expect(main.includes('Your shop introduction is private. Products shown here are already published and may be visible to buyers.'), 'preview: populated privacy sentence missing')
      expect(main.split('Your shop introduction is private.').length === 2, 'preview: the privacy notice is not shown once')
      expect(main.includes('Desk Tray') && main.includes('USD 12.34') && main.includes('Buying is off in preview') && !main.includes('Nothing to preview yet'), 'preview: populated catalog missing')
      expect(!/^Please /m.test(await text(page)), 'preview: a request template on a populated preview')
      await retailPublished('desk-tray', 'Desk Tray', 'preview')
      await noAdmin(page, 'populated preview')
      // The preview sets its text in the brand face, like the workspace, and from 64rem the shop's words sit beside the catalog.
      const face = await page.locator('main section[aria-labelledby="preview-products"] p').first().evaluate(el => getComputedStyle(el).fontFamily)
      expect(/Manrope/.test(face), 'preview: text is not set in the brand face: ' + face)
      const bar = await page.locator('header a').first().evaluate(el => getComputedStyle(el).fontFamily)
      expect(/Manrope/.test(bar), 'preview: the toolbar is not set in the brand face: ' + bar)
      for (const width of [768, 1280, 1440]) {
        await page.setViewportSize({ width, height: 900 })
        const boxes = await page.evaluate(() => {
          const rect = el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom } }
          return { hero: rect(document.querySelector('main header')), catalog: rect(document.querySelector('main section[aria-labelledby="preview-products"]')),
            width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }
        })
        expect(boxes.scroll <= boxes.width, `preview ${width}: the page scrolls sideways`)
        if (width >= 1024) expect(boxes.hero.right <= boxes.catalog.left + 1 && Math.abs(boxes.hero.top - boxes.catalog.top) < 80, `preview ${width}: the shop's words are not beside the catalog ${JSON.stringify(boxes)}`)
        else expect(boxes.catalog.top >= boxes.hero.bottom - 1, `preview ${width}: the catalog is not below the shop's words ${JSON.stringify(boxes)}`)
        if (width === 1440) await shot('preview-1440')
      }
      await page.setViewportSize({ width: 1280, height: 900 })
      const held = await fresh({ storageState: await page.context().storageState() })
      watchContext(held)
      const surface = await held.newPage()
      await open(surface, '/onboarding/preview')
      expect(squash(await text(surface)).includes('Desk Tray'), 'preview: the held preview is not populated')
      networkCheck('preview')
    },

    async 'guide-unpublished'() {
      const other = holder()
      expect(!!other, 'unpublished: the held browser was not found')
      if (other) {
        const surface = other.pages()[0]
        await surface.reload()
        await surface.locator('main h1').first().waitFor()
        expect(await shown(surface, 'Nothing to preview yet'), 'unpublished: a fresh read still shows the product')
        expect(!squash(await text(surface)).includes('Desk Tray'), 'unpublished: Desk Tray is still shown after withdrawal')
        await other.close()
      }
      await emptyPreview(page, 'DRAFT_ONLY', 'unpublished')
      await retailMissing('desk-tray', 'Desk Tray', 'unpublished')
      await open(page, '/onboarding')
      await guide(page, 'DRAFT_ONLY', 'unpublished')
      networkCheck('unpublished')
    },

    async 'guide-failures'() {
      try {
        for (const [route, path, failure] of failureStates) {
          for (const mode of ['503', 'Malformed']) {
            await proxy(`/mode?name=${route}${mode}`, 'POST')
            await visit(page, path)
            expect(await shown(page, failure), `${route}${mode}: no failure state`)
            await noGuidance(page, `${route}${mode}`)
            expect(await page.getByRole('link', { name: 'Try again', exact: true }).count() === 1, `${route}${mode}: no retry`)
          }
        }
      } finally { await proxy('/mode?name=pass', 'POST') }
      await open(page, '/onboarding')
      await guide(page, 'DRAFT_ONLY', 'after the failures', { refresh: false })
      networkCheck('failures')
    },

    async 'guide-setup-down'() {
      await visit(page, '/onboarding')
      expect(await shown(page, 'Setup is temporarily unavailable.'), 'setup down: no retry page')
      await noGuidance(page, 'setup down')
      expect(await page.getByRole('link', { name: 'Edit shop name', exact: true }).count() === 1, 'setup down: no way to edit the shop name')
      networkCheck('setup down')
    },

    async 'guide-setup-malformed'() {
      await visit(page, '/onboarding')
      expect(await shown(page, 'Setup is temporarily unavailable.'), 'malformed: no retry page')
      await noGuidance(page, 'malformed setup')
      networkCheck('malformed')
    },

    // Native operator access stays in its own browser context. The merchant session never reaches Admin and the operator
    // session never reaches the merchant workspace.
    async 'guide-operator-context'() {
      await proxy('/mode?name=pass', 'POST')
      await page.goto(admin + '/app/products')
      await page.waitForURL('**/app/login**')
      const desk = await fresh()
      try {
        const surface = await desk.newPage()
        await surface.goto(admin + '/app/login')
        await surface.locator('input[name="email"]').fill(operator.email)
        await surface.locator('input[name="password"]').fill(operator.password)
        await surface.locator('button[type="submit"]').click()
        await surface.waitForURL(url => url.pathname.startsWith('/app/') && url.pathname !== '/app/login')
        for (const path of ['/app/products', '/app/inventory']) {
          await surface.goto(admin + path)
          await surface.getByRole('heading', { name: path.endsWith('products') ? 'Products' : 'Inventory' }).first().waitFor()
        }
        await surface.goto(base + '/onboarding')
        await surface.waitForURL(url => url.pathname === '/sign-in')
        expect(new URL(surface.url()).pathname === '/sign-in', 'operator: the operator session reached the merchant workspace')
      } finally { await desk.close() }
      await open(page, '/onboarding')
      await noAdmin(page, 'merchant after the operator signed in')
    },

    async 'guide-expired'() {
      await open(page, '/onboarding')
      expect(await shown(page, 'Your session expired.'), 'expired: workspace page missing')
      await noGuidance(page, 'expired workspace')
      for (const path of ['/onboarding/presentation', '/onboarding/preview']) {
        await visit(page, path)
        expect(await shown(page, 'Your session expired.'), `expired: ${path} did not show the notice`)
        await noGuidance(page, 'expired ' + path)
      }
      await signIn(page)
      await page.locator('#setup-next').waitFor()
      const sent = (await page.locator('main p').allInnerTexts()).map(squash).filter(item => /^Please /.test(item))
      expect(sent.length <= 1, 'expired: more than one request after signing in again ' + JSON.stringify(sent))
      networkCheck('expired')
    },

    async 'guide-revoked'() {
      for (const path of ['/onboarding', '/onboarding/presentation', '/onboarding/preview']) {
        await open(page, path)
        expect(await shown(page, 'Shop access is unavailable.'), `revoked: ${path} did not fail closed`)
        await noGuidance(page, 'revoked ' + path)
        if (path === '/onboarding/preview') {
          // The access-lost heading is a page title, not a display heading: a readable size and a tight line height, in the notice's face.
          const title = await page.locator('main h1').first().evaluate(el => { const css = getComputedStyle(el); return { size: parseFloat(css.fontSize), line: parseFloat(css.lineHeight) / parseFloat(css.fontSize), face: css.fontFamily } })
          expect(title.size <= 40 && title.line <= 1.3, `revoked: the access-lost heading is ${title.size}px with line height ${title.line.toFixed(2)}`)
          await shot('revoked-preview-1280')
        }
        expect(!await page.getByRole('textbox').count(), `revoked: ${path} shows an editor`)
      }
      await waitingSeesNothing('applicant waiting after revoke')
      networkCheck('revoked')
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
