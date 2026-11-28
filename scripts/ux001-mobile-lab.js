async page => {
  const browser = page.context().browser()
  const results = []
  for (const route of ['/', '/store', '/store/desk-tray']) {
    for (let sample = 1; sample <= 3; sample++) {
      const context = await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true})
      try {
        const p = await context.newPage()
        const cdp = await context.newCDPSession(p)
        await cdp.send('Network.enable')
        await cdp.send('Network.setCacheDisabled',{cacheDisabled:true})
        await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:150,downloadThroughput:200000,uploadThroughput:93750})
        await cdp.send('Emulation.setCPUThrottlingRate',{rate:4})
        await p.addInitScript(() => {
          window.uxLab = {lcp:0,element:'',cls:0}
          new PerformanceObserver(list => {
            for (const entry of list.getEntries()) {
              window.uxLab.lcp = entry.startTime
              window.uxLab.element = entry.element?.tagName?.toLowerCase() ?? ''
            }
          }).observe({type:'largest-contentful-paint',buffered:true})
          new PerformanceObserver(list => {
            for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.uxLab.cls += entry.value
          }).observe({type:'layout-shift',buffered:true})
        })
        const response = await p.goto('http://127.0.0.1:18000' + route, {waitUntil:'load'})
        await p.waitForTimeout(3000)
        const metrics = await p.evaluate(() => ({...window.uxLab,bytes:performance.getEntriesByType('navigation')[0].transferSize +
          performance.getEntriesByType('resource').reduce((sum,entry) => sum + entry.transferSize,0)}))
        results.push({route,sample,status:response.status(),...metrics})
      } finally { await context.close() }
    }
  }
  return results
}
