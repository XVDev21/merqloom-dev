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
    '../../active-session':{ otherActorHome:async () => null },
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

// The supplier-proof buyer is its own actor: only that buyer's live session, matching this browser's cart, blocks its sign-in.
class Redirect extends Error { constructor(to) { super(to); this.to = to } }
function supplier({ cartBuyer = 'cus_1', signedIn = 'cus_1', broken } = {}) {
  return load('app/store/account/sign-in/active-supplier.ts', {
    '../../session':{ readSession:async () => { if (broken) throw new Error('x'); return { session:cartBuyer ? { supplierBuyerId:cartBuyer } : {} } } },
    '../../buyer-session':{ readBuyer:async () => signedIn ? { customer:{ id:signedIn } } : null },
  })
}
// Neither file may import the Auth0 sign-in: an unexpected import fails the load.
const page = guard => load('app/store/account/sign-in/page.tsx', {
  'next/link':{ __esModule:true, default:props => React.createElement('a', props) },
  'next/navigation':{ notFound:() => { throw new Error('404') }, redirect:to => { throw new Redirect(to) } },
  './active-supplier':guard, '../../buyer-session':{ buyerReturn:() => '/store' },
  '../../pending-button':{ __esModule:true, default:({ children }) => React.createElement('button', null, children) },
  '../../supplier-config':{ supplierProofKey:() => 'pk_test' },
  '../../../active-session':{ otherActorHome:async () => null }, '../auth0':{ shopperActive:async () => false },
}).default
async function post(guard) {
  const calls = []
  const action = load('app/store/account/sign-in/action/route.ts', {
    'next/server':server, '../active-supplier':guard,
    '../../../../active-session':{ otherActorHome:async () => null }, '../../auth0':{ shopperActive:async () => false },
    '../../../body-limit':{ readCappedForm:async () => new Map([['email', 'a@example.test'], ['password', 'x'], ['next', '/store']]) },
    '../../../buyer-session':{ buyerReturn:() => '/store', signInPath:() => '/store/account/sign-in?next=%2Fstore',
      signInBuyer:async () => { calls.push('sign-in'); return true } },
    '../../../form-security':{ privateResponse:status => ({ status }), sameOrigin:() => true,
      redirectForm:(_request, to) => ({ status:303, to }) },
    '../../../supplier-config':{ supplierProofKey:() => 'pk_test' },
  })
  const response = await action.POST({})
  return { status:response.status, to:response.to, calls }
}

test('the supplier buyer already signed in for this cart: page and form go to the cart and sign nobody in', async () => {
  for (const next of [undefined, '/store/checkout', '/store/account/orders/order_1']) {
    await assert.rejects(page(supplier())({ searchParams:Promise.resolve({ next }) }), error => error.to === '/store/cart', String(next))
  }
  assert.deepEqual(await post(supplier()), { status:303, to:'/store/cart', calls:[] })
})

test('a doubtful supplier session can still reach and use supplier sign-in (no other actor active)', async () => {
  for (const [name, options] of Object.entries({ 'Auth0 shopper with no supplier cart':{ cartBuyer:null, signedIn:null },
    'supplier sign-in ended':{ signedIn:null }, 'signed in as another buyer than the cart':{ signedIn:'cus_2' }, unreadable:{ broken:true } })) {
    assert.match(renderToStaticMarkup(await page(supplier(options))({ searchParams:Promise.resolve({}) })), /<form/, name)
    assert.deepEqual(await post(supplier(options)), { status:303, to:'/store', calls:['sign-in'] }, name)
  }
})

// The actors stay separate: each guard reads its own session alone.
test('a merchant entry page redirects a merchant session to the workspace; other actors are covered by the cross-actor tests', async () => {
  const form = current => load('app/(merchant)/access-form.tsx', {
    'next/navigation':{ redirect:to => { throw new Redirect(to) } }, './session':{ readApplicant:async () => current },
    './actions':{ submitApplicant:() => {} }, './entry-switch':{ EntryPanel:() => null },
    './google-config':{ merchantGoogleEnabled:() => false }, '../entry-guard':{ merchantEntryElsewhere:async () => null },
  }).AccessForm
  for (const register of [false, true]) {
    await assert.rejects(form({ id:'a', email:'m@example.test' })({ register }), error => error.to === '/onboarding')
    assert.ok(await form(null)({ register }), 'no session: the form')
  }
})

