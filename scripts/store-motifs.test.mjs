// CR1 · decorative line drawings in the wide margins of the store. Compiles the real layout and reads the real styles; no server or browser.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
const h = React.createElement
const source = file => readFileSync(new URL('src/app/' + file, storefront), 'utf8')
const sheet = () => source('store/store-motifs.module.css').replace(/\/\*[\s\S]*?\*\//g, '')

function layout() {
  const js = ts.transpileModule(source('store/layout.tsx'), { compilerOptions:{ module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true } }).outputText
  const loaded = { exports:{} }
  new Function('require', 'module', 'exports', js)(id => {
    if (id === 'react/jsx-runtime') return load(id)
    if (id.endsWith('.module.css')) return { __esModule:true, default:new Proxy({}, { get:(_, name) => String(name) }) }
    return { __esModule:true, default:() => null, Appearance:() => null, CartToasts:() => null }
  }, loaded, loaded.exports)
  return renderToStaticMarkup(h(loaded.exports.default, null, 'body'))
}
const drawings = () => [...sheet().matchAll(/(?<!-webkit-)mask-image:\s*url\("data:image\/svg\+xml,([^"]+)"\)/g)].map(found => decodeURIComponent(found[1]))
// Everything outside the one screen-only, wide-only media block.
const outside = () => sheet().replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '')

test('layout: one empty, hidden-from-assistive-technology element sits between the header and main', () => {
  const markup = layout()
  assert.match(markup, /<\/header><div class="motifs" aria-hidden="true" data-store-motifs="true"><\/div><main id="store-content"/)
  assert.equal(markup.match(/data-store-motifs/g).length, 1)
})

test('motifs exist only on wide colour screens: hidden by default, forced colours and print', () => {
  assert.match(outside(), /\.motifs\s*\{[^}]*display:\s*none/)
  assert.doesNotMatch(outside(), /mask|::before|::after/)
  assert.match(sheet(), /@media screen and \(min-width:\s*90rem\) and \(forced-colors:\s*none\)\s*\{/)
})

test('motifs take no room, no pointer events and no motion', () => {
  const css = sheet()
  assert.match(css, /\.motifs\s*\{[^}]*position:\s*absolute[^}]*\}/)
  assert.match(css, /\.motifs\s*\{[^}]*height:\s*0/)
  assert.match(css, /pointer-events:\s*none/)
  assert.doesNotMatch(css, /animation|transition|transform|@keyframes|position:\s*(fixed|sticky)|z-index|margin|padding/)
})

test('each drawing is kept inside its margin, so the content rail is never crossed', () => {
  assert.match(sheet(), /width:\s*min\(9rem, calc\(\(100% - var\(--width\)\) \/ 2 - 1\.25rem\)\)/)
  assert.match(sheet(), /::before\s*\{[^}]*left:\s*\.625rem/)
  assert.match(sheet(), /::after\s*\{[^}]*right:\s*\.625rem/)
})

test('two original line drawings, self-contained, coloured by the palette for light and dark', () => {
  const found = drawings()
  assert.equal(found.length, 2)
  assert.notEqual(found[0], found[1])
  for (const svg of found) {
    assert.match(svg, /^<svg xmlns='http:\/\/www\.w3\.org\/2000\/svg' viewBox='0 0 \d+ \d+' fill='none' stroke='black'/)
    assert.doesNotMatch(svg, /<image|<text|<script|href=/)
    assert.match(svg, /<\/svg>$/)
  }
  assert.match(sheet(), /background-color:\s*var\(--accent\)/)
  assert.doesNotMatch(sheet(), /#[0-9a-f]{3,6}\b|rgb\(|https?:\/\/(?!www\.w3\.org)/i)
})
