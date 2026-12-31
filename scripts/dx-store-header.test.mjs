// DX-HEADER · the full-width store header: a utility band (two working links, three clearly inactive placeholders), the store
// row on the same content rail as the page, and air above the hero. Compiles the real sources; no server or browser.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const app = fileURLToPath(new URL('src/app/', storefront))
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
const h = React.createElement
const source = file => readFileSync(join(app, file), 'utf8')
const css = file => source(file).replace(/\/\*[\s\S]*?\*\//g, '')

function compile(file, modules = {}) {
  const js = ts.transpileModule(source(file), { compilerOptions:{ module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true } }).outputText
  const loaded = { exports:{} }
  new Function('require', 'module', 'exports', js)(id => {
    if (id in modules) return modules[id]
    if (id === 'react/jsx-runtime') return load(id)
    if (id === 'next/link') return { __esModule:true, default:({ prefetch:_, ...props }) => h('a', props) }
    if (id.endsWith('.module.css')) return { __esModule:true, default:new Proxy({}, { get:(_, name) => String(name) }) }
    assert.ok(id.startsWith('.'), file + ': unexpected import ' + id)
    const path = normalize(join(dirname(file), id))
    const resolved = ['.ts', '.tsx'].map(end => path + end).find(candidate => existsSync(join(app, candidate)))
    assert.ok(resolved, file + ': cannot resolve ' + id)
    return compile(resolved, modules)
  }, loaded, loaded.exports)
  return loaded.exports
}
const stubs = {
  '../components/appearance':{ Appearance:() => h('i', { 'data-stub':'appearance' }) },
  '../components/brand':{ __esModule:true, default:() => h('b', null, 'Merqloom') },
  '../components/account-menu':{ __esModule:true, default:() => h('i', { 'data-stub':'account' }) },
  './add-to-cart':{ CartToasts:() => null }, // the notification stack is add-to-cart.test.mjs' subject
}
// B4: the band reads the session in store-band.tsx (account-updates.test.mjs); here it is the guest band.
stubs['./store-band'] = compile('store/store-utilities.tsx')
const page = () => renderToStaticMarkup(h(compile('store/layout.tsx', stubs).default, null, 'body'))
const band = () => renderToStaticMarkup(h(compile('store/store-utilities.tsx').default))
const words = markup => markup.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

test('utility band: Help Center and Support and returns are the only links, and both routes exist', () => {
  const links = [...band().matchAll(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map(found => [found[1], words(found[2])])
  assert.deepEqual(links, [['/help', 'Help Center'], ['/store/support', 'Support and returns']])
  assert.ok(existsSync(join(app, 'help/[[...topic]]/page.tsx')) && existsSync(join(app, 'store/support/page.tsx')))
})

test('utility band: notifications and social are named, marked coming soon, and offer nothing to press', () => {
  const list = /<ul class="soon"[^>]*>([\s\S]*?)<\/ul>/.exec(band())[1]
  assert.equal(words(list), 'Notifications Facebook Instagram Coming soon')
  assert.doesNotMatch(list, /<a |<button|<summary|<input|tabindex|role="button"|href=|aria-live/i)
  assert.doesNotMatch(words(list), /\d/, 'no count badge')
  assert.deepEqual([...list.matchAll(/data-action-icon="([^"]+)"/g)].map(found => found[1]), ['bell', 'facebook', 'instagram'])
  const Icon = compile('components/action-icon.tsx').default
  const drawn = ['bell', 'facebook', 'instagram'].map(name => renderToStaticMarkup(h(Icon, { name })))
  for (const markup of drawn) assert.match(markup, /<(path|rect|circle) /)
  assert.doesNotMatch(source('store/store-utilities.tsx'), /https?:|fetch\(|localStorage|'use client'/)
})

test('header: the skip link stays first, the band sits above one rail holding the brand and the unchanged store navigation', () => {
  const markup = page()
  assert.match(markup, /^<div class="site store"><a class="skip" href="#store-content">Skip to content<\/a><header class="header"><div class="band">/)
  assert.match(markup, /<div class="headerRail"><a class="brand" href="\/store">[\s\S]*?<\/a><nav aria-label="Store">/)
  const nav = /<nav[^>]*>([\s\S]*?)<\/nav>/.exec(markup)[1]
  assert.match(nav, /data-action-icon="home"[\s\S]*Merqloom[\s\S]*data-stub="account"[\s\S]*href="\/store\/cart"[\s\S]*data-stub="appearance"/)
  assert.match(markup, /<main id="store-content" tabindex="-1">body<\/main>/)
})

const rule = (sheet, selector) => {
  const found = [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(match => match[1].trim() === selector)
  assert.ok(found.length, 'no rule ' + selector)
  return found.map(match => match[2]).join(';')
}

test('header: it reaches both screen edges and the top, with a divider and soft shadow; only its rows keep the content rail', () => {
  const sheet = css('store/store.module.css')
  assert.match(rule(sheet, ':global(body):has(.store)'), /margin:\s*0/)
  const header = rule(sheet, '.store .header')
  assert.match(header, /width:\s*100%/)
  assert.match(header, /margin:\s*0/)
  assert.match(header, /padding:\s*0/)
  assert.match(header, /border-bottom:\s*1px solid var\(--line\)/)
  assert.match(header, /box-shadow:\s*var\(--elevation-1\)/)
  assert.doesNotMatch(header, /border-radius/)
  assert.doesNotMatch(sheet, /\.store \.header, \.store main/)
  assert.match(rule(sheet, '.store main, .store .footer'), /width:\s*var\(--width\)/)
  assert.match(rule(sheet, '.headerRail'), /width:\s*var\(--width\);\s*margin-inline:\s*auto/)
  assert.match(rule(css('store/store-utilities.module.css'), '.rail'), /width:\s*var\(--width\);\s*margin-inline:\s*auto/)
})

test('hero: 18 to 24 pixels of air on a phone and 28 to 36 from tablet width up', () => {
  const sheet = css('store/store.module.css')
  const value = /margin-top:\s*clamp\(([\d.]+)rem,\s*([\d.]+)vw,\s*([\d.]+)rem\)/.exec(rule(sheet, '.browse > section:first-child'))
  assert.ok(value)
  const [low, share, high] = value.slice(1).map(Number)
  const gap = width => Math.min(Math.max(low * 16, share * width / 100), high * 16)
  for (const width of [768, 850, 1000, 1100, 1280, 1440, 1920]) assert.ok(gap(width) >= 28 && gap(width) <= 36, `${width}: ${gap(width)}`)
  const phone = /@media \(max-width: 650px\)[\s\S]*?\.browse > section:first-child \{ margin-top: ([\d.]+)rem; \}/.exec(sheet)
  assert.ok(phone && phone[1] * 16 >= 18 && phone[1] * 16 <= 24, 'phone gap')
})

test('utility band: tokens only, 44px links, a visible focus ring, and hidden words stay readable to assistive technology', () => {
  const sheet = css('store/store-utilities.module.css')
  assert.doesNotMatch(sheet, /#[0-9a-f]{3,8}\b|rgba?\(|gradient|color-scheme/i)
  assert.match(rule(sheet, '.links a'), /min-height:\s*44px/)
  assert.match(rule(sheet, '.links a:focus-visible'), /outline:/)
  const phone = sheet.slice(sheet.indexOf('@media (max-width: 650px)'))
  assert.match(phone, /\.word[\s\S]*clip-path:\s*inset\(50%\)/)
  assert.doesNotMatch(phone, /\.word[^{}]*\{[^}]*display:\s*none/)
})

test('utility band: the support label is one run of text, so its space survives the flex link', () => {
  assert.match(band(), /data-action-icon="restore"[\s\S]*?<\/svg><span>Support<span class="word"> and returns<\/span><\/span><\/a>/)
})

test('utility band: Coming soon is written in full at every width', () => {
  assert.match(band(), /<li class="note">Coming soon<\/li>/)
})

const narrow = sheet => /@media \(max-width: 380px\) \{((?:[^{}]*\{[^{}]*\})+)\s*\}/.exec(sheet)?.[1] ?? ''

test('narrow phones: the store row is tightened and the placeholders take their own line, with nothing hidden', () => {
  const row = narrow(css('store/store.module.css')), utility = narrow(css('store/store-utilities.module.css'))
  assert.match(row, /\.header nav \{[^}]*justify-content: space-between/)
  assert.match(utility, /\.soon \{[^}]*justify-content: flex-end/)
  assert.doesNotMatch(row + utility, /display:\s*none|visibility:\s*hidden|clip-path/)
})