test('the merchant form signs nobody in or up while an applicant is signed in', async () => {
  for (const [name, current, broken] of [['merchant signed in', { id:'a' }], ['no merchant session', null], ['unreadable', null, true]]) {
    for (const register of [false, true]) {
      const calls = []
      const actions = load('app/(merchant)/actions.ts', {
        'next/cache':{ revalidatePath() {} }, 'next/navigation':{ redirect:to => { throw new Redirect(to) } },
        './session':{ readApplicant:async () => { if (broken) throw new Error('x'); return current },
          enterApplicant:async () => { calls.push(register); return true }, leaveApplicant:async () => {}, saveActivation:async () => ({}) },
        '../(access)/sign-in/return-path':load('app/(access)/sign-in/return-path.ts', {}),
        './onboarding/presentation/view':{}, '../entry-guard':{ merchantEntryElsewhere:async () => null },
      })
      const form = new Map([['email', 'm@example.test'], ['password', 'long-enough-password'], ['return', '/onboarding/quote']])
      await assert.rejects(actions.submitApplicant(register, form), error => error.to === '/onboarding/quote', name)
      assert.equal(calls.length, current ? 0 : 1, name)
    }
  }
})

test('the merchant sign-in and create page hands the mode to the guarded form', async () => {
  const AccessForm = () => null
  const entry = load('app/(access)/sign-in/page.tsx', { '../../(merchant)/access-form':{ AccessForm }, './return-path':load('app/(access)/sign-in/return-path.ts', {}) })
  for (const mode of [undefined, 'create']) {
    const element = await entry.default({ searchParams:Promise.resolve({ mode }) })
    assert.deepEqual([element.type, element.props.register], [AccessForm, mode === 'create'])
  }
})

// The page and the form it renders, together: nothing of the form is drawn for a current applicant.
test('opening the merchant sign-in or create page while signed in redirects to the workspace or the return page', async () => {
  const returnPath = load('app/(access)/sign-in/return-path.ts', {})
  const open = async (current, query) => {
    const AccessForm = load('app/(merchant)/access-form.tsx', {
      'next/navigation':{ redirect:to => { throw new Redirect(to) } }, './session':{ readApplicant:async () => current },
      './actions':{ submitApplicant:() => {} }, './entry-switch':{ EntryPanel:() => null },
      './google-config':{ merchantGoogleEnabled:() => false }, '../entry-guard':{ merchantEntryElsewhere:async () => null },
    }).AccessForm
    const entry = load('app/(access)/sign-in/page.tsx', { '../../(merchant)/access-form':{ AccessForm }, './return-path':returnPath })
    const element = await entry.default({ searchParams:Promise.resolve(query) })
    return element.type(element.props)
  }
  for (const mode of [undefined, 'create']) {
    for (const [back, to] of [[undefined, '/onboarding'], ['/onboarding/quote', '/onboarding/quote'], ['https://evil.test', '/onboarding']]) {
      await assert.rejects(open({ id:'a' }, { mode, return:back }), error => error.to === to, `${mode} ${back}`)
    }
    assert.ok(await open(null, { mode }), 'no applicant: the form, whatever the shopper sign-in is')
  }
})

// The whole Account menu for an active shopper: the identity read and the panel together, with and without an email.
test('the Account menu offers no sign-in or create account to any active shopper', async () => {
  for (const email of ['one@example.test', undefined]) {
    const identity = load('app/store/account/identity.ts', {
      'next/headers':{ cookies:async () => ({}) }, './auth0':{ buyerAuth:() => ({ getSession:async () => ({ user:{ email }, internal:{ sid:'s' } }) }) },
      './ownership':{ ownershipEnabled:() => false, buyerRevoked:async () => false },
    })
    const Panel = load('app/components/account-menu-panel.tsx', {
      'next/link':{ __esModule:true, default:({ prefetch:_, ...props }) => React.createElement('a', props) },
      'next/navigation':{ usePathname:() => '/store', useSearchParams:() => new URLSearchParams() },
      '../store/account/return-path':load('app/store/account/return-path.ts', {}),
    }).default
    const Menu = load('app/components/account-menu.tsx', {
      '../(merchant)/session':{ readApplicant:async () => null }, '../store/account/identity':identity,
      '../store/account/ownership':{ ownershipEnabled:() => false }, './account-menu-panel':{ __esModule:true, default:Panel },
      '../store/account/sign-in/active-supplier':{ activeSupplierBuyer:async () => { throw new Error('not read for a shopper') } },
    }).default
    const html = renderToStaticMarkup(await Menu())
    assert.doesNotMatch(html, /auth\/login|>Sign in<|>Create account</, String(email))
    assert.match(html, /auth\/logout/, String(email))
    assert.match(html, email ? /Signed in as one@example\.test/ : />Signed in</)
  }
})

test('the shopper and supplier guards read other actors only through active-session.ts, never their sessions directly', () => {
  for (const file of ['app/store/account/auth0.ts', 'app/store/account/sign-in/page.tsx', 'app/store/account/sign-in/action/route.ts']) {
    assert.doesNotMatch(readFileSync(new URL('src/' + file, root), 'utf8'), /readApplicant|applicant|\(merchant\)/, file)
  }
  assert.doesNotMatch(readFileSync(new URL('src/app/active-session.ts', root), 'utf8'), /from '[^']*auth0'/, 'active-session never imports the Auth0 client')
})

