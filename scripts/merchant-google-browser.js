// MG-U: the merchant entry pages with the Google control, in the guarded disposable runtime only. The runner
// (scripts/merchant-google-runner.mjs, Opus) starts the storefront profile for the phase, seeds the synthetic applicant
// merchant@c2.example.test, opens a browser session, then runs:
//   playwright-cli goto 'http://127.0.0.1:8000/sign-in?phase=<phase>'
//   playwright-cli run-code --filename=scripts/merchant-google-browser.js
// Phases and storefront profiles: mg-on (all merchant Google settings present), mg-off (switch unset), mg-partial (switch on,
// client secret missing). These are entry-page phases only. The callback landings, the 127.0.0.1 start redirect and Back after
// sign-out need Astra's MG-I routes and Opus's synthetic issuer and are written once those exist (see
// docs/verification/MERCHANT-GOOGLE-BROWSER.md). No real Google or Auth0 account, no tenant call, no click on the Google control.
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

  const paths = [['/sign-in', '/merchant-auth/login'], ['/start', '/merchant-auth/register']]
  const messages = {
    google: 'Google sign-in could not be completed. If you registered with a password, sign in with it.',
    cancelled: 'Google sign-in was cancelled. You can try again.',
    unavailable: 'Google sign-in is unavailable right now. You can still use your email and password.',
    'start-required': 'To use Google for the first time, create a merchant account.',
  }
  const open = async (path, query = '') => { await page.goto(base + path + query); await page.locator('h1').first().waitFor() }
  const mainText = async surface => (await surface.locator('main').innerText()).replaceAll('\u00a0', ' ')
  const luminance = rgb => { const [r, g, b] = rgb.map(v => { const s = v / 255; return s <= .03928 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4 }); return .2126 * r + .7152 * g + .0722 * b }
  const parse = value => (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number)
  const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + .05) / (y + .05) }

  const structure = async (path, link, label) => {
    await open(path)
    const googleLinks = await page.locator('main a[href^="/merchant-auth"]').evaluateAll(all => all.map(a => a.getAttribute('href')))
    if (enabled) expect(googleLinks.length === 1 && googleLinks[0] === link, `${label}: expected one Google link to ${link}, got ${JSON.stringify(googleLinks)}`)
    else expect(googleLinks.length === 0, `${label}: a Google link is present while Google is ${phase}`)
    const google = page.getByText('Continue with Google', { exact: false }).first()
    const apple = page.getByRole('button', { name: /Continue with Apple/ })
    expect(await google.count() === 1, `${label}: no Continue with Google control`)
    expect(await apple.count() === 1 && await apple.isDisabled() && /Unavailable/.test(await apple.innerText()), `${label}: Apple is not a disabled Unavailable button`)
    expect(await apple.getAttribute('href') === null && await apple.getAttribute('formaction') === null, `${label}: Apple has a destination`)
    if (!enabled) {
      const off = page.getByRole('button', { name: /Continue with Google/ })
      expect(await off.count() === 1 && await off.isDisabled() && /Unavailable/.test(await off.innerText()), `${label}: the disabled Google control is missing`)
    }
    expect(await page.locator('main form').count() === 1, `${label}: Google must not add a form`)
    const email = page.getByLabel('Email address'), password = page.getByLabel('Password', { exact: true })
    expect(await email.count() === 1 && await password.count() === 1, `${label}: the email form is not usable`)
    // Visual order: Google, then the divider, then the form.
    const y = async locator => (await locator.first().boundingBox())?.y ?? -1
    const divider = page.getByText('Or use your email', { exact: true })
    const [gy, dy, ey] = [await y(google), await y(divider), await y(email)]
    expect(gy >= 0 && gy < dy && dy < ey, `${label}: order is Google ${gy}, divider ${dy}, email ${ey}`)
    expect(await page.locator('main hr, main img, main svg').count() === 0, `${label}: rule, image or svg in the entry page`)
    const sentence = /Registered with a password\? Keep signing in with your email and password\./.test(await mainText(page))
    expect(sentence === (path === '/sign-in'), `${label}: password guidance ${sentence ? 'shown' : 'missing'}`)
    if (path === '/start') expect(/An operator will need to connect your store/.test(await mainText(page)), `${label}: operator-assignment sentence missing`)
  }

  const responsive = async (path, label) => {
    for (const [width, height, zoom] of [[320, 700, true], [390, 844, false], [768, 1000, false], [1440, 900, false]]) {
      await page.setViewportSize({ width, height })
      await open(path)
      if (zoom) await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
      const scheme = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth > innerWidth }))
      expect(!scheme.overflow, `${label}: horizontal overflow at ${width}px${zoom ? ' with 200% text' : ''}`)
      const targets = await page.locator('main [class*=social] a, main [class*=social] button, main form button').evaluateAll(all => all.map(el => { const r = el.getBoundingClientRect(); return { name: el.textContent.trim().slice(0, 28), w: Math.round(r.width), h: Math.round(r.height), inside: r.left >= 0 && r.right <= innerWidth } }))
      for (const t of targets) expect(t.h >= 44 && t.w >= 44 && t.inside, `${label}: ${JSON.stringify(t)} is under 44px or leaves the screen at ${width}px`)
      if (zoom) await page.evaluate(() => { document.documentElement.style.fontSize = '' })
    }
    await page.setViewportSize({ width: 1440, height: 900 })
  }

  const keyboard = async (path, label) => {
    await open(path)
    await page.locator('h1').first().focus()
    const order = []
    for (let step = 0; step < 8; step++) {
      await page.keyboard.press('Tab')
      order.push(await page.evaluate(() => { const el = document.activeElement; const style = getComputedStyle(el)
        return { tag: el.tagName, name: (el.getAttribute('aria-label') ?? el.getAttribute('name') ?? el.textContent ?? '').trim().slice(0, 30), href: el.getAttribute('href'),
          ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2, inMain: !!el.closest('main') } }))
    }
    const inMain = order.filter(item => item.inMain)
    expect(!inMain.some(item => /Continue with Apple/.test(item.name)), `${label}: disabled Apple received focus`)
    const names = inMain.map(item => item.name || item.tag)
    const iEmail = names.indexOf('email'), iPassword = names.indexOf('password')
    expect(iEmail >= 0 && iPassword > iEmail, `${label}: keyboard never reached email then password: ${JSON.stringify(names)}`)
    if (enabled) {
      const iGoogle = inMain.findIndex(item => /Continue with Google/.test(item.name))
      expect(iGoogle >= 0 && iGoogle < iEmail, `${label}: Google is not before the email field in tab order: ${JSON.stringify(names)}`)
      expect(inMain[iGoogle]?.ring, `${label}: no visible focus ring on the Google link`)
    } else expect(!inMain.some(item => /Continue with Google/.test(item.name)), `${label}: disabled Google control received focus`)
    expect(inMain.every(item => item.ring), `${label}: a focused control has no visible ring: ${JSON.stringify(inMain.filter(item => !item.ring).map(item => item.name))}`)
  }

  const colours = async (path, label) => {
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme })
      await open(path)
      const tones = await page.locator('main [class*=social] a, main [class*=social] button').evaluateAll(all => all.map(el => {
        const s = getComputedStyle(el); return { name: el.textContent.trim().slice(0, 24), fg: s.color, bg: s.backgroundColor, disabled: el.matches(':disabled') } }))
      expect(tones.length === 2, `${label} ${scheme}: expected two social controls, found ${tones.length}`)
      for (const t of tones) { const ratio = contrast(parse(t.fg), parse(t.bg)); expect(ratio >= (t.disabled ? 3 : 4.5), `${label} ${scheme}: ${t.name} contrast ${ratio.toFixed(2)}`) }
    }
    await page.emulateMedia({ colorScheme: null })
  }

  const phases = {
    async 'mg-on'() { await common() ; await texts() },
    async 'mg-off'() { await common(); await texts(); await signIn() },
    async 'mg-partial'() { await common(); await texts(); await signIn() },
  }
  const common = async () => {
    for (const [path, link] of paths) {
      await structure(path, link, `${phase} ${path}`)
      await responsive(path, `${phase} ${path}`)
      await keyboard(path, `${phase} ${path}`)
      await colours(path, `${phase} ${path}`)
      await noScript(path, link)
    }
    expect(requests.every(origin => origin === base), `requests left the storefront origin: ${JSON.stringify([...new Set(requests.filter(origin => origin !== base))])}`)
  }
  // The fixed messages: each code shows exactly one alert; start-required only on sign-in and keeps the creation link.
  const texts = async () => {
    for (const [path] of paths) {
      for (const [code, message] of Object.entries(messages)) {
        await open(path, '?error=' + code)
        const alerts = await page.locator('main [role=alert]').allInnerTexts()
        const wanted = code === 'start-required' && path === '/start' ? /Registration could not be completed/ : new RegExp(message.replace(/[.?]/g, '\\$&'))
        expect(alerts.length === 1 && wanted.test(alerts[0]), `${phase} ${path}?error=${code}: alerts ${JSON.stringify(alerts)}`)
        if (code === 'start-required' && path === '/sign-in') expect(await page.locator('main a[href="/start"]').count() === 1, `${phase}: the creation link is missing`)
        expect(!/provider|token|assertion|nonce|auth0|google-oauth2/i.test(await mainText(page)), `${phase} ${path}?error=${code}: provider text`)
      }
    }
  }
  const noScript = async (path, link) => {
    const browser = page.context().browser()
    const context = await browser.newContext({ javaScriptEnabled: false })
    const plain = await context.newPage()
    try {
      await plain.goto(base + path)
      const hrefs = await plain.locator('main a[href^="/merchant-auth"]').evaluateAll(all => all.map(a => a.getAttribute('href')))
      expect(JSON.stringify(hrefs) === JSON.stringify(enabled ? [link] : []), `no JS ${path}: Google links ${JSON.stringify(hrefs)}`)
      expect(await plain.locator('main form input[name=email]').count() === 1, `no JS ${path}: email form missing`)
    } finally { await context.close() }
  }
  // Off or partial: email and password sign-in still reach onboarding.
  const signIn = async () => {
    await open('/sign-in')
    await page.getByLabel('Email address').fill(merchant.email)
    await page.getByLabel('Password', { exact: true }).fill(merchant.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    try { await page.waitForURL(/\/onboarding/) } catch { find(`${phase}: password sign-in did not reach onboarding (at ${page.url()})`) }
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
