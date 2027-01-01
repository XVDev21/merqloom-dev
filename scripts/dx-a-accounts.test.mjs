// DX-A · shopper-first sign-in. Pure: the storefront modules run with stubbed neighbours, no network or database.
// Needs installed dependencies (run in the disposable dependency image; see docs/verification/DX-A-ACCOUNTS.md).
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync, readdirSync, readFileSync } from 'node:fs'

const root = new URL('../apps/storefront/', import.meta.url)
const storefront = createRequire(new URL('package.json', root))
const ts = storefront('typescript')
const React = storefront('react')
const { renderToStaticMarkup } = storefront('react-dom/server')

// Compiles one source file and resolves its imports from `modules`. With `loose`, anything not listed is an empty stand-in.
function load(path, modules = {}, { loose = false } = {}) {
  const file = new URL('src/' + path, root)
  assert.ok(existsSync(file), path + ' does not exist')
  const compiled = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions:{ module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true },
  })
  const exports = {}
  new Function('exports', 'require', 'module', compiled.outputText)(exports, name => {
    if (name.endsWith('/action-icon')) return { __esModule:true, default:() => null } // DX-LIGHT: icons are dx-light-icons' subject
    if (Object.hasOwn(modules, name)) return modules[name]
    if (name === 'react/jsx-runtime') return storefront('react/jsx-runtime')
    if (name === 'react') return React
    if (name === 'server-only') return {}
    if (name.endsWith('.css')) return { __esModule:true, default:new Proxy({}, { get:(_, key) => String(key) }) }
    assert.ok(loose, 'unexpected import ' + name + ' in ' + path)
    return { __esModule:true, default:() => null }
  }, { exports })
  return exports
}
const link = { __esModule:true, default:({ href, prefetch:_prefetch, ...rest }) => React.createElement('a', { href, ...rest }) }
class Redirect extends Error { constructor(to) { super('redirect ' + to); this.to = to } }
class NotFound extends Error {}
const navigation = (path = '/store', query = '') => ({
  redirect:to => { throw new Redirect(to) }, notFound:() => { throw new NotFound() },
  usePathname:() => path, useSearchParams:() => new URLSearchParams(query),
})
async function redirected(run) {
  try { await run() } catch (error) {
    if (error instanceof Redirect) return error.to
    throw error
  }
  return null
}
const environment = async (values, run) => {
  const saved = Object.fromEntries(Object.keys(values).map(name => [name, process.env[name]]))
  Object.assign(process.env, values)
  try { return await run() } finally {
    for (const [name, value] of Object.entries(saved)) value === undefined ? delete process.env[name] : process.env[name] = value
  }
}

const unsafe = ['https://evil.test', 'http:evil.test', '//evil.test', '/\\evil.test', '\\\\evil.test', 'javascript:alert(1)',
  'store', '', '/%2F%2Fevil.test', '/store/%2e%2e/onboarding', '/store/../sign-in', '/store\n/x', '/store?q=' + 'a'.repeat(600),
  '/store#x', undefined, null, 7, ['/store']]

test('a shopper returns only to a shopper page on this site', () => {
  const { shopperReturn } = load('app/store/account/return-path.ts')
  for (const path of ['/', '/store', '/store?q=desk+tray', '/store/desk-tray', '/store/desk-tray?variant=variant_01ABC',
    '/store/cart', '/store/checkout', '/store/confirmation', '/store/support', '/store/account', '/store/account/orders/order_01ABC']) {
    assert.equal(shopperReturn(path), path, path)
  }
  for (const path of [...unsafe, '/store/account/auth/login', '/store/account/auth/logout', '/sign-in', '/onboarding', '/app',
    '/merchant-auth/google', '/storefront']) {
    assert.equal(shopperReturn(path), undefined, String(path).slice(0, 60))
  }
})