// SESSION + TOAST v1 (lane S) · one active actor per browser. A verified session of any actor (Auth0 shopper, merchant applicant,
// supplier-proof buyer) closes every other sign-in and sign-up, server side, and sends the visitor to that actor's own home.
// Doubtful reads count as signed out, so guest, expired and recovery paths stay open. Nothing here grants a role or links accounts.
const homes = { shopper:'/store/account', merchant:'/onboarding', supplier:'/store/cart' }
function actors({ shopper = false, merchant = null, supplier = false, broken = [] } = {}) {
  const reads = []
  const module = load('app/active-session.ts', {
    './(merchant)/session':{ readApplicant:async () => { reads.push('merchant'); if (broken.includes('merchant')) throw new Error('x'); return merchant } },
    './store/account/sign-in/active-supplier':{ activeSupplierBuyer:async () => { reads.push('supplier'); return supplier } },
  })
  const shopperRead = async () => { reads.push('shopper'); if (broken.includes('shopper')) throw new Error('x'); return shopper }
  return { module, reads, shopperRead }
}

test('cross-actor: each actor sees the others and never itself; the home is the active actor\'s own', async () => {
  assert.deepEqual(actors().module.actorHome, homes)
  for (const [self, state, other] of [
    ['merchant', { shopper:true }, 'shopper'], ['supplier', { shopper:true }, 'shopper'],
    ['shopper', { merchant:{ id:'a' } }, 'merchant'], ['supplier', { merchant:{ id:'a' } }, 'merchant'],
    ['shopper', { supplier:true }, 'supplier'], ['merchant', { supplier:true }, 'supplier'],
    ['shopper', { shopper:true }, null], ['merchant', { merchant:{ id:'a' } }, null], ['supplier', { supplier:true }, null],
    ['shopper', {}, null], ['merchant', {}, null], ['supplier', {}, null],
  ]) {
    const { module, reads, shopperRead } = actors(state)
    assert.equal(await module.otherActorHome(self, self === 'shopper' ? null : shopperRead), other && homes[other], `${self} ${JSON.stringify(state)}`)
    assert.equal(reads.includes(self), false, `${self} is never read by its own guard`)
  }
})

test('cross-actor: an unreadable session is not an active one', async () => {
  const { module, shopperRead } = actors({ shopper:true, merchant:{ id:'a' }, broken:['shopper', 'merchant'] })
  assert.equal(await module.otherActorHome('supplier', shopperRead), null)
})

// The buyer route with the cross-actor answer stubbed: the real handler decides what reaches the provider.
function crossBuyer(home, session = null) {
  const seen = { middleware:[], self:[] }
  class Auth0Client {
    async getSession() { return session }
    async middleware(request) { seen.middleware.push(request.nextUrl.pathname); return server.NextResponse.redirect('https://buyer.example.test/authorize', 307) }
  }
  const module = load('app/store/account/auth0.ts', {
    '@auth0/nextjs-auth0/server':{ Auth0Client }, 'node:async_hooks':storefront('node:async_hooks'), 'next/server':server,
    '../session':{ sessionCookie:'merqloom_session', browserSession:async () => ({}), readSession:async () => ({}) },
    './ownership':{ buyerSignedIn:async () => 'linked', buyerSignedOut:async () => false, buyerCancelled:async () => false,
      ownershipEnabled:() => false, buyerRevoked:async () => false, buyerSubject:hash },
    './return-path':load('app/store/account/return-path.ts', {}),
    '../../active-session':{ otherActorHome:async (self, shopper) => { seen.self.push([self, shopper]); return home } },
  })
  return { seen, call:path => module.handleBuyerAuth(new server.NextRequest(shop + path, { headers:{ host:'shop.example.test' } })), module }
}

test('cross-actor: a merchant or supplier session closes shopper sign-in, sign-up, social, reset and callback', async () => {
  for (const home of ['/onboarding', '/store/cart']) {
    for (const path of [...starts, '?mode=reset', '?returnTo=%2Fstore%2Fcart%2Freview'].map(query => '/store/account/auth/login' + query)
      .concat('/store/account/auth/callback?code=c&state=s')) {
      const { seen, call } = crossBuyer(home)
      const response = await call(path)
      assert.equal(response.status, 303, path)
      assert.equal(response.headers.get('location'), shop + home, path)
      assert.equal(response.headers.get('cache-control'), 'private, no-store', path)
      assert.deepEqual(seen.middleware, [], path)
      assert.deepEqual(seen.self, [['shopper', null]], path)
    }
  }
})

