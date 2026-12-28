// MC-02: photographs and measures the merchant workspace where the "nothing due" card and the quote card are shown, in the states that matter for them.
// scripts/mc02-runner.mjs is its plan for scripts/dx-3b-runner.mjs --plan (the MC-01 harness): a fresh install with the setup, presentation, publication and quote proofs
// on, each phase prepared with a worker step and run here with playwright-cli run-code after `goto /onboarding?phase=<phase>`. Views are opened in new browser contexts that
// hold a copy of the session; the phases that change it (publishing, sending a quote, sign-out, expiry, revocation) say so. Disposable stack, synthetic identities only.
//   blocked (an operator task is open), ready (nothing due, not published), live (a version is live), quote (a request sent), unavailable (publication proof off),
//   retry (unreadable read, then Try again), actions (sign out, Back), expired, revoked.
// Each workspace view also checks the Next step card (its heading, the words it must and must not contain) and that the quote card's heading uses the same type as the
// other headings. Each view is checked at 320, 390, 768, 1280 and 1440 px in light, dark and system: one h1, sideways scroll, contrast, target size, banned copy;
// at 320, 390 and 768 with 200% text: sideways scroll and words broken inside themselves; at 1280 in light: the keyboard path. With ?mode=before findings are recorded only.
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
            if (options.card) {
              const facts = await surface.evaluate(() => {
                const font = selector => { const node = document.querySelector(selector); return node ? getComputedStyle(node).fontFamily : null }
                return {
                  title:document.querySelector('#setup-next')?.textContent.trim() ?? '', card:document.querySelector('main section[aria-labelledby=setup-next]')?.innerText ?? '',
                  quote:font('main [id=quote-card]'), other:font('main #setup-checks') ?? font('main h1'),
                }
              })
              seen[name + ' card'] = facts.title
              if (options.card.title !== undefined && facts.title !== options.card.title) record(`${name}: card heading "${facts.title}" expected "${options.card.title}"`)
              for (const text of options.card.includes ?? []) if (!facts.card.includes(text)) record(`${name}: the card does not say "${text}"`)
              for (const text of options.card.excludes ?? []) if (facts.card.includes(text)) record(`${name}: the card says "${text}"`)
              if (options.card.quote !== false) {
                seen[name + ' quote heading font'] = String(facts.quote).slice(0, 40)
                if (facts.quote === null) record(`${name}: no quote card heading`)
                else if (facts.quote !== facts.other || /georgia|times/i.test(facts.quote)) record(`${name}: the quote card heading uses "${facts.quote}", the other headings "${facts.other}"`)
              }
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
  const workspace = (label, card, extra = {}) => [label, home, extra.act ?? null, { card, ...extra }]
  const waitName = surface => surface.getByRole('heading', { level:1, name:'Northlight Studio' }).waitFor()
  const plans = {
    'mc2-blocked': async () => { await signIn(); await capture([workspace('blocked', { title:'Next step: Products', includes:['Owner: Your operator'], excludes:['Nothing due from you', 'All caught up'] })]) },
    async 'mc2-ready'() {
      await capture([workspace('ready', { title:'Next step: Nothing due from you', includes:['No shop tasks for you right now. Not published yet.'], excludes:['All caught up', 'Publication is unavailable', 'Owner:'] })])
      // No script: the server answers the card in the page itself.
      const context = await browser.newContext({ viewport:{ width:390, height:844 }, storageState:state, javaScriptEnabled:false })
      try {
        const surface = await context.newPage()
        await surface.goto(base + home)
        const text = await surface.locator('main section[aria-labelledby=setup-next]').innerText()
        seen['no script: card'] = text.replace(/\s+/g, ' ').slice(0, 90)
        if (!text.includes('Nothing due from you') || !text.includes('Not published yet.')) record('no script: the card is not rendered by the server')
      } finally { await context.close() }
    },
    async 'mc2-live'() {
      await page.goto(base + '/onboarding/publish')
      await page.getByRole('button', { name:'Publish to buyers' }).click()
      await settle(); await page.waitForTimeout(1500)
      await capture([workspace('live', { title:'Next step: Nothing due from you', includes:['No shop tasks for you right now. Version 1 is live. Saved details match the live version.'], excludes:['All caught up', 'Not published yet'] })])
    },
    async 'mc2-quote'() {
      await page.goto(base + '/onboarding/quote')
      await page.locator('#quote-businessName').fill('Northlight Studio')
      await page.locator('#quote-productSummary').fill('Handmade desk accessories in walnut and brass, made to order.')
      for (const id of ['catalogSize', 'stockSource', 'launchWindow']) await page.locator('#quote-' + id).selectOption({ index:1 })
      await page.locator('#quote-consent').check()
      await page.getByRole('button', { name:'Send request' }).click()
      await settle(); await page.waitForTimeout(1500)
      await capture([workspace('quote-sent', { title:'Next step: Nothing due from you', includes:['Version 1 is live'], excludes:['All caught up'] }), ['quote-page', '/onboarding/quote']])
    },
    async 'mc2-retry'() {
      await capture([
        ['setup-malformed', home, null, { mode:'version2', expect:'temporarily unavailable' }],
        workspace('retry', { title:'Next step: Nothing due from you', includes:['Version 1 is live'] }, { mode:'version2', act: async surface => {
          await control('pass')
          await surface.getByRole('button', { name:'Try again' }).click()
          await waitName(surface)
          seen.retry = 'Try again returned the workspace'
        } }),
      ])
    },
    'mc2-unavailable': () => capture([workspace('publication-off', { title:'Next step: Nothing due from you', includes:['No shop tasks for you right now. Publishing from here is not available.'], excludes:['All caught up', 'Publication is unavailable', 'Version 1 is live'], quote:false })]),
    async 'mc2-actions'() {
      const go = async (action, expectUrl, what) => {
        await Promise.all([page.waitForURL(expectUrl), action()])
        seen['actions: ' + what] = new URL(page.url()).pathname
      }
      await page.goto(base + home); await waitName(page)
      await go(() => page.getByRole('button', { name:'Sign out' }).click(), /\/sign-in|\/$/, 'Sign out')
      await page.goBack().catch(() => {})
      await page.waitForLoadState('load').catch(() => {})
      await page.waitForTimeout(800)
      const text = await page.locator('body').innerText()
      seen['actions: Back after sign-out'] = new URL(page.url()).pathname
      if (/Nothing due from you|Shop checks|Northlight Studio/.test(text)) record('actions: Back after sign-out shows the private workspace again')
      await page.screenshot({ path:`/work/out/${phase}-back-after-sign-out.png`, fullPage:true, animations:'disabled' })
      const reopened = await page.goto(base + home)
      seen['actions: workspace after sign-out'] = new URL(page.url()).pathname + ' ' + reopened.status()
      if (!/sign-in/.test(page.url())) record('actions: the workspace opens without a session')
    },
    'mc2-signin-a': signIn,
    'mc2-expired': () => capture([['expired', home]]),
    'mc2-signin-b': signIn,
    'mc2-revoked': () => capture([['access-lost', home]]),
  }
  if (!plans[phase]) throw new Error('unknown phase ' + phase)
  await plans[phase]()
  seen.findings = findings.length
  if (findings.length && !before) throw new Error(`findings: ${findings.slice(0, 14).join(' | ')}${findings.length > 14 ? ` | and ${findings.length - 14} more` : ''}`)
  return before ? { phase, recorded:findings.slice(0, 40), seen } : { phase, seen }
}