test('a merchant returns only to a protected merchant page', () => {
  const { merchantReturn, signInFor } = load('app/(access)/sign-in/return-path.ts')
  for (const path of ['/onboarding', '/onboarding?edit=1', '/onboarding/presentation', '/onboarding/preview', '/onboarding/quote',
    '/onboarding/publish', '/onboarding/publish/versions', '/onboarding/publish/versions/12']) {
    assert.equal(merchantReturn(path), path, path)
  }
  for (const path of [...unsafe, '/sign-in', '/store', '/', '/onboarding?edit=2', '/onboarding/publish/versions/0',
    '/onboarding/other', '/onboardingx', '/onboarding/quote?next=//evil.test', '/app']) {
    assert.equal(merchantReturn(path), undefined, String(path).slice(0, 60))
  }
  assert.equal(signInFor('/onboarding/quote'), '/sign-in?return=%2Fonboarding%2Fquote')
  assert.equal(signInFor('/onboarding?edit=1'), '/sign-in?return=%2Fonboarding%3Fedit%3D1')
  assert.equal(signInFor('/onboarding'), '/sign-in', 'the default destination needs no parameter')
})

// The buyer auth handler with a stand-in SDK: it records what the SDK was asked and drives its callback.
function buyerAuthHarness() {
  const seen = { login:[], signedIn:'linked', error:null, returnTo:'/store/account' }
  const response = location => {
    const headers = new Headers(location ? { location } : {})
    return { status:303, headers, cookies:{ getAll:() => [], delete() {}, set() {} } }
  }
  class NextResponse {
    constructor(_body, init = {}) { Object.assign(this, response(), { status:init.status, headers:new Headers(init.headers) }) }
    static redirect(url) { return response(url.href) }
  }
  class NextRequest { constructor(url, init) { this.nextUrl = new URL(url); this.headers = init?.headers; this.cookies = { get() {} } } }
  class Auth0Client {
    constructor(options) { seen.options = options }
    async getSession() { return null }
    async middleware(request) {
      if (request.nextUrl.pathname.endsWith('/login')) {
        seen.login.push(request.nextUrl.searchParams)
        return response('https://buyer.example.test/authorize')
      }
      return seen.options.onCallback(seen.error, { returnTo:seen.returnTo },
        seen.error ? null : { user:{ sub:'fixture', email:'b@example.test' }, internal:{ sid:'sid', createdAt:1 } })
    }
  }
  const auth = load('app/store/account/auth0.ts', {
    'next/headers':{}, '../../active-session':{ otherActorHome:async () => null }, '@auth0/nextjs-auth0/server':{ Auth0Client }, 'node:async_hooks':storefront('node:async_hooks'),
    'next/server':{ NextRequest, NextResponse }, '../session':{ sessionCookie:'merqloom_checkout_session' },
    './ownership':{ buyerSignedIn:async () => seen.signedIn, buyerSignedOut:async () => false, buyerCancelled:async () => false },
    './return-path':load('app/store/account/return-path.ts'),
  })
  const call = path => environment({ APP_BASE_URL:'https://shop.example.test', AUTH0_DOMAIN:'buyer.example.test', AUTH0_CLIENT_ID:'c',
    AUTH0_CLIENT_SECRET:'s', AUTH0_SECRET:'a'.repeat(64) }, () => {
    const url = new URL(path, 'https://shop.example.test')
    return auth.handleBuyerAuth({ nextUrl:url, method:'GET', headers:new Headers({ host:url.host }), cookies:{ get() {} } })
  })
  return { seen, call }
}

test('sign-in passes a validated return page to the provider and falls back to the store', async () => {
  const { seen, call } = buyerAuthHarness()
  await call('/store/account/auth/login?returnTo=' + encodeURIComponent('/store/desk-tray?variant=variant_1'))
  await call('/store/account/auth/login?mode=signup&returnTo=' + encodeURIComponent('//evil.test'))
  await call('/store/account/auth/login')
  assert.equal(seen.login[0].get('returnTo'), '/store/desk-tray?variant=variant_1')
  assert.equal(seen.login[1].get('returnTo'), '/store')
  assert.equal(seen.login[1].get('screen_hint'), 'signup')
  assert.equal(seen.login[2].get('returnTo'), null, 'the account page keeps its own return')
  assert.equal(seen.options.session.cookie.path, '/', 'the store header must be able to read who is signed in')
})

