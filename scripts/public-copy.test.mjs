import assert from 'node:assert/strict'
import { test } from 'node:test'

const origin = process.env.MERQLOOM_TEST_ORIGIN ?? 'http://127.0.0.1:18000'
const page = async path => {
  const response = await fetch(origin + path, {redirect:'manual'})
  return {response, html:await response.text()}
}

test('Studio directs visitors to the demo and retires the public roadmap', async () => {
  const {response, html} = await page('/')
  assert.equal(response.status, 200)
  assert.match(html, /Every order/)
  assert.match(html, /Try the demo store/)
  assert.match(html, /Demo orders only\. No charges or deliveries\./)
  assert.match(html, /Merchant fulfillment/)
  assert.match(html, /Recorded preview/)
  assert.match(html, /PHP 460/)
  assert.match(html, /Desk tray finish/)
  assert.match(html, /place a test order for available items/)
  assert.doesNotMatch(html, /href="\/roadmap"|in development|December 7|Next\.js|Medusa/i)
  const redirect = await fetch(origin + '/roadmap', {redirect:'manual'})
  assert.equal(redirect.status, 308)
  assert.equal(new URL(redirect.headers.get('location'),origin).pathname, '/')
})

test('Store copy keeps the pouch browse-only and the shared footer customer-facing', async () => {
  for (const path of ['/store','/store/organizer-pouch']) {
    const {response, html} = await page(path)
    assert.equal(response.status, 200)
    assert.match(html, /Not available to order in this demo/)
    assert.doesNotMatch(html, /href="\/roadmap"|in development|Supplier fulfillment is planned|Next\.js|Medusa/i)
    if (path.endsWith('organizer-pouch')) assert.doesNotMatch(html, /Add Natural to cart/)
  }
})

test('Catalog cards show native PHP prices and applied search criteria', async () => {
  const {response, html} = await page('/store')
  assert.equal(response.status, 200)
  assert.match(html, /PHP\s?450\.00/)
  assert.match(html, /PHP\s?320\.00/)
  const filtered = await page('/store?q=desk')
  assert.match(filtered.html, /Applied filters/)
  assert.match(filtered.html, /desk/i)
})

test('Product metadata describes the Store experience', async () => {
  for (const path of ['/store/desk-tray', '/store/organizer-pouch']) {
    const {response, html} = await page(path)
    assert.equal(response.status, 200)
    assert.ok(html.includes('<title>Product details | Merqloom Store</title>'))
    assert.match(html, /Compare finishes, prices and availability/)
  }
})
