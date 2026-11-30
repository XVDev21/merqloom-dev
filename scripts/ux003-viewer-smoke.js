async page => {
  const base = new URL('/review/desk-tray-3d/index.html', page.url()).href
  const check = (value, message) => { if (!value) throw new Error(message) }
  const requests = []
  page.on('request', request => { if (/entry\.js|viewer\.bundle\.js|desk-tray\.glb/.test(request.url())) requests.push(request.url()) })
  await page.setViewportSize({width:390,height:844})
  await page.goto(base)
  await page.getByRole('heading',{name:'Desk tray',exact:true}).waitFor()
  await page.getByText('240 × 160 × 25 mm',{exact:true}).waitFor()
  check(requests.length === 0, 'Viewer code or model loaded before activation')
  await page.screenshot({path:'docs/verification/screens/ux003/viewer-poster-390.jpg',type:'jpeg',quality:80,fullPage:true})
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/desk-tray.glb', async route => { await held; await route.continue() })
  const activate = page.getByRole('button',{name:'View in 3D'})
  await activate.focus()
  await page.keyboard.press('Enter')
  await page.getByRole('status').getByText('Loading 3D view…').waitFor()
  check(await activate.evaluate(el=>document.activeElement === el && el.getAttribute('aria-disabled') === 'true'), 'Loading lost focus or allowed repeat activation')
  release()
  await page.unrouteAll({behavior:'wait'})
  await page.getByRole('status').getByText('3D view ready.').waitFor({timeout:20000})
  const canvas = page.locator('canvas')
  await canvas.waitFor()
  check(requests.some(url=>url.includes('viewer.bundle.js')) && requests.some(url=>url.includes('desk-tray.glb')), 'Activated viewer did not request its resources')
  const initial = await canvas.screenshot()
  await page.getByRole('button',{name:'Rotate right'}).click()
  const rotated = await canvas.screenshot()
  check(!initial.equals(rotated), 'Rotate did not change the model view')
  await page.locator('label[for=finish-walnut]').click()
  const walnut = await canvas.screenshot()
  check(!rotated.equals(walnut), 'Selected finish did not change the model material')
  await page.screenshot({path:'docs/verification/screens/ux003/viewer-walnut-390.jpg',type:'jpeg',quality:80,fullPage:true})
  await page.setViewportSize({width:1440,height:900})
  await page.screenshot({path:'docs/verification/screens/ux003/viewer-walnut-1440.jpg',type:'jpeg',quality:80,fullPage:true})
  await canvas.focus()
  await page.keyboard.press('ArrowLeft')
  check(!walnut.equals(await canvas.screenshot()), 'Keyboard did not change the view')
  await page.getByRole('button',{name:'Reset view'}).click()
  await page.getByRole('button',{name:'Close 3D'}).click()
  check(await canvas.count() === 0, 'Closing left the WebGL canvas behind')
  check(await page.getByRole('button',{name:'View in 3D'}).evaluate(el=>document.activeElement===el), 'Close lost focus')

  const failure = await page.context().browser().newContext({viewport:{width:390,height:844}})
  try {
    const p = await failure.newPage()
    await p.route('**/desk-tray.glb', route=>route.abort('failed'))
    await p.goto(base)
    await p.getByRole('button',{name:'View in 3D'}).click()
    await p.getByRole('status').getByText('3D view unavailable. Use the static angles below.').waitFor({timeout:20000})
    check(await p.locator('#poster-natural').isVisible() && await p.locator('canvas').count() === 0, 'Failure lost poster or leaked canvas')
    await p.screenshot({path:'docs/verification/screens/ux003/viewer-failure-390.jpg',type:'jpeg',quality:80,fullPage:true})
    await p.unroute('**/desk-tray.glb')
    await p.getByRole('button',{name:'View in 3D'}).click()
    await p.getByRole('status').getByText('3D view ready.').waitFor({timeout:20000})
  } finally { await failure.close() }
  const noGpu = await page.context().browser().newContext({viewport:{width:390,height:844}})
  try {
    const p = await noGpu.newPage()
    await p.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function(type, ...args) {
        return type.startsWith('webgl') || type === 'experimental-webgl' ? null : original.call(this,type,...args)
      }
    })
    await p.goto(base)
    await p.getByRole('button',{name:'View in 3D'}).click()
    await p.getByRole('status').getByText('3D view unavailable. Use the static angles below.').waitFor({timeout:20000})
    check(await p.locator('#poster-natural').isVisible() && await p.locator('canvas').count() === 0, 'WebGL failure lost the poster')
  } finally { await noGpu.close() }
  for (const target of ['canvas', 'camera control', 'finish control', 'outside viewer']) {
    const loss = await page.context().browser().newContext({viewport:{width:390,height:844}})
    try {
      const p = await loss.newPage()
      await p.goto(base)
      const retry = p.getByRole('button',{name:'View in 3D'})
      await retry.focus()
      await p.keyboard.press('Enter')
      await p.getByRole('status').getByText('3D view ready.').waitFor({timeout:20000})
      const canvas = p.locator('canvas')
      const targets = {
        canvas,
        'camera control':p.getByRole('button',{name:'Rotate right'}),
        'finish control':p.locator('#finish-natural'),
        'outside viewer':p.locator('summary'),
      }
      const focused = targets[target]
      await focused.focus()
      check(await focused.evaluate(el=>document.activeElement===el), `Could not focus ${target}`)
      const triggered = await canvas.evaluate(el => {
        const extension = el.getContext('webgl2')?.getExtension('WEBGL_lose_context')
        if (!extension) return false
        extension.loseContext()
        return true
      })
      check(triggered, 'WebGL context-loss extension unavailable')
      await p.getByRole('status').getByText('3D view unavailable. Use the static angles below.').waitFor({timeout:20000})
      check(await p.locator('#poster-natural').isVisible() && await canvas.count() === 0, 'Context loss did not restore the poster')
      const expected = target === 'canvas' || target === 'camera control' ? retry : focused
      check(await expected.evaluate(el=>document.activeElement===el), `Context loss lost focus from ${target}`)
      if (target === 'canvas') {
        check(await retry.evaluate(el=>el.matches(':focus-visible')), 'Context-loss retry has no visible keyboard focus')
        await p.screenshot({path:'docs/verification/screens/ux003/viewer-context-loss-390.jpg',type:'jpeg',quality:80,fullPage:true})
      }
      await retry.press('Enter')
      await p.getByRole('status').getByText('3D view ready.').waitFor({timeout:20000})
    } finally { await loss.close() }
  }
  const touch = await page.context().browser().newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'})
  try {
    const p = await touch.newPage()
    await p.goto(base)
    await p.getByRole('button',{name:'View in 3D'}).tap()
    await p.getByRole('status').getByText('3D view ready.').waitFor({timeout:20000})
    const canvas = p.locator('canvas')
    const still = await canvas.screenshot()
    await p.waitForTimeout(350)
    check(still.equals(await canvas.screenshot()), 'Viewer moved without input')
    await p.getByRole('button',{name:'Rotate right'}).tap()
    check(!still.equals(await canvas.screenshot()), 'Touch control did not rotate the view')
    await p.getByRole('button',{name:'Close 3D'}).tap()
    check(await canvas.count() === 0, 'Touch close left the WebGL canvas behind')
  } finally { await touch.close() }
  const noJs = await page.context().browser().newContext({javaScriptEnabled:false,viewport:{width:390,height:844}})
  try {
    const p = await noJs.newPage()
    await p.goto(base)
    await p.getByText('240 × 160 × 25 mm',{exact:true}).waitFor()
    await p.getByText('PHP 450',{exact:true}).waitFor()
    await p.getByText('PHP 520',{exact:true}).waitFor()
    await p.locator('label[for=finish-walnut]').click()
    check(await p.locator('#poster-walnut').isVisible(), 'No-JavaScript finish did not change the poster')
    await p.getByText('Compare static angles',{exact:true}).click()
    await p.getByRole('img',{name:'Side view of the Natural birch tray'}).waitFor()
  } finally { await noJs.close() }
  return {result:'Lazy 3D, controls, context-loss focus and retry, cleanup, failure and no-JS fallback passed',requests}
}