test('cross-actor: sign-out is never blocked, and a guest still reaches the provider', async () => {
  const out = crossBuyer('/onboarding')
  await out.call('/store/account/auth/logout')
  assert.deepEqual(out.seen.middleware, ['/store/account/auth/logout'])
  for (const query of ['', '?mode=signup', '?mode=reset']) {
    const { seen, call } = crossBuyer(null)
    assert.equal((await call('/store/account/auth/login' + query)).headers.get('location'), 'https://buyer.example.test/authorize', query)
    assert.equal(seen.middleware.length, 1, query)
  }
})

test('cross-actor: the shopper reader works from a page as well as from the route, with verified state only', async () => {
  const { module } = crossBuyer(null, active)
  assert.equal(await module.shopperActive(), true)
  assert.equal(await crossBuyer(null, null).module.shopperActive(), false)
})

const shopperOn = { shopperActive:async () => true }, shopperOff = { shopperActive:async () => false }
const merchantForm = (current, home) => load('app/(merchant)/access-form.tsx', {
  'next/navigation':{ redirect:to => { throw new Redirect(to) } }, './session':{ readApplicant:async () => current },
  './actions':{ submitApplicant:() => {} }, './entry-switch':{ EntryPanel:() => null }, './google-config':{ merchantGoogleEnabled:() => false },
  '../entry-guard':{ merchantEntryElsewhere:async request => { assert.equal(request, undefined); return home } },
}).AccessForm

test('cross-actor: merchant sign-in and create send another actor home, whatever the return page; guests get the form', async () => {
  for (const register of [false, true]) {
    for (const home of ['/store/account', '/store/cart']) {
      for (const back of [undefined, '/onboarding/quote']) {
        await assert.rejects(merchantForm(null, home)({ register, back }), error => error.to === home, `${register} ${home} ${back}`)
      }
    }
    assert.ok(await merchantForm(null, null)({ register }))
    await assert.rejects(merchantForm({ id:'a' }, null)({ register }), error => error.to === '/onboarding', 'own session first')
  }
})

test('cross-actor: the merchant form opens no applicant session over another actor, even from an old tab', async () => {
  for (const register of [false, true]) {
    const calls = []
    const actions = load('app/(merchant)/actions.ts', {
      'next/cache':{ revalidatePath() {} }, 'next/navigation':{ redirect:to => { throw new Redirect(to) } },
      './session':{ readApplicant:async () => null, enterApplicant:async () => { calls.push(register); return true }, leaveApplicant:async () => {}, saveActivation:async () => ({}) },
      '../(access)/sign-in/return-path':load('app/(access)/sign-in/return-path.ts', {}), './onboarding/presentation/view':{},
      '../entry-guard':{ merchantEntryElsewhere:async () => '/store/account' },
    })
    const form = new Map([['email', 'm@example.test'], ['password', 'long-enough-password'], ['return', '/onboarding/quote']])
    await assert.rejects(actions.submitApplicant(register, form), error => error.to === '/store/account')
    assert.deepEqual(calls, [])
  }
})

test('cross-actor: supplier sign-in page and form send another actor home and sign nobody in', async () => {
  const guard = { activeSupplierBuyer:async () => false }
  for (const home of ['/store/account', '/onboarding']) {
    const cross = { otherActorHome:async (self, shopper) => { assert.equal(self, 'supplier'); assert.equal(typeof shopper, 'function'); return home } }
    const view = load('app/store/account/sign-in/page.tsx', {
      'next/link':{ __esModule:true, default:props => React.createElement('a', props) },
      'next/navigation':{ notFound:() => { throw new Error('404') }, redirect:to => { throw new Redirect(to) } },
      './active-supplier':guard, '../../buyer-session':{ buyerReturn:() => '/store' },
      '../../pending-button':{ __esModule:true, default:({ children }) => React.createElement('button', null, children) },
      '../../supplier-config':{ supplierProofKey:() => 'pk_test' }, '../../../active-session':cross, '../auth0':shopperOff,
    }).default
    await assert.rejects(view({ searchParams:Promise.resolve({}) }), error => error.to === home, home)
    const calls = []
    const action = load('app/store/account/sign-in/action/route.ts', {
      'next/server':server, '../active-supplier':guard, '../../../../active-session':cross, '../../auth0':shopperOff,
      '../../../body-limit':{ readCappedForm:async () => new Map([['email', 'a@example.test'], ['password', 'x'], ['next', '/store']]) },
      '../../../buyer-session':{ buyerReturn:() => '/store', signInPath:() => '/store/account/sign-in', signInBuyer:async () => { calls.push(1); return true } },
      '../../../form-security':{ privateResponse:status => ({ status }), sameOrigin:() => true, redirectForm:(_r, to) => ({ status:303, to }) },
      '../../../supplier-config':{ supplierProofKey:() => 'pk_test' },
    })
    assert.deepEqual(await action.POST({}), { status:303, to:home })
    assert.deepEqual(calls, [])
  }
})

