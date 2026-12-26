// MC-01: photographs and measures the merchant workspace overview (/onboarding) in the states the catalog, the setup read and the session can put it in.
// scripts/mc01-runner.mjs is its plan for scripts/dx-3b-runner.mjs --plan: a fresh install with the setup, presentation, publication and quote proofs on, each
// phase prepared with a worker step and then run here with playwright-cli run-code after `goto /onboarding?phase=<phase>` (the first and the sign-in phases start
// at /sign-in and sign in as the prepared synthetic merchant). Views are opened in new browser contexts that hold a copy of the session; the phases that change a
// session (sign-out, expiry, revocation) say so. Disposable stack only, synthetic identities only.
//   name-required, empty (named, no product), draft, nostock, ready (published, with the publication and presentation rows), setup-down, setup-malformed (then Try again),
//   region (the selling region is missing), actions (Refresh checks, Edit shop name and back, Sign out then Back), scope (another applicant sees none of this shop),
//   expired, revoked, panel-off.
// An overview is also checked for its owner line (whose step it is) and its tally of the checks: the tally must add up to the rows that carry a status, and where a phase
// names the exact words, they must match. Each view is checked at 320, 390, 768, 1280 and 1440 px in light, dark and system: one h1, sideways scroll, contrast, target
// size, banned copy; at 320, 390 and 768 with 200% text: sideways scroll and words broken inside themselves; at 1280 in light: the keyboard path.
// With ?mode=before the findings are recorded and never fail, so the same spec photographs the old app.
async page => {
  const start = new URL(page.url())
  const base = start.origin
  const phase = start.searchParams.get('phase')
  const before = start.searchParams.get('mode') === 'before'
  const findings = []
  const seen = {}
  const sizes = { 320:700, 390:844, 768:1024, 1280:800, 1440:900 }
  const themes = [['light', { appearance:'light', colorScheme:'dark' }], ['dark', { appearance:'dark', colorScheme:'light' }], ['system', { colorScheme:'dark' }]]
  const bannedCopy = /\bdemo\b|simulat|fictional|lorem ipsum|coming soon|not yet available|\bplatform\b/i
  const home = '/onboarding'
  const other = { email:'other@c2.example.test', password:'c2-synthetic-other-pass' }
  const applicant = { email:'merchant@c2.example.test', password:'c2-synthetic-merchant-pass' }
  // The proxy's control port is in the worker's network namespace, which the browser shares. The answer names the mode it now holds.
  const control = async name => {
    const answer = await page.request.post('http://127.0.0.1:19101/mode?name=' + name)
    const held = (await answer.json().catch(() => null))?.mode
    seen['proxy mode ' + name] = `${answer.status()} ${held}`
    if (held !== name) record(`the proxy did not take the mode ${name} (${answer.status()} ${held})`)
  }
  const settle = () => page.waitForLoadState('networkidle').catch(() => {})
  let state = await page.context().storageState()
  const browser = page.context().browser()
  const open = async ({ width, appearance, ...options }) => {
    const context = await browser.newContext({ viewport:{ width, height:sizes[width] }, storageState:state, reducedMotion:'reduce', ...options })
    if (appearance) await context.addInitScript(value => localStorage.setItem('merqloom-appearance', value), appearance)
    const surface = await context.newPage()
    surface.setDefaultTimeout(30000)
    return { context, surface }
  }
  const measure = surface => surface.evaluate(banned => {
    const parse = value => { const parts = value.match(/[\d.]+/g).map(Number); return value.startsWith('color(') ? parts.slice(0, 3).map(n => n * 255).concat(parts[3] ?? 1) : parts.concat(1).slice(0, 4) }
    const light = rgb => { const [r, g, b] = rgb.slice(0, 3).map(n => { const c = n / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
    const behind = node => { for (let at = node; at; at = at.parentElement) { const colour = parse(getComputedStyle(at).backgroundColor); if (colour[3] > 0.99) return colour } return parse(getComputedStyle(document.body).backgroundColor) }
    const shown = node => { const box = node.getBoundingClientRect(); return box.width > 0 && box.height > 0 && getComputedStyle(node).visibility !== 'hidden' }
    const scope = 'header a, header strong, header span, header button, main h1, main h2, main h3, main p, main label, main small, main dt, main dd, main li, main button, main a, main summary, main [role=alert], main [role=status]'
    const low = [...document.querySelectorAll(scope)].filter(node => shown(node) && node.textContent.trim()).map(node => {
      const front = light(parse(getComputedStyle(node).color)), back = light(behind(node))
      return { text:node.textContent.trim().slice(0, 30), ratio:(Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05) }
    }).filter(item => item.ratio < 4.5)
    const small = [...document.querySelectorAll('main button, main input:not([type=hidden]):not([type=checkbox]), main summary, main a[class], header[class*=toolbar] a, header button, header summary')]
      .filter(node => shown(node) && Math.round(node.getBoundingClientRect().height) < 44).map(node => node.textContent.trim().slice(0, 24) || node.tagName)
    const title = document.querySelector('main h1')?.textContent.trim() ?? ''
    const text = document.querySelector('main')?.innerText ?? ''
    return {
      low, small, title, over:document.documentElement.scrollWidth - document.documentElement.clientWidth,
      banned:text.match(new RegExp(banned, 'ig')) ?? [], headings:document.querySelectorAll('main h1').length,
    }
  }, bannedCopy.source)
  const broken = surface => surface.evaluate(() => {
    const found = []
    // Every text in the page, not only headings and controls: a card squeezed by its padding breaks the words of a paragraph.
    for (const heading of document.querySelectorAll('header[class*=toolbar], main')) {
      if (!heading.getBoundingClientRect().width) continue
      const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) for (const match of node.textContent.matchAll(/[^\s\u2010-\u2015-]+/g)) {
        // A run of more than 24 characters cannot fit a 320 px screen at 200% text; it must break (overflow-wrap) rather than push the page sideways, which the sideways-scroll check covers.
        if (match[0].length > 24) continue
        // An email address is one unbroken word that may wrap anywhere (overflow-wrap).
        if (match[0].includes('@')) continue
        const range = document.createRange(); range.setStart(node, match.index); range.setEnd(node, match.index + match[0].length)
        if (new Set([...range.getClientRects()].map(rect => Math.round(rect.top / 8))).size > 1) found.push(match[0])
      }
    }
    return [...new Set(found)]
  })
  const record = message => { findings.push(message) }

  const capture = async list => {
    state = await page.context().storageState()
    for (const [label, path, act, options = {}] of list) {
      for (const width of Object.keys(sizes).map(Number)) {
        for (const [theme, themeOptions] of themes) {
          const name = `${phase}-${label}-${width}-${theme}`
          const { context, surface } = await open({ width, ...themeOptions })
          try {
            if (options.mode) await control(options.mode)
            if (options.status) {
              // A page that must be closed answers an empty status; the browser shows its own error page, so the answer is measured without a picture.
              const answer = await surface.request.get(base + path, { maxRedirects:0 })
              seen[name + ' status'] = answer.status()
              if (answer.status() !== options.status) record(`${name}: answered ${answer.status()}, expected ${options.status}`)
              continue
            }
            await surface.goto(base + path)
            await surface.locator('main h1, main h2').first().waitFor()
            if (options.expect) {
              // Expected and actual: the page title this state must show.
              const title = (await surface.locator('main h1').first().textContent())?.trim() ?? ''
              seen[name + ' title'] = title
              if (!new RegExp(options.expect).test(title)) record(`${name}: title "${title}" does not match /${options.expect}/`)
            }
            if (act) { await act(surface); await surface.waitForTimeout(700) }
            if (options.overview) {
              const facts = await surface.evaluate(() => {
                const text = selector => document.querySelector(selector)?.textContent.trim() ?? ''
                const tally = text('main p[class*=tally]')
                const total = [...tally.matchAll(/(\d+) (?:done|for you|for your operator|waiting|not verified|not available)/g)].reduce((sum, m) => sum + Number(m[1]), 0)
                return {
                  tally, total, owner:text('main section[aria-labelledby=setup-next] p[class*=owner]'), rows:document.querySelectorAll('main li[data-state]').length,
                  owners:document.querySelectorAll('main p[class*=owner]').length, tallies:document.querySelectorAll('main p[class*=tally]').length,
                  counts:[...document.querySelectorAll('main dl dt')].map(node => node.textContent.trim()).join('|'),
                }
              })
              seen[name + ' owner'] = facts.owner || '(none)'
              seen[name + ' tally'] = facts.tally
              if (facts.tallies !== 1) record(`${name}: ${facts.tallies} tallies`)
              if (facts.owners > 1) record(`${name}: ${facts.owners} owner lines`)
              if (facts.total !== facts.rows) record(`${name}: the tally adds up to ${facts.total} but ${facts.rows} checks carry a status`)
              if (/%|\bof 9\b/.test(facts.tally)) record(`${name}: the tally shows a percentage or "of 9"`)
              if (facts.counts !== 'Draft products|Published products|Variants priced and in stock') record(`${name}: the counts changed: ${facts.counts}`)
              if (options.owner !== undefined && facts.owner !== (options.owner ?? '')) record(`${name}: owner line "${facts.owner}" expected "${options.owner ?? ''}"`)
              if (options.tally && facts.tally !== options.tally) record(`${name}: tally "${facts.tally}" expected "${options.tally}"`)
            }
            await surface.screenshot({ path:`/work/out/${name}.png`, fullPage:true, animations:'disabled' })
            const measured = await measure(surface)
            seen[name] = measured.title
            if (measured.headings !== 1) record(`${name}: ${measured.headings} h1 headings`)
            if (measured.over > 0) record(`${name}: scrolls ${measured.over}px sideways`)
            for (const item of measured.low) record(`${name}: contrast ${item.ratio.toFixed(2)} on "${item.text}"`)
            if (measured.small.length) record(`${name}: targets under 44px: ${measured.small.join(', ')}`)
            for (const word of measured.banned) record(`${name}: banned wording "${word}"`)

            if (theme === 'light' && width <= 768) {
              await surface.evaluate(() => { document.documentElement.style.fontSize = '200%' })
              const wide = await surface.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
              if (wide > 0) record(`${name}: at 200% text scrolls ${wide}px sideways`)
              for (const word of await broken(surface)) record(`${name}: at 200% text a word breaks inside itself "${word}"`)
              await surface.screenshot({ path:`/work/out/${name}-text200.png`, fullPage:true, animations:'disabled' })
            }
            if (theme === 'light' && width === 1280) {
              // Keyboard: Tab reaches controls in reading order, and each focused control shows a ring of at least 2px.
              const path = []
              for (let step = 0; step < 8; step += 1) {
                await surface.keyboard.press('Tab')
                const focus = await surface.evaluate(() => {
                  const node = document.activeElement
                  if (!node || node === document.body) return null
                  const style = getComputedStyle(node)
                  return { name:(node.getAttribute('aria-label') || node.textContent || node.tagName).trim().slice(0, 28), ring:style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2 }
                })
                if (!focus) break
                path.push(focus.name)
                if (!focus.ring) record(`${name}: no visible focus ring on "${focus.name}"`)
              }
              seen[name + ' keyboard'] = path.join(' > ')
              if (!path.length) record(`${name}: Tab reaches nothing`)
            }
          } catch (error) {
            record(`${name}: stopped: ${String(error.message).split('\n')[0]}`)
          } finally { await context.close(); if (options.mode) await control('pass') }
        }
      }
    }
  }
  const signIn = async () => {
    await page.getByLabel('Email address').fill(applicant.email)
    await page.getByLabel('Password').fill(applicant.password)
    await page.getByRole('button', { name:'Sign in', exact:true }).click()
    await page.waitForURL('**/onboarding')
  }
  const overview = (label, options) => [label, home, options.act ?? null, { overview:true, ...options }]
  const plans = {
    'mc-name-required': async () => { await signIn(); await capture([['name-required', home]]) },
    'mc-empty': () => capture([overview('empty', { owner:'Owner: Your operator', tally:'7 checks with a status: 2 done, 1 for your operator, 3 waiting, 1 not verified.' })]),
    'mc-draft': () => capture([overview('draft', { owner:'Owner: Your operator', tally:'7 checks with a status: 3 done, 1 for your operator, 2 waiting, 1 not verified.' })]),
    'mc-nostock': () => capture([overview('nostock', { owner:'Owner: Your operator', tally:'7 checks with a status: 4 done, 1 for your operator, 1 waiting, 1 not verified.' })]),
    'mc-ready': () => capture([overview('ready', { owner:'' })]),
    'mc-setup-down': () => capture([['setup-down', home, null, { expect:'temporarily unavailable' }]]),
    async 'mc-setup-malformed'() {
      await capture([
        ['setup-malformed', home, null, { mode:'version2', expect:'temporarily unavailable' }],
        overview('retry', { mode:'version2', owner:'', act: async surface => {
          await control('pass')
          await surface.getByRole('button', { name:'Try again' }).click()
          await surface.getByRole('heading', { level:1, name:'Northlight Studio' }).waitFor()
          seen.retry = 'Try again returned the workspace'
        } }),
      ])
    },
    'mc-region': () => capture([overview('region', { owner:'Owner: Your operator', tally:'7 checks with a status: 2 done, 1 for your operator, 3 waiting, 1 not verified.' })]),
    async 'mc-actions'() {
      const go = async (action, expectUrl, what) => {
        await Promise.all([page.waitForURL(expectUrl), action()])
        seen['actions: ' + what] = new URL(page.url()).pathname + new URL(page.url()).search
      }
      await page.goto(base + home)
      await page.getByRole('heading', { level:1, name:'Northlight Studio' }).waitFor()
      const before = await page.locator('main').innerText()
      await go(() => page.getByRole('button', { name:'Refresh checks' }).click(), '**/onboarding', 'Refresh checks')
      await page.getByRole('heading', { level:1, name:'Northlight Studio' }).waitFor()
      const after = await page.locator('main').innerText()
      seen['actions: Refresh checks kept the overview'] = String(before === after)
      if (before !== after) record('actions: Refresh checks changed the overview without a catalog change')
      await go(() => page.getByRole('link', { name:'Edit shop name' }).click(), '**/onboarding?edit=1', 'Edit shop name')
      await page.getByRole('heading', { level:1, name:/Edit your shop name/ }).waitFor()
      await page.screenshot({ path:`/work/out/${phase}-editor.png`, fullPage:true, animations:'disabled' })
      await go(() => page.getByRole('link', { name:'Overview' }).click(), '**/onboarding', 'Overview from the editor')
      await page.getByRole('heading', { level:1, name:'Northlight Studio' }).waitFor()
      await go(() => page.getByRole('button', { name:'Sign out' }).click(), /\/sign-in|\/$/, 'Sign out')
      await page.goBack().catch(() => {})
      await page.waitForLoadState('load').catch(() => {})
      await page.waitForTimeout(800)
      const text = await page.locator('body').innerText()
      seen['actions: Back after sign-out'] = new URL(page.url()).pathname
      if (/Draft products|Shop checks|Northlight Studio/.test(text)) record('actions: Back after sign-out shows the private overview again')
      await page.screenshot({ path:`/work/out/${phase}-back-after-sign-out.png`, fullPage:true, animations:'disabled' })
      const reopened = await page.goto(base + home)
      seen['actions: overview after sign-out'] = new URL(page.url()).pathname + ' ' + reopened.status()
      if (!/sign-in/.test(page.url())) record('actions: the overview opens without a session')
    },
    async 'mc-scope'() {
      // The prepared applicant is signed in here. A second applicant, registered but not assigned, must see nothing of this shop.
      await signIn()
      const context = await browser.newContext({ viewport:{ width:390, height:844 }, reducedMotion:'reduce' })
      const surface = await context.newPage()
      try {
        await surface.goto(base + '/sign-in')
        await surface.getByLabel('Email address').fill(other.email)
        await surface.getByLabel('Password').fill(other.password)
        await surface.getByRole('button', { name:'Sign in', exact:true }).click()
        await surface.waitForURL('**/onboarding')
        const text = await surface.locator('main').innerText()
        const title = (await surface.locator('main h1').first().textContent())?.trim() ?? ''
        seen['scope: other applicant sees'] = title
        if (/Northlight|Draft products|Shop checks|Next step|Owner:/.test(text)) record('scope: another applicant sees this shop\'s overview')
        if (!/Your account is ready/.test(title)) record(`scope: other applicant title "${title}"`)
        await surface.screenshot({ path:`/work/out/${phase}-other-applicant.png`, fullPage:true, animations:'disabled' })
      } finally { await context.close() }
    },
    'mc-expired': () => capture([['expired', home]]),
    'mc-signin-b': signIn,
    'mc-revoked': () => capture([['access-lost', home]]),
    'mc-off': () => capture([['panel-off', home]]),
  }
  if (!plans[phase]) throw new Error('unknown phase ' + phase)
  await plans[phase]()
  seen.findings = findings.length
  if (findings.length && !before) throw new Error(`findings: ${findings.slice(0, 14).join(' | ')}${findings.length > 14 ? ` | and ${findings.length - 14} more` : ''}`)
  return before ? { phase, recorded:findings.slice(0, 40), seen } : { phase, seen }
}
