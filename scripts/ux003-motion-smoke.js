async page => {
  const base = new URL(page.url()).origin
  const check = (value, message) => { if (!value) throw new Error(message) }
  await page.emulateMedia({reducedMotion:'no-preference'})
  for (const width of [320,390,768,1440]) {
    await page.setViewportSize({width,height:width < 500 ? 844 : 900})
    await page.goto(base)
    const hero = page.locator('main section').first()
    const media = hero.locator('figure').first().locator('..').locator('..')
    const decoration = await media.evaluate(el => ['::before','::after'].map(pseudo => {
      const style = getComputedStyle(el,pseudo)
      return {content:style.content, pointer:style.pointerEvents}
    }))
    check(decoration.every(item => item.content !== 'none' && item.pointer === 'none'), 'Studio proof needs two inert framing arcs')
    check(await media.evaluate(el => {
      const caption = el.querySelector('p').getBoundingClientRect()
      const box = el.getBoundingClientRect()
      return ['::before','::after'].every(pseudo => {
        const style = getComputedStyle(el,pseudo)
        return box.top + parseFloat(style.top) + parseFloat(style.height) + 2 * parseFloat(style.borderTopWidth) <= caption.top
      })
    }), 'Proof decoration overlaps its caption at ' + width)
    check(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth), 'Studio overflow at ' + width)
    const duration = await hero.locator('figure').first().locator('..').evaluate(el => parseFloat(getComputedStyle(el).animationDuration))
    check(duration >= .22 && duration <= .28, 'Proof entrance is outside the requested duration')
  }
  await page.setViewportSize({width:390,height:844})
  await page.goto(base + '/store')
  const intro = page.getByRole('heading',{name:'Desk accessories'}).locator('..')
  check(await intro.evaluate(el => getComputedStyle(el,'::after').content !== 'none'), 'Catalog opening motif missing')
  const card = page.getByRole('link',{name:'Desk tray',exact:true})
  const image = card.locator('img')
  await card.hover()
  await page.waitForTimeout(300)
  check(await image.evaluate(el => getComputedStyle(el).transform !== 'none'), 'Fine-pointer card response missing')
  await card.focus()
  check(await image.evaluate(el => getComputedStyle(el).transitionDuration === '0s'), 'Keyboard focus should not animate the card')
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.reload()
  await card.hover()
  check(await image.evaluate(el => getComputedStyle(el).transform === 'none' && getComputedStyle(el).transitionDuration === '0s'), 'Reduced-motion card response should be immediate')
  await page.goto(base)
  check(await page.locator('main section').first().locator('figure').first().locator('..').evaluate(el => getComputedStyle(el).animationName === 'none'), 'Proof entrance ignores reduced motion')
  const touch = await page.context().browser().newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
  try {
    const p = await touch.newPage()
    await p.goto(base + '/store')
    const tray = p.getByRole('link',{name:'Desk tray',exact:true})
    check(await tray.locator('img').evaluate(el => !matchMedia('(hover:hover) and (pointer:fine)').matches && getComputedStyle(el).transform === 'none'), 'Touch card should not hover')
    await tray.tap()
    await p.getByRole('heading',{name:'Desk tray'}).waitFor()
  } finally { await touch.close() }
  return 'Inert framing, 230ms proof entrance, fine-pointer feedback, keyboard, touch and reduced motion passed'
}
