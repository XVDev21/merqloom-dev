// DX-LIGHT lane S: lighting and elevation, read from the stylesheets themselves. These checks are static. The rendered states
// (widths, themes, 200% text, forced colours, reduced motion, before/after boxes) are in Q's browser regression and gallery.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

const app = path => new URL('../apps/storefront/src/app/' + path, import.meta.url)
const css = path => readFileSync(app(path), 'utf8')
const strip = text => text.replace(/\/\*[\s\S]*?\*\//g, '')
// The top-level blocks of a stylesheet, with the at-rule (if any) that encloses each one.
function blocks(text) {
  const out = []
  let depth = 0, start = 0, at = [], selector = ''
  const source = strip(text)
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    if (c === '{') {
      const head = source.slice(start, i).trim()
      if (head.startsWith('@')) at.push(head)
      else selector = head
      depth++
      start = i + 1
    } else if (c === '}') {
      const body = source.slice(start, i).trim()
      if (selector) out.push({ selector, body, at: [...at] })
      if (!selector && at.length) at.pop()
      selector = ''
      depth--
      start = i + 1
    } else if (c === ';' && !selector && depth === 0) start = i + 1
  }
  return out
}
const rules = path => blocks(css(path))
// A selector list split at its own commas, not at the commas inside :is() or :has().
const parts = selector => { const out = []; let depth = 0, from = 0
  for (let i = 0; i < selector.length; i++) {
    if (selector[i] === '(') depth++
    else if (selector[i] === ')') depth--
    else if (selector[i] === ',' && !depth) { out.push(selector.slice(from, i).trim()); from = i + 1 }
  }
  return [...out, selector.slice(from).trim()] }
const declared = (body, property) => [...body.matchAll(new RegExp(`(?:^|[;{\\s])${property}\\s*:\\s*([^;]+)`, 'g'))].map(match => match[1].trim())

const tokens = ['--shade-edge', '--shade-contact', '--shade-diffuse', '--elevation-flat', '--elevation-1', '--elevation-2', '--elevation-pressed',
  '--elevation-section']
const lit = ['globals.css', 'components/palette.module.css', 'components/site.module.css', 'components/account-menu.module.css',
  'components/appearance.module.css', 'store/store.module.css', 'store/transaction.module.css', 'store/account/account.module.css',
  'store/account/cart-edit-panel.module.css', 'store/catalog-actions.module.css']
// The merchant console keeps its own contract (scripts/dx-3b-merchant, merchant-google-panel and merchant-quote-panel tests): no shadow,
// gradient or colour of its own. DX-LIGHT leaves those sheets exactly as they are.
const merchant = ['(merchant)/merchant.module.css', '(merchant)/entry.module.css', '(merchant)/onboarding/quote/quote.module.css']

test('one overhead light: the elevation tokens are defined at the root and again in palette B, from light-dark() shade colours', () => {
  for (const [file, scope] of [['globals.css', ':root'], ['components/palette.module.css', '.site']]) {
    const body = rules(file).filter(rule => rule.selector === scope && !rule.at.length).map(rule => rule.body).join(';')
    for (const token of tokens) assert.ok(declared(body, token).length, `${token} in ${file} ${scope}`)
    for (const shade of ['--shade-edge', '--shade-contact', '--shade-diffuse']) {
      assert.match(declared(body, shade)[0], /^light-dark\(/, `${shade} follows the Light, Dark and System switch in ${file}`)
    }
    // Each raised level: a fine bright top edge, a short contact shadow, a soft diffuse depth.
    for (const level of ['--elevation-1', '--elevation-2']) {
      const value = declared(body, level)[0]
      assert.match(value, /^inset 0 1px 0 var\(--shade-edge\)/, `${level}: the top edge first`)
      assert.match(value, /var\(--shade-contact\)/)
      assert.match(value, /var\(--shade-diffuse\)/)
    }
    assert.equal(declared(body, '--elevation-flat')[0], 'none')
  }
})

test('dark themes use tonal separation and a fine edge, never a white glow', () => {
  for (const file of ['globals.css', 'components/palette.module.css']) {
    const body = strip(css(file))
    for (const shade of ['--shade-edge', '--shade-contact', '--shade-diffuse']) {
      const value = new RegExp(`${shade}\\s*:\\s*light-dark\\(([^;]+)\\);`).exec(body)?.[1]
      assert.ok(value, shade)
      const dark = value.slice(value.indexOf('),') + 2).trim()
      const [r, g, b, a] = /rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)/.exec(dark).slice(1).map(Number)
      if (r + g + b > 600) assert.ok(a <= .08, `${file} ${shade}: a light dark-theme shade stays a fine edge (${dark})`)
    }
    assert.match(body, /--shade-diffuse\s*:\s*light-dark\([^;]+,\s*rgb\(0 0 0 \/ 0\)\)/, `${file}: no diffuse glow in dark`)
  }
})

