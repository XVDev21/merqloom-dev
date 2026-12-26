// DX-3b: photographs and measures the merchant workspace state each C2-I phase leaves or prepares. scripts/dx-3b-runner.mjs runs it with
// playwright-cli run-code after `goto /onboarding?phase=<phase>` (before the C2-I spec, or after it for register). It never changes the
// session: every view is opened in a new browser context that holds a copy of the session's cookies, so the C2-I phases that follow see the
// state they expect. Disposable stack only, synthetic identities only.
//   waiting (register), unnamed (onboard), setup unavailable (setup-down), workspace and editor (recovered), malformed read (setup-malformed),
//   session expired (expired), setup panel off (off), access lost (revoked)
// Each view is checked at 320, 390, 768, 1280 and 1440 px in light, dark and system: sideways scroll, contrast, target size, banned copy and
// the title; at 320, 390 and 768 with 200% text: sideways scroll and words broken inside a heading or a button (a hyphenated compound may wrap at its hyphen); at 1280 in light: the keyboard path and its focus ring.
// DX-3b, enabled profiles (fresh install with the presentation, publication and quote proofs on): enabled-workspace signs in and photographs the workspace with every card;
// enabled-presentation the editor, saved and refused; enabled-publish the review, the live version, the history and one version; enabled-quote the request form, its
// errors and the received request. Those phases change only what a merchant changes through the pages (save, publish, request a quote).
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
  const views = {
    register: [['waiting', '/onboarding']],
    onboard: [['unnamed', '/onboarding']],
    'setup-down': [['unavailable', '/onboarding']],
    'setup-malformed': [['malformed', '/onboarding']],
    recovered: [['workspace', '/onboarding'], ['editor', '/onboarding?edit=1']],
    expired: [['expired', '/onboarding']],
    off: [['panel-off', '/onboarding']],
    revoked: [['access-lost', '/onboarding']],
  }[phase]
  if (!views && !phase?.startsWith('enabled-')) throw new Error('unknown phase ' + phase)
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
    const scope = 'header a, header span, main h1, main h2, main h3, main p, main label, main small, main dt, main dd, main li, main button, main a, main summary, main [role=alert], main [role=status]'
    const low = [...document.querySelectorAll(scope)].filter(node => shown(node) && node.textContent.trim()).map(node => {
      const front = light(parse(getComputedStyle(node).color)), back = light(behind(node))
      return { text:node.textContent.trim().slice(0, 30), ratio:(Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05) }
    }).filter(item => item.ratio < 4.5)
    const small = [...document.querySelectorAll('main button, main input:not([type=hidden]):not([type=checkbox]), main summary, main a[class], header button, header summary')]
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
    for (const heading of document.querySelectorAll('main h1, main h2, main h3, main button, main [class*=action], main [class*=primary], main [class*=secondary]')) {
      if (!heading.getBoundingClientRect().width) continue
      const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) for (const match of node.textContent.matchAll(/[^\s\u2010-\u2015-]+/g)) {
        const range = document.createRange(); range.setStart(node, match.index); range.setEnd(node, match.index + match[0].length)
        if (new Set([...range.getClientRects()].map(rect => Math.round(rect.top / 8))).size > 1) found.push(match[0])
      }
    }
    return [...new Set(found)]
  })
  const record = message => { findings.push(message) }

  const capture = async list => {
    state = await page.context().storageState()
    for (const [label, path, act] of list) {
      for (const width of Object.keys(sizes).map(Number)) {
        for (const [theme, options] of themes) {
          const name = `${phase}-${label}-${width}-${theme}`
          const { context, surface } = await open({ width, ...options })
          try {
            await surface.goto(base + path)
            await surface.locator('main h1, main h2').first().waitFor()
          if (act) { await act(surface); await surface.waitForTimeout(700) }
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
              for (const word of await broken(surface)) record(`${name}: at 200% text a heading or control breaks inside the word "${word}"`)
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
          } finally { await context.close() }
        }
      }
    }
  }
  const applicant = { email:'merchant@c2.example.test', password:'c2-synthetic-merchant-pass' }
  const settle = () => page.waitForLoadState('networkidle').catch(() => {})
  const plans = {
    async 'enabled-workspace'() {
      await page.getByLabel('Email address').fill(applicant.email)
      await page.getByLabel('Password').fill(applicant.password)
      await page.getByRole('button', { name:'Sign in', exact:true }).click()
      await page.waitForURL('**/onboarding')
      await capture([['workspace', '/onboarding']])
    },
    async 'enabled-presentation'() {
      await capture([
        ['editor', '/onboarding/presentation'],
        ['saved', '/onboarding/presentation', async surface => { await surface.getByRole('button', { name:'Save', exact:true }).click(); await surface.locator('[role=status], [role=alert]').first().waitFor() }],
        ['refused', '/onboarding/presentation', async surface => { await surface.getByLabel('Tagline (optional)').fill('x'.repeat(400)); await surface.getByRole('button', { name:'Save', exact:true }).click(); await surface.locator('[role=alert]').first().waitFor() }],
      ])
    },
    async 'enabled-publish'() {
      await capture([['review', '/onboarding/publish']])
      await page.goto(base + '/onboarding/publish')
      await page.getByRole('button', { name:'Publish to buyers' }).click()
      await settle(); await page.waitForTimeout(1500)
      await page.screenshot({ path:`/work/out/${phase}-after-publish-main.png`, fullPage:true, animations:'disabled' })
      await capture([['live', '/onboarding/publish'], ['history', '/onboarding/publish/versions'], ['version', '/onboarding/publish/versions/1']])
    },
    async 'enabled-quote'() {
      await capture([
        ['form', '/onboarding/quote'],
        ['errors', '/onboarding/quote', async surface => {
          // Values the browser accepts and the server refuses (too short), so the page's own error summary is shown. The rail's Sign out is a submit button too: never click the first one.
          await surface.locator('#quote-businessName').fill('A')
          await surface.locator('#quote-productSummary').fill('Too short')
          for (const id of ['catalogSize', 'stockSource', 'launchWindow']) await surface.locator('#quote-' + id).selectOption({ index:1 })
          await surface.locator('#quote-consent').check()
          await surface.getByRole('button', { name:'Send request' }).click()
          await surface.locator('[role=alert]').first().waitFor()
        }],
      ])
      await page.goto(base + '/onboarding/quote')
      await page.locator('#quote-businessName').fill('Northlight Studio')
      await page.locator('#quote-productSummary').fill('Handmade desk accessories in walnut and brass, made to order.')
      for (const id of ['catalogSize', 'stockSource', 'launchWindow']) await page.locator('#quote-' + id).selectOption({ index:1 })
      await page.locator('#quote-consent').check()
      await page.getByRole('button', { name:'Send request' }).click()
      await settle(); await page.waitForTimeout(1500)
      await capture([['received', '/onboarding/quote'], ['workspace-card', '/onboarding']])
    },
  }
  if (!views) await plans[phase]()
  else await capture(views)
  seen.findings = findings.length
  if (findings.length && !before) throw new Error(`findings: ${findings.slice(0, 14).join(' | ')}${findings.length > 14 ? ` | and ${findings.length - 14} more` : ''}`)
  return before ? { phase, recorded:findings.slice(0, 40), seen } : { phase, seen }
}