// Merchant Google: the start and the callback refuse to open an applicant session over a shopper or supplier session.
function google(home) {
  const seen = []
  class Auth0Client {
    async startInteractiveLogin() { seen.push('start'); return server.NextResponse.redirect('https://merchant.example.test/authorize', 307) }
    async middleware() { seen.push('callback'); return new server.NextResponse(null, { status:200 }) }
  }
  const module = load('app/(merchant)/google-auth.ts', {
    '@auth0/nextjs-auth0/server':{ Auth0Client }, 'node:async_hooks':storefront('node:async_hooks'), 'node:crypto':storefront('node:crypto'),
    'next/server':server,
    './google-config':{ merchantGoogleSettings:() => ({ domain:'merchant.example.test', clientId:'c', clientSecret:'s', secret:'a'.repeat(64),
      connection:'google-oauth2', origin:new URL(shop), assertionSecret:'b'.repeat(64) }) },
    './session':{ applicantCookie:'merqloom_applicant', applicantCookieOptions:() => ({}), applicantSignedIn:async () => false,
      endApplicantSession:async () => {}, exchangeGoogleApplicant:async () => { seen.push('exchange'); return 't' },
      googleSession:async () => false, openApplicantSession:async () => { seen.push('open'); return 'id' } },
    '../entry-guard':{ merchantEntryElsewhere:async request => { assert.ok(request instanceof server.NextRequest); return home } },
  })
  return { seen, call:path => module.handleMerchantAuth(new server.NextRequest(shop + path, { headers:{ host:'shop.example.test' } })) }
}

test('cross-actor: merchant Google start and callback send another actor home before any provider or applicant step', async () => {
  for (const home of ['/store/account', '/store/cart']) {
    for (const path of ['/merchant-auth/google', '/merchant-auth/callback?code=c&state=s']) {
      const { seen, call } = google(home)
      const response = await call(path)
      assert.equal(response.status, 303, path)
      assert.equal(response.headers.get('location'), shop + home, path)
      assert.deepEqual(seen, [], path)
    }
  }
  const guest = google(null)
  await guest.call('/merchant-auth/google')
  assert.deepEqual(guest.seen, ['start'])
})

// The links: a signed-in actor is never offered another actor's sign-in or sign-up.
const linkStub = { __esModule:true, default:({ prefetch:_, ...props }) => React.createElement('a', props) }
const panel = () => load('app/components/account-menu-panel.tsx', {
  'next/link':linkStub, 'next/navigation':{ usePathname:() => '/store', useSearchParams:() => new URLSearchParams() },
  '../store/account/return-path':load('app/store/account/return-path.ts', {}),
}).default
const merchantEntry = /href="\/sign-in[^"]*"|Merchant sign-in|Become a merchant|Start your shop/

test('cross-actor links: the Account menu offers a shopper no merchant entry and a merchant no shopper sign-in', () => {
  const Panel = panel()
  const shopperHtml = renderToStaticMarkup(React.createElement(Panel, { email:'one@example.test', merchant:false, orders:true }))
  assert.doesNotMatch(shopperHtml, merchantEntry)
  assert.match(shopperHtml, /auth\/logout/)
  const merchantHtml = renderToStaticMarkup(React.createElement(Panel, { email:null, merchant:true, orders:false }))
  assert.doesNotMatch(merchantHtml, /auth\/login|>Sign in<|>Create account<|href="\/store\/account"/)
  assert.match(merchantHtml, /href="\/onboarding"/)
  const guestHtml = renderToStaticMarkup(React.createElement(Panel, { email:null, merchant:false, orders:false }))
  assert.match(guestHtml, /auth\/login\?returnTo/); assert.match(guestHtml, /mode=signup/); assert.match(guestHtml, /\/sign-in\?mode=create/)
})