// SETTINGS: account mode's hand-off and checkout sign in and return to the read-only cart review.
test('a sign-in from the account-mode hand-off returns to the cart review, unless the saved cart has something to say', async () => {
  const { seen, call } = buyerAuthHarness()
  await call('/store/account/auth/login?returnTo=%2Fstore%2Fcart%2Freview')
  await call('/store/account/auth/login?returnTo=' + encodeURIComponent('/store/cart/review/x'))
  assert.equal(seen.login[0].get('returnTo'), '/store/cart/review')
  assert.equal(seen.login[1].get('returnTo'), '/store', 'nothing else under the cart is a return page')
  const landing = async () => (await call('/store/account/auth/callback?code=x&state=y')).headers.get('location')
  seen.returnTo = '/store/cart/review'
  for (const [state, expected] of [['linked', '/store/cart/review'], [undefined, '/store/cart/review'],
    ['adopted', '/store/account/saved-cart'], ['retrieved', '/store/account/saved-cart'], ['conflict', '/store/account/saved-cart']]) {
    seen.signedIn = state
    assert.equal(await landing(), 'https://shop.example.test' + expected, String(state))
  }
})

test('after sign-in the shopper goes back, unless the account page has something to tell them', async () => {
  const { seen, call } = buyerAuthHarness()
  const landing = async () => (await call('/store/account/auth/callback?code=x&state=y')).headers.get('location')
  seen.returnTo = '/store/desk-tray'
  for (const [state, expected] of [['linked', '/store/desk-tray'], [undefined, '/store/desk-tray'], ['adopted', '/store/account/saved-cart'],
    ['retrieved', '/store/account/saved-cart'], ['conflict', '/store/account/saved-cart'], ['denied', '/store/account/saved-cart']]) {
    seen.signedIn = state
    assert.equal(await landing(), 'https://shop.example.test' + expected, String(state))
  }
  seen.signedIn = 'linked'
  seen.returnTo = 'https://evil.test/'
  assert.equal(await landing(), 'https://shop.example.test/store/account')
  seen.returnTo = '/store/desk-tray'
  seen.error = new Error('x')
  assert.equal(await landing(), 'https://shop.example.test/store/account?error=auth')
})

test('the header knows a signed-in shopper, and treats a signed-out, revoked or unreadable one as signed out', async () => {
  const state = { session:{ user:{ email:'b@example.test' }, internal:{ sid:'sid' } }, revoked:false, ownership:true, fail:false, auth:true }
  const { shopperEmail } = load('app/store/account/identity.ts', {
    'next/headers':{ cookies:async () => ({}) },
    './auth0':{ buyerAuth:() => state.auth ? { getSession:async () => { if (state.fail) throw new Error('x'); return state.session } } : null },
    './ownership':{ buyerRevoked:async () => state.revoked, ownershipEnabled:() => state.ownership },
  })
  assert.equal(await shopperEmail(), 'b@example.test')
  state.revoked = true
  assert.equal(await shopperEmail(), null)
  state.ownership = false
  assert.equal(await shopperEmail(), 'b@example.test', 'without ownership there is no revocation record to read')
  state.fail = true
  assert.equal(await shopperEmail(), null)
  state.fail = false; state.session = null
  assert.equal(await shopperEmail(), null)
  state.auth = false
  assert.equal(await shopperEmail(), null)
})

const menu = (props, path = '/store/cart', query = '') => {
  const { default:Panel } = load('app/components/account-menu-panel.tsx', {
    'next/link':link, 'next/navigation':navigation(path, query),
    '../store/account/return-path':load('app/store/account/return-path.ts'),
  })
  const html = renderToStaticMarkup(React.createElement(Panel, props))
  return { html, links:Object.fromEntries([...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/g)]
    .map(([, href, text]) => [text, href.replaceAll('&amp;', '&')])) }
}

test('signed out, the menu signs a shopper in and brings them back to this page', () => {
  const { links, html } = menu({ email:null, merchant:false })
  assert.deepEqual(links, {
    'Sign in':'/store/account/auth/login?returnTo=%2Fstore%2Fcart',
    'Create account':'/store/account/auth/login?mode=signup&returnTo=%2Fstore%2Fcart',
    'Your account':'/store/account',
    'Become a merchant':'/sign-in?mode=create',
    'Become a supplier':'/start/supplier',
  })
  assert.doesNotMatch(html, /Sign out|Signed in/)
  assert.match(html, /<summary[^>]*>Account<\/summary>/)
  assert.equal(menu({ email:null, merchant:false }, '/store', 'q=tray').links['Sign in'],
    '/store/account/auth/login?returnTo=%2Fstore%3Fq%3Dtray')
  assert.equal(menu({ email:null, merchant:false }, '/store/nope/deeper').links['Sign in'],
    '/store/account/auth/login?returnTo=%2Fstore', 'an unknown page falls back to the store')
})

