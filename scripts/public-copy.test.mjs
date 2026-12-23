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
  assert.match(html, /Keep stock and orders/)
  assert.match(html, /Explore the store/)
  assert.match(html, /The order study is simulated\. No charges or deliveries\./)
  assert.match(html, /Merchant fulfillment/)
  assert.match(html, /href="#example-order"/)
  assert.match(html, /PHP 460/)
  assert.match(html, /Compare tray finishes/)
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

test('Unknown products return a readable 404 document', async () => {
  const {response, html} = await page('/store/mq301-missing-product')
  assert.equal(response.status, 404)
  const body = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? ''
  const markup = body.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  assert.ok(/<h1\b[^>]*>Product not found<\/h1>/.test(markup), 'the response body contains the heading outside scripts')
  assert.ok(/<a\b[^>]*href="\/store"[^>]*>Browse the catalog<\/a>/.test(markup), 'the response body contains a catalog recovery link')
  assert.match(response.headers.get('cache-control'), /no-store/)
})

test('Checkout distinguishes a fresh browser from a lost cart session', async () => {
  const fresh = await fetch(origin + '/store/checkout', {redirect:'manual'})
  assert.equal(fresh.status, 307)
  assert.equal(new URL(fresh.headers.get('location'), origin).pathname, '/store/cart')
  assert.equal(new URL(fresh.headers.get('location'), origin).search, '')
  assert.match(fresh.headers.get('cache-control'), /private.*no-store/)
  await fresh.body?.cancel()

  const lost = await fetch(origin + '/store/checkout', {
    redirect:'manual', headers:{cookie:`merqloom_session=${'a'.repeat(64)}`},
  })
  assert.equal(lost.status, 307)
  assert.equal(new URL(lost.headers.get('location'), origin).search, '?error=expired')
  await lost.body?.cancel()
})

test('Public help entry links to the merchant and buyer guide', async () => {
  const { html } = await page('/')
  assert.match(html, /Frequently asked questions/)
  assert.match(html, /href="\/help"/)
  assert.match(html, /Illustrative shop conversations/)
  assert.equal(html.split("Illustrative composite</span>").length - 1, 3)
  const questions = html.match(/<section\b[^>]*id="questions"[^>]*>([\s\S]*?)<\/section>/)?.[1] ?? ''
  assert.equal((questions.match(/<details\b/g) ?? []).length, 5)
  assert.match(questions, /Saving updates only the name in your private workspace/)
  assert.match(questions, /No charge or delivery occurs/)
  const footer = html.match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/)?.[1] ?? ''
  for (const group of ['Merchants','Shoppers','Help']) assert.ok(footer.includes(`<h3>${group}</h3>`))
  for (const link of ['/sign-in?mode=create','/sign-in','#merchant-setup','/store','/store/cart','/help/checkout','#studio-top']) {
    assert.ok(footer.includes(`href="${link}"`),`footer links to ${link}`)
  }
  const buyer = await page('/help/checkout')
  assert.equal(buyer.response.status, 200)
  assert.match(buyer.html, /Will I be charged or receive a delivery/)
  const missing = await page('/help/missing/chapter')
  assert.equal(missing.response.status, 404)
  assert.match(missing.html, /<h1>Guide not found<\/h1>/)
  assert.match(missing.html, /href="\/help">Browse the help center/)
})
