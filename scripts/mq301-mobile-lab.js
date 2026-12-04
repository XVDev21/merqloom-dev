;async (page) => {
  const origin = 'http://127.0.0.1:18000'
  const browser = page.context().browser()
  const routes = ['/', '/store', '/store/desk-tray']
  const viewport = { width: 390, height: 844 }
  const network = {
    offline: false,
    latency: 150,
    downloadThroughput: 200000,
    uploadThroughput: 93750,
  }
  const samples = []
  const warm = await browser.newContext({
    viewport,
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 1,
  })
  try {
    const tab = await warm.newPage()
    for (const route of routes)
      await tab.goto(origin + route, { waitUntil: 'load' })
  } finally {
    await warm.close()
  }

  for (const route of routes)
    for (let sample = 1; sample <= 3; sample++) {
      const context = await browser.newContext({
        viewport,
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 1,
      })
      try {
        const tab = await context.newPage()
        const cdp = await context.newCDPSession(tab)
        await cdp.send('Network.enable')
        await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
        await cdp.send('Network.emulateNetworkConditions', network)
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
        await tab.addInitScript(() => {
          window.mq301Lab = { lcp: 0, element: '', asset: null, cls: 0 }
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              const element = entry.element
              window.mq301Lab.lcp = entry.startTime
              window.mq301Lab.element = element?.tagName.toLowerCase() ?? ''
              if (entry.url) {
                const url = new URL(entry.url, location.origin)
                window.mq301Lab.asset =
                  url.searchParams.get('url') ?? url.pathname
              } else
                window.mq301Lab.asset =
                  element?.textContent.trim().slice(0, 100) ?? null
            }
          }).observe({ type: 'largest-contentful-paint', buffered: true })
          let start = 0,
            end = 0,
            windowValue = 0
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              if (entry.hadRecentInput) continue
              if (
                end &&
                entry.startTime - end < 1000 &&
                entry.startTime - start < 5000
              )
                windowValue += entry.value
              else {
                start = entry.startTime
                windowValue = entry.value
              }
              end = entry.startTime
              window.mq301Lab.cls = Math.max(window.mq301Lab.cls, windowValue)
            }
          }).observe({ type: 'layout-shift', buffered: true })
        })
        const response = await tab.goto(origin + route, { waitUntil: 'load' })
        await tab.waitForTimeout(3000)
        const result = await tab.evaluate(() => ({
          ...window.mq301Lab,
          bytes:
            performance.getEntriesByType('navigation')[0].transferSize +
            performance
              .getEntriesByType('resource')
              .filter((entry) => new URL(entry.name).origin === location.origin)
              .reduce((sum, entry) => sum + entry.transferSize, 0),
        }))
        if (response.status() !== 200 || !result.lcp)
          throw new Error('A mobile sample did not produce a successful LCP')
        samples.push({ route, sample, status: response.status(), ...result })
      } finally {
        await context.close()
      }
    }
  return { viewport, network, cpu: 4, settleMs: 3000, samples }
}
