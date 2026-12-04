import assert from 'node:assert/strict'
import { test } from 'node:test'

const origin = process.env.MERQLOOM_TEST_ORIGIN ?? 'http://127.0.0.1:18000'
const page = async path => {
  const response = await fetch(origin + path, {redirect:'manual'})
  return {response, html:await response.text()}
}

test('Studio links to the store and the paired order record', async () => {
  const {response, html} = await page('/')
  assert.equal(response.status, 200)
  assert.match(html, /From storefront/)
  assert.match(html, /Explore the store/)
  assert.match(html, /Orders are simulated\. No charges or deliveries\./)
  assert.match(html, /Merchant fulfillment/)
  assert.match(html, /href="#example-order"/)
  assert.match(html, /PHP 460/)
  assert.match(html, /Desk tray finish/)
  assert.match(html, /id="example-order"/)
  assert.match(html, /Shopper receipt/)
  assert.match(html, /href="\/store"/)
  assert.doesNotMatch(html, /href="\/roadmap"|in development|December 7|Next\.js|Medusa/i)
  const redirect = await fetch(origin + '/roadmap', {redirect:'manual'})
  assert.equal(redirect.status, 308)
  assert.equal(new URL(redirect.headers.get('location'),origin).pathname, '/')
})

test('Store copy keeps the pouch browse-only and the shared footer customer-facing', async () => {
  for (const path of ['/store','/store/organizer-pouch']) {
    const {response, html} = await page(path)
    assert.equal(response.status, 200)
    assert.match(html, /Unavailable to order/)
    assert.doesNotMatch(html, /href="\/roadmap"|in development|Supplier fulfillment is planned|Next\.js|Medusa/i)
    if (path.endsWith('organizer-pouch')) assert.doesNotMatch(html, /Add Natural to cart/)
  }
  for (const path of ['/store/account/sign-in','/store/account/orders/order_NoFixture']) {
    assert.equal((await page(path)).response.status, 404, 'default storefront does not expose preview account routes')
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
    const name = path.endsWith('desk-tray') ? 'Desk tray' : 'Organizer pouch'
    assert.ok(html.includes(`<title>${name} | Merqloom Store</title>`))
    assert.match(html, /Compare finishes, prices and availability/)
  }
})
