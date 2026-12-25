// MQ-401-0 W4 mobile lab for playwright-cli, the MQ-301 method (scripts/mq301-mobile-lab.js) on more routes.
// The runner sets globalThis.MQ401 = { routes:[{name, path, prepare}], buyer } and calls this function.
// One warm visit, then three cold samples: 390x844, 4x CPU, 150 ms latency, 200 kB/s down, 93.75 kB/s up, load + 3 s.
async page => {
  const origin = 'http://127.0.0.1:8000'
  const browser = page.context().browser()
  const viewport = { width:390, height:844 }
  const mobile = { viewport, isMobile:true, hasTouch:true, deviceScaleFactor:1 }
  const network = { offline:false, latency:150, downloadThroughput:200000, uploadThroughput:93750 }
  const routes = []
  for (const route of MQ401.routes) {
    // The cart needs a line and the order page a signed-in buyer; both live in cookies carried into each sample.
    const warm = await browser.newContext(mobile)
    let storageState
    try {
      const tab = await warm.newPage()
      if (route.prepare === 'cart') {
        await tab.goto(origin + '/store/desk-tray', { waitUntil:'load' })
        await tab.getByRole('button', { name:/^add .*to cart$/i }).click()
        await tab.waitForURL(url => url.pathname === '/store/cart')
      }
      if (route.prepare === 'buyer') {
        await tab.goto(`${origin}/store/account/sign-in?next=${encodeURIComponent(route.path)}`)
        await tab.getByLabel('Email').fill(MQ401.buyer.email)
        await tab.getByLabel('Password').fill(MQ401.buyer.password)
        await tab.locator('main form button').click()
        await tab.waitForURL(url => url.pathname !== '/store/account/sign-in')
      }
      await tab.goto(origin + route.path, { waitUntil:'load' })
      storageState = await warm.storageState()
    } finally { await warm.close() }
    const samples = []
    for (let sample = 0; sample < 3; sample++) {
      const context = await browser.newContext({ ...mobile, storageState })
      try {
        const tab = await context.newPage()
        const cdp = await context.newCDPSession(tab)
        await cdp.send('Network.enable')
        await cdp.send('Network.setCacheDisabled', { cacheDisabled:true })
        await cdp.send('Network.emulateNetworkConditions', network)
        await cdp.send('Emulation.setCPUThrottlingRate', { rate:4 })
        await tab.addInitScript(() => {
          window.lab = { lcp:0, element:'', cls:0 }
          new PerformanceObserver(list => {
            for (const entry of list.getEntries()) { window.lab.lcp = entry.startTime; window.lab.element = entry.element?.tagName.toLowerCase() ?? '' }
          }).observe({ type:'largest-contentful-paint', buffered:true })
          let start = 0, end = 0, value = 0
          new PerformanceObserver(list => {
            for (const entry of list.getEntries()) {
              if (entry.hadRecentInput) continue
              if (end && entry.startTime - end < 1000 && entry.startTime - start < 5000) value += entry.value
              else { start = entry.startTime; value = entry.value }
              end = entry.startTime
              window.lab.cls = Math.max(window.lab.cls, value)
            }
          }).observe({ type:'layout-shift', buffered:true })
        })
        const response = await tab.goto(origin + route.path, { waitUntil:'load' })
        await tab.waitForTimeout(3000)
        const result = await tab.evaluate(() => ({ ...window.lab,
          bytes:performance.getEntriesByType('navigation')[0].transferSize + performance.getEntriesByType('resource')
            .filter(entry => new URL(entry.name).origin === location.origin).reduce((sum, entry) => sum + entry.transferSize, 0) }))
        const landed = new URL(tab.url()).pathname
        if (response.status() !== 200 || !result.lcp || landed !== route.path) throw new Error(`${route.path}: status ${response.status()}, at ${landed}`)
        samples.push(result)
      } finally { await context.close() }
    }
    const median = key => samples.map(item => item[key]).sort((a, b) => a - b)[1]
    const range = key => [Math.min(...samples.map(item => item[key])), Math.max(...samples.map(item => item[key]))]
    routes.push({ route:route.name, lcp_ms:Math.round(median('lcp')), lcp_range_ms:range('lcp').map(Math.round),
      cls:Number(median('cls').toFixed(4)), bytes:median('bytes'), element:samples[1].element })
  }
  return { viewport, cpu:4, network, settle_ms:3000, routes }
}
