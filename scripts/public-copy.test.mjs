import assert from 'node:assert/strict'
import { test } from 'node:test'

const origin = 'http://127.0.0.1:18000'
const page = async path => {
  const response = await fetch(origin + path, {redirect:'manual'})
  return {response, html:await response.text()}
}

test('Studio directs visitors to the demo and retires the public roadmap', async () => {
  const {response, html} = await page('/')
  assert.equal(response.status, 200)
  assert.match(html, /From storefront/)
  assert.match(html, /Try the demo store/)
  assert.match(html, /Fictional products\. No charges or deliveries\./)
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