test('every shadow uses the shared light; no text shadows; forced colours drop them', () => {
  const allowed = [/^var\(--elevation-(flat|1|2|pressed|section)\)$/, /^none$/,
    // Rings that are not lighting: the finish being loaded, and the spinner's halo on the product image.
    /^inset 0 0 0 2px var\(--accent\)$/, /^0 0 0 \.375rem var\(--surface\)$/]
  for (const file of lit.filter(file => existsSync(app(file)))) {
    for (const rule of rules(file)) {
      for (const value of declared(rule.body, 'box-shadow')) {
        if (rule.selector.includes(':root') || rule.selector === '.site') continue
        assert.ok(allowed.some(pattern => pattern.test(value)), `${file} ${rule.selector}: box-shadow ${value}`)
      }
      assert.equal(declared(rule.body, 'text-shadow').length, 0, `${file} ${rule.selector}: no text shadow`)
    }
  }
  const forced = rules('globals.css').filter(rule => rule.at.some(at => /forced-colors:\s*active/.test(at)))
  assert.ok(forced.some(rule => tokens.slice(3).every(token => declared(rule.body, token)[0] === 'none')), 'forced colours: every level is none')
})

test('raised and pressed states: controls, cards and menus take the levels; hover and press change only light, never layout', () => {
  const uses = (file, selector, level) => assert.ok(rules(file).some(rule => parts(rule.selector).includes(selector) &&
    declared(rule.body, 'box-shadow').includes(`var(--elevation-${level})`)), `${file} ${selector} → ${level}`)
  uses('store/store.module.css', '.productCard', 1)
  uses('store/store.module.css', '.productCard:has(.productLink:hover)', 2)
  uses('store/store.module.css', '.filters button', 1)
  uses('store/store.module.css', '.filters button:active', 'pressed')
  uses('store/store.module.css', '.addToCart :is(button, .supplierSignIn)', 1)
  uses('store/store.module.css', '.store .variants a[aria-current]', 1)
  uses('store/store.module.css', '.store .header', 'section')
  uses('store/transaction.module.css', '.journey .action', 1)
  uses('store/transaction.module.css', '.paper', 1)
  uses('store/account/account.module.css', '.body', 1)
  uses('components/site.module.css', '.button', 1)
  uses('components/site.module.css', '.button:hover', 2)
  uses('components/site.module.css', '.outline', 'flat')
  uses('components/account-menu.module.css', '.panel', 2)
  uses('components/appearance.module.css', '.options', 2)
  // Disabled controls lie flat.
  uses('store/store.module.css', '.addToCart button:disabled', 'flat')
  uses('store/transaction.module.css', '.journey button:disabled', 'flat')
  // A state that changes the light never moves anything.
  for (const file of lit.filter(file => existsSync(app(file)))) {
    for (const rule of rules(file).filter(rule => /:(hover|active)\b/.test(rule.selector) && /--elevation|box-shadow/.test(rule.body))) {
      for (const property of ['padding', 'margin', 'border-width', 'width', 'height', 'top', 'inset']) {
        assert.equal(declared(rule.body, property).length, 0, `${file} ${rule.selector}: ${property} changes with the light`)
      }
    }
  }
})

test('light changes animate only for people who allow motion', () => {
  for (const file of lit.filter(file => existsSync(app(file)))) {
    for (const rule of rules(file)) {
      for (const value of declared(rule.body, 'transition')) {
        if (!/box-shadow/.test(value)) continue
        assert.ok(rule.at.some(at => /prefers-reduced-motion:\s*no-preference/.test(at)), `${file} ${rule.selector}: ${value}`)
      }
    }
  }
})

