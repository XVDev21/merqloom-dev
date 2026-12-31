// SETTINGS (S): account mode ends at the signed-in cart. A guest's hand-off and a non-simulation checkout lead to sign-in,
// which returns to the read-only review; a current sign-in goes straight there. Offline: real modules, stand-in session.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, normalize } from 'node:path'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript')
const found = path => ['.ts', '.tsx'].map(end => path + end).find(file => existsSync(new URL('src/' + file, storefront)))
const source = path => readFileSync(new URL('src/' + path, storefront), 'utf8')

function compile(path, stubs) {
  const js = ts.transpileModule(source(path), { compilerOptions:{ module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true } }).outputText
  const loaded = { exports:{} }
  new Function('require', 'module', 'exports', js)(id => {
    if (id === 'react' || id === 'react/jsx-runtime') return load(id)
    if (id in stubs) return stubs[id]
    const target = found(normalize(join(dirname(path), id)))
    assert.ok(target, `${path}: no stand-in for ${id}`)
    return compile(target, stubs)
  }, loaded, loaded.exports)
  return loaded.exports
}

const review = '/store/cart/review'
const reviewSignIn = '/store/account/auth/login?returnTo=%2Fstore%2Fcart%2Freview'

test('a sign-in may return to the cart review, and to nothing else under the cart', () => {
  const { shopperReturn, reviewPath, reviewSignInPath } = compile('app/store/account/return-path.ts', {})
  assert.equal(reviewPath, review)
  assert.equal(reviewSignInPath, reviewSignIn)
  for (const path of [review, '/store/cart', '/store/desk-tray']) assert.equal(shopperReturn(path), path, path)
  for (const path of ['/store/cart/review/x', '/store/cart/other', '/store/cart/review/../../account', '//evil.test/store/cart/review',
    'https://evil.test/store/cart/review', '/store/account/saved-cart']) assert.equal(shopperReturn(path), undefined, path)
})

function reviewPathWith({ auth = true, session = { internal:{ sid:'sid' } }, ownership = false, revoked = false, fails = false } = {}) {
  const asked = []
  const { accountReviewPath } = compile('app/store/account/review-path.ts', {
    'server-only':{}, 'next/headers':{ cookies:async () => ({}) },
    './auth0':{ buyerAuth:() => auth ? { getSession:async () => { if (fails) throw new Error('read'); return session } } : null },
    './ownership':{ ownershipEnabled:() => ownership, buyerRevoked:async sid => { asked.push(sid); return revoked } },
  })
  return { accountReviewPath, asked }
}

test('a current sign-in goes to the review; no sign-in, a revoked one or an unreadable one signs in first', async () => {
  assert.equal(await reviewPathWith().accountReviewPath(), review)
  assert.equal(await reviewPathWith({ ownership:true }).accountReviewPath(), review)
  assert.equal(await reviewPathWith({ session:null }).accountReviewPath(), reviewSignIn)
  assert.equal(await reviewPathWith({ auth:false }).accountReviewPath(), reviewSignIn)
  assert.equal(await reviewPathWith({ fails:true }).accountReviewPath(), reviewSignIn)
  const revoked = reviewPathWith({ ownership:true, revoked:true })
  assert.equal(await revoked.accountReviewPath(), reviewSignIn)
  assert.deepEqual(revoked.asked, ['sid'])
  const plain = reviewPathWith({ revoked:true })
  assert.equal(await plain.accountReviewPath(), review, 'without the proof there is no revocation list to ask')
  assert.deepEqual(plain.asked, [])
})

class Redirect extends Error { constructor(to) { super('redirect'); this.to = to } }

test('account-mode checkout sends the shopper to the review path, before any session or cart read', async () => {
  const reads = []
  const page = compile('app/store/checkout/page.tsx', {
    'next/navigation':{ redirect:to => { throw new Redirect(to) } },
    '../checkout-mode':{ isSimulationCheckout:() => false },
    '../account/review-path':{ accountReviewPath:async () => 'chosen-path' },
    '../session':{ readSession:async () => { reads.push('session') }, browserSessionActive:async () => true },
    '../buyer-session':{ buyerForCart:async () => reads.push('buyer'), getSessionCart:async () => reads.push('cart'), signInPath:() => '/sign-in' },
    'next/link':{}, '../../components/action-icon':{}, '../cart-native':{}, '../order-totals':{}, '../receipt-lines':{},
    '../transaction.module.css':{}, '../pending-button':{}, '../store.module.css':{},
    './checkout-form':{}, '../test-mode-notice':{}, './validation':{}, '../catalog':{}, '../cart/price-change':{},
  }).default
  const error = await page({ searchParams:Promise.resolve({}) }).catch(error => error)
  assert.ok(error instanceof Redirect, 'checkout redirects')
  assert.equal(error.to, 'chosen-path')
  assert.deepEqual(reads, [])
})

test('the account-mode checkout action and the guest hand-off use the same destinations', () => {
  const action = source('app/store/checkout/action/route.ts')
  assert.match(action, /if \(!isSimulationCheckout\(\)\) return redirectForm\(request, await accountReviewPath\(\)\)/)
  assert.doesNotMatch(action, /redirectForm\(request, '\/store\/account'\)/)
  const cart = source('app/store/cart/page.tsx')
  assert.ok(cart.includes(`<a className={view.action} href="${reviewSignIn}"><ActionIcon name="forward"/>Continue to your account</a>`),
    'the guest hand-off is a plain link to sign-in returning to the review')
  assert.doesNotMatch(cart, /href=\{simulation \? '\/store\/checkout' : '\/store\/account'\}/)
})

test('a saved cart found at sign-in is answered as retrieved, and the callback shows every non-linked answer on the saved cart', () => {
  const ownership = source('app/store/account/ownership.ts')
  assert.match(ownership, /return next\.state === 'linked' && next\.retrieved \? 'retrieved' as const : next\.state/)
  const auth = source('app/store/account/auth0.ts')
  assert.match(auth, /if \(state && state !== 'linked'\) response\.headers\.set\('Location', new URL\(savedCartPath, base\)\.href\)/)
})
