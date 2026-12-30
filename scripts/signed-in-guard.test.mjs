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
}).default
async function post(guard) {
  const calls = []
  const action = load('app/store/account/sign-in/action/route.ts', {
    'next/server':server, '../active-supplier':guard,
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

test('an Auth0 shopper, and any doubtful supplier session, can still reach and use supplier sign-in', async () => {
  for (const [name, options] of Object.entries({ 'Auth0 shopper with no supplier cart':{ cartBuyer:null, signedIn:null },
    'supplier sign-in ended':{ signedIn:null }, 'signed in as another buyer than the cart':{ signedIn:'cus_2' }, unreadable:{ broken:true } })) {
    assert.match(renderToStaticMarkup(await page(supplier(options))({ searchParams:Promise.resolve({}) })), /<form/, name)
    assert.deepEqual(await post(supplier(options)), { status:303, to:'/store', calls:['sign-in'] }, name)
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

test('the merchant form signs nobody in or up while an applicant is signed in, and a shopper session never blocks it', async () => {
  for (const [name, current, broken] of [['merchant signed in', { id:'a' }], ['no merchant session', null], ['unreadable', null, true]]) {
    for (const register of [false, true]) {
      const calls = []
      const actions = load('app/(merchant)/actions.ts', {
        'next/cache':{ revalidatePath() {} }, 'next/navigation':{ redirect:to => { throw new Redirect(to) } },
        './session':{ readApplicant:async () => { if (broken) throw new Error('x'); return current },
          enterApplicant:async () => { calls.push(register); return true }, leaveApplicant:async () => {}, saveActivation:async () => ({}) },
        '../(access)/sign-in/return-path':load('app/(access)/sign-in/return-path.ts', {}),
        './onboarding/presentation/view':{},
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
      './google-config':{ merchantGoogleEnabled:() => false },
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
    }).default
    const html = renderToStaticMarkup(await Menu())
    assert.doesNotMatch(html, /auth\/login|>Sign in<|>Create account</, String(email))
    assert.match(html, /auth\/logout/, String(email))
    assert.match(html, email ? /Signed in as one@example\.test/ : />Signed in</)
  }
})

test('the shopper guard never reads the merchant session', () => {
  for (const file of ['app/store/account/auth0.ts', 'app/store/account/sign-in/page.tsx', 'app/store/account/sign-in/action/route.ts']) {
    assert.doesNotMatch(readFileSync(new URL('src/' + file, root), 'utf8'), /readApplicant|applicant|\(merchant\)/, file)
  }
})