test('select controls: a drawn arrow 12–16px from the right edge, text kept clear of it, the native arrow under forced colours', () => {
  for (const [file, selector] of [['store/store.module.css', '.filters select']]) {
    const rule = rules(file).find(rule => rule.selector === selector && !rule.at.length && declared(rule.body, 'appearance').length)
    assert.ok(rule, `${file} ${selector}: its own arrow`)
    assert.equal(declared(rule.body, 'appearance')[0], 'none')
    const end = declared(rule.body, 'padding-inline-end')[0]
    assert.ok(end && parseFloat(end) >= 2.5 && end.endsWith('rem'), `${selector}: text stops before the arrow (${end})`)
    // Two gradient strokes in the text colour; their positions put the arrow's centre between 12 and 16px from the edge.
    assert.match(declared(rule.body, 'background-image')[0], /linear-gradient\(45deg, transparent 50%, currentColor 50%\), linear-gradient\(135deg, currentColor 50%, transparent 50%\)/)
    const [first, second] = declared(rule.body, 'background-position')[0].split(',').map(part => Number(/100% - (\d+)px/.exec(part)[1]))
    const size = Number(/^(\d+)px/.exec(declared(rule.body, 'background-size')[0])[1])
    // Each tile's right edge sits `n`px from the box's right edge, so the arrow spans from the nearer tile's edge to the farther tile's far side.
    const centre = (Math.min(first, second) + Math.max(first, second) + size) / 2
    assert.ok(centre >= 12 && centre <= 16, `${selector}: arrow centre ${centre}px from the edge`)
    const forced = rules(file).find(rule => rule.selector === selector && rule.at.some(at => /forced-colors:\s*active/.test(at)))
    assert.ok(forced && declared(forced.body, 'appearance')[0] === 'auto' && declared(forced.body, 'background-image')[0] === 'none',
      `${selector}: the native arrow returns under forced colours`)
  }
})

test('menus: the dropdown indicator is spaced from the words and turns only with motion allowed; labels line up with their icons', () => {
  for (const file of ['components/account-menu.module.css', 'components/appearance.module.css']) {
    const all = rules(file)
    const chevron = all.find(rule => /summary > \[data-action-icon="chevron"\]$/.test(rule.selector) && !rule.at.length)
    assert.ok(chevron && declared(chevron.body, 'margin-inline').length, `${file}: the chevron sets its own space`)
    // Words to chevron: 8px in both menus, by the chevron's margin or the summary's gap, never both.
    const [start] = declared(chevron.body, 'margin-inline')[0].split(' ')
    const summaryGap = all.filter(rule => /summary$/.test(parts(rule.selector).find(part => /summary$/.test(part)) ?? '') && !rule.at.length)
      .flatMap(rule => declared(rule.body, 'gap'))[0]
    const space = (start === '0' ? 0 : parseFloat(start) * 16) + (summaryGap ? parseFloat(summaryGap) * 16 : 0)
    assert.equal(space, 8, `${file}: words to chevron ${space}px`)
    // After the chevron, 12–16px before the control's edge.
    const end = all.find(rule => rule.selector.includes(':has(> [data-action-icon="chevron"])') && declared(rule.body, 'padding-inline-end').length)
    const inset = end && parseFloat(declared(end.body, 'padding-inline-end')[0]) * 16
    assert.ok(inset >= 12 && inset <= 16, `${file}: chevron to edge ${inset}px`)
    // Open or closed is state, so the chevron always shows it; only the turning is motion.
    const turn = all.find(rule => /\[open\] summary > \[data-action-icon="chevron"\]/.test(rule.selector) && declared(rule.body, 'transform').length)
    assert.ok(turn, `${file}: the chevron shows the menu is open`)
    for (const rule of all.filter(rule => rule.selector.includes('[data-action-icon="chevron"]') && declared(rule.body, 'transition').length)) {
      assert.ok(rule.at.some(at => /prefers-reduced-motion:\s*no-preference/.test(at)), `${file}: turning is motion`)
    }
  }
  const panel = rules('components/account-menu.module.css').find(rule => rule.selector === '.panel a' && declared(rule.body, 'gap').length)
  assert.ok(panel, 'menu entries space icon and words with a gap')
  const narrow = rules('components/appearance.module.css').find(rule => rule.at.some(at => /max-width:\s*850px/.test(at)) &&
    rule.selector.includes('[data-action-icon="chevron"]'))
  assert.equal(declared(narrow?.body ?? '', 'display')[0], 'none', 'the 44px Appearance button has no room for the chevron')
})

test('icon alignment: buttons that hold an icon keep it beside the words', () => {
  const site = rules('components/site.module.css')
  const holder = site.find(rule => rule.selector === '.button:has(> [data-action-icon])')
  assert.ok(holder && declared(holder.body, 'justify-content')[0] === 'flex-start' && declared(holder.body, 'column-gap').length,
    '.button with an icon: start-aligned, the gap spaces icon and words')
  assert.equal(declared(holder.body, 'flex-wrap')[0], 'nowrap', 'a long label wraps beside its icon, never under it')
  assert.ok(site.some(rule => rule.selector.includes('.button > [data-action-icon]') && declared(rule.body, 'margin-inline-end')[0] === '0'))
})