const siteModules = {
  'next/link':linkStub, './appearance':{ Appearance:() => null }, './brand':{ __esModule:true, default:() => null },
  './site-content':{ navItems:() => [] }, '../store/navigation-pending':{ __esModule:true, default:() => null },
  'react':React,
}
test('cross-actor links: header, mobile menu and footer drop the merchant entry for a shopper and keep it for a guest', () => {
  const SiteMenu = load('app/components/site-menu.tsx', siteModules).default
  const SiteHeader = load('app/components/site-header.tsx', { ...siteModules, './site-menu':{ __esModule:true, default:SiteMenu } }).default
  const SiteFooter = load('app/components/site-footer.tsx', siteModules).default
  const render = (shopper) => [
    renderToStaticMarkup(React.createElement(SiteHeader, { signedIn:false, kind:'landing', account:shopper ? React.createElement('span') : undefined })),
    renderToStaticMarkup(React.createElement(SiteFooter, { signedIn:false, elsewhere:shopper, action:'Start your shop', destination:'/sign-in?mode=create' })),
  ]
  // The footer's "Become a merchant" is the /start/merchant explainer, not an entry; the sign-in and sign-up links are what go.
  for (const html of render(true)) assert.doesNotMatch(html, /href="\/sign-in[^"]*"|Merchant sign-in|Start your shop/)
  const [header, footer] = render(false)
  assert.match(header, /Merchant sign-in/); assert.match(footer, /Merchant sign-in/); assert.match(footer, /Start your shop/)
})

test('cross-actor: the Account menu reads the supplier buyer only when it would show guest links, and then offers no sign-in', async () => {
  const Panel = panel()
  for (const [name, email, merchant, supplier, reads] of [['supplier', null, null, true, 1], ['guest', null, null, false, 1],
    ['merchant', null, { id:'a' }, true, 0], ['shopper', 'one@example.test', null, true, 0]]) {
    let read = 0
    const Menu = load('app/components/account-menu.tsx', {
      '../(merchant)/session':{ readApplicant:async () => merchant }, '../store/account/identity':{ shopperEmail:async () => email },
      '../store/account/ownership':{ ownershipEnabled:() => false }, './account-menu-panel':{ __esModule:true, default:Panel },
      '../store/account/sign-in/active-supplier':{ activeSupplierBuyer:async () => { read++; return supplier } },
    }).default
    const html = renderToStaticMarkup(await Menu({}))
    assert.equal(read, reads, name)
    if (name === 'guest') assert.match(html, /auth\/login/, name)
    else assert.doesNotMatch(html, /auth\/login|>Create account<|\/sign-in\?mode=create/, name)
    if (name === 'supplier' || name === 'merchant') assert.doesNotMatch(html, /href="\/store\/account"/, name)
  }
})

test('cross-actor: /store/account sends a merchant or supplier with no shopper session home, and never reads it for a shopper', async () => {
  const account = (session, home) => {
    const asked = []
    const Page = load('app/store/account/page.tsx', {
      'next/link':linkStub, 'next/navigation':{ redirect:to => { throw new Redirect(to) } },
      '../../active-session':{ otherActorHome:async (self, shopper) => { asked.push([self, shopper]); return home } },
      './auth0':{ buyerAuth:() => ({ getSession:async () => session }), buyerRoutes:{ login:'/store/account/auth/login' }, socialConnections:() => ({}) },
      './ownership':{ ownershipEnabled:() => false, buyerAccountExpired:async () => false, buyerRevoke:async () => {}, buyerRevoked:async () => false,
        buyerSubject:hash, shopperProfile:async () => 'unavailable' },
      '../session':{ disconnectSession:async () => {}, readSession:async () => ({}) }, './entry-notice':{ consumeEntry:async () => undefined },
      './addresses':{ addressBook:async () => 'refused' },
      './account-frame':{ __esModule:true, default:({ children }) => children },
      './settings-profile':{ settingsProfile:() => ({}) }, './settings-panel':{ __esModule:true, default:() => null, profileQuery:() => ({}) },
    }).default
    return { open:() => Page({ searchParams:Promise.resolve({}) }), asked }
  }
  for (const home of ['/onboarding', '/store/cart']) {
    const { open, asked } = account(null, home)
    await assert.rejects(open(), error => error.to === home, home)
    assert.deepEqual(asked, [['shopper', null]])
  }
  const guest = account(null, null)
  assert.match(renderToStaticMarkup(await guest.open()), /auth\/login/)
  const shopper = account(active, '/onboarding')
  await shopper.open()
  assert.deepEqual(shopper.asked, [], 'a shopper is home already')
})

test('the merchant side sees other actors only as a home path through entry-guard.ts', async () => {
  const seen = []
  const guard = load('app/entry-guard.ts', {
    'next/server':server, './active-session':{ otherActorHome:async (self, shopper) => { seen.push(self); return (await shopper()) ? '/store/account' : null } },
    './store/account/auth0':{ shopperActive:async request => { seen.push(request ? 'request' : 'cookies'); return true } },
  })
  assert.equal(await guard.merchantEntryElsewhere(), '/store/account')
  assert.equal(await guard.merchantEntryElsewhere(new server.NextRequest(shop + '/merchant-auth/google')), '/store/account')
  assert.deepEqual(seen, ['merchant', 'cookies', 'merchant', 'request'])
  for (const file of ['app/(merchant)/access-form.tsx', 'app/(merchant)/actions.ts', 'app/(merchant)/google-auth.ts']) {
    const source = readFileSync(new URL('src/' + file, root), 'utf8')
    assert.match(source, /import \{ merchantEntryElsewhere \} from '\.\.\/entry-guard'/, file)
    assert.doesNotMatch(source, /active-session|store\/account|shopperActive/, file)
  }
})