test('signed in, the menu says who it is and offers sign out', () => {
  const { links, html } = menu({ email:'b@example.test', merchant:false })
  assert.match(html, /Signed in as b@example\.test/)
  assert.deepEqual(links, { 'Your account':'/store/account', 'Account security':'/store/account/security', 'Sign out':'/store/account/auth/logout', 'Become a supplier':'/start/supplier' })
})

test('a signed-in merchant is offered their shop instead of becoming a merchant', () => {
  const { links } = menu({ email:null, merchant:true })
  assert.equal(links['Shop setup'], '/onboarding')
  assert.equal(links['Become a merchant'], undefined)
})

test('the store header shows the account menu in every checkout mode', () => {
  for (const simulation of [true, false]) {
    const { default:Layout } = load('app/store/layout.tsx', {
      'next/link':link, '../components/account-menu':{ __esModule:true, default:() => React.createElement('i', { 'data-account-menu':'' }) },
      './checkout-mode':{ isSimulationCheckout:() => simulation }, '../components/appearance':{ Appearance:() => null },
      './add-to-cart':{ CartToasts:() => null }, './store-band':{ __esModule:true, default:() => null },
    }, { loose:true })
    const html = renderToStaticMarkup(React.createElement(Layout, null, 'x'))
    assert.match(html, /data-account-menu/, 'simulation ' + simulation)
  }
})

function orderPage({ buyer, failure }) {
  class StoreFailure extends Error { constructor(status) { super('x'); this.status = status } }
  const { default:OrderStatus } = load('app/store/account/orders/[id]/page.tsx', {
    'next/link':link, 'next/navigation':navigation(),
    '../../../buyer-session':{ readBuyer:async () => buyer, signInPath:next => '/store/account/sign-in?next=' + encodeURIComponent(next) },
    '../../../cart-native':{ StoreFailure, isStoreCurrency:() => true, money:String,
      native:async () => { if (failure) throw new StoreFailure(failure); return { order:{ display_id:1, total:'1', currency_code:'usd', state:{ key:'placed', label:'Placed' } } } } },
    '../../../supplier-config':{ supplierProofKey:() => 'pk_x' },
    // No Auth0 shopper here: these cases are the supplier-proof buyer's (the shopper's own are in dx-o-orders.test.mjs).
    '../../ownership':{ ownershipEnabled:() => false }, '../shopper':{ signedInShopper:async () => null },
  }, { loose:true })
  return (id = 'order_01') => OrderStatus({ params:Promise.resolve({ id }) })
}

test('a signed-out shopper on an order goes to sign-in and back; another shopper sees it is unavailable', async () => {
  const signIn = '/store/account/sign-in?next=%2Fstore%2Faccount%2Forders%2Forder_01'
  assert.equal(await redirected(orderPage({ buyer:null })), signIn)
  assert.equal(await redirected(orderPage({ buyer:{ access:{} }, failure:401 })), signIn, 'an expired buyer token')
  for (const failure of [403, 404]) {
    const html = renderToStaticMarkup(await orderPage({ buyer:{ access:{} }, failure })())
    assert.match(html, /Order unavailable/, String(failure))
    assert.doesNotMatch(html, /data-order-state/)
  }
  assert.match(renderToStaticMarkup(await orderPage({ buyer:{ access:{} } })()), /data-order-state="placed"/)
  assert.match(renderToStaticMarkup(await orderPage({ buyer:null })('nonsense')), /Order unavailable/)
})

const signedOut = { status:'signed-out' }
const merchantStubs = (path, depth) => {
  const session = { readActivation:async () => signedOut, readPresentation:async () => signedOut, publicationPage:async () => signedOut,
    quotePage:async () => signedOut, setupProofEnabled:() => true, presentationEnabled:() => true, publicationEnabled:() => true, quoteEnabled:() => true }
  return load(path, {
    'next/navigation':navigation(), 'next/link':link, [depth + 'session']:session,
    [depth + '../(access)/sign-in/return-path']:load('app/(access)/sign-in/return-path.ts'),
  }, { loose:true }).default
}

