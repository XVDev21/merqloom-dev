// DX-LIGHT · decorative icons on the store nav and on action controls. An icon adds no text and no name: it is hidden from
// assistive technology, cannot take focus and draws in the current colour. Compiles the real sources; needs the installed
// storefront dependencies only.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, normalize, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const app = fileURLToPath(new URL('src/app/', storefront))
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
const h = React.createElement
const source = file => readFileSync(join(app, file), 'utf8')

const styleStub = { __esModule:true, default:new Proxy({}, { get:(_, name) => String(name) }) }
function loader(modules = {}) {
  const runtime = { 'react/jsx-runtime':load('react/jsx-runtime'), react:React,
    'next/link':{ __esModule:true, default:({ prefetch:_, ...props }) => h('a', props) } }
  const cache = new Map()
  const compile = file => {
    if (cache.has(file)) return cache.get(file).exports
    const js = ts.transpileModule(source(file),
      { compilerOptions:{ module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true } }).outputText
    const loaded = { exports:{} }
    cache.set(file, loaded)
    new Function('require', 'module', 'exports', js)(id => {
      if (id in modules) return modules[id]
      if (id in runtime) return runtime[id]
      assert.ok(id.startsWith('.'), file + ': unexpected import ' + id)
      if (id.endsWith('.module.css')) return styleStub
      const path = normalize(join(dirname(file), id))
      const resolved = ['.ts', '.tsx'].map(end => path + end).find(candidate => existsSync(join(app, candidate)))
      assert.ok(resolved, file + ': cannot resolve ' + id)
      return compile(resolved)
    }, loaded, loaded.exports)
    return loaded.exports
  }
  return compile
}

const NAMES = ['home', 'account', 'cart', 'menu', 'sign-in', 'sign-out', 'user-plus', 'orders', 'shop', 'supplier', 'add-to-cart',
  'filter', 'update', 'refresh', 'remove', 'back', 'forward', 'edit', 'save', 'preview', 'publish', 'restore', 'send',
  'withdraw', 'close', 'setup',
  'heart', 'heart-filled', 'options', 'chevron', 'steps', 'features', 'help', 'merchant', 'store']
const icons = markup => [...markup.matchAll(/<svg[^>]*data-action-icon="([^"]+)"/g)].map(found => found[1])
const text = markup => markup.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '|').split('|').map(part => part.trim()).filter(Boolean)

