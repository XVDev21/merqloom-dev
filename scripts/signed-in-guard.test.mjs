// SIGNED-IN-GUARD · no sign-in or sign-up while a session is active. Compiles the real sources; stores and providers are stand-ins.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const root = new URL('../apps/storefront/', import.meta.url)
const storefront = createRequire(new URL('package.json', root))
const ts = storefront('typescript'), React = storefront('react')
const { renderToStaticMarkup } = storefront('react-dom/server')
const server = storefront('next/server')
const hash = value => createHash('sha256').update(value).digest('hex')

function load(path, modules) {
  const file = new URL('src/' + path, root)
  assert.ok(existsSync(file), path + ' does not exist')
  const js = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions:{ module:ts.ModuleKind.CommonJS,
    target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true } }).outputText
  const exports = {}
  new Function('exports', 'require', 'module', js)(exports, name => {
    if (name.endsWith('/action-icon')) return { __esModule:true, default:() => null }
    if (Object.hasOwn(modules, name)) return modules[name]
    if (name === 'react/jsx-runtime') return storefront(name)
    if (name === 'react') return React
    if (name.endsWith('.css')) return { __esModule:true, default:new Proxy({}, { get:(_, key) => String(key) }) }
    if (name === 'server-only') return {}
    assert.fail('unexpected import ' + name + ' in ' + path)
  }, { exports })
  return exports
}

const shop = 'https://shop.example.test'
Object.assign(process.env, { APP_BASE_URL:shop, AUTH0_DOMAIN:'buyer.example.test', AUTH0_CLIENT_ID:'c', AUTH0_CLIENT_SECRET:'s',
  AUTH0_SECRET:'a'.repeat(64) })
const active = { user:{ sub:'auth0|one', email:'one@example.test' }, internal:{ sid:'sid-1' } }

// The buyer sign-in handler with its real code; `state` is what the stores answer.
function buyer({ session = active, ownership = true, revoked = false, browser = {}, broken } = {}) {
  const seen = { middleware:[] }
  class Auth0Client {
    async getSession() { if (broken === 'sdk') throw new Error('unreadable'); return session }
    async middleware(request) {
      seen.middleware.push(request.nextUrl.pathname + request.nextUrl.search)
      return server.NextResponse.redirect('https://buyer.example.test/authorize', 307)
    }
  }
  const read = async () => { if (broken === 'store') throw new Error('unreadable'); return browser }
  const module = load('app/store/account/auth0.ts', {
    '@auth0/nextjs-auth0/server':{ Auth0Client }, 'node:async_hooks':storefront('node:async_hooks'), 'next/server':server,
    '../session':{ sessionCookie:'merqloom_session', browserSession:read, readSession:read },
    './ownership':{ buyerSignedIn:async () => 'linked', buyerSignedOut:async () => false, buyerCancelled:async () => false,
      ownershipEnabled:() => ownership, buyerRevoked:async sid => { assert.equal(sid, 'sid-1'); return revoked }, buyerSubject:hash },
    './return-path':load('app/store/account/return-path.ts', {}),
  })
  const call = path => module.handleBuyerAuth(new server.NextRequest(shop + path, { headers:{ host:'shop.example.test' } }))
  return { seen, call, module }
}
const starts = ['', '?mode=signup', '?provider=google', '?provider=apple', '?mode=signup&provider=google']

test('signed in: no login, sign-up or social start reaches the provider; the answer is a private 303 to the account', async () => {
  for (const query of starts) {
    const { seen, call } = buyer()
    const response = await call('/store/account/auth/login' + query)
    assert.equal(response.status, 303, query)
    assert.equal(response.headers.get('location'), shop + '/store/account', query)
    assert.equal(response.headers.get('cache-control'), 'private, no-store', query)
    assert.deepEqual(seen.middleware, [], query)
  }
})

test('signed in: a safe return page is honoured and anything else goes to the account', async () => {
  const to = async value => (await buyer().call('/store/account/auth/login?returnTo=' + encodeURIComponent(value))).headers.get('location')
  assert.equal(await to('/store/cart/review'), shop + '/store/cart/review')
  assert.equal(await to('/store/desk-tray?variant=variant_1'), shop + '/store/desk-tray?variant=variant_1')
  for (const value of ['https://evil.test', '//evil.test', '/store/account/auth/login', '/sign-in', '/store/account/sign-in']) {
    assert.equal(await to(value), shop + '/store/account', value)
  }
})

test('Change password keeps reaching the hosted form while signed in', async () => {
  const { seen, call } = buyer()
  const response = await call('/store/account/auth/login?mode=reset')
  assert.equal(response.headers.get('location'), 'https://buyer.example.test/authorize')
  assert.match(seen.middleware[0], /prompt=login/)
})

const expiry = { token:'t', subject:hash('auth0|one'), signIn:hash('sid-1') }
test('signed out, ended or doubtful: the normal sign-in flow runs', async () => {
  for (const [name, options] of Object.entries({
    'signed out':{ session:null }, revoked:{ revoked:true },
    expired:{ browser:{ expired:true, expiredAccount:expiry } },
    'expired with no sign-in recorded':{ browser:{ expiredAccount:{ token:'t', subject:hash('auth0|one') } } },
    'expiry notice pending':{ browser:{ session:{ entry:'expired' } } },
    'linked to another account':{ browser:{ session:{ account:{ subject:hash('auth0|two') } } } },
    'unreadable sign-in':{ broken:'sdk' }, 'unreadable store':{ broken:'store' },
  })) {
    const { seen, call } = buyer(options)
    const response = await call('/store/account/auth/login')
    assert.equal(response.headers.get('location'), 'https://buyer.example.test/authorize', name)
    assert.equal(seen.middleware.length, 1, name)
  }
})