test('every protected merchant page sends a signed-out visitor to sign-in with its own address', async () => {
  const none = Promise.resolve({})
  const cases = [
    ['app/(merchant)/onboarding/page.tsx', '../', { searchParams:none }, '/sign-in'],
    ['app/(merchant)/onboarding/page.tsx', '../', { searchParams:Promise.resolve({ edit:'1' }) }, '/sign-in?return=%2Fonboarding%3Fedit%3D1'],
    ['app/(merchant)/onboarding/presentation/page.tsx', '../../', { searchParams:none }, '/sign-in?return=%2Fonboarding%2Fpresentation'],
    ['app/(merchant)/onboarding/quote/page.tsx', '../../', { searchParams:none }, '/sign-in?return=%2Fonboarding%2Fquote'],
    ['app/(merchant)/onboarding/publish/page.tsx', '../../', { params:none, searchParams:none }, '/sign-in?return=%2Fonboarding%2Fpublish'],
    ['app/(merchant)/onboarding/publish/page.tsx', '../../', { params:Promise.resolve({ history:'list' }), searchParams:none },
      '/sign-in?return=%2Fonboarding%2Fpublish%2Fversions'],
    ['app/(merchant)/onboarding/publish/page.tsx', '../../', { params:Promise.resolve({ number:'3' }), searchParams:none },
      '/sign-in?return=%2Fonboarding%2Fpublish%2Fversions%2F3'],
  ]
  for (const [path, depth, props, expected] of cases) {
    assert.equal(await redirected(() => merchantStubs(path, depth)(props)), expected, path + ' ' + expected)
  }
  const preview = load('app/(preview)/onboarding/preview/page.tsx', {
    'next/navigation':navigation(), '../../../(merchant)/session':{ presentationEnabled:() => true, readPresentation:async () => signedOut, publicationEnabled:() => false },
    '../../../(access)/sign-in/return-path':load('app/(access)/sign-in/return-path.ts'),
  }, { loose:true }).default
  assert.equal(await redirected(() => preview({ searchParams:none })), '/sign-in?return=%2Fonboarding%2Fpreview')
})

function actions(accept) {
  const calls = []
  const exported = load('app/(merchant)/actions.ts', {
    '../entry-guard':{ merchantEntryElsewhere:async () => null },
    'next/cache':{ revalidatePath() {} }, 'next/navigation':navigation(),
    './session':{ readApplicant:async () => null, enterApplicant:async (...args) => { calls.push(args); return accept }, leaveApplicant:async () => {}, saveActivation:async () => ({}),
      postPresentation:async () => null, presentationEnabled:() => true, readPresentation:async () => null },
    '../(access)/sign-in/return-path':load('app/(access)/sign-in/return-path.ts'),
  }, { loose:true })
  const submit = (fields, register = false) => {
    const form = new FormData()
    for (const [name, value] of Object.entries({ email:'m@example.test', password:'long-enough-password', ...fields })) form.set(name, value)
    return redirected(() => exported.submitApplicant(register, form))
  }
  return { submit }
}

test('after signing in the merchant lands on the page they asked for, and never off this site', async () => {
  assert.equal(await actions(true).submit({ return:'/onboarding/quote' }), '/onboarding/quote')
  assert.equal(await actions(true).submit({ return:'//evil.test' }), '/onboarding')
  assert.equal(await actions(true).submit({}), '/onboarding')
  assert.equal(await actions(false).submit({ return:'/onboarding/quote' }), '/sign-in?return=%2Fonboarding%2Fquote&error=credentials')
  assert.equal(await actions(false).submit({ return:'/onboarding/quote' }, true),
    '/sign-in?mode=create&return=%2Fonboarding%2Fquote&error=credentials')
  assert.equal(await actions(false).submit({ return:'https://evil.test' }), '/sign-in?error=credentials')
  assert.equal(await actions(true).submit({ email:'bad', return:'/onboarding/quote' }), '/sign-in?return=%2Fonboarding%2Fquote&error=fields')
})

test('the sign-in links keep the return page across the Sign in / Create account switch', () => {
  const { entryUrl } = load('app/(merchant)/entry-switch.tsx', {
    '../store/pending-button':{ __esModule:true, default:() => null },
  })
  assert.equal(entryUrl('sign-in'), '/sign-in')
  assert.equal(entryUrl('create', '/onboarding/quote'), '/sign-in?mode=create&return=%2Fonboarding%2Fquote')
  assert.equal(entryUrl('sign-in', '/onboarding/quote'), '/sign-in?return=%2Fonboarding%2Fquote')
})

