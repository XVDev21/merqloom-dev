// DX-LIGHT header amendment F: pure checks for the store header, used by the browser spec's geometry. Offline; no browser.
import assert from 'node:assert/strict'
import test from 'node:test'
import * as checks from './dx-light-header-checks.mjs'

test('the header hooks are the ones the candidate renders', () => {
  assert.equal(checks.selectors.band, 'header > .band')
  assert.equal(checks.selectors.rail, '.headerRail')
  assert.equal(checks.selectors.hero, '.browse > section:first-child')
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

test('the hero gap is 28 to 36 px on desktop and 18 to 24 px on a phone', () => {
  assert.deepEqual(checks.heroGapRange(1280), { min: 28, max: 36 })
  assert.deepEqual(checks.heroGapRange(390), { min: 18, max: 24 })
  assert.equal(checks.heroGapOk(32, 1280), true)
  assert.equal(checks.heroGapOk(20, 1280), false)
  assert.equal(checks.heroGapOk(20, 390), true)
  assert.equal(checks.heroGapOk(40, 390), false)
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
