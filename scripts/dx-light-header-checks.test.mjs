// DX-LIGHT header amendment F: pure checks for the store header, used by the browser spec's geometry. Offline; no browser.
import assert from 'node:assert/strict'
import test from 'node:test'
import * as checks from './dx-light-header-checks.mjs'

test('the header hooks are the ones the candidate renders', () => {
  assert.equal(checks.selectors.band, 'header > div:first-child')
  assert.equal(checks.selectors.rail, 'header > div:has(> nav)')
  assert.equal(checks.selectors.featured, 'section[aria-label="Featured desk tray"]')
  assert.equal(checks.selectors.header, 'header:has(nav[aria-label="Store"])')
  assert.deepEqual(checks.selectors.inert, ['svg[data-action-icon="bell"]', 'svg[data-action-icon="facebook"]', 'svg[data-action-icon="instagram"]'])
  assert.equal(checks.selectors.help, 'a[href="/help"]')
  assert.equal(checks.selectors.support, 'a[href="/store/support"]')
})

test('the matrix covers five widths and the wide desktop, three themes, 200% text and the header breakpoints', () => {
  const cases = checks.headerMatrix()
  const widths = new Set(cases.map(item => item.width))
  for (const width of [320, 390, 768, 1280, 1440, 850, 1000, 1100, 1920]) assert.ok(widths.has(width), `width ${width}`)
  const themes = new Set(cases.filter(item => item.kind === 'grid').map(item => item.theme))
  assert.deepEqual([...themes].sort(), ['dark', 'light', 'system'])
  assert.ok(cases.some(item => item.kind === 'text200' && item.width === 320))
  assert.ok(cases.some(item => item.kind === 'text200' && item.width === 1280))
})

test('the outer edges are flush: no gutter at either side', () => {
  assert.equal(checks.edgeFlush({ x: 0, width: 390 }, 390), true)
  assert.equal(checks.edgeFlush({ x: 16, width: 358 }, 390), false)
  assert.equal(checks.edgeFlush({ x: 0, width: 380 }, 390), false)
})

test('no top gap above the header', () => {
  assert.equal(checks.topGapFree({ y: 0 }), true)
  assert.equal(checks.topGapFree({ y: 12 }), false)
})

test('the gap is 1.25rem at 650 px and below, and clamp(1.75rem, 2.5vw, 2rem) above', () => {
  assert.equal(checks.headerGapTarget(650), 20)
  assert.equal(checks.headerGapTarget(651), 28)
  assert.equal(checks.headerGapTarget(768), 28)
  assert.equal(checks.headerGapTarget(1100), 28)
  assert.equal(checks.headerGapTarget(1280), 32)
  assert.equal(checks.headerGapOk(28, 768), true)
  assert.equal(checks.headerGapOk(20, 768), false)
})

test('the superseded clamp disagrees with the decision at 651, 768 and 1100 px, and agrees at 650 and 1280 px', () => {
  for (const width of [651, 768]) assert.ok(Math.abs(checks.legacyHeaderGapTarget(width) - checks.headerGapTarget(width)) >= 1, `mismatch at ${width}`)
  assert.equal(checks.legacyHeaderGapTarget(650), checks.headerGapTarget(650))
  assert.equal(checks.legacyHeaderGapTarget(1280), checks.headerGapTarget(1280))
  // At 1100 px the two differ by only 0.5 px, which the one-pixel tolerance accepts: the old rule is not caught there.
  assert.equal(checks.legacyHeaderGapTarget(1100), 27.5)
  assert.equal(checks.headerGapTarget(1100), 28)
})
test('every visible control is at least 44 by 44 px', () => {
  assert.equal(checks.targetOk({ width: 44, height: 44 }), true)
  assert.equal(checks.targetOk({ width: 40, height: 44 }), false)
})

test('an inert placeholder has no address, no focus, and says it is coming soon', () => {
  assert.equal(checks.inertOk({ href: null, focusable: false, label: 'Facebook (coming soon)' }), true)
  assert.equal(checks.inertOk({ href: '#', focusable: false, label: 'Facebook (coming soon)' }), false, 'no fake address')
  assert.equal(checks.inertOk({ href: null, focusable: true, label: 'Facebook (coming soon)' }), false, 'no focus target')
  assert.equal(checks.inertOk({ href: null, focusable: false, label: 'Facebook' }), false, 'says it is coming soon')
})