// A callback for another account never replaces the shopper signed in now; the same account (Change password) completes.
function callbackFor(sub, current = active) {
  let options
  class Auth0Client {
    constructor(value) { options = value }
    async getSession() { return current }
    async middleware(request) {
      const response = await options.onCallback(null, { returnTo:'/store' }, { user:{ sub, email:'x@example.test' }, internal:{ sid:'sid-new' } })
      response.cookies.set('merqloom_store_account', 'new-session')
      response.cookies.set('merqloom_store_tx_abc', '', { maxAge:0 })
      return response
    }
  }
  const signedIn = []
  const module = load('app/store/account/auth0.ts', {
    '@auth0/nextjs-auth0/server':{ Auth0Client }, 'node:async_hooks':storefront('node:async_hooks'), 'next/server':server,
    '../session':{ sessionCookie:'merqloom_session', browserSession:async () => ({}), readSession:async () => ({}) },
    './ownership':{ buyerSignedIn:async (_q, _r, buyer) => { signedIn.push(buyer.sub); return 'linked' }, buyerSignedOut:async () => false,
      buyerCancelled:async () => false, ownershipEnabled:() => false, buyerRevoked:async () => false, buyerSubject:hash },
    './return-path':load('app/store/account/return-path.ts', {}), '../../active-session':{ otherActorHome:async () => null },
  })
  return { signedIn, call:() => module.handleBuyerAuth(new server.NextRequest(shop + '/store/account/auth/callback?code=c&state=s', { headers:{ host:'shop.example.test' } })) }
}

test('cross-actor: a second tab\'s callback for another shopper keeps the current sign-in; the same shopper and a guest complete', async () => {
  const other = callbackFor('auth0|two')
  const kept = await other.call()
  assert.equal(kept.status, 303)
  assert.equal(kept.headers.get('location'), shop + '/store/account')
  assert.deepEqual(kept.cookies.getAll().map(cookie => cookie.name), ['merqloom_store_tx_abc'], 'only the transaction cleanup')
  assert.deepEqual(other.signedIn, [], 'no ownership change for the other account')
  for (const [name, flow] of [['same shopper (Change password)', callbackFor('auth0|one')], ['guest', callbackFor('auth0|two', null)]]) {
    const response = await flow.call()
    assert.ok(response.cookies.get('merqloom_store_account'), name)
    assert.equal(flow.signedIn.length, 1, name)
  }
})

// SESSION + TOAST v1 follow-up (lane S, second commit): public bodies, help and the supplier-proof frame.
test('cross-actor: the public primary action never offers merchant sign-up to another actor', () => {
  const { siteAction } = load('app/components/site-content.ts', {})
  for (const quote of [false, true]) {
    assert.equal(siteAction(false, quote).destination, '/sign-in?mode=create', 'guest keeps the merchant sign-up')
    assert.equal(siteAction(false, quote, null).destination, '/sign-in?mode=create')
    assert.match(siteAction(true, quote, '/store/account').destination, /^\/onboarding/, 'the merchant session decides first')
    assert.deepEqual(siteAction(false, quote, '/store/account'), { destination:'/store/account', action:'Go to your account' })
    assert.deepEqual(siteAction(false, quote, '/store/cart'), { destination:'/store/cart', action:'Go to your cart' })
  }
})

test('cross-actor: public pages read another actor only when no merchant is signed in, and pass it to the action', async () => {
  const seen = []
  const guard = load('app/entry-guard.ts', { 'next/server':server,
    './active-session':{ otherActorHome:async (self, shopper) => { seen.push(self); return (await shopper()) ? '/store/account' : null } },
    './store/account/auth0':{ shopperActive:async () => true } })
  assert.equal(await guard.publicEntryElsewhere(true), null)
  assert.deepEqual(seen, [], 'a merchant session reads nothing more')
  assert.equal(await guard.publicEntryElsewhere(false), '/store/account')
  for (const file of ['app/page.tsx', 'app/start/page.tsx', 'app/start/merchant/page.tsx', 'app/start/supplier/page.tsx',
    'app/start/supplier/apply/page.tsx', 'app/help/layout.tsx']) {
    const source = readFileSync(new URL('src/' + file, root), 'utf8')
    assert.match(source, /const elsewhere = await publicEntryElsewhere\(signedIn\)/, file)
    assert.match(source, /siteAction\(signedIn, [^,()]+(?:\(\))?, elsewhere\)/, file)
    assert.match(source, /<SiteFrame signedIn=\{signedIn\}/, file)
  }
})

