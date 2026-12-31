// DX-2 store browser journeys. scripts/dx-2-runner.mjs sets globalThis.DX2 to { phase, before } and runs one phase at a time with
// playwright-cli run-code. With `before`, nothing is asserted: the phases record and photograph what the old build shows.
// Disposable stack only: the storefront is on 127.0.0.1:8000, checkout is simulated and every detail is fictional.
//   store   a guest shopper at 5 widths x light, dark, system: catalog, product, cart, checkout, review, confirmation, support, empty cart
//   checks  200% text on every store page, the switch against the OS, keyboard focus, no script
//   access  DX-2b: /start, /start/merchant, /start/supplier, /sign-in (both modes) and the shopper account page at 5 widths x light, dark, system,
//           and at 200% text: sideways scroll and words broken inside a heading
//   help    DX-3a: the Help Center chapters at 5 widths x light, dark, system, and at 200% text (sideways scroll, words broken inside a heading)
//   faq     DX-3a: the landing FAQ opens and closes with a short height-and-fade animation, instantly under reduced motion, and works without script
async page => {
  const { phase, before } = globalThis.DX2
  const store = 'http://127.0.0.1:8000'
  const browser = page.context().browser()
  const findings = [], seen = {}
  let stopped = ''
  const check = (value, message) => { if (!value) throw new Error(message) }
  const sizes = { 320:700, 390:844, 768:1024, 1280:800, 1440:900 }
  const widths = Object.keys(sizes).map(Number)
  const themes = [['light', { appearance:'light', colorScheme:'dark' }], ['dark', { appearance:'dark', colorScheme:'light' }], ['system', { colorScheme:'dark' }]]
  const open = async ({ width = 390, appearance, javaScriptEnabled = true, ...options } = {}) => {
    const context = await browser.newContext({ viewport:{ width, height:sizes[width] }, reducedMotion:'reduce', javaScriptEnabled, ...options })
    if (appearance) await context.addInitScript(value => localStorage.setItem('merqloom-appearance', value), appearance)
    const surface = await context.newPage()
    surface.setDefaultTimeout(30000)
    surface.on('pageerror', error => findings.push(`page error at ${surface.url()}: ${error.message}`))
    return { context, surface }
  }
  const close = async ({ context, surface }) => {
    stopped = `${surface.url()} showing: ${(await surface.locator('main').innerText({ timeout:2000 }).catch(() => '')).slice(0, 300)}`
    await context.close()
  }

  // Contrast against what is painted behind the text (the same reading as scripts/platform-browser.js), and the copy a shopper reads.
  const bannedCopy = /simulat|fictional|\bdemo\b|\bsynthetic\b|not (?:yet )?available|\bnot yet\b|coming soon|\bStudio\b/i
  const audit = (surface, banned = bannedCopy.source) => surface.evaluate(banned => {
    const parse = value => { const parts = value.match(/[\d.]+/g).map(Number); return value.startsWith('color(') ? parts.slice(0, 3).map(n => n * 255).concat(parts[3] ?? 1) : parts.concat(1).slice(0, 4) }
    const opaque = node => { const bg = parse(getComputedStyle(node).backgroundColor); return bg[3] > 0.99 ? bg.slice(0, 3) : null }
    const light = rgb => { const [r, g, b] = rgb.map(n => { const c = n / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
    const backdrop = element => {
      element.scrollIntoView({ block:'center', inline:'nearest', behavior:'instant' })
      const box = element.getBoundingClientRect()
      const stack = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      if (stack.some(node => element.contains(node))) for (const node of stack) { if (node !== element && element.contains(node)) continue; const bg = opaque(node); if (bg) return bg }
      for (let node = element; node; node = node.parentElement) { const bg = opaque(node); if (bg) return bg }
      return [255, 255, 255]
    }
    const low = [], copy = []
    for (const element of document.querySelectorAll('h1,h2,h3,p,li,a,button,label,small,summary,dt,dd,legend,figcaption,span,strong')) {
      const style = getComputedStyle(element), box = element.getBoundingClientRect()
      if (!box.width || !box.height || style.visibility === 'hidden' || style.display === 'none' || element.closest('[aria-hidden="true"]') || parseFloat(style.opacity) === 0) continue
      const own = [...element.childNodes].filter(node => node.nodeType === 3).map(node => node.textContent).join('').trim()
      if (!own) continue
      if (banned && new RegExp(banned, 'i').test(own)) copy.push(own.slice(0, 80))
      const front = light(parse(style.color).slice(0, 3)), back = light(backdrop(element))
      const ratio = (Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05)
      const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && parseInt(style.fontWeight, 10) >= 700)
      if (ratio < (large ? 3 : 4.5)) low.push(`${ratio.toFixed(2)} "${own.slice(0, 40)}"`)
    }
    window.scrollTo({ top:0, behavior:'instant' })
    return { low:[...new Set(low)].slice(0, 6), copy:[...new Set(copy)].slice(0, 6), over:document.documentElement.scrollWidth - document.documentElement.clientWidth }
  }, banned)
  // One look at a page: wait for it, photograph it, and record overflow, low contrast and banned copy.
  const look = async (surface, name, { notice = false, copy = true } = {}) => {
    await surface.locator('main h1, main h2').first().waitFor()
    const result = await audit(surface, copy ? bannedCopy.source : null)
    if (result.over > 0) findings.push(`${name}: horizontal overflow of ${result.over}px`)
    for (const row of result.low) findings.push(`${name}: contrast ${row}`)
    for (const row of result.copy) findings.push(`${name}: banned copy "${row}"`)
    if (notice && !before && !await surface.locator('[data-simulation-notice]').count()) findings.push(`${name}: no test-mode notice`)
    await surface.screenshot({ path:`/work/out/${name}.png`, fullPage:true, animations:'disabled' })
  }
  const guestOrder = async (surface, tag) => {
    await surface.goto(store + '/store/cart')
    await look(surface, `${tag}-cart-empty`)
    await surface.goto(store + '/store')
    await look(surface, `${tag}-catalog`, { notice:true })
    await surface.goto(store + '/store/desk-tray')
    await look(surface, `${tag}-product`, { notice:true })
    // The notice must not sit on the heading above it (a global `.store p { margin: 0 }` once cancelled its margin).
    const gap = await surface.evaluate(() => {
      const notice = document.querySelector('main [data-simulation-notice]'), title = document.querySelector('main h1')
      return notice && title ? Math.round(notice.getBoundingClientRect().top - title.getBoundingClientRect().bottom) : null
    })
    if (!before && !(gap >= 12)) findings.push(`${tag}-product: the test-mode notice is ${gap}px under the title, expected 12 or more`)
    await surface.getByRole('button', { name:/^Add .* to cart$/ }).click()
    if (!['/store/cart', '/store/checkout'].includes(new URL(surface.url()).pathname)) await surface.locator('[data-cart-toast] a').click()
    await surface.waitForURL(url => url.pathname === '/store/cart')
    await look(surface, `${tag}-cart`)
    await surface.getByRole('link', { name:'Continue to checkout' }).click()
    await surface.getByRole('heading', { level:1, name:'Checkout' }).waitFor()
    await look(surface, `${tag}-checkout`, { notice:true })
    await surface.locator('main form button[type=submit], main form button:not([type])').last().click()
    await surface.locator('main [role=alert]').first().waitFor()
    await look(surface, `${tag}-checkout-errors`)
    const fields = { Email:'dx2-guest@example.test', 'First name':'Test', 'Last name':'Shopper', 'Street address':'1 Test Street', 'City or municipality':'Makati', 'Philippine postal code':'1200' }
    for (const [label, value] of Object.entries(fields)) await surface.getByLabel(label).fill(value)
    await surface.locator('main form button[type=submit], main form button:not([type])').last().click()
    await surface.getByRole('button', { name:'Place test order' }).waitFor()
    await look(surface, `${tag}-review`, { notice:true })
    await surface.getByRole('button', { name:'Place test order' }).click()
    await surface.waitForURL(url => url.pathname === '/store/confirmation')
    await look(surface, `${tag}-confirmation`, { notice:true })
    await surface.goto(store + '/store/support')
    await look(surface, `${tag}-support`)
  }

    // R2 (#187): the filters must not overlap. Intersecting label text, sibling controls and click targets hidden under another box are findings.
    const controls = async (surface, name) => {
      const { problems, boxes } = await surface.evaluate(() => {
        const form = document.querySelector('form[role=search]')
        if (!form) return { problems:['no search form on the page'], boxes:[] }
        const shown = node => { const box = node.getBoundingClientRect(), style = getComputedStyle(node); return box.width > 1 && box.height > 1 && style.visibility !== 'hidden' && style.display !== 'none' }
        const fields = [...form.querySelectorAll('input,select,button')].filter(shown)
        // Label text is measured from its own text boxes, even when the label's grid cell has collapsed to nothing: that is where text spills onto the next control.
        const labels = [...form.querySelectorAll('label')].filter(item => getComputedStyle(item).display !== 'none' && getComputedStyle(item).visibility !== 'hidden')
        const out = []
        const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1
        const label = node => (node.getAttribute('name') || node.textContent || node.tagName).trim().slice(0, 24)
        const texts = labels.map(item => {
          const rects = []
          for (const child of item.childNodes) if (child.nodeType === 3 && child.textContent.trim()) { const range = document.createRange(); range.selectNodeContents(child); rects.push(...range.getClientRects()) }
          return { name:item.firstChild?.textContent.trim().slice(0, 24) ?? 'label', rects:rects.filter(rect => rect.width > 1), owner:item }
        })
        for (let a = 0; a < texts.length; a += 1) for (let b = a + 1; b < texts.length; b += 1) {
          if (texts[a].rects.some(one => texts[b].rects.some(two => hit(one, two)))) out.push(`label text "${texts[a].name}" overlaps label text "${texts[b].name}"`)
        }
        for (const text of texts) for (const field of fields) if (text.rects.some(rect => hit(rect, field.getBoundingClientRect()))) out.push(`label text "${text.name}" overlaps the control "${label(field)}"`)
        for (let a = 0; a < fields.length; a += 1) for (let b = a + 1; b < fields.length; b += 1) {
          if (hit(fields[a].getBoundingClientRect(), fields[b].getBoundingClientRect())) out.push(`control "${label(fields[a])}" overlaps control "${label(fields[b])}"`)
        }
        const reach = [...fields, ...document.querySelectorAll('[class*=applied] a')].filter(shown)
        for (const field of reach) {
          field.scrollIntoView({ block:'center', inline:'nearest', behavior:'instant' })
          const box = field.getClientRects()[0] ?? field.getBoundingClientRect()
          const points = [[.5, .5], [.15, .3], [.85, .3], [.15, .7], [.85, .7]]
          const covered = points.filter(([x, y]) => { const top = document.elementFromPoint(box.left + box.width * x, box.top + box.height * y); return !(top && (top === field || field.contains(top))) })
          if (covered.length) out.push(`the click target "${label(field)}" is covered at ${covered.length} of 5 points`)
          if (box.right > document.documentElement.clientWidth + 1 || box.left < -1) out.push(`the control "${label(field)}" sticks out of the screen`)
        }
        window.scrollTo({ top:0, behavior:'instant' })
        const round = rect => `${Math.round(rect.left)},${Math.round(rect.top)} ${Math.round(rect.width)}x${Math.round(rect.height)}`
        return { problems:[...new Set(out)].slice(0, 8), boxes:texts.map(text => `${text.name}: ${text.rects.map(round).join(' / ') || 'no boxes'}`) }
      })
      seen[`${name} filters`] = `${problems.length ? problems.join(' | ') : 'no overlap, every control reachable'}; label text boxes: ${boxes.join(' ; ')}`
      for (const problem of problems) findings.push(`${name}: ${problem}`)
    }
  const phases = {
    async store() {
      for (const width of widths) for (const [theme, options] of themes) {
        const session = await open({ width, ...options })
        try { await guestOrder(session.surface, `${width}-${theme}`) } finally { await close(session) }
      }
    },
    async access() {
      const pages = [['start', '/start'], ['start-merchant', '/start/merchant'], ['start-supplier', '/start/supplier'], ['sign-in', '/sign-in'],
        ['create-account', '/sign-in?mode=create'], ['shopper-account', '/store/account']]
      // A word split over two lines inside a heading. Hidden mode-swap text is skipped.
      const broken = surface => surface.evaluate(() => {
        const found = []
        for (const heading of document.querySelectorAll('main h1, main h2, main h3')) {
          if (!heading.getBoundingClientRect().width || heading.closest('[aria-hidden="true"]') || getComputedStyle(heading).visibility === 'hidden') continue
          const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT)
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (node.parentElement.closest('[aria-hidden="true"]')) continue
            for (const match of node.textContent.matchAll(/\S+/g)) {
              const range = document.createRange(); range.setStart(node, match.index); range.setEnd(node, match.index + match[0].length)
              if (new Set([...range.getClientRects()].map(rect => Math.round(rect.top / 8))).size > 1) found.push(`${heading.tagName.toLowerCase()} "${match[0]}"`)
            }
          }
        }
        return [...new Set(found)].slice(0, 6)
      })
      for (const width of widths) for (const [theme, options] of themes) {
        const session = await open({ width, ...options })
        try {
          for (const [tag, path] of pages) {
            await session.surface.goto(store + path)
            await look(session.surface, `access-${tag}-${width}-${theme}`)
            if (theme === 'light') for (const word of await broken(session.surface)) findings.push(`${tag} at ${width}px: a heading breaks inside a word: ${word}`)
          }
        } finally { await close(session) }
      }
      const wide = {}
      for (const width of [320, 390, 768]) {
        const session = await open({ width, appearance:'light' })
        try {
          for (const [tag, path] of pages) {
            await session.surface.goto(store + path)
            await session.surface.locator('main h1, main h2').first().waitFor()
            await session.surface.evaluate(() => { document.documentElement.style.fontSize = '200%' })
            const over = await session.surface.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
            const words = await broken(session.surface)
            wide[`${tag} @${width}`] = `${over > 0 ? over + 'px sideways' : 'fits'}${words.length ? '; broken: ' + words.join(', ') : ''}`
            if (over > 0) findings.push(`${tag} at ${width}px and 200% text: scrolls sideways by ${over}px`)
            for (const word of words) findings.push(`${tag} at ${width}px and 200% text: a heading breaks inside a word: ${word}`)
            await session.surface.screenshot({ path:`/work/out/access-${tag}-text200-${width}.png`, fullPage:true, animations:'disabled' })
          }
        } finally { await close(session) }
      }
      seen['200% text'] = wide
    },
    async f2() {
      // F2 (QA-01 finding): the catalog lost text at the right edge at 320px with 200% text. Each view is photographed at 5 widths x light, dark, system, and measured for
      // sideways scroll, text cut off by the page or by a clipping box, and words broken inside themselves (a run over 24 characters may break); at 320, 390 and 768 the same
      // with 200% text; at 1280 the keyboard path; and the catalog without script. DX2_PHASES=f2 runs only this phase.
      const cut = surface => surface.evaluate(() => {
        const found = [], root = document.documentElement.clientWidth
        const walker = document.createTreeWalker(document.querySelector('main') ?? document.body, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const text = node.textContent.trim(), parent = node.parentElement
          if (!text || !parent || parent.closest('[aria-hidden="true"]') || getComputedStyle(parent).visibility === 'hidden') continue
          const range = document.createRange(); range.selectNodeContents(node)
          const rects = [...range.getClientRects()].filter(rect => rect.width > 1 && rect.height > 1)
          if (!rects.length || parent.getBoundingClientRect().width <= 1) continue
          let left = Math.min(...rects.map(rect => rect.left)), right = Math.max(...rects.map(rect => rect.right)), clipLeft = 0, clipRight = root
          for (let at = parent; at && at !== document.body; at = at.parentElement) {
            if (['hidden', 'clip', 'auto', 'scroll'].includes(getComputedStyle(at).overflowX)) { const box = at.getBoundingClientRect(); clipLeft = Math.max(clipLeft, box.left); clipRight = Math.min(clipRight, box.right) }
          }
          if (right > clipRight + 1 || left < clipLeft - 1) found.push(text.slice(0, 40))
        }
        return [...new Set(found)].slice(0, 8)
      })
      const split = surface => surface.evaluate(() => {
        const found = [], walker = document.createTreeWalker(document.querySelector('main') ?? document.body, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (node.parentElement.closest('[aria-hidden="true"]') || !node.parentElement.getBoundingClientRect().width) continue
          for (const match of node.textContent.matchAll(/[^\s\u2010-\u2015-]+/g)) {
            if (match[0].length > 24) continue
            const range = document.createRange(); range.setStart(node, match.index); range.setEnd(node, match.index + match[0].length)
            if (new Set([...range.getClientRects()].map(rect => Math.round(rect.top / 8))).size > 1) found.push((node.parentElement.closest('h1,h2') ? 'heading:' : 'text:') + match[0])
          }
        }
        return [...new Set(found)].slice(0, 12)
      })
      const views = [
        ['catalog', '/store'],
        ['filters', '/store', async surface => { const summary = surface.getByText('Filter products'); if (await summary.isVisible()) await summary.click() }],
        ['product', '/store/desk-tray'],
      ]
      // The product page's own words broken inside facts at 200% text are reported, not decided here (F2 is the catalog's cut-off text).
      // The two headings are measured as computed: they must enlarge in full with the text (no cap), so double the text gives double the size at 320, 390 and 768.
      const sizes = surface => surface.evaluate(() => {
        const size = selector => { const node = document.querySelector(selector); return node ? parseFloat(getComputedStyle(node).fontSize) : null }
        return { h1:size('main h1'), h2:size('[aria-label="Featured desk tray"] h2'), body:size('main p') }
      })
      const measure = async (surface, name, { broken = true } = {}) => {
        const over = await surface.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        const lost = await cut(surface), words = await split(surface)
        seen[name] = `${over > 0 ? over + 'px sideways' : 'fits'}${lost.length ? '; cut off: ' + lost.join(' | ') : ''}${words.length ? '; broken: ' + words.join(', ') : ''}`
        if (over > 0) findings.push(`${name}: scrolls ${over}px sideways`)
        for (const text of lost) findings.push(`${name}: text cut off at the edge: "${text}"`)
        // A heading word that cannot fit a 280px column at double size wraps as a last resort (reported, never clipped); any other word, or a heading at normal size, is a finding.
        const unavoidable = name.includes('text200') ? words.filter(word => word.startsWith('heading:')) : []
        if (unavoidable.length) seen[`${name} unavoidable heading wraps`] = unavoidable.map(word => word.slice(8)).join(', ')
        if (broken) for (const word of words.filter(word => !unavoidable.includes(word))) findings.push(`${name}: a word breaks inside itself "${word.replace(/^(heading|text):/, '')}"`)
      }
      for (const width of widths) for (const [theme, options] of themes) {
        const session = await open({ width, ...options })
        try {
          for (const [tag, path, act] of views) {
            await session.surface.goto(store + path)
            if (act) await act(session.surface)
            await look(session.surface, `f2-${tag}-${width}-${theme}`)
            await measure(session.surface, `f2-${tag}-${width}-${theme}`, { broken:tag !== 'product' })
            if (tag === 'filters') await controls(session.surface, `f2-${tag}-${width}-${theme}`)
            if (theme === 'light' && width <= 768) {
              const normal = tag === 'catalog' ? await sizes(session.surface) : null
              await session.surface.evaluate(() => { document.documentElement.style.fontSize = '200%' })
              if (normal) {
                const large = await sizes(session.surface)
                seen[`f2-catalog-sizes-${width}`] = `h1 ${normal.h1} to ${large.h1}px, featured h2 ${normal.h2} to ${large.h2}px, body ${normal.body} to ${large.body}px`
                for (const key of ['h1', 'h2']) if (!normal[key] || Math.abs(large[key] / normal[key] - 2) > 0.03) findings.push(`f2-catalog-text200-${width}: the ${key} grew ${(large[key] / normal[key]).toFixed(2)}x with double text, expected 2x`)
              }
              await measure(session.surface, `f2-${tag}-text200-${width}`, { broken:tag !== 'product' })
              if (tag === 'filters') await controls(session.surface, `f2-${tag}-text200-${width}`)
              await session.surface.screenshot({ path:`/work/out/f2-${tag}-${width}-light-text200.png`, fullPage:true, animations:'disabled' })
            }
          }
        } finally { await close(session) }
      }
      const keys = await open({ width:1280, appearance:'light' })
      try {
        await keys.surface.goto(store + '/store')
        const path = []
        for (let step = 0; step < 10; step += 1) {
          await keys.surface.keyboard.press('Tab')
          const focus = await keys.surface.evaluate(() => {
            const node = document.activeElement
            if (!node || node === document.body) return null
            const style = getComputedStyle(node), box = node.getBoundingClientRect()
            return { name:(node.getAttribute('aria-label') || node.textContent || node.tagName).trim().slice(0, 28), ring:style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2, inside:box.right <= document.documentElement.clientWidth + 1 }
          })
          if (!focus) break
          path.push(focus.name)
          if (!focus.ring) findings.push(`catalog keyboard: no visible focus ring on "${focus.name}"`)
          if (!focus.inside) findings.push(`catalog keyboard: "${focus.name}" is focused outside the screen`)
        }
        seen['catalog keyboard'] = path.join(' > ')
        if (!path.length) findings.push('catalog keyboard: Tab reaches nothing')
      } finally { await close(keys) }
      const plain = await open({ width:390, javaScriptEnabled:false })
      try {
        await plain.surface.goto(store + '/store')
        const heading = await plain.surface.locator('main h1').first().innerText()
        const form = await plain.surface.locator('form[role=search]').count()
        seen['catalog without script'] = `${heading}; search form ${form ? 'present' : 'missing'}`
        if (heading !== 'Desk accessories' || !form) findings.push('catalog without script: the heading or the search form is missing')
      } finally { await close(plain) }
    },
    async f2filters() {
      // R2 (#187): the filters in use. Own phase so that it has its own browser time budget. Every step is raced against 20 seconds so that a stuck step is a
      // finding that names itself, not a silent timeout of the whole phase.
      const step = async (tag, label, work) => {
        let timer
        try {
          await Promise.race([work(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('no answer after 20 seconds')), 20000) })])
          return true
        } catch (error) {
          findings.push(`${tag}: ${label}: ${error.message.split('\n').filter(Boolean).slice(0, 2).join(' ').slice(0, 240)}`)
          return false
        } finally { clearTimeout(timer) }
      }
      const prepare = async (surface, double) => {
        await surface.goto(store + '/store')
        if (double) await surface.evaluate(() => { document.documentElement.style.fontSize = '200%' })
        const summary = surface.getByText('Filter products')
        if (await summary.isVisible()) await summary.click({ timeout:5000 })
        await surface.locator('form[role=search] input[name=q]').waitFor({ timeout:8000 })
      }
      for (const width of [320, 390, 650, 651, 768, 1280, 1440]) {
        const edge = await open({ width: sizes[width] ? width : 768, appearance:'light' })
        try {
          if (!sizes[width]) await edge.surface.setViewportSize({ width, height:900 })
          for (const double of [false, true]) {
            const tag = `f2-filters-${width}-${double ? 'text200' : 'normal'}`
            if (await step(tag, 'open the filters', () => prepare(edge.surface, double))) {
              await step(tag, 'measure the filters', () => controls(edge.surface, tag))
              if (width === 650 || width === 651) await edge.surface.screenshot({ path:`/work/out/${tag}.png`, fullPage:true, animations:'disabled' })
            }
          }
        } finally { await close(edge) }
      }
      for (const width of [768, 320]) {
        const used = await open({ width, appearance:'light' })
        const surface = used.surface, tag = `f2-filters-used-${width}`, form = surface.locator('form[role=search]')
        try {
          const ok = async (label, work) => step(tag, label, work)
          let go = await ok('open the filters at 200% text', () => prepare(surface, true))
          go = go && await ok('click the search box', () => form.locator('input[name=q]').click({ timeout:5000 }))
          go = go && await ok('type a search', () => surface.keyboard.type('tray'))
          const collection = go ? await form.locator('select[name=collection] option').evaluateAll(list => list.map(option => option.value).filter(Boolean)[0] ?? '').catch(() => '') : ''
          go = go && await ok('choose a collection', async () => { if (collection) await form.locator('select[name=collection]').selectOption(collection, { timeout:5000 }) })
          if (go) await surface.screenshot({ path:`/work/out/${tag}-entered.png`, fullPage:true, animations:'disabled' })
          go = go && await ok('click Apply filters', () => form.getByRole('button', { name:'Apply filters' }).click({ timeout:5000 }))
          go = go && await ok('wait for the filtered page', () => surface.waitForURL(/q=tray/, { timeout:10000 }))
          if (go) {
            seen[`${tag} applied`] = surface.url().replace(store, '')
            if (collection && !new URL(surface.url()).searchParams.get('collection')) findings.push(`${tag}: the collection choice was not applied`)
            await ok('measure the filtered page', async () => {
              await surface.evaluate(() => { document.documentElement.style.fontSize = '200%' })
              const summary = surface.getByText('Filter products')
              if (await summary.isVisible() && !await form.locator('input[name=q]').isVisible()) await summary.click({ timeout:5000 })
              await controls(surface, `${tag}-filtered`)
              await surface.screenshot({ path:`/work/out/${tag}-filtered.png`, fullPage:true, animations:'disabled' })
            })
            const clear = surface.getByRole('link', { name:'Clear filters' })
            if (!await clear.count()) findings.push(`${tag}: no Clear filters link after applying`)
            else if (await ok('click Clear filters', () => clear.click({ timeout:5000 })) && await ok('wait for the cleared page', () => surface.waitForURL(url => !url.search, { timeout:10000 }))) seen[`${tag} reset`] = 'cleared to /store'
          }
          // Keyboard: the search box, the collection and Apply are reached in that order and Enter applies.
          let key = await ok('open the filters again', () => prepare(surface, true))
          key = key && await ok('focus the search box', () => form.locator('input[name=q]').focus({ timeout:5000 }))
          key = key && await ok('type with the keyboard', () => surface.keyboard.type('pouch'))
          const order = []
          for (let at = 0; key && at < 2; at += 1) key = await ok('Tab to the next control', async () => { await surface.keyboard.press('Tab'); order.push(await surface.evaluate(() => document.activeElement?.getAttribute('name') || document.activeElement?.textContent.trim().slice(0, 20))) })
          if (order.length) { seen[`${tag} keyboard order`] = ['q', ...order].join(' > '); if (order.join() !== 'collection,Apply filters') findings.push(`${tag}: Tab order after the search box is ${order.join(' > ')}`) }
          key = key && await ok('press Enter', () => surface.keyboard.press('Enter'))
          if (key) await ok('wait for the keyboard result', () => surface.waitForURL(/q=pouch/, { timeout:10000 }))
        } finally { await close(used) }
      }
      const script = await open({ width:768, appearance:'light', javaScriptEnabled:false })
      try {
        const tag = 'f2-filters-no-script'
        await script.context.route('**/*', async route => {
          if (route.request().resourceType() !== 'document') return route.continue()
          const response = await route.fetch()
          await route.fulfill({ response, body:(await response.text()).replace('</head>', '<style>html{font-size:200%}</style></head>') })
        })
        let go = await step(tag, 'open the catalog at 200% text', () => script.surface.goto(store + '/store'))
        go = go && await step(tag, 'open the filters', async () => { const summary = script.surface.getByText('Filter products'); if (await summary.isVisible()) await summary.click({ timeout:5000 }) })
        const field = script.surface.locator('form[role=search] input[name=q]')
        go = go && await step(tag, 'type a search', () => field.fill('tray', { timeout:5000 }))
        go = go && await step(tag, 'press Enter', () => field.press('Enter', { timeout:5000 }))
        go = go && await step(tag, 'wait for the result', () => script.surface.waitForURL(/q=tray/, { timeout:10000 }))
        if (go) seen['f2-filters-no-script 768 text200'] = `applied: ${script.surface.url().replace(store, '')}`
      } finally { await close(script) }
    },
    async checks() {
      // 200% text: the store has always scrolled sideways here. Record how far and what sticks out, on every page, for every narrow width.
      const session = await open({ width:390 })
      const { surface } = session
      try {
        await surface.goto(store + '/store/desk-tray')
        await surface.getByRole('button', { name:/^Add .* to cart$/ }).click()
        if (!['/store/cart', '/store/checkout'].includes(new URL(surface.url()).pathname)) await surface.locator('[data-cart-toast] a').click()
        await surface.waitForURL(url => url.pathname === '/store/cart')
        await surface.goto(store + '/store/checkout')
        const fields = { Email:'dx2-text@example.test', 'First name':'Test', 'Last name':'Shopper', 'Street address':'1 Test Street', 'City or municipality':'Makati', 'Philippine postal code':'1200' }
        for (const [label, value] of Object.entries(fields)) await surface.getByLabel(label).fill(value)
        await surface.locator('main form button[type=submit], main form button:not([type])').last().click()
        await surface.getByRole('button', { name:'Place test order' }).click()
        await surface.waitForURL(url => url.pathname === '/store/confirmation')
        const pages = ['/store', '/store/desk-tray', '/store/cart', '/store/confirmation', '/store/support', '/store/account']
        const wide = {}
        for (const width of [320, 390, 768]) {
          await surface.setViewportSize({ width, height:sizes[width] })
          for (const path of pages) {
            await surface.goto(store + path)
            await surface.evaluate(() => { document.documentElement.style.fontSize = '200%' })
            const out = await surface.evaluate(() => {
              const root = document.documentElement
              const past = node => getComputedStyle(node).position !== 'fixed' && !node.closest('details:not([open]) > :not(summary)') && node.getBoundingClientRect().right > root.clientWidth + 1
              const sticking = [...document.querySelectorAll('body *')].filter(past)
              // The deepest elements that stick out: an ancestor that only wraps one of them is not the cause.
              const wide = sticking.filter(node => ![...node.children].some(past)).slice(0, 6)
                .map(node => `${node.parentElement.tagName.toLowerCase()}>${node.tagName.toLowerCase()}.${String(node.className).split(' ')[0]} "${(node.textContent || '').trim().slice(0, 24)}" ${Math.round(node.getBoundingClientRect().right)}px`)
              return { over:root.scrollWidth - root.clientWidth, wide }
            })
            wide[`${path} @${width}`] = out.over > 0 ? `${out.over}px: ${out.wide.join(' | ')}` : 'none'
            if (out.over > 0) findings.push(`${path} at ${width}px and 200% text: scrolls sideways by ${out.over}px (${out.wide.join(' | ')})`)
          }
        }
        seen['sideways scroll at 200% text'] = wide
      } finally { await close(session) }

      // The switch against the system, on the catalog page.
      for (const os of ['light', 'dark']) {
        const probe = await open({ width:1280, colorScheme:os })
        try {
          await probe.surface.goto(store + '/store')
          const canvas = () => probe.surface.evaluate(() => getComputedStyle(document.querySelector('main').parentElement).backgroundColor)
          const read = {}
          for (const mode of ['system', 'light', 'dark']) {
            await probe.surface.evaluate(value => { document.documentElement.dataset.appearance = value }, mode)
            await probe.surface.waitForTimeout(400)
            read[mode] = await canvas()
          }
          seen[`canvas with a ${os} system`] = read
          if (!before) {
            const rgb = { light:'rgb(251, 250, 245)', dark:'rgb(13, 25, 23)' }
            check(read.system === rgb[os] && read.light === rgb.light && read.dark === rgb.dark, `the switch does not decide the store's colours on a ${os} system: ${JSON.stringify(read)}`)
          }
        } finally { await close(probe) }
      }

      // Keyboard: every stop on the catalog and product pages shows a focus ring.
      const keys = await open({ width:1280 })
      try {
        for (const path of ['/store', '/store/desk-tray']) {
          await keys.surface.goto(store + path)
          const bad = []
          let stops = 0
          for (let i = 0; i < 60; i++) {
            await keys.surface.keyboard.press('Tab')
            const stop = await keys.surface.evaluate(() => {
              const node = document.activeElement, style = getComputedStyle(node)
              return { tag:node.tagName, text:(node.textContent || node.getAttribute('aria-label') || '').trim().slice(0, 30), ring:(style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2) || style.boxShadow !== 'none' }
            })
            if (stop.tag === 'BODY') break
            stops++
            if (!stop.ring) bad.push(stop.text)
          }
          seen[`keyboard ${path}`] = `${stops} stops, ${bad.length} without a ring`
          if (bad.length) findings.push(`${path}: no focus ring on ${bad.join(', ')}`)
        }
      } finally { await close(keys) }

      // No script: the catalog and a product are readable, and the product still has its add-to-cart form.
      const plain = await open({ width:390, javaScriptEnabled:false })
      try {
        await plain.surface.goto(store + '/store')
        seen['no script, catalog'] = (await plain.surface.locator('main').innerText()).length
        await plain.surface.goto(store + '/store/desk-tray')
        seen['no script, product has a form'] = await plain.surface.locator('main form button').count()
        if (!before) check(await plain.surface.locator('main form button').count(), 'without script the product page has no add-to-cart button')
      } finally { await close(plain) }
    },
    async help() {
      const chapters = ['/help', '/help/stock-and-orders', '/help/shopping', '/help/checkout']
      const broken = surface => surface.evaluate(() => {
        const found = []
        for (const heading of document.querySelectorAll('main h1, main h2, main h3')) {
          if (!heading.getBoundingClientRect().width) continue
          const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT)
          for (let node = walker.nextNode(); node; node = walker.nextNode()) for (const match of node.textContent.matchAll(/\S+/g)) {
            const range = document.createRange(); range.setStart(node, match.index); range.setEnd(node, match.index + match[0].length)
            if (new Set([...range.getClientRects()].map(rect => Math.round(rect.top / 8))).size > 1) found.push(`${heading.tagName.toLowerCase()} "${match[0]}"`)
          }
        }
        return [...new Set(found)].slice(0, 6)
      })
      // The wording sheet applies to the chapters: the rendered text is audited for banned copy like every store page.
      for (const width of widths) for (const [theme, options] of themes) {
        const session = await open({ width, ...options })
        try {
          for (const path of chapters) {
            await session.surface.goto(store + path)
            await look(session.surface, `help-${path.split('/')[2] ?? 'start'}-${width}-${theme}`)
          }
        } finally { await close(session) }
      }
      const wide = {}
      for (const width of [320, 390, 768]) {
        const session = await open({ width, appearance:'light' })
        try {
          for (const path of chapters) {
            await session.surface.goto(store + path)
            await session.surface.locator('main h1').waitFor()
            await session.surface.evaluate(() => { document.documentElement.style.fontSize = '200%' })
            const over = await session.surface.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
            const words = await broken(session.surface)
            wide[`${path} @${width}`] = `${over > 0 ? over + 'px sideways' : 'fits'}${words.length ? '; broken: ' + words.join(', ') : ''}`
            if (over > 0) findings.push(`${path} at ${width}px and 200% text: scrolls sideways by ${over}px`)
            for (const word of words) findings.push(`${path} at ${width}px and 200% text: a heading breaks inside a word: ${word}`)
            await session.surface.screenshot({ path:`/work/out/help-${path.split('/')[2] ?? 'start'}-text200-${width}.png`, fullPage:true, animations:'disabled' })
          }
        } finally { await close(session) }
      }
      seen['200% text'] = wide
    },

    async faq() {
      seen.browser = browser.version()
      const first = surface => surface.locator('#questions details').first()
      const heights = async (surface, waits) => {
        const read = () => first(surface).evaluate(node => Math.round(node.getBoundingClientRect().height))
        const out = [await read()]
        let last = 0
        for (const wait of waits) { await surface.waitForTimeout(wait - last); last = wait; out.push(await read()) }
        return out
      }
      // With motion allowed, an answer grows and shrinks over about 220ms: partway at 90ms, whole at 600ms.
      const moving = await open({ width:1280, reducedMotion:'no-preference' })
      try {
        await moving.surface.goto(store + '/')
        await moving.surface.locator('#questions').scrollIntoViewIfNeeded()
        await moving.surface.evaluate(() => { document.querySelector('#questions details').scrollIntoView({ block:'center' }) })
        const summary = first(moving.surface).locator('summary')
        const closed = (await heights(moving.surface, []))[0]
        await summary.click()
        const opening = await heights(moving.surface, [90, 600])
        await summary.click()
        const closing = await heights(moving.surface, [90, 600])
        seen['motion allowed: heights closed, opening at 0, 90 and 600ms, closing at 0, 90 and 600ms'] = [closed, ...opening, ...closing]
        const [o0, o90, o600] = opening, [c0, c90, c600] = closing
        if (!(o600 > closed + 20)) findings.push(`the answer does not open: ${closed} to ${o600}`)
        if (!(o90 > o0 + 2 && o90 < o600 - 2)) findings.push(`opening is not animated: ${o0}, ${o90}, ${o600}`)
        if (!(c0 > c600 + 20 && c90 < c0 - 2 && c90 > c600 + 2)) findings.push(`closing is not animated: ${c0}, ${c90}, ${c600}`)
        if (c600 !== closed) findings.push(`the answer closes to ${c600}, not ${closed}`)
      } finally { await close(moving) }
      // Reduced motion: the change is complete at once.
      const still = await open({ width:1280, reducedMotion:'reduce' })
      try {
        await still.surface.goto(store + '/')
        await still.surface.evaluate(() => { document.querySelector('#questions details').scrollIntoView({ block:'center' }) })
        const closed = (await heights(still.surface, []))[0]
        await first(still.surface).locator('summary').click()
        const [now, later] = await heights(still.surface, [400]).then(list => list.slice(0, 2))
        seen['reduced motion: closed, just after opening, after 400ms'] = [closed, now, later]
        if (!(now === later && now > closed + 20)) findings.push(`reduced motion still animates: ${closed}, ${now}, ${later}`)
      } finally { await close(still) }
      // No script: the native element opens and closes.
      const plain = await open({ width:1280, javaScriptEnabled:false })
      try {
        await plain.surface.goto(store + '/')
        const summary = first(plain.surface).locator('summary')
        await summary.click()
        const opened = await first(plain.surface).evaluate(node => node.open)
        await summary.click()
        const reopened = await first(plain.surface).evaluate(node => node.open)
        seen['no script: open after one click, after two'] = [opened, reopened]
        if (!(opened === true && reopened === false)) findings.push(`without script the answer does not toggle: ${opened}, ${reopened}`)
      } finally { await close(plain) }
      // Keyboard: Enter on a summary toggles it, and its focus ring shows.
      const keys = await open({ width:1280, reducedMotion:'no-preference' })
      try {
        await keys.surface.goto(store + '/')
        const summary = first(keys.surface).locator('summary')
        await summary.focus()
        const ring = await summary.evaluate(node => { const style = getComputedStyle(node); return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2 })
        await keys.surface.keyboard.press('Enter')
        await keys.surface.waitForTimeout(500)
        const opened = await first(keys.surface).evaluate(node => node.open)
        seen['keyboard: focus ring, opened by Enter'] = [ring, opened]
        if (!ring) findings.push('the question has no visible focus ring')
        if (!opened) findings.push('Enter does not open the answer')
      } finally { await close(keys) }
    },
  }
  check(phases[phase], `unknown phase ${phase}`)
  try { await phases[phase]() } catch (error) {
    throw new Error(`${error.message.split('\n')[0]} at ${stopped}`)
  }
  // The old build is being described, not accepted: what is wrong with it is part of the record.
  if (before) { if (findings.length) seen['findings on the old build'] = findings.slice(0, 80) }
  else check(!findings.length, `findings (${findings.length}): ${findings.slice(0, 40).join(' | ')}`)
  return { phase, seen }
}
