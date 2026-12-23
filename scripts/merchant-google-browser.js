// MG-U v1.2 (Amendments 1 and 2): the single merchant entry page /sign-in (modes Sign in and ?mode=create) with the Google control and an in-place mode switch, in the guarded disposable runtime only. The runner
// (scripts/merchant-google-runner.mjs, Opus) starts the storefront profile for the phase, seeds the synthetic applicant
// merchant@c2.example.test, opens a browser session, then runs:
//   playwright-cli goto 'http://127.0.0.1:8000/sign-in?phase=<phase>'
//   playwright-cli run-code --filename=scripts/merchant-google-browser.js
// Phases and storefront profiles: mg-on (all merchant Google settings present), mg-off (switch unset), mg-partial (switch on,
// client secret missing), plus mg-start (/start answers 404, no redirect). The in-place switch (no navigation) is checked inside mg-on. Callback phases (need Astra's MG-I route
// /merchant-auth/google and Opus's synthetic issuer https://merchant-issuer.test, profile mg-on, applicant fixture-returning seeded for
// mg-returning, mg-back and mg-switch-a): mg-returning, mg-new, mg-refused, mg-cancel, mg-back, mg-host (start the page on
// http://127.0.0.1:<port>), mg-switch-a then, after the runner turns the switch off, mg-switch-b. Only the synthetic issuer is driven.
async page => {
  const start = new URL(page.url())
  const base = start.origin
  const phase = start.searchParams.get('phase')
  const merchant = { email: 'merchant@c2.example.test', password: 'c2-synthetic-merchant-pass' }
  const enabled = phase === 'mg-on'
  const findings = []
  const find = message => findings.push(message)
  const expect = (value, message) => { if (!value) find(message) }
  const requests = []
  const onRequest = request => requests.push(new URL(request.url()).origin)
  const onError = error => find('page error: ' + String(error.message).slice(0, 120))
  page.on('request', onRequest)
  page.on('pageerror', onError)

  const modes = [['/sign-in', 'Sign in', 'sign-in'], ['/sign-in?mode=create', 'Create account', 'create']]
  const messages = {
    google: 'Google sign-in could not be completed. If you registered with a password, sign in with it.',
    cancelled: 'Google sign-in was cancelled. You can try again.',
    unavailable: 'Google sign-in is unavailable right now. You can still use your email and password.',
  }
  const open = async (path, query = '') => { await page.goto(base + path + (query && path.includes('?') ? '&' + query.slice(1) : query)); await page.locator('h1').first().waitFor() }
  const mainText = async surface => (await surface.locator('main').innerText()).replaceAll('\u00a0', ' ')
  const luminance = rgb => { const [r, g, b] = rgb.map(v => { const s = v / 255; return s <= .03928 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4 }); return .2126 * r + .7152 * g + .0722 * b }
  const parse = value => (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number)
  const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + .05) / (y + .05) }

  const structure = async ([path, tab, mode]) => {
    const label = `${phase} ${mode}`
    await open(path)
    const googleLinks = await page.locator('main a[href^="/merchant-auth"]').evaluateAll(all => all.map(a => a.getAttribute('href')))
    if (enabled) expect(googleLinks.length === 1 && googleLinks[0] === '/merchant-auth/google', `${label}: expected one Google link to /merchant-auth/google, got ${JSON.stringify(googleLinks)}`)
    else expect(googleLinks.length === 0, `${label}: a Google link is present while Google is ${phase}`)
    // The switch: two ordinary links, the current one marked.
    const switchLinks = await page.getByRole('navigation', { name: 'Account access' }).getByRole('link').evaluateAll(all => all.map(a => [a.getAttribute('href'), a.textContent.trim(), a.getAttribute('aria-current')]))
    expect(JSON.stringify(switchLinks) === JSON.stringify([['/sign-in', 'Sign in', mode === 'sign-in' ? 'page' : null], ['/sign-in?mode=create', 'Create account', mode === 'create' ? 'page' : null]]), `${label}: switch ${JSON.stringify(switchLinks)}`)
    const google = page.getByText('Continue with Google', { exact: false }).first()
    const apple = page.getByRole('button', { name: /Continue with Apple/ })
    expect(await google.count() === 1, `${label}: no Continue with Google control`)
    expect(await apple.count() === 1 && await apple.isDisabled() && /Unavailable/.test(await apple.innerText()), `${label}: Apple is not a disabled Unavailable button`)
    expect(await apple.getAttribute('href') === null && await apple.getAttribute('formaction') === null, `${label}: Apple has a destination`)
    if (enabled) {
      const link = page.getByRole('link', { name: 'Continue with Google', exact: true })
      expect(await link.count() === 1, `${label}: the Google link's accessible name is not exactly "Continue with Google"`)
    } else {
      const off = page.getByRole('button', { name: /Continue with Google/ })
      expect(await off.count() === 1 && await off.isDisabled() && /Unavailable/.test(await off.innerText()), `${label}: the disabled Google control is missing`)
      console.log(`${label}: disabled Google accessible name: ` + JSON.stringify(await off.evaluate(el => el.textContent.replace(/\s+/g, ' ').trim())))
    }
    expect(await page.locator('main form').count() === 1, `${label}: only the password form may exist`)
    const email = page.getByLabel('Email address'), password = page.getByLabel('Password', { exact: true })
    expect(await email.count() === 1 && await password.count() === 1, `${label}: the email form is not usable`)
    const y = async locator => (await locator.first().boundingBox())?.y ?? -1
    const divider = page.getByText('Or use your email', { exact: true })
    const [gy, dy, ey] = [await y(google), await y(divider), await y(email)]
    expect(gy >= 0 && gy < dy && dy < ey, `${label}: order is Google ${gy}, divider ${dy}, email ${ey}`)
    expect(await page.locator('main hr, main img').count() === 0, `${label}: rule or image in the entry page`)
    const body = await mainText(page)
    expect(/Registered with a password\? Keep signing in with your email and password\./.test(body) === (mode === 'sign-in'), `${label}: password guidance`)
    expect(/An operator connects your store before you can manage it\./.test(body) === (mode === 'create'), `${label}: operator explanation`)
    expect(await page.getByRole('button', { name: mode === 'create' ? 'Create merchant account' : 'Sign in', exact: true }).count() === 1, `${label}: submit button name`)
    expect(await page.locator('main svg[aria-hidden=true]').count() >= 1, `${label}: the Google mark is missing or not aria-hidden`)
  }

  const responsive = async ([path, , mode]) => {
    for (const [width, height, zoom] of [[320, 700, true], [390, 844, false], [768, 1000, false], [1280, 800, false], [1440, 900, false]]) {
      await page.setViewportSize({ width, height })
      await open(path)
      if (zoom) await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
      expect(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)), `${phase} ${mode}: horizontal overflow at ${width}px${zoom ? ' with 200% text' : ''}`)
      const targets = await page.locator('main nav a, main [class*=social] a, main [class*=social] button, main form button').evaluateAll(all => all.map(el => { const r = el.getBoundingClientRect(); return { name: el.textContent.trim().slice(0, 28), w: Math.round(r.width), h: Math.round(r.height), inside: r.left >= 0 && r.right <= innerWidth } }))
      for (const t of targets) expect(t.h >= 44 && t.w >= 44 && t.inside, `${phase} ${mode}: ${JSON.stringify(t)} is under 44px or leaves the screen at ${width}px`)
      if (zoom) await page.evaluate(() => { document.documentElement.style.fontSize = '' })
    }
    await page.setViewportSize({ width: 1440, height: 900 })
  }

  const keyboard = async ([path, , mode]) => {
    const label = `${phase} ${mode}`
    await open(path)
    await page.locator('h1').first().focus()
    const order = []
    for (let step = 0; step < 9; step++) {
      await page.keyboard.press('Tab')
      order.push(await page.evaluate(() => { const el = document.activeElement; const style = getComputedStyle(el)
        return { name: (el.getAttribute('name') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 30), ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2, inMain: !!el.closest('main') } }))
    }
    const inMain = order.filter(item => item.inMain), names = inMain.map(item => item.name)
    expect(!names.some(name => /Continue with Apple/.test(name)), `${label}: disabled Apple received focus`)
    const iSignIn = names.indexOf('Sign in'), iCreate = names.indexOf('Create account'), iEmail = names.indexOf('email'), iPassword = names.indexOf('password')
    expect(iSignIn === 0 && iCreate === 1, `${label}: the switch is not first in tab order: ${JSON.stringify(names)}`)
    expect(iEmail > 1 && iPassword > iEmail, `${label}: email then password not reached: ${JSON.stringify(names)}`)
    const iGoogle = names.findIndex(name => /Continue with Google/.test(name))
    if (enabled) expect(iGoogle > iCreate && iGoogle < iEmail, `${label}: Google is not between the switch and the email field: ${JSON.stringify(names)}`)
    else expect(iGoogle === -1, `${label}: the disabled Google control received focus`)
    expect(inMain.every(item => item.ring), `${label}: a focused control has no visible ring: ${JSON.stringify(inMain.filter(item => !item.ring).map(item => item.name))}`)
  }

  const colours = async ([path, , mode]) => {
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme })
      await open(path)
      const tones = await page.locator('main [class*=social] a, main [class*=social] button, main nav a').evaluateAll(all => all.map(el => {
        const s = getComputedStyle(el); return { name: el.textContent.trim().slice(0, 24), fg: s.color, bg: s.backgroundColor, disabled: el.matches(':disabled') } }))
      for (const t of tones) {
        // A transparent background (the unselected switch link) sits on the track, which is the page tone.
        const track = t.bg === 'rgba(0, 0, 0, 0)' ? await page.evaluate(() => getComputedStyle(document.querySelector('main nav')).backgroundColor) : t.bg
        const ratio = contrast(parse(t.fg), parse(track)); expect(ratio >= (t.disabled ? 3 : 4.5), `${phase} ${mode} ${scheme}: ${t.name} contrast ${ratio.toFixed(2)}`)
      }
    }
    await page.emulateMedia({ colorScheme: null })
  }

  // Motion: under 250 ms, transform and opacity only, absent under reduced motion.
  const motion = async () => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto(base + '/sign-in?error=google')
    const running = await page.evaluate(() => document.getAnimations().map(a => ({ props: [...new Set(a.effect.getKeyframes().flatMap(k => Object.keys(k)))].filter(k => !['offset', 'easing', 'composite', 'computedOffset'].includes(k)), total: a.effect.getComputedTiming().endTime })))
    expect(running.length >= 1, 'motion: no entry animation in no-preference')
    for (const item of running) expect(item.props.every(p => ['opacity', 'transform'].includes(p)) && item.total <= 250, 'motion: ' + JSON.stringify(item))
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(base + '/sign-in?error=google')
    const reduced = await page.evaluate(() => document.getAnimations().length)
    expect(reduced === 0, 'reduced motion: ' + reduced + ' animations still run')
    await page.emulateMedia({ reducedMotion: null })
  }

  // /start no longer exists: 404, no redirect, whatever the query.
  const gone = async () => {
    for (const query of ['', '?mode=create', '?error=fields&next=https://elsewhere.example']) {
      const response = await page.request.get(base + '/start' + query, { maxRedirects: 0 })
      expect(response.status() === 404 && !response.headers().location, `/start${query}: ${response.status()} ${response.headers().location ?? ''}`)
    }
  }

  // Amendment 2: with JavaScript the switch changes the mode in place. No navigation, no document or RSC request, the URL, title and
  // alert follow, focus stays on the activated link, nothing below the switch jumps, and only the changing parts animate.
  const switchLink = name => page.getByRole('navigation', { name: 'Account access' }).getByRole('link', { name, exact: true })
  const positions = async () => [await page.getByRole('link', { name: 'Continue with Google', exact: true }).boundingBox(), await page.locator('main form button').boundingBox()].map(box => Math.round(box.y))
  const switching = async () => {
    for (const [from, to, link, title, heading, submit, autocomplete, minLength] of [
      ['/sign-in', 'create', 'Create account', 'Create merchant account | Merqloom', 'Start your shop.', 'Create merchant account', 'new-password', '12'],
      ['/sign-in?mode=create', 'sign-in', 'Sign in', 'Merchant sign-in | Merqloom', 'Merchant sign-in', 'Sign in', 'current-password', '1'],
    ]) {
      const label = `switch to ${to}`
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await open(from)
      // The first-load entrance animations (fill: both) stay listed as finished; wait for them, then only a running one is a switch effect.
      await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished)))
      await page.evaluate(() => { window.__switchMarker = 'alive'; window.__navigations = performance.getEntriesByType('navigation').length; window.__history = history.length })
      const before = await positions(), seen = []
      const watch = request => seen.push({ url: request.url(), document: request.isNavigationRequest() || request.resourceType() === 'document', rsc: 'rsc' in request.headers() || /[?&]_rsc=/.test(request.url()) })
      page.on('request', watch)
      await switchLink(link).click()
      const animations = await page.evaluate(() => document.getAnimations().filter(a => a.playState !== 'finished').map(a => ({ target: a.effect.target?.matches('[class*=indicator]') ? 'indicator' : a.effect.target?.closest('[data-for]') ? 'text' : a.effect.target?.matches('main form button span') ? 'label' : (a.effect.target?.tagName ?? 'none') + '.' + (a.effect.target?.className ?? ''),
        props: [...new Set(a.effect.getKeyframes().flatMap(k => Object.keys(k)))].filter(k => !['offset', 'easing', 'composite', 'computedOffset'].includes(k)), total: a.effect.getComputedTiming().endTime })))
      const during = await positions()
      await page.waitForTimeout(400)
      page.off('request', watch)
      expect(await page.evaluate(() => window.__switchMarker) === 'alive', `${label}: the document was replaced (window marker lost)`)
      expect(await page.evaluate(() => performance.getEntriesByType('navigation').length === window.__navigations && history.length === window.__history), `${label}: a navigation entry or history entry was added`)
      expect(seen.filter(r => r.document || r.rsc || new URL(r.url).pathname === '/sign-in').length === 0, `${label}: the switch made a document or server request: ${JSON.stringify(seen.slice(0, 4))}`)
      const url = new URL(page.url())
      expect(url.pathname === '/sign-in' && url.searchParams.get('mode') === (to === 'create' ? 'create' : null) && !url.searchParams.has('error'), `${label}: URL is ${page.url()}`)
      expect(await page.title() === title, `${label}: title is ${await page.title()}`)
      expect(await switchLink(link).getAttribute('aria-current') === 'page' && await switchLink(link === 'Sign in' ? 'Create account' : 'Sign in').getAttribute('aria-current') === null, `${label}: aria-current`)
      expect(await page.evaluate(() => document.activeElement?.textContent?.trim()) === link, `${label}: focus left the activated link`)
      expect((await page.locator('h1').innerText()).trim() === heading, `${label}: heading ${await page.locator('h1').innerText()}`)
      expect(await page.getByRole('button', { name: submit, exact: true }).count() === 1, `${label}: submit label`)
      const field = page.getByLabel('Password', { exact: true })
      expect(await field.getAttribute('autocomplete') === autocomplete && await field.getAttribute('minlength') === minLength, `${label}: password attributes`)
      const body = await mainText(page)
      expect(/Use at least 12 characters\./.test(body) === (to === 'create') && /Registered with a password\?/.test(body) === (to === 'sign-in'), `${label}: guidance and method note`)
      expect(JSON.stringify(before) === JSON.stringify(during) && JSON.stringify(before) === JSON.stringify(await positions()), `${label}: layout moved (before ${before}, during ${during}, after ${await positions()})`)
      expect(animations.length >= 1 && animations.every(a => ['indicator', 'text', 'label'].includes(a.target) && a.props.every(p => ['opacity', 'transform', 'visibility'].includes(p)) && a.total <= 250), `${label}: motion ${JSON.stringify(animations)}`)
    }
    // An error alert is dismissed by a switch (the one deliberate change of height), and ?error leaves the URL.
    await open('/sign-in?error=google')
    await switchLink('Create account').click()
    expect(await page.locator('main [role=alert]').count() === 0 && !new URL(page.url()).searchParams.has('error'), 'the error alert or ?error stayed after a switch')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await open('/sign-in')
    await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished)))
    await switchLink('Create account').click()
    expect(await page.evaluate(() => document.getAnimations().filter(a => a.playState !== 'finished').length) === 0, 'reduced motion: the switch still animates')
    expect(new URL(page.url()).searchParams.get('mode') === 'create', 'reduced motion: the switch did not apply')
    await page.emulateMedia({ reducedMotion: null })
  }

  const phases = {
    async 'mg-on'() { await common(); await texts(); await gone(); await motion(); await switching() },
    async 'mg-off'() { await common(); await texts(); await signInCreate() },
    async 'mg-partial'() { await common(); await texts(); await signIn() },
    async 'mg-start'() { await gone() },
    async 'mg-returning'() { await via('/sign-in', 'Continue as returning merchant'); await landed('/onboarding'); await quiet() },
    // One Google control serves both modes: an unknown identity creates one waiting applicant after provider proof.
    async 'mg-new'() {
      await via('/sign-in?mode=create', 'Continue as new merchant'); await landed('/onboarding'); await quiet()
    },
    async 'mg-refused'() {
      for (const text of ['Stale sign-in', 'Use another provider', 'Unverified email']) {
        await via('/sign-in', text); await landed('/sign-in'); await alerted(messages.google, text)
        await page.goto(base + '/onboarding'); await page.waitForURL(/\/sign-in/).catch(() => find(text + ': a session exists'))
      }
      await quiet()
    },
    async 'mg-cancel'() {
      for (const path of ['/sign-in', '/sign-in?mode=create']) {
        await via(path, 'Cancel'); await landed('/sign-in'); await alerted(messages.cancelled, path)
        // The control is the same in both modes and the mode never reaches the server, so every Google failure returns to plain /sign-in.
        expect(!new URL(page.url()).searchParams.has('mode'), `${path}: cancel must return to /sign-in without a mode (${page.url()})`)
      }
      await quiet()
    },
    // Sign out, then Back, must not show onboarding; a new Google start must show the provider's login again (prompt=login).
    async 'mg-back'() {
      await via('/sign-in', 'Continue as returning merchant'); await landed('/onboarding')
      await page.getByRole('button', { name: 'Sign out', exact: true }).click()
      await page.waitForURL(/\/sign-in/)
      await page.goBack().catch(() => {})
      await page.waitForTimeout(500)
      const shown = await page.locator('main').innerText().catch(() => '')
      expect(!/Sign out/.test(shown) && !/\/onboarding/.test(new URL(page.url()).pathname), 'Back after sign-out shows the signed-in console at ' + page.url())
      await page.goto(base + '/sign-in')
      await page.locator('main a[href="/merchant-auth/google"]').click()
      await page.waitForURL(/merchant-issuer\.test\/authorize/).catch(() => find('a second Google start did not reach the provider login: silent reuse'))
      await quiet()
    },
    // Started from the 127.0.0.1 alias: the browser must end at the configured localhost origin before the provider, with no
    // merchant transaction cookie left on the alias.
    async 'mg-host'() {
      expect(start.hostname === '127.0.0.1', 'mg-host must start on the 127.0.0.1 alias, got ' + start.hostname)
      await page.goto(start.origin + '/sign-in')
      await page.locator('main a[href="/merchant-auth/google"]').click()
      await page.waitForURL(/merchant-issuer\.test\/authorize/)
      const cookies = await page.context().cookies(start.origin)
      expect(!cookies.some(c => /merchant/i.test(c.name)), 'a merchant cookie was set on the alias: ' + cookies.map(c => c.name).join(','))
      await quiet()
    },
    async 'mg-switch-a'() { await via('/sign-in', 'Continue as returning merchant'); await landed('/onboarding') },
    // After the runner turned the switch off: the Google session is refused and the user lands on sign-in with the fixed message.
    async 'mg-switch-b'() {
      await page.goto(base + '/onboarding')
      await page.waitForURL(/\/sign-in\?error=unavailable/).catch(() => find('refused Google session landed at ' + page.url()))
      await alerted(messages.unavailable)
      await quiet()
    },
  }
  // From an entry page, press the Google anchor, wait for the synthetic provider, choose one of its exact links.
  const via = async (path, link) => {
    await open(path)
    await page.locator('main a[href^="/merchant-auth/"]').click()
    await page.waitForURL(/merchant-issuer\.test\/authorize/)
    await page.getByRole('link', { name: link, exact: true }).click()
  }
  const landed = async path => {
    try { await page.waitForURL(url => url.pathname === path, { timeout: 15000 }) } catch { find(`expected ${path}, at ${page.url()}`) }
  }
  const alerted = async (message, label = '') => {
    const alerts = await page.locator('main [role=alert]').allInnerTexts().catch(() => [])
    expect(alerts.length === 1 && alerts[0].replaceAll('\u00a0', ' ').trim() === message, `${label} alert ${JSON.stringify(alerts)}`)
  }
  // The provider must never have been asked to log out; the buyer account cookie must be untouched.
  const quiet = async () => {
    const stats = await page.context().request.get('https://merchant-issuer.test/fixture/stats', { ignoreHTTPSErrors: true }).then(r => r.json()).catch(() => null)
    expect(stats && stats.logout === 0, 'provider stats: ' + JSON.stringify(stats))
    const names = (await page.context().cookies()).map(c => c.name)
    expect(!names.includes('merqloom_store_account'), 'the buyer account cookie exists')
  }
  const common = async () => {
    for (const mode of modes) {
      await structure(mode)
      await responsive(mode)
      await keyboard(mode)
      await colours(mode)
      await noScript(mode)
    }
    expect(requests.every(origin => origin === base), `requests left the storefront origin: ${JSON.stringify([...new Set(requests.filter(origin => origin !== base))])}`)
  }
  // The fixed messages: each code shows exactly one alert in either mode; start-required no longer exists.
  const texts = async () => {
    for (const [path, , mode] of modes) {
      for (const [code, message] of Object.entries(messages)) {
        await open(path, '?error=' + code)
        const alerts = await page.locator('main [role=alert]').allInnerTexts()
        expect(alerts.length === 1 && alerts[0].replaceAll('\u00a0', ' ').trim() === message, `${phase} ${mode}?error=${code}: alerts ${JSON.stringify(alerts)}`)
        expect(!/provider|token|assertion|nonce|auth0|google-oauth2/i.test(await mainText(page)), `${phase} ${mode}?error=${code}: provider text`)
      }
    }
  }
  const noScript = async ([path, , mode]) => {
    const browser = page.context().browser()
    const context = await browser.newContext({ javaScriptEnabled: false })
    const plain = await context.newPage()
    try {
      await plain.goto(base + path)
      const hrefs = await plain.locator('main a[href^="/merchant-auth"]').evaluateAll(all => all.map(a => a.getAttribute('href')))
      expect(JSON.stringify(hrefs) === JSON.stringify(enabled ? ['/merchant-auth/google'] : []), `no JS ${mode}: Google links ${JSON.stringify(hrefs)}`)
      expect(await plain.locator('main form input[name=email]').count() === 1, `no JS ${mode}: email form missing`)
      // The switch is two ordinary links: following the other one changes the mode without JavaScript.
      await plain.getByRole('link', { name: mode === 'create' ? 'Sign in' : 'Create account', exact: true }).click()
      await plain.waitForLoadState()
      expect(new URL(plain.url()).searchParams.get('mode') === (mode === 'create' ? null : 'create'), `no JS ${mode}: the switch did not change the mode (${plain.url()})`)
    } finally { await context.close() }
  }
  // Off or partial: email and password sign-in still reach onboarding.
  const signIn = async () => {
    // Start in create mode and switch in place, so the form must submit with the sign-in action.
    await open('/sign-in?mode=create')
    await switchLink('Sign in').click()
    await page.waitForFunction(() => location.search === '')
    await page.getByLabel('Email address').fill(merchant.email)
    await page.getByLabel('Password', { exact: true }).fill(merchant.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    try { await page.waitForURL(/\/onboarding/) } catch { find(`${phase}: password sign-in did not reach onboarding (at ${page.url()})`) }
  }

  // Create mode with the password: an existing address fails generically and stays in create mode; a new one reaches onboarding.
  const signInCreate = async () => {
    // Start in sign-in mode and switch in place, so the form must submit with the create action.
    await open('/sign-in')
    await switchLink('Create account').click()
    await page.waitForFunction(() => location.search === '?mode=create')
    await page.getByLabel('Email address').fill(merchant.email)
    await page.getByLabel('Password', { exact: true }).fill(merchant.password + '-longer')
    await page.getByRole('button', { name: 'Create merchant account', exact: true }).click()
    try { await page.waitForURL(url => url.pathname === '/sign-in' && url.searchParams.get('mode') === 'create' && url.searchParams.get('error') === 'credentials') } catch { find(`create failure did not stay in create mode (at ${page.url()})`) }
    await alerted('Registration could not be completed. If you already have an account, sign in to resume setup.', 'create failure')
    await page.getByLabel('Email address').fill('created@c2.example.test')
    await page.getByLabel('Password', { exact: true }).fill('c2-synthetic-created-pass')
    await page.getByRole('button', { name: 'Create merchant account', exact: true }).click()
    try { await page.waitForURL(/\/onboarding/) } catch { find(`${phase}: password create did not reach onboarding (at ${page.url()})`) }
  }

  if (!Object.hasOwn(phases, phase)) throw new Error('unknown phase ' + phase)
  try { await phases[phase]() } catch (error) { find('stopped: ' + String(error.message).split('\n')[0]) }
  page.off('request', onRequest)
  page.off('pageerror', onError)
  if (findings.length) {
    await page.screenshot({ path: `/work/out/${phase}/fail-${phase}.png`, fullPage: true }).catch(() => {})
    throw new Error(`${phase}: ${findings.length} finding${findings.length === 1 ? '' : 's'}\n` + findings.slice(0, 25).join('\n'))
  }
  return `${phase} passed`
}