test('cross-actor: the help guide drops its merchant sign-up action for another actor and keeps it for a guest', async () => {
  const render = async home => {
    const Help = load('app/help/[[...topic]]/page.tsx', {
      'next/link':linkStub, 'next/navigation':{ notFound:() => { throw new Error('404') } },
      '../chapters':load('app/help/chapters.ts', {}), '../../entry-guard':{ publicEntryElsewhere:async signedIn => { assert.equal(signedIn, false); return home } },
      '../../(merchant)/session':{ readApplicant:async () => null },
    }).default
    return renderToStaticMarkup(await Help({ params:Promise.resolve({}) }))
  }
  assert.match(await render(null), /href="\/sign-in\?mode=create"/)
  for (const home of ['/store/account', '/store/cart']) assert.doesNotMatch(await render(home), /href="\/sign-in/, home)
})

test('cross-actor: with a supplier-proof buyer the frame shows no merchant sign-in in header, menu or footer', async () => {
  const render = async ({ email = null, merchant = false, supplier = false }) => {
    let read = 0
    const SiteMenu = load('app/components/site-menu.tsx', siteModules).default
    const SiteHeader = load('app/components/site-header.tsx', { ...siteModules, './site-menu':{ __esModule:true, default:SiteMenu } }).default
    const Frame = load('app/components/site-frame.tsx', {
      '../store/account/identity':{ shopperEmail:async () => email }, './account-menu':{ __esModule:true, default:() => null },
      '../store/account/sign-in/active-supplier':{ activeSupplierBuyer:async () => { read++; return supplier } },
      './site-footer':{ __esModule:true, default:load('app/components/site-footer.tsx', siteModules).default },
      './site-header':{ __esModule:true, default:SiteHeader },
    }).default
    const html = renderToStaticMarkup(await Frame({ signedIn:merchant, kind:'site', action:'Start your shop', destination:'/sign-in?mode=create', children:null }))
    return { html, read }
  }
  const supplier = await render({ supplier:true })
  assert.equal(supplier.read, 1)
  assert.doesNotMatch(supplier.html, /href="\/sign-in[^"]*"|Merchant sign-in|Start your shop/)
  assert.match(supplier.html, /href="\/start\/supplier"/, 'the public /start information stays')
  const guest = await render({})
  assert.match(guest.html, /Merchant sign-in/)
  assert.equal((await render({ email:'one@example.test', supplier:true })).read, 0, 'a shopper is not read twice')
  assert.equal((await render({ merchant:true, supplier:true })).read, 0, 'a merchant needs no supplier read')
})

test('cross-actor: the Shopper account label appears only when both a merchant and a shopper are signed in', () => {
  const Panel = panel()
  const html = props => renderToStaticMarkup(React.createElement(Panel, { orders:false, ...props }))
  assert.doesNotMatch(html({ email:null, merchant:true }), /Shopper account/)
  assert.match(html({ email:null, merchant:true }), /Shop setup/)
  assert.match(html({ email:'one@example.test', merchant:true }), /Shopper account/)
  assert.doesNotMatch(html({ email:'one@example.test', merchant:false }), /Shopper account/)
})

test('cross-actor: if the current shopper cannot be read a second time, the callback keeps it (fail closed)', async () => {
  let options, reads = 0
  class Auth0Client {
    constructor(value) { options = value }
    async getSession() { reads++; if (reads > 1) throw new Error('unreadable'); return active }
    async middleware() {
      const response = await options.onCallback(null, { returnTo:'/store' }, { user:{ sub:'auth0|two' }, internal:{ sid:'sid-new' } })
      response.cookies.set('merqloom_store_account', 'new-session')
      return response
    }
  }
  const module = load('app/store/account/auth0.ts', {
    '@auth0/nextjs-auth0/server':{ Auth0Client }, 'node:async_hooks':storefront('node:async_hooks'), 'next/server':server,
    '../session':{ sessionCookie:'merqloom_session', browserSession:async () => ({}), readSession:async () => ({}) },
    './ownership':{ buyerSignedIn:async () => 'linked', buyerSignedOut:async () => false, buyerCancelled:async () => false,
      ownershipEnabled:() => false, buyerRevoked:async () => false, buyerSubject:hash },
    './return-path':load('app/store/account/return-path.ts', {}), '../../active-session':{ otherActorHome:async () => null },
  })
  const response = await module.handleBuyerAuth(new server.NextRequest(shop + '/store/account/auth/callback?code=c&state=s', { headers:{ host:'shop.example.test' } }))
  assert.equal(response.headers.get('location'), shop + '/store/account')
  assert.equal(response.cookies.get('merqloom_store_account'), undefined, 'no new session cookie')
})
