async page => {
  const entry = new URL(page.url())
  const phase = entry.searchParams.get('phase')
  const screens = 'docs/verification/screens/ux002-browse'
  const observations = []
  const failures = []
  const measure = async (control, name, state, placeholder = false) => {
    const result = await control.evaluate((el, placeholder) => {
      const rgba = value => {
        const parts = value.match(/[\d.]+/g)?.map(Number)
        if (!parts || parts.length < 3) throw new Error('Unsupported computed color: ' + value)
        return [parts[0], parts[1], parts[2], parts[3] ?? 1]
      }
      const over = (foreground, background) => foreground.slice(0, 3).map((value, i) =>
        value * foreground[3] + background[i] * (1 - foreground[3]))
      const background = element => {
        const layers = []
        for (let node = element; node; node = node.parentElement) layers.push(rgba(getComputedStyle(node).backgroundColor))
        return layers.reverse().reduce((base, layer) => over(layer, base), [255, 255, 255])
      }
      const luminance = color => color.map(value => {
        const channel = value / 255
        return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4
      }).reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i], 0)
      const contrast = (a, b) => {
        const light = [luminance(a), luminance(b)].sort((x, y) => y - x)
        return (light[0] + .05) / (light[1] + .05)
      }
      const style = getComputedStyle(el)
      const inside = background(el)
      const outside = background(el.parentElement)
      const border = rgba(style.borderTopColor)
      const result = {border: style.borderTopColor, inside: style.backgroundColor,
        width: parseFloat(style.borderTopWidth), insideRatio: contrast(over(border, inside), inside),
        outsideRatio: contrast(over(border, outside), outside)}
      if (placeholder) {
        const hint = getComputedStyle(el, '::placeholder')
        const color = rgba(hint.color)
        color[3] *= Number(hint.opacity)
        result.placeholder = hint.color
        result.placeholderOpacity = Number(hint.opacity)
        result.placeholderRatio = contrast(over(color, inside), inside)
      }
      return result
    }, placeholder)
    observations.push({name, state, ...result})
    if (result.width <= 0 || result.insideRatio < 3 || result.outsideRatio < 3) failures.push(`${name} ${state} boundary`)
    if (placeholder && result.placeholderRatio < 4.5) failures.push(`${name} ${state} placeholder`)
  }
  const check = async (control, name, placeholder = false) => {
    await page.mouse.move(0, 0)
    await control.evaluate(el => el.blur())
    const before = await control.boundingBox()
    await measure(control, name, 'default', placeholder)
    await control.hover()
    await measure(control, name, 'hover', placeholder)
    const after = await control.boundingBox()
    if (before.width !== after.width || before.height !== after.height) failures.push(`${name} hover geometry`)
  }
  await page.setViewportSize({width:390, height:844})
  await page.goto(entry.origin + '/store')
  await page.getByRole('heading', {name:'Desk accessories'}).waitFor()
  const search = page.getByRole('searchbox', {name:'Search products'})
  if (['before', 'after'].includes(phase)) await page.screenshot({path:`${screens}/contrast-${phase}-catalog-390.jpg`,type:'jpeg',quality:80,fullPage:true})
  await check(search, 'search', true)
  await check(page.getByLabel('Collection'), 'collection')
  await page.goto(entry.origin + '/store/desk-tray')
  await page.getByRole('heading', {name:'Desk tray'}).waitFor()
  if (['before', 'after'].includes(phase)) await page.screenshot({path:`${screens}/contrast-${phase}-tray-390.jpg`,type:'jpeg',quality:80,fullPage:true})
  await check(page.getByRole('spinbutton', {name:'Quantity'}), 'quantity')
  const finish = page.getByRole('link', {name:'Walnut', exact:true})
  if (await finish.getAttribute('aria-current')) throw new Error('Expected Walnut to be unselected')
  await check(finish, 'unselected finish')
  if (failures.length) throw new Error(JSON.stringify({failures, observations}))
  return observations
}