test('an older expiry does not end a newer sign-in, and a cancelled attempt ends nothing', async () => {
  for (const browser of [{ expiredAccount:{ ...expiry, signIn:hash('sid-0') } }, { expiredAccount:{ ...expiry, subject:hash('auth0|two') } },
    { session:{ entry:'cancelled', account:{ subject:hash('auth0|one') } } }]) {
    const { seen, call } = buyer({ browser })
    assert.equal((await call('/store/account/auth/login')).status, 303)
    assert.deepEqual(seen.middleware, [])
  }
  const off = buyer({ ownership:false, broken:'store' })
  assert.equal((await off.call('/store/account/auth/login')).status, 303, 'with ownership off the sign-in alone decides')
})

// The supplier-proof sign-in page and its form. Their pages send a shopper back to sign-in, so the answer is always the account.
class Redirect extends Error { constructor(to) { super(to); this.to = to } }
const page = signedIn => load('app/store/account/sign-in/page.tsx', {
  'next/link':{ __esModule:true, default:props => React.createElement('a', props) },
  'next/navigation':{ notFound:() => { throw new Error('404') }, redirect:to => { throw new Redirect(to) } },
  '../auth0':{ activeShopper:async () => signedIn }, '../../buyer-session':{ buyerReturn:() => '/store' },
  '../../pending-button':{ __esModule:true, default:({ children }) => React.createElement('button', null, children) },
  '../../supplier-config':{ supplierProofKey:() => 'pk_test' },
}).default

test('signed in: the sign-in page redirects to the account, whatever it was asked to return to', async () => {
  for (const next of [undefined, '/store/checkout', '/store/account/orders/order_1', 'https://evil.test']) {
    await assert.rejects(page(true)({ searchParams:Promise.resolve({ next }) }), error => error.to === '/store/account', String(next))
  }
  assert.match(renderToStaticMarkup(await page(false)({ searchParams:Promise.resolve({}) })), /<form/)
})

test('signed in: the sign-in form post signs nobody in and answers a 303 to the account', async () => {
  for (const signedIn of [true, false]) {
    const calls = []
    const action = load('app/store/account/sign-in/action/route.ts', {
      'next/server':server, '../../auth0':{ activeShopper:async () => signedIn },
      '../../../body-limit':{ readCappedForm:async () => new Map([['email', 'a@example.test'], ['password', 'x'], ['next', '/store']]) },
      '../../../buyer-session':{ buyerReturn:() => '/store', signInPath:() => '/store/account/sign-in?next=%2Fstore',
        signInBuyer:async () => { calls.push('sign-in'); return true } },
      '../../../form-security':{ privateResponse:status => ({ status }), sameOrigin:() => true,
        redirectForm:(_request, to) => ({ status:303, to }) },
      '../../../supplier-config':{ supplierProofKey:() => 'pk_test' },
    })
    const response = await action.POST({})
    assert.deepEqual([response.status, response.to], [303, signedIn ? '/store/account' : '/store'])
    assert.deepEqual(calls, signedIn ? [] : ['sign-in'])
  }
})

// The actors stay separate: each guard reads its own session alone.
test('a merchant entry page redirects for a merchant session only, and never reads the shopper', async () => {
  const form = current => load('app/(merchant)/access-form.tsx', {
    'next/navigation':{ redirect:to => { throw new Redirect(to) } }, './session':{ readApplicant:async () => current },
    './actions':{ submitApplicant:() => {} }, './entry-switch':{ EntryPanel:() => null },
    './google-config':{ merchantGoogleEnabled:() => false },
  }).AccessForm
  for (const register of [false, true]) {
    await assert.rejects(form({ id:'a', email:'m@example.test' })({ register }), error => error.to === '/onboarding')
    assert.ok(await form(null)({ register }), 'a shopper session changes nothing here')
  }
})

test('the shopper guard never reads the merchant session', () => {
  for (const file of ['app/store/account/auth0.ts', 'app/store/account/sign-in/page.tsx', 'app/store/account/sign-in/action/route.ts']) {
    assert.doesNotMatch(readFileSync(new URL('src/' + file, root), 'utf8'), /readApplicant|applicant|\(merchant\)/, file)
  }
})

test('the header offers no sign-in or create account while a shopper is signed in', () => {
  const menu = load('app/components/account-menu-panel.tsx', {
    'next/link':{ __esModule:true, default:({ prefetch:_, ...props }) => React.createElement('a', props) },
    'next/navigation':{ usePathname:() => '/store', useSearchParams:() => new URLSearchParams() },
    '../store/account/return-path':load('app/store/account/return-path.ts', {}),
  }).default
  const html = renderToStaticMarkup(React.createElement(menu, { email:'one@example.test', merchant:false, orders:false }))
  assert.doesNotMatch(html, /auth\/login|>Sign in<|>Create account</)
})