test('every icon is hidden from assistive technology, unfocusable, textless and drawn locally in the current colour', () => {
  const ActionIcon = loader()('components/action-icon.tsx').default
  const drawn = new Set()
  for (const name of NAMES) {
    const markup = renderToStaticMarkup(h(ActionIcon, { name }))
    assert.match(markup, /^<svg /, name)
    assert.match(markup, new RegExp(`data-action-icon="${name}"`), name)
    assert.match(markup, /aria-hidden="true"/, name)
    assert.match(markup, /focusable="false"/, name)
    assert.match(markup, /currentColor/, name)
    assert.match(markup, /viewBox="0 0 24 24"/, name)
    assert.match(markup, /stroke-width="2\.3" stroke-linecap="round" stroke-linejoin="round"/, name)
    assert.match(markup, /<(path|circle) /, `${name} draws something`)
    assert.doesNotMatch(markup, /<title|<desc|<text|href=|url\(|\sid=|tabindex|role=|#[0-9a-f]{3}/i, name)
    drawn.add(markup.replace(/data-action-icon="[^"]+"/, ''))
  }
  assert.equal(drawn.size, NAMES.length, 'no two names draw the same picture')
})

const menuModules = { 'next/navigation':{ usePathname:() => '/store', useSearchParams:() => new URLSearchParams() },
  '../store/account/return-path':{ shopperReturn:path => path } }

test('store nav: Merqloom, Account and Cart carry icons and keep their words', () => {
  const panel = loader(menuModules)('components/account-menu-panel.tsx').default
  const Layout = loader({
    '../components/appearance':{ Appearance:() => h('i') }, '../components/brand':{ __esModule:true, default:() => h('b', null, 'Merqloom') },
    '../components/account-menu':{ __esModule:true, default:() => h(panel, { email:null, merchant:false, orders:false }) },
    './store-band':{ __esModule:true, default:() => null },
  })('store/layout.tsx').default
  const nav = /<nav[^>]*>([\s\S]*?)<\/nav>/.exec(renderToStaticMarkup(h(Layout, null, 'x')))[1]
  assert.match(nav, /<a href="\/"><svg[^>]*data-action-icon="home"[^>]*>[\s\S]*?<\/svg>Merqloom<\/a>/)
  assert.match(nav, /<summary><svg[^>]*data-action-icon="account"[^>]*>[\s\S]*?<\/svg>Account<svg[^>]*data-action-icon="chevron"[^>]*>[\s\S]*?<\/svg><\/summary>/)
  assert.match(nav, /<a href="\/store\/cart"><svg[^>]*data-action-icon="cart"[^>]*>[\s\S]*?<\/svg>Cart<\/a>/)
})

test('account menu: each entry has its own icon, signed out, signed in and for a merchant', () => {
  const Panel = loader(menuModules)('components/account-menu-panel.tsx').default
  const shown = props => renderToStaticMarkup(h(Panel, props))
  const guest = shown({ email:null, merchant:false, orders:false })
  assert.deepEqual(icons(guest), ['account', 'chevron', 'sign-in', 'user-plus', 'account', 'shop', 'supplier'])
  assert.deepEqual(text(guest), ['Account', 'Sign in', 'Create account', 'Your account', 'Become a merchant', 'Become a supplier'])
  const signedIn = shown({ email:'shopper@example.test', merchant:true, orders:true })
  assert.deepEqual(icons(signedIn), ['account', 'chevron', 'account', 'orders', 'bell', 'sign-in', 'sign-out', 'setup', 'supplier'])
})

test('a waiting button keeps its icon and says only what it is doing', () => {
  for (const [busy, words] of [[false, 'Add Walnut to cart'], [true, 'Adding…']]) {
    const Button = loader({ react:{ ...React, useState:() => [busy, () => {}], useRef:() => ({ current:null }), useEffect:() => {} } })(
      'store/pending-button.tsx').default
    const markup = renderToStaticMarkup(h(Button, { pending:'Adding…', icon:h('svg', { 'data-action-icon':'add-to-cart' }) }, 'Add Walnut to cart'))
    assert.deepEqual(icons(markup), ['add-to-cart'])
    assert.deepEqual(text(markup), [words])
    assert.match(markup, /<\/svg><span aria-live="polite">/, 'the icon is outside the announced text')
  }
})

// Which icon each file uses, in source order. A new action control is caught by the rule below.
const USES = {
  'store/layout.tsx':['home', 'cart'],
  'store/store-utilities.tsx':['help', 'restore', 'bell', 'bell', 'facebook', 'instagram'],
  'components/account-menu-panel.tsx':['account', 'chevron', 'sign-in', 'user-plus', 'account', 'orders', 'bell', 'sign-in', 'sign-out', 'setup', 'shop', 'supplier'],
  'components/appearance.tsx':['chevron'],
  'components/site-header.tsx':['store', 'setup', 'sign-in', 'shop'],
  'components/site-menu.tsx':['menu', 'shop', 'account', 'setup', 'sign-in', 'store'],
  'store/add-to-cart.tsx':['close', 'chevron'],
  'store/[handle]/page.tsx':['add-to-cart'],
  'store/cart/page.tsx':['add-to-cart', 'forward', 'shop', 'update', 'remove', 'forward', 'forward', 'forward'],
  'store/cart/save-for-later.tsx':['heart'],
  'store/cart/review/page.tsx':['shop', 'forward', 'edit'],
  'store/checkout/page.tsx':['refresh', 'refresh', 'update'],
  'store/checkout/checkout-form.tsx':['orders'],
  'store/confirmation/page.tsx':['add-to-cart'],
  'store/tray-gallery.tsx':['close', 'preview'],
  'store/account/page.tsx':['sign-in', 'user-plus', 'refresh'],
  'store/account/addresses/page.tsx':['save', 'remove', 'save'],
  'store/account/security/page.tsx':['sign-in', 'sign-out', 'account'],
  'store/account/saved-cart.tsx':['refresh', 'sign-out', 'sign-out', 'edit', 'sign-out'],
  'store/account/settings-panel.tsx':['account', 'supplier', 'save', 'account', 'refresh', 'sign-in', 'forward', 'forward', 'orders', 'forward', 'sign-out'],
  'store/account/entry-panel.tsx':['back', 'sign-out', 'back', 'sign-out', 'sign-in', 'refresh', 'refresh'],
  'store/account/cart-edit-panel.tsx':['refresh', 'refresh', 'update', 'refresh', 'orders', 'refresh'],
  'store/account/sign-in/page.tsx':['sign-in'],
  'store/account/recovery/page.tsx':['sign-in', 'back'],
  '(merchant)/entry-switch.tsx':['user-plus', 'sign-in'],
  '(merchant)/onboarding/page.tsx':['refresh', 'features', 'features', 'setup', 'sign-out', 'sign-in'],
  '(merchant)/onboarding/setup-panel.tsx':['edit', 'refresh'],
  '(merchant)/onboarding/name-form.tsx':['save', 'save'],
  '(merchant)/onboarding/presentation/page.tsx':['back', 'sign-out', 'save', 'preview'],
  '(merchant)/onboarding/publish/page.tsx':['refresh', 'publish', 'restore', 'back', 'sign-out'],
  '(merchant)/onboarding/quote/page.tsx':['back', 'sign-out'],
  '(merchant)/onboarding/quote/quote-form.tsx':['send'],
  '(merchant)/onboarding/quote/quote-status.tsx':['withdraw'],
  '(preview)/layout.tsx':['sign-out'],
  'start/supplier/apply/application-form.tsx':['send'],
}
const CATALOG = new Set(['store/page.tsx', 'store/catalog-actions.tsx', 'store/catalog-favorites.tsx'])
const tsxFiles = (folder = app) => readdirSync(folder, { withFileTypes:true }).flatMap(entry => entry.isDirectory()
  ? tsxFiles(join(folder, entry.name)) : entry.name.endsWith('.tsx') ? [relative(app, join(folder, entry.name))] : [])
const used = file => [...source(file).matchAll(/<ActionIcon name=(?:"([^"]+)"|\{[^?}]*\?\s*'([^']+)'\s*:\s*'([^']+)'\})/g)]
  .flatMap(found => found.slice(1).filter(Boolean))

test('each file uses the icons listed for it, and no file uses one that is not listed', () => {
  const found = Object.fromEntries(tsxFiles().filter(file => !CATALOG.has(file)).map(file => [file, used(file)]).filter(([, names]) => names.length))
  assert.deepEqual(found, USES)
})

// A control is a button, or a link styled as an action. Each shows one glyph: an icon, or the arrow it already had.
// SubmitButton draws its icon inside its own definition, where the button rule checks it.
const BUTTONS = new Set(['button', 'PendingButton', 'Submit'])
const ACTION_CLASS = /\b(action|primary|secondary|button|outline|panelStore|startLink|login)\b/
// The secondary beside a primary that carries an arrow stays as plain as it was, so the pair keeps one pattern.
const PLAIN_PAIR = control => control.file === 'start/page.tsx' && control.text.includes('>Become a supplier<')
// Its own icons already, per choice.
const EXEMPT = new Set(['components/appearance.tsx'])
function controls(file) {
  const tree = ts.createSourceFile(file, source(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found = []
  const visit = node => {
    const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null
    if (opening) {
      const tag = opening.tagName.getText()
      const className = opening.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText() === 'className')
      if (BUTTONS.has(tag) || ((tag === 'a' || tag === 'Link') && className && ACTION_CLASS.test(className.initializer.getText()))) {
        found.push({ file, line:tree.getLineAndCharacterOfPosition(node.getStart()).line + 1, text:node.getText() })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return found
}

test('every button and action link shows an icon or keeps its arrow, never both', () => {
  const all = tsxFiles().filter(file => !EXEMPT.has(file) && !CATALOG.has(file)).flatMap(controls)
  assert.ok(all.length > 40, `only ${all.length} controls found`)
  for (const control of all) {
    const icon = /<ActionIcon|\bicon=|\{icon\}|\{icons\?\./.test(control.text), arrow = /[→↗←]/.test(control.text)
    if (PLAIN_PAIR(control)) { assert.ok(!icon && !arrow, `${control.file}:${control.line} stays plain`); continue }
    assert.ok(icon !== arrow, `${control.file}:${control.line} ${icon ? 'has an icon and an arrow' : 'has neither'}: ${control.text.slice(0, 90)}`)
  }
})

// A directive only counts as the first statement; an import above it silently turns a client component into a server one.
test('use client and use server stay the first statement of their files', () => {
  let checked = 0
  for (const file of tsxFiles()) {
    const statements = ts.createSourceFile(file, source(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX).statements
    const at = statements.findIndex(node => ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression) &&
      /^use (client|server)$/.test(node.expression.text))
    if (at === -1) continue
    checked++
    assert.equal(at, 0, file)
  }
  assert.ok(checked > 5, `only ${checked} directive files found`)
})

test('two controls shown together never carry the same icon', () => {
  let kind
  const header = signedIn => {
    const Header = loader({ './appearance':{ Appearance:() => h('i') }, './brand':{ __esModule:true, default:() => h('b') },
      './site-menu':{ __esModule:true, default:() => null } })('components/site-header.tsx').default
    return icons(renderToStaticMarkup(h(Header, { signedIn, kind })))
  }
  const menu = signedIn => {
    const Menu = loader({ '../store/navigation-pending':{ __esModule:true, default:() => null },
    })('components/site-menu.tsx').default
    return icons(renderToStaticMarkup(h(Menu, { signedIn, kind })))
  }
  for (kind of ['landing', 'info']) for (const signedIn of [true, false]) {
    for (const shown of [header(signedIn), menu(signedIn)]) assert.equal(new Set(shown).size, shown.length, `${kind} ${signedIn}: ${shown}`)
  }
})

test('every header and menu navigation link has its own picture beside its words', () => {
  const Header = kind => renderToStaticMarkup(h(loader({ './appearance':{ Appearance:() => h('i') }, './brand':{ __esModule:true, default:() => h('b') },
    './site-menu':{ __esModule:true, default:() => null } })('components/site-header.tsx').default, { signedIn:false, kind }))
  const Menu = kind => renderToStaticMarkup(h(loader({ '../store/navigation-pending':{ __esModule:true, default:() => null } })(
    'components/site-menu.tsx').default, { signedIn:false, kind }))
  const linked = markup => [...(/<nav[^>]*>([\s\S]*?)<\/nav>/.exec(markup)[1]).matchAll(/<a [^>]*>([\s\S]*?)<\/a>/g)]
    .map(found => [icons(found[1])[0], text(found[1]).join(' ')])
  assert.deepEqual(linked(Header('landing')), [['steps', 'How it works'], ['features', 'Features'], ['help', 'Questions'], ['store', 'Store ↗']])
  assert.deepEqual(linked(Header('info')), [['steps', 'How it works'], ['merchant', 'Merchants'], ['supplier', 'Suppliers'], ['store', 'Store ↗']])
  assert.deepEqual(linked(Menu('info')), [['home', 'Home'], ['steps', 'How it works'], ['merchant', 'Merchants'], ['supplier', 'Suppliers'],
    ['sign-in', 'Merchant sign-in'], ['store', 'Explore the store']])
})

test('every merchant workspace rail link shows an icon', () => {
  const rail = tsxFiles().flatMap(file => [...source(file).matchAll(/<(a|Link|span)\b[^>]*className=\{styles\.railItem\}[\s\S]*?<\/\1>/g)]
    .map(found => [file, found[0]]))
  assert.ok(rail.length >= 5, `only ${rail.length} rail links found`)
  for (const [file, link] of rail) assert.match(link, /<ActionIcon /, `${file}: ${link}`)
})

test('the icons are 18 to 20 pixels, and Appearance matches their weight and marks itself as a dropdown', () => {
  assert.match(source('components/action-icon.module.css'), /width: clamp\(18px, 1\.25em, 20px\); height: clamp\(18px, 1\.25em, 20px\);/)
  const Appearance = loader({ '../../appearance':{ appearanceStorageKey:'x' } })('components/appearance.tsx').Appearance
  const markup = renderToStaticMarkup(h(Appearance))
  const own = [...markup.matchAll(/<svg(?![^>]*data-action-icon)[^>]*>/g)].map(found => found[0])
  assert.equal(own.length, 4)
  for (const svg of own) assert.match(svg, /width="20" height="20"[^>]*stroke-width="2\.3"/)
  assert.match(markup, /<span>Appearance<\/span><svg[^>]*data-action-icon="chevron"[^>]*>[\s\S]*?<\/svg><\/summary>/)
})
