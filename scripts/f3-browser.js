// F3 cart removal. scripts/f3-runner.mjs runs this in QA-01's harness, which sets globalThis.QA to { phase }.
// Disposable stack only: account mode on 127.0.0.1:8000, synthetic sign-in. "ownership" is the proof-only cart transfer.
async page => {
  const { phase } = globalThis.QA
  const store = 'http://127.0.0.1:8000'
  const browser = page.context().browser()
  const steps = [], problems = []
  const heights = { 320:700, 390:844, 768:1024, 1280:800, 1440:900 }
  const themes = [['light', { appearance:'light', colorScheme:'dark' }], ['dark', { appearance:'dark', colorScheme:'light' }], ['system', { colorScheme:'dark' }]]

  /* @wire */
  const open = async ({ width = 390, appearance, ...options } = {}) => {
    const context = await browser.newContext({ viewport:{ width, height:heights[width] }, ...options })
    if (appearance) await context.addInitScript(value => localStorage.setItem('merqloom-appearance', value), appearance)
    await wire(context, store)
    const surface = await context.newPage()
    surface.setDefaultTimeout(15000)
    surface.on('pageerror', error => problems.push(`page error: ${error.message.slice(0, 120)}`))
    surface.on('response', response => { if (response.status() >= 500) problems.push(`${response.status()} from ${new URL(response.url()).pathname}`) })
    return { context, surface }
  }

  let number = 0
  const step = async (surface, title, input, expected, action) => {
    const shot = `${phase}-${String(++number).padStart(2, '0')}`
    let actual, pass = false
    try { [actual, pass] = await action() } catch (error) { actual = 'could not complete: ' + error.message.split('\n')[0].slice(0, 200) }
    await surface.screenshot({ path:`/work/out/${shot}.png`, fullPage:true, animations:'disabled' })
    steps.push({ shot, mode:phase, title, input, expected, actual:String(actual), pass:Boolean(pass) })
  }

  const go = (surface, target) => surface.goto(store + target)
  const add = async (surface, name, quantity) => {
    await go(surface, '/store/desk-tray')
    await surface.getByRole('group', { name:'Choose a finish' }).getByRole('link', { name, exact:true }).click()
    await surface.getByRole('button', { name:`Add ${name} to cart` }).waitFor()
    await surface.getByLabel('Quantity').fill(String(quantity))
    await surface.getByRole('button', { name:`Add ${name} to cart` }).click()
    if (!['/store/cart', '/store/checkout'].includes(new URL(surface.url()).pathname)) await surface.locator('[data-cart-toast] a').click()
    await surface.waitForURL(url => url.pathname === '/store/cart')
  }
  const two = async surface => { await add(surface, 'Walnut', 1); await add(surface, 'Natural', 1) }
  const cartLines = async surface => {
    const lines = await surface.locator('main li').evaluateAll(items => items.map(item => {
      const input = item.querySelector('input[name=quantity]')
      return input && `${item.querySelector('p').textContent} x${input.value} ${item.querySelector('strong').textContent.replace(/\s+/g, ' ')}`
    }).filter(Boolean))
    if (!lines.length) return []
    const subtotal = await surface.locator('dl div').filter({ hasText:'Item subtotal' }).locator('dd').innerText()
    return [...lines.sort(), `subtotal ${subtotal.replace(/\s+/g, ' ')}`]
  }
  const same = (a, b) => a.length > 0 && JSON.stringify(a) === JSON.stringify(b)
  const alerts = async surface => (await surface.locator('main [role=alert]').allInnerTexts()).join(' ')
  const removers = surface => surface.locator('main button', { hasText:/^Remove/ }).count()
  const notes = surface => surface.getByText('Items can’t be removed here. You can change quantities.').count()
  // Text or controls reaching past the viewport, and sideways scrolling.
  const cut = surface => surface.evaluate(() => {
    const edge = document.documentElement.clientWidth + 1
    const out = [...document.querySelectorAll('main li p, main li button, main li input, main li strong')].filter(node => node.getBoundingClientRect().right > edge).map(node => node.textContent.slice(0, 20) || node.name)
    if (document.documentElement.scrollWidth > edge) out.push('page scrolls sideways')
    return out
  })
  // The Remove form of an older page, posted from this one.
  const staleRemove = async surface => {
    const id = await surface.locator('main li input[name=line_id]').first().inputValue()
    await surface.evaluate(line => {
      const form = document.createElement('form')
      form.method = 'post'
      form.action = '/store/cart/action'
      for (const [name, value] of [['action', 'remove'], ['line_id', line]]) form.append(Object.assign(document.createElement('input'), { type:'hidden', name, value }))
      form.append(Object.assign(document.createElement('button'), { id:'older-remove', textContent:'Older Remove' }))
      document.querySelector('main').append(form)
    }, id)
    await Promise.all([surface.waitForNavigation(), surface.locator('#older-remove').click()])
  }

  const phases = {
    // A default install: removal keeps working.
    async account() {
      for (const [title, options, press] of [['click', {}, false], ['keyboard', {}, true], ['without JavaScript', { javaScriptEnabled:false }, false]]) {
        const { context, surface } = await open(options)
        await step(surface, `Keep · Default install Remove, ${title}`, 'two lines, Remove Natural', 'only Walnut and its subtotal; no explanation line', async () => {
          await two(surface)
          const button = surface.locator('main li').filter({ hasText:'Natural' }).getByRole('button', { name:/Remove/ })
          await Promise.all([surface.waitForNavigation(), press ? button.press('Enter') : button.click()])
          const shown = await cartLines(surface)
          return [`${shown.join('; ')}; explanation lines: ${await notes(surface)}`, shown.length === 2 && shown[0].startsWith('Walnut x1') && !await notes(surface)]
        })
        await context.close()
      }
      for (const width of [390, 1280]) {
        const { context, surface } = await open({ width })
        await step(surface, `Keep · Default install cart, ${width}px`, 'two lines', 'Remove on both lines', async () => {
          await two(surface)
          const count = await removers(surface)
          return [`Remove buttons: ${count}`, count === 2 && !await notes(surface)]
        })
        await context.close()
      }
    },

    // The proof profile: the backend refuses removal.
    async ownership() {
      for (const [theme, options] of themes) {
        for (const width of [320, 390, 768, 1280, 1440]) {
          const { context, surface } = await open({ width, ...options })
          await step(surface, `F3 · Proof cart, ${width}px ${theme}`, 'two lines in the cart', 'no Remove, one explanation per line, nothing cut off', async () => {
            await two(surface)
            const count = await removers(surface), explained = await notes(surface), outside = await cut(surface)
            return [`Remove buttons: ${count}; explanations: ${explained}; cut off: ${outside.join(', ') || 'nothing'}`, !count && explained === 2 && !outside.length]
          })
          await context.close()
        }
      }

      const zoom = await open({ width:320 })
      await step(zoom.surface, 'F3 · Proof cart, 320px with 200% text', 'double the text size', 'the explanation and controls stay inside the page', async () => {
        await two(zoom.surface)
        await zoom.surface.evaluate(() => { document.documentElement.style.fontSize = '200%' })
        const outside = await cut(zoom.surface)
        return [`cut off: ${outside.join(', ') || 'nothing'}`, !outside.length && await notes(zoom.surface) === 2]
      })
      await zoom.context.close()

      for (const [title, options] of [['', {}], [', without JavaScript', { javaScriptEnabled:false }]]) {
        const { context, surface } = await open(options)
        let bag = []
        await step(surface, `F3 · Older Remove form${title}`, 'post the Remove of an earlier page', '"cart has not changed"; both lines and subtotal kept', async () => {
          await two(surface)
          bag = await cartLines(surface)
          await staleRemove(surface)
          const after = await cartLines(surface), said = await alerts(surface)
          return [`${said}; ${after.join('; ') || 'no lines'}`, same(bag, after) && said === 'Items can’t be removed from this cart. Your cart has not changed.']
        })
        await step(surface, `Keep · Update in the proof profile${title}`, 'keyboard: quantity, Tab, Enter', 'Update has focus with a visible outline; new quantity and subtotal', async () => {
          await go(surface, '/store/cart')
          const input = surface.locator('main li').filter({ hasText:'Walnut' }).locator('input[name=quantity]')
          await input.fill('3')
          await input.press('Tab')
          const focus = await surface.evaluate(() => ({ name:document.activeElement.textContent, outline:getComputedStyle(document.activeElement).outlineStyle }))
          await Promise.all([surface.waitForNavigation(), surface.keyboard.press('Enter')])
          const after = await cartLines(surface)
          return [`focus on ${focus.name} (${focus.outline}); ${after.join('; ')}`, focus.name === 'Update' && focus.outline !== 'none' && after.some(line => line.startsWith('Walnut x3'))]
        })
        await context.close()
      }

      const owner = await open()
      await step(owner.surface, 'Keep · Cart saved to the account', 'add two lines, sign in, post the Remove from a cart tab opened before sign-in', 'the cart page says it is saved to the account; its lines on the saved-cart page are unchanged', async () => {
        await two(owner.surface)
        const older = await owner.context.newPage()
        older.setDefaultTimeout(15000)
        await go(older, '/store/cart')
        owner.context.identity = 'f3owner'
        await go(owner.surface, '/store/account')
        await owner.surface.locator('main a[href^="/store/account/auth/login"]').first().click()
        // SETTINGS: the moved cart is shown on the protected saved-cart page.
        await owner.surface.waitForURL(url => url.pathname === '/store/account/saved-cart')
        await owner.surface.getByRole('link', { name:'Sign out', exact:true }).first().waitFor()
        const saved = () => owner.surface.locator('main li').allInnerTexts().then(lines => lines.map(line => line.replace(/\s+/g, ' ')).sort())
        const before = await saved()
        await staleRemove(older)
        const answer = await older.locator('main h1').innerText()
        await go(owner.surface, '/store/account/saved-cart')
        const after = await saved()
        await older.close()
        await go(owner.surface, '/store/cart')
        const title = (await owner.surface.locator('main h1').innerText()).replace(/\s+/g, ' ')
        await go(owner.surface, '/store/account/saved-cart')
        return [`older tab now says "${answer.replace(/\s+/g, ' ')}"; cart page: "${title}"; saved-cart lines: ${after.join('; ')}`,
          title === 'Saved to your account' && same(before, after) && after.length === 2]
      })
      await owner.context.close()
    },
  }
  await phases[phase]()
  return { steps, problems }
}