test('the sign-in page and form carry only a protected merchant page', async () => {
  const returnPath = load('app/(access)/sign-in/return-path.ts')
  const { default:SignIn } = load('app/(access)/sign-in/page.tsx', { '../../(merchant)/access-form':{ AccessForm:() => null }, './return-path':returnPath })
  const back = async value => (await SignIn({ searchParams:Promise.resolve({ return:value }) })).props.back
  assert.equal(await back('/onboarding/quote'), '/onboarding/quote')
  assert.equal(await back('//evil.test'), undefined)
  assert.equal(await back(['/onboarding/quote', '//evil.test']), undefined)

  const { EntryPanel } = load('app/(merchant)/entry-switch.tsx', { '../store/pending-button':{ __esModule:true, default:() => null } })
  const panel = back => renderToStaticMarkup(React.createElement(EntryPanel, { initial:'sign-in', back, signIn:'/a', create:'/b', social:null }))
  assert.match(panel('/onboarding/quote'), /<input type="hidden" name="return" value="\/onboarding\/quote"\/>/)
  assert.match(panel('/onboarding/quote'), /href="\/sign-in\?mode=create&amp;return=%2Fonboarding%2Fquote"/)
  assert.doesNotMatch(panel(undefined), /name="return"/)
})

test('no merchant or preview code reads the shopper sign-in', () => {
  const sources = ['app/(merchant)', 'app/(preview)'].flatMap(folder => readdirSync(new URL('src/' + folder, root), { recursive:true })
    .filter(name => /\.tsx?$/.test(name)).map(name => folder + '/' + name))
  assert.ok(sources.length > 20, 'the merchant sources were found')
  for (const path of sources) {
    const source = readFileSync(new URL('src/' + path, root), 'utf8')
    assert.doesNotMatch(source, /merqloom_store_account|store\/account\/(?:auth0|identity|ownership)|buyerAuth|shopperEmail/, path)
  }
})