test('catalog actions: the contract classes exist with 44px targets and state from ARIA only', () => {
  const file = 'store/catalog-actions.module.css'
  assert.ok(existsSync(app(file)), file)
  const all = rules(file)
  for (const name of ['.actions', '.quickAdd', '.choose', '.favorite', '.savedFilter', '.savedEmpty', '.savedCount']) {
    assert.ok(all.some(rule => rule.selector.split(/[\s,:>]/).includes(name)), name)
  }
  for (const name of ['.quickAdd', '.choose', '.favorite', '.savedFilter']) {
    const rule = all.find(rule => parts(rule.selector).includes(name) && declared(rule.body, 'min-height').length)
    assert.ok(rule && /^(44px|2\.75rem)$/.test(declared(rule.body, 'min-height')[0]), `${name}: 44px`)
  }
  // The count's live region is always mounted; while empty it takes no space, so turning the filter on moves nothing above the grid.
  assert.ok(all.some(rule => rule.selector === '.savedCount:empty' && declared(rule.body, 'margin')[0] === '0'), '.savedCount:empty takes no space')
  assert.ok(all.some(rule => rule.selector.includes('.favorite[aria-pressed="true"]')))
  assert.ok(all.some(rule => rule.selector.includes('.savedFilter[aria-pressed="true"]') || rule.selector.includes('.savedFilter[aria-current')))
  assert.ok(all.some(rule => /\.quickAdd:(disabled|is\(:disabled)/.test(rule.selector) || rule.selector.includes('.quickAdd[aria-disabled="true"]')))
  assert.equal(all.filter(rule => /\.(is|has)[A-Z]|--(on|active|selected)\b/.test(rule.selector)).length, 0, 'no state classes')
  // The saved controls work only with script: without it they are not shown at all, rather than shown dead.
  const noScript = all.find(rule => rule.at.some(at => /scripting:\s*none/.test(at)) && parts(rule.selector).includes('.favorite') &&
    parts(rule.selector).includes('.savedFilter'))
  assert.equal(declared(noScript?.body ?? '', 'display')[0], 'none', 'no dead favourite controls without script')
})

test('merchant console sheets: no shadow, gradient or colour of their own, as their existing contract requires', () => {
  for (const file of merchant) assert.doesNotMatch(readFileSync(app(file), 'utf8'), /#[0-9a-f]{3,8}\b|light-dark\(|rgba?\(|hsla?\(|gradient|box-shadow/i, file)
})

test('catalog actions: the quick-add form is the flex item, so Add to cart is as wide as Choose finish', () => {
  const all = rules('store/catalog-actions.module.css')
  const form = all.find(rule => rule.selector === '.actions > form' && !rule.at.length)
  assert.ok(form && declared(form.body, 'flex')[0] === '1 1 9rem' && declared(form.body, 'display')[0] === 'flex' &&
    declared(form.body, 'min-width')[0] === '0', '.actions > form grows like .choose')
  const button = all.find(rule => rule.selector === '.actions > form > .quickAdd' && !rule.at.length)
  assert.ok(button && declared(button.body, 'flex')[0] === '1 1 auto', 'the button fills its form')
})

test('Saved on this page keeps clear of the filter fields above it (gallery 768px: it touched the search field)', () => {
  const rule = rules('store/catalog-actions.module.css').find(rule => rule.selector === '.savedFilter' && !rule.at.length &&
    declared(rule.body, 'margin-block-start').length)
  assert.ok(rule, '.savedFilter sets its own space above')
  assert.equal(declared(rule.body, 'margin-block-start')[0], '1rem', 'the same 1rem the applied-filters line uses')
  // Never pushed sideways or into the form's row.
  assert.equal(declared(rule.body, 'margin-inline').length + declared(rule.body, 'margin-left').length, 0)
})

test('cart summary classes for U: the count line, and the issue line whose link is a 44px target', () => {
  const all = rules('store/transaction.module.css')
  assert.ok(all.some(rule => rule.selector === '.summaryCount'))
  assert.ok(all.some(rule => rule.selector === '.summaryIssue'))
  const link = all.find(rule => rule.selector === '.summaryIssue a')
  assert.ok(link && declared(link.body, 'min-height')[0] === '44px' && /inline-flex/.test(declared(link.body, 'display')[0]), 'issue link: 44px')
})
