// C2-I-T: the real /onboarding journey against a real backend, in the guarded disposable runtime only.
// One persistent browser session. The runner prepares state, then for each phase:
//   playwright-cli goto 'http://127.0.0.1:8000/onboarding?phase=<phase>'   (register: /sign-in?phase=register)
//   playwright-cli run-code --filename=scripts/merchant-setup-integrated-browser.js
// Phases, in order: register, onboard, setup-down, recovered, setup-malformed, expired, off, revoked.
// The runner's preparation for each is listed in docs/verification/C2-INTEGRATED-BROWSER.md.
async page => {
  const start = new URL(page.url())
  const base = start.origin
  const phase = start.searchParams.get('phase')
  const admin = 'http://127.0.0.1:19000'
  // Synthetic identities that exist only inside the disposable runtime.
  const applicant = { email: 'merchant@c2.example.test', password: 'c2-synthetic-applicant-pass' }
  const operator = { email: 'admin@c2.example.test', password: 'c2-synthetic-admin-pass' }
  const shop = 'Northlight Studio'
  const findings = []
  const find = message => findings.push(message)
  const expect = (value, message) => { if (!value) find(message) }

  const text = surface => surface.locator('main').innerText()
  const heading = (surface, name) => surface.getByRole('heading', { name, exact: true })
  const shown = async (surface, name) => {
    try { await heading(surface, name).waitFor({ timeout: 15000 }); return true } catch { return false }
  }
  const checklist = surface => heading(surface, 'Shop checks').count()
  const noShopData = async (surface, label) => {
    const body = await text(surface)
    expect(!await checklist(surface), label + ': checklist shown')
    expect(!body.includes(shop) && !/Draft products|Published products|Next step/.test(body), label + ': shop data shown')
    expect(!await surface.locator('main a[href*="/app/"]').count(), label + ': Admin link shown')
    await noAdmin(surface, label)
  }
  // C2-Products P1: a merchant is never shown an Admin destination, whatever the configured origin. One matcher, the contract's:
  // the Admin origin, or a path equal to /app or /admin or below either. Next framework assets such as /_next/static/chunks/app/
  // are not Admin routes. The serialized page (including its RSC payload) is searched as well as links and form targets.
  const adminText = /:19000\b|(?<![\w.\-/])\/(?:app|admin)(?=[\/"'\\?#\s<)]|$)/i
  const adminControl = () => {
    for (const bad of ['<a href="/app/products">', 'http://127.0.0.1:19000/app/login', '\\"/admin\\"', '"/app?x=1"', '/app'])
      expect(adminText.test(bad), 'Admin matcher missed ' + bad)
    for (const fine of ['/_next/static/chunks/app/layout-1.js', '"/onboarding/presentation"', 'Open the app today', '/onboarding?app=1', '/store/app', '/_next/static/css/app/x.css'])
      expect(!adminText.test(fine), 'Admin matcher flagged ' + fine)
  }
  const noAdmin = async (surface, label) => {
    const html = await surface.content()
    const hit = html.match(adminText)
    expect(!hit, `${label}: Admin destination in the page or its serialized data (${hit ? JSON.stringify(html.slice(Math.max(0, hit.index - 30), hit.index + 40)) : ''})`)
    const targets = await surface.evaluate(() => [...document.querySelectorAll('a[href], form[action], iframe[src], link[href], script[src]')]
      .map(el => el.getAttribute('href') ?? el.getAttribute('action') ?? el.getAttribute('src')))
    for (const target of targets) {
      try {
        const url = new URL(target, base)
        if (url.origin === admin || /^\/(app|admin)(\/|$)/.test(url.pathname)) find(`${label}: link or form to ${url.origin}${url.pathname}`)
      } catch { /* not a URL */ }
    }
  }
  const signIn = async surface => {
    await surface.goto(base + '/sign-in')
    await surface.getByLabel('Email address').fill(applicant.email)
    await surface.getByLabel('Password').fill(applicant.password)
    await surface.getByRole('button', { name: 'Sign in', exact: true }).click()
    await surface.waitForURL('**/onboarding')
  }
  const open = async (surface, path = '/onboarding') => { await surface.goto(base + path); await surface.locator('main h1').waitFor() }
  // Visible header and page elements past the right edge, or any horizontal page scroll.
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
    for (const el of document.querySelectorAll('main *')) {
      if (!el.checkVisibility() || ![...el.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())) continue
      const [a, b] = [luminance(getComputedStyle(el).color), luminance(background(el))].sort((x, y) => y - x)
      if ((a + .05) / (b + .05) < 4.5) low.push(el.textContent.trim().slice(0, 30))
    }
    return low.slice(0, 3)
  })
  const appearance = async choice => {
    await page.locator('header summary').click()
    await page.getByRole('group', { name: 'Appearance' }).getByRole('button', { name: choice }).click()
  }
  const shot = (name, surface = page) => surface.screenshot({ path: `/work/out/${phase}/${name}.png`, fullPage: true })

  const pageErrors = []
  const onError = error => pageErrors.push(String(error))
  page.on('pageerror', onError)
  page.setDefaultTimeout(20000)

  const phases = {
    async register() {
      await open(page, '/sign-in?mode=create')
      await page.getByLabel('Email address').fill(applicant.email)
      await page.getByLabel('Password').fill(applicant.password)
      await page.getByRole('button', { name: 'Create merchant account' }).click()
      await page.waitForURL('**/onboarding')
      expect(await shown(page, 'Your account is ready.'), 'waiting page missing')
      await noShopData(page, 'waiting')
      await shot('waiting')
    },

    async onboard() {
      await page.setViewportSize({ width: 1280, height: 900 })
      await open(page)
      // Unnamed, assigned: the checklist comes before the name form.
      expect(await shown(page, 'Next step: Shop name'), 'unnamed: next step is not the shop name')
      expect(await checklist(page), 'unnamed: checklist missing')
      expect(!await page.getByRole('textbox', { name: 'Shop name', exact: true }).count(), 'unnamed: name form shown before asking to edit')
      await shot('unnamed')
      expect(await page.getByRole('link', { name: 'Name your shop' }).getAttribute('href') === '/onboarding?edit=1', 'unnamed: action target')

      // Without JavaScript: the first name saves from ?edit=1, and a second, stale form keeps its input.
      const scriptless = async () => page.context().browser().newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() })
      const first = await scriptless(), stale = await scriptless()
      try {
        const one = await first.newPage(), two = await stale.newPage()
        await open(one, '/onboarding?edit=1')
        await open(two, '/onboarding?edit=1')
        await one.getByRole('textbox', { name: 'Shop name', exact: true }).fill(shop)
        await one.getByRole('button', { name: 'Save and continue' }).click()
        await one.waitForURL(url => url.pathname === '/onboarding' && !url.search)
        expect(await shown(one, 'Next step: Products'), 'no JS first name: checklist did not move to Products')
        await two.getByRole('textbox', { name: 'Shop name', exact: true }).fill(shop + ' Late')
        await two.getByRole('button', { name: 'Save and continue' }).click()
        await two.locator('main [role=alert]').waitFor()
        expect((await two.locator('main [role=alert]').innerText()).includes(shop), 'no JS conflict: saved name not named')
        expect(await two.getByRole('textbox', { name: 'Shop name', exact: true }).inputValue() === shop + ' Late', 'no JS conflict: typed name lost')
        expect(new URL(two.url()).search === '?edit=1', 'no JS conflict: left the edit page')
      } finally { await first.close(); await stale.close() }
      await open(page)
      expect(await shown(page, 'Next step: Products'), 'saved: checklist did not move to Products')
      await page.reload()
      expect(await shown(page, 'Next step: Products'), 'reload: checklist lost')
      expect((await text(page)).includes(shop), 'reload: saved name missing')
      await shot('named')

      // Two browsers edit the same draft; the later one keeps its input and can retry.
      const other = await page.context().browser().newContext()
      try {
        const second = await other.newPage()
        await signIn(second)
        await open(second, '/onboarding?edit=1')
        await open(page, '/onboarding?edit=1')
        await page.getByRole('textbox', { name: 'Shop name', exact: true }).fill(shop + ' North')
        await page.getByRole('button', { name: 'Save shop name' }).click()
        await page.waitForURL(url => !url.search)
        await second.getByRole('textbox', { name: 'Shop name', exact: true }).fill(shop + ' South')
        await second.getByRole('button', { name: 'Save shop name' }).click()
        await second.locator('main [role=alert]').waitFor()
        expect((await second.locator('main [role=alert]').innerText()).includes(shop + ' North'), 'conflict: saved name not named')
        expect(await second.getByRole('textbox', { name: 'Shop name', exact: true }).inputValue() === shop + ' South', 'conflict: typed name lost')
        await second.getByRole('button', { name: 'Save shop name' }).click()
        await second.waitForURL(url => !url.search)
        await open(page)
        expect((await text(page)).includes(shop + ' South'), 'conflict: retry did not save')
      } finally { await other.close() }

      // Widths, system and chosen appearance, contrast and reduced motion on the real page.
      await page.emulateMedia({ reducedMotion: 'reduce' })
      for (const [system, choice] of [['light', 'System'], ['dark', 'System'], ['dark', 'Light'], ['light', 'Dark']]) {
        const label = `${choice} on a ${system} system`
        await page.emulateMedia({ colorScheme: system, reducedMotion: 'reduce' })
        await page.setViewportSize({ width: 1280, height: 900 })
        await open(page)
        await appearance(choice)
        await page.reload()
        await heading(page, 'Shop checks').waitFor()
        for (const width of [320, 390, 768, 1280, 1440]) {
          await page.setViewportSize({ width, height: 900 })
          const wide = await beyond(page)
          if (wide.length) find(`${label} ${width}: overflow ${wide.join(' ')}`)
          if (width === 390 || width === 1280) await shot(`${choice.toLowerCase()}-${system}-${width}`)
        }
        const low = await lowContrast(page)
        if (low.length) find(`${label}: low contrast ${low.join(', ')}`)
      }
      await page.setViewportSize({ width: 1280, height: 900 })
      await appearance('System')
      await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
      const motion = await page.getByRole('button', { name: 'Refresh checks' }).evaluate(el => getComputedStyle(el).transitionDuration)
      expect(parseFloat(motion) <= .001, 'reduced motion: action still animates ' + motion)

      // 200% text: header, side rail and page content fit, and so does the open Appearance menu.
      for (const width of [320, 390, 768, 1280]) {
        await page.setViewportSize({ width, height: 900 })
        await open(page)
        await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
        const wide = await beyond(page)
        if (wide.length) find(`200% text ${width}: overflow ${wide.join(' ')}`)
        await page.locator('header summary').click()
        const menu = await page.getByRole('group', { name: 'Appearance' }).evaluate(el => {
          const box = el.getBoundingClientRect()
          const inner = [...el.querySelectorAll('button')].every(button => button.getBoundingClientRect().right <= box.right + 1)
          return { fits: el.checkVisibility() && box.left >= -1 && box.right <= document.documentElement.clientWidth + 1 && inner,
            box: `${Math.round(box.left)}..${Math.round(box.right)}` }
        })
        if (!menu.fits) find(`200% text ${width}: open Appearance menu does not fit (${menu.box})`)
        if (width === 320) await shot('text-200-320-appearance')
        await page.keyboard.press('Escape')
        if (width === 390) await shot('text-200-390')
      }

      // Keyboard: the next action is reachable in order, with visible focus.
      await page.setViewportSize({ width: 1280, height: 900 })
      await open(page)
      const reached = []
      for (let presses = 0; presses < 20 && !reached.some(name => name.startsWith('Refresh checks')); presses++) {
        await page.keyboard.press('Tab')
        const focus = await page.evaluate(() => {
          const css = getComputedStyle(document.activeElement)
          return { name: document.activeElement.textContent.trim(), ring: css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) >= 2 }
        })
        reached.push(focus.name)
        if (!focus.ring) find('keyboard: no visible focus on ' + focus.name.slice(0, 30))
      }
      expect(reached.some(name => name.startsWith('Refresh checks')), 'keyboard: Refresh checks not reached')

      // No JavaScript, same session.
      const bare = await page.context().browser().newContext({ javaScriptEnabled: false, storageState: await page.context().storageState(), viewport: { width: 390, height: 844 } })
      try {
        const surface = await bare.newPage()
        await open(surface)
        expect(await heading(surface, 'Next step: Products').isVisible(), 'no JS: next step missing')
        await surface.locator('main summary').click()
        expect(await heading(surface, 'Shop name').isVisible(), 'no JS: completed checks did not open')
        await surface.getByRole('button', { name: 'Refresh checks' }).click()
        expect(await shown(surface, 'Shop checks'), 'no JS: refresh lost the checklist')
      } finally { await bare.close() }

      // C2-Products P1: the workspace shows no Admin destination, the old action is gone, and Admin stays a separate sign-in that the
      // merchant session cannot use. Operator sign-in is covered in its own browser context.
      adminControl()
      await open(page)
      await noAdmin(page, 'workspace')
      expect(!await page.getByRole('link', { name: /^Open (Products|Inventory)|^Manage products/ }).count(), 'workspace: an Admin action is still shown')
      expect(!/Admin/.test(await text(page)), 'workspace: the word Admin is shown to the merchant')
      await page.goto(admin + '/app/products')
      await page.waitForURL('**/app/login**')
      const operatorSide = await page.context().browser().newContext({ viewport: { width: 1280, height: 900 } })
      try {
        const desk = await operatorSide.newPage()
        await desk.goto(admin + '/app/login')
        await desk.locator('input[name="email"]').fill(operator.email)
        await desk.locator('input[name="password"]').fill(operator.password)
        await desk.locator('button[type="submit"]').click()
        await desk.waitForURL(url => url.pathname.startsWith('/app/') && url.pathname !== '/app/login')
        for (const path of ['/app/products', '/app/inventory']) {
          await desk.goto(admin + path)
          await desk.getByRole('heading', { name: path.endsWith('products') ? 'Products' : 'Inventory' }).first().waitFor()
        }
      } finally { await operatorSide.close() }

      // Signing out clears the shop from this browser, including history.
      await open(page)
      await page.getByRole('button', { name: 'Sign out' }).click()
      await page.waitForURL('**/sign-in')
      await page.goBack()
      await page.waitForTimeout(1500)
      const after = await page.locator('body').innerText()
      expect(!after.includes(shop), 'sign-out: Back shows the shop name')
      await open(page)
      expect(new URL(page.url()).pathname === '/sign-in', 'sign-out: onboarding still opens')
      await signIn(page)
      expect(await shown(page, 'Shop checks'), 'sign in again: checklist missing')
    },

    async 'setup-malformed'() { await phases['setup-down']() },

    async 'setup-down'() {
      await open(page)
      await noShopData(page, phase)
      const retry = page.locator('main form[action="/onboarding"] button, main a[href="/onboarding"]')
      expect(await retry.count(), 'setup down: no retry control')
      await shot('setup-down')
      if (await retry.count()) { await retry.first().click(); await page.locator('main h1').waitFor() }
      expect(!await checklist(page), 'setup down: retry showed a checklist')

      // A browser with its own sign-in can leave, or reach the name editor, from the failed page.
      const own = await page.context().browser().newContext({ viewport: { width: 1280, height: 900 } })
      try {
        const visitor = await own.newPage()
        await signIn(visitor)
        await visitor.locator('main h1').waitFor()
        await noShopData(visitor, phase + ' independent sign-in')
        const signOut = visitor.getByRole('button', { name: 'Sign out', exact: true })
        const edit = visitor.getByRole('link', { name: 'Edit shop name', exact: true })
        expect(await signOut.count() === 1, phase + ': no Sign out on the failed page')
        expect(await edit.count() === 1, phase + ': no Edit shop name link on the failed page')
        for (const width of [320, 390]) {
          await visitor.setViewportSize({ width, height: 900 })
          await open(visitor)
          await visitor.evaluate(() => { document.documentElement.style.fontSize = '200%' })
          const wide = await beyond(visitor)
          if (wide.length) find(`${phase} 200% text ${width}: overflow ${wide.join(' ')}`)
          if (width === 320) await shot('failed-text-200-320', visitor)
        }
        await visitor.setViewportSize({ width: 1280, height: 900 })
        await open(visitor)
        await edit.click()
        await visitor.waitForURL('**/onboarding?edit=1')
        await visitor.getByRole('textbox', { name: 'Shop name', exact: true }).waitFor()
        await open(visitor)
        await signOut.click()
        await visitor.waitForURL('**/sign-in')
        await visitor.goBack()
        await visitor.waitForTimeout(1500)
        expect(!(await visitor.locator('body').innerText()).includes(shop), phase + ': Back after sign-out shows the shop name')
        for (const path of ['/onboarding', '/onboarding?edit=1']) {
          await open(visitor, path)
          expect(new URL(visitor.url()).pathname === '/sign-in', `${phase}: ${path} still opens after sign-out`)
          expect(!(await text(visitor)).includes(shop), phase + ': shop name shown after sign-out')
        }
      } finally { await own.close() }

      // The other browser stays signed in.
      // The name stays editable while the overview fails closed, including a stale save without JavaScript.
      const contexts = []
      const editor = async () => {
        const context = await page.context().browser().newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() })
        contexts.push(context)
        const surface = await context.newPage()
        await open(surface, '/onboarding?edit=1')
        return surface
      }
      try {
        const one = await editor(), two = await editor()
        const field = surface => surface.getByRole('textbox', { name: 'Shop name', exact: true })
        const saved = `${shop} ${phase}`, late = saved + ' late'
        expect(await field(one).count(), phase + ': name form hidden')
        expect(!await checklist(one) && !/Next step|Draft products/.test(await text(one)), phase + ': edit page shows setup results')
        await field(one).fill(saved)
        await one.getByRole('button', { name: 'Save shop name' }).click()
        await one.waitForURL(url => url.pathname === '/onboarding' && !url.search)
        expect(!await checklist(one), phase + ': overview showed a checklist after saving')
        await field(two).fill(late)
        await two.getByRole('button', { name: 'Save shop name' }).click()
        await two.locator('main [role=alert]').waitFor()
        expect((await two.locator('main [role=alert]').innerText()).includes(saved), phase + ': conflict did not name the saved value')
        expect(await field(two).inputValue() === late, phase + ': typed name lost')
        expect(!await checklist(two), phase + ': conflict page shows a checklist')
      } finally { for (const context of contexts) await context.close() }
    },

    async recovered() {
      await open(page)
      expect(await shown(page, 'Shop checks'), 'recovered: checklist missing')
    },

    async expired() {
      await open(page)
      expect(await shown(page, 'Your session expired.'), 'expired: page missing')
      await noShopData(page, 'expired')
      await shot('expired')
      await signIn(page)
      expect(await shown(page, 'Shop checks'), 'expired: signing in again did not restore')
    },

    async revoked() {
      await open(page)
      expect(await shown(page, 'Shop access is unavailable.'), 'revoked: page missing')
      await noShopData(page, 'revoked')
      await open(page, '/onboarding?edit=1')
      await noShopData(page, 'revoked edit')
      expect(!await page.getByRole('textbox', { name: 'Shop name', exact: true }).count(), 'revoked: name form shown')
      await shot('revoked')
    },

    async off() {
      await open(page)
      if (new URL(page.url()).pathname === '/sign-in') await signIn(page)
      expect(!await checklist(page), 'off: checklist shown')
      expect(!/Next step|Shop checks/.test(await text(page)), 'off: setup wording shown')
      expect(await page.getByRole('link', { name: 'Edit shop name' }).count(), 'off: existing workspace missing')
      expect(!await page.getByRole('link', { name: 'Manage products' }).count(), 'off: Manage products is still a link')
      expect(/operator/i.test(await text(page)), 'off: no short operator explanation')
      await noAdmin(page, 'off')
      await shot('off')
    },
  }

  if (!Object.hasOwn(phases, phase)) throw new Error('unknown phase ' + phase)
  try { await phases[phase]() } catch (error) { find('stopped: ' + String(error.message).split('\n')[0]) }
  page.off('pageerror', onError)
  if (pageErrors.length) find('page errors: ' + pageErrors.slice(0, 3).join(' | '))
  if (findings.length) throw new Error(`${phase}: ${findings.length} findings\n` + findings.slice(0, 25).join('\n'))
  return `${phase} passed`
}