test('an assigned merchant is told the operator signs in separately, with no way into Admin', async () => {
  const { default:Onboarding } = load('app/(merchant)/onboarding/page.tsx', {
    'next/navigation':navigation(), 'next/link':link,
    '../session':{ readActivation:async () => ({ status:'assigned', name:'Shop', storeName:'Store', email:'m@example.test', revision:1 }),
      presentationEnabled:() => false, setupProofEnabled:() => true, quoteSummaryView:async () => null },
    '../../(access)/sign-in/return-path':load('app/(access)/sign-in/return-path.ts'),
  }, { loose:true })
  const html = renderToStaticMarkup(await Onboarding({ searchParams:Promise.resolve({}) }))
  assert.match(html, /Your operator manages your products with a separate operator sign-in\./)
  assert.doesNotMatch(html, /href="[^"]*\/(?:app|admin)(?:\/|")|\bAdmin\b/)
})

test('the account page offers only the providers that are configured', async () => {
  const page = async connections => {
    const { default:AccountPage } = load('app/store/account/page.tsx', {
      'next/navigation':navigation(), '../../active-session':{ otherActorHome:async () => null },
      'next/link':link, './auth0':{ buyerAuth:() => ({ getSession:async () => null }), socialConnections:() => connections,
        buyerRoutes:{ login:'/store/account/auth/login', logout:'/store/account/auth/logout' } },
      './ownership':{ ownershipEnabled:() => false },
      './entry-panel':{ __esModule:true, default:({ children }) => React.createElement('section', null, children), entryView:state => state },
    }, { loose:true })
    return renderToStaticMarkup(await AccountPage({ searchParams:Promise.resolve({}) }))
  }
  const none = await page({})
  assert.doesNotMatch(none, /Continue with (Google|Apple)|provider=|Unavailable|<button/)
  assert.match(none, /Sign in/)
  const google = await page({ google:'google-oauth2' })
  assert.match(google, /href="\/store\/account\/auth\/login\?provider=google"[^>]*>Continue with Google</)
  assert.doesNotMatch(google, /Apple/)
})

test('password help requests the hosted login prompt without a social connection', async () => {
  const { seen, call } = buyerAuthHarness()
  await call('/store/account/auth/login?mode=reset&provider=google')
  await call('/store/account/auth/login')
  assert.equal(seen.login[0].get('prompt'), 'login')
  assert.equal(seen.login[0].get('connection'), null)
  assert.equal(seen.login[1].get('prompt'), null)
})

test('profile maps only shared fields and the supported issuer identities', () => {
  const { settingsProfile } = load('app/store/account/settings-profile.ts')
  for (const [sub, provider] of [['google-oauth2|one','google'],['apple|two','apple'],['auth0|three','password'],['custom|four','other']]) {
    assert.deepEqual(settingsProfile({sub, email:'person@example.test', name:'   Test Person ', email_verified:false, sid:'private'}, true),
      {name:'Test Person', email:'person@example.test', provider, emailVerified:false, orders:true})
  }
  const sparse = settingsProfile({sub:'other', name:' ', email_verified:'true'}, false)
  assert.equal(sparse.emailVerified, undefined)
  assert.equal(sparse.name, undefined)
  assert.equal(sparse.orders, false)
})

test('the account shows settings without reading products and suppresses a revoked identity', async () => {
  for (const proof of [true, false]) for (const revoked of proof ? [true,false] : [false]) {
    const session = { user:{sub:'google-oauth2|one', email:'person@example.test'}, internal:{sid:'one'} }
    const page = load('app/store/account/page.tsx', {
      'next/navigation':navigation(), '../../active-session':{ otherActorHome:async () => null },
      'next/link':link,
      './auth0':{ buyerAuth:() => ({getSession:async () => session}), buyerRoutes:{login:'/login',logout:'/logout'}, socialConnections:() => ({}) },
      './ownership':{ ownershipEnabled:() => proof, buyerAccountExpired:async () => false, buyerRevoked:async () => revoked,
        shopperProfile:async () => 'unavailable' },
      '../session':{ readSession:async () => { assert.ok(proof); return {} } },
      './addresses':{ addressBook:async () => 'refused' },
      './account-frame':{ __esModule:true, default:({ children }) => children },
      './settings-profile':load('app/store/account/settings-profile.ts'),
      './settings-panel':{__esModule:true,profileQuery:() => ({fields:[]}),default:({profile}) => React.createElement('section',null,profile.email)},
    }, {loose:true}).default
    const html = renderToStaticMarkup(await page({searchParams:Promise.resolve({})}))
    assert.equal(html.includes('person@example.test'), !revoked)
    assert.doesNotMatch(html, /cart|product|subtotal|checkout/i)
  }
})

// PROFILE: the page reads the saved details for the current sign-in only, and anything short of a record is the read-only state.
test('the account page loads saved details after its guards, and passes only known query words', async () => {
  const saved = { firstName:'Test', lastName:'Person', phone:'', work:'none', company:'', address:null }
  for (const [name, options, expected] of [
    ['saved record', { answer:{ profile:saved } }, saved], ['unavailable', { answer:'unavailable' }, null], ['invalid', { answer:'invalid' }, null],
    ['failing read', { answer:new Error('x') }, null], ['ownership off', { proof:false }, null], ['revoked', { revoked:true }, undefined],
  ]) {
    const { proof = true, revoked = false, answer } = options, calls = [], shown = []
    const session = { user:{sub:'google-oauth2|one', email:'person@example.test'}, internal:{sid:'one'} }
    const page = load('app/store/account/page.tsx', {
      'next/navigation':navigation(), '../../active-session':{ otherActorHome:async () => null },
      'next/link':link,
      './auth0':{ buyerAuth:() => ({getSession:async () => session}), buyerRoutes:{login:'/login',logout:'/logout'}, socialConnections:() => ({}) },
      './ownership':{ ownershipEnabled:() => proof, buyerAccountExpired:async () => false, buyerRevoked:async () => revoked,
        shopperProfile:async (...args) => { calls.push(args); if (answer instanceof Error) throw answer; return answer } },
      '../session':{ readSession:async () => ({}) },
      './addresses':{ addressBook:async () => 'refused' },
      './account-frame':{ __esModule:true, default:({ children }) => children },
      './settings-profile':load('app/store/account/settings-profile.ts'),
      './settings-panel':{__esModule:true,profileQuery:(profile, fields) => ({ status:profile, fields }),
        default:({details}) => { shown.push(details); return React.createElement('section') }},
    }, {loose:true}).default
    renderToStaticMarkup(await page({searchParams:Promise.resolve({ profile:'invalid', fields:'phone' })}))
    assert.deepEqual(calls, expected === undefined || !proof ? [] : [[{sub:session.user.sub, sid:'one'}, {purpose:'profile'}]], name)
    assert.deepEqual(shown, expected === undefined ? [] : [{ profile:expected, status:'invalid', fields:'phone' }], name)
  }
})
