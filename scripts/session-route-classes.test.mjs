// SESSION-UX (Q): every page and route under apps/storefront/src/app has one class, and each private route has source-level guard
// evidence before any private content. Offline: reads the tree as text, never runs a server.
// Classes: public (anyone); shopper (Auth0 buyer, /store/*); merchant (merchant applicant, /onboarding/*); entry:<actor> (a sign-in
// entry for that actor, which redirects away when already signed in); internal (answered only by the server or the proxy).
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'storefront', 'src', 'app')

const TABLE = {
  'page.tsx': 'public',
  'roadmap/page.tsx': 'public',
  'help/[[...topic]]/page.tsx': 'public',
  'start/page.tsx': 'public',
  'start/merchant/page.tsx': 'public',
  'start/supplier/page.tsx': 'public',
  'start/supplier/apply/page.tsx': 'public',
  'start/supplier/apply/action/route.ts': 'public',
  'store/page.tsx': 'public',
  'store/[handle]/page.tsx': 'public',
  'store/support/page.tsx': 'public',
  'store/cart/page.tsx': 'public',
  'store/cart/action/route.ts': 'public',
  'store/checkout/page.tsx': 'public',
  'store/checkout/action/route.ts': 'public',
  'store/cart/review/page.tsx': 'shopper',
  'store/confirmation/page.tsx': 'shopper',
  'store/account/page.tsx': 'shopper',
  'store/account/orders/page.tsx': 'shopper',
  'store/account/orders/[id]/page.tsx': 'shopper',
  'store/account/saved-cart/page.tsx': 'shopper',
  'store/account/recovery/page.tsx': 'shopper',
  'store/account/profile/action/route.ts': 'shopper',
  'store/account/saved/route.ts': 'shopper',
  'store/account/addresses/page.tsx': 'shopper',
  'store/account/notifications/page.tsx': 'shopper',
  'store/account/security/page.tsx': 'shopper',
  'store/account/addresses/action/route.ts': 'shopper',
  'store/account/cart-lookup/route.ts': 'shopper',
  '(merchant)/onboarding/page.tsx': 'merchant',
  '(merchant)/onboarding/presentation/page.tsx': 'merchant',
  '(merchant)/onboarding/publish/page.tsx': 'merchant',
  '(merchant)/onboarding/publish/versions/page.tsx': 'merchant',
  '(merchant)/onboarding/publish/versions/[number]/page.tsx': 'merchant',
  '(merchant)/onboarding/quote/page.tsx': 'merchant',
  '(preview)/onboarding/preview/page.tsx': 'merchant',
  '(access)/sign-in/page.tsx': 'entry:merchant',
  'store/account/sign-in/page.tsx': 'entry:supplier',
  'store/account/sign-in/action/route.ts': 'entry:supplier',
  'shopper-redirect/route.ts': 'internal',
}

// Guard evidence: a server check that runs before private content, in the file or in one local module it imports.
const GUARD = /\b(redirect|notFound|privateResponse|readSession|readApplicant|shopperEmail|getSession|buyerForCart|browserSessionActive|activeSupplierBuyer|shopperOriginAnswer|readBuyer|shopperOrders|shopperProfile|activeShopper|buyerAuth)\(/
const NO_STORE = /export const dynamic = 'force-dynamic'|PRIVATE_CACHE|privateResponse\(|no-store/

function walk(dir, found = []) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, found)
    else if (entry === 'page.tsx' || entry === 'route.ts') found.push(path.relative(root, full).split(path.sep).join('/'))
  }
  return found
}

function localImports(file, text) {
  const dir = path.dirname(file)
  return [...text.matchAll(/from\s+['"](\.[^'"]+)['"]/g)].map(match => {
    const base = path.resolve(dir, match[1])
    return [base + '.ts', base + '.tsx', base + '/index.ts', base + '/index.tsx', base].find(candidate => existsSync(candidate) && statSync(candidate).isFile())
  }).filter(Boolean)
}

const files = walk(root).sort()
const privateRoutes = Object.entries(TABLE).filter(([, cls]) => cls === 'shopper' || cls === 'merchant' || cls.startsWith('entry:'))

test('every page and route in the tree is classified, and no table entry is stale', () => {
  assert.deepEqual(files.filter(file => !(file in TABLE)), [], 'unclassified routes')
  assert.deepEqual(Object.keys(TABLE).filter(file => !files.includes(file)), [], 'stale table entries')
})

test('every class is one the spec knows', () => {
  for (const [file, cls] of Object.entries(TABLE)) {
    assert.ok(['public', 'shopper', 'merchant', 'internal'].includes(cls) || /^entry:(shopper|merchant|supplier)$/.test(cls), `${file}: ${cls}`)
  }
})

test('each shopper, merchant and entry route has server guard evidence in its file or one local import', () => {
  const unguarded = []
  for (const [file] of privateRoutes) {
    const full = path.join(root, file)
    const text = readFileSync(full, 'utf8')
    const scope = [text, ...localImports(full, text).map(p => readFileSync(p, 'utf8'))]
    if (!scope.some(part => GUARD.test(part))) unguarded.push(file)
  }
  assert.deepEqual(unguarded, [], 'private routes with no guard evidence')
})

test('each shopper and merchant route is private, no-store where it renders or answers privately', () => {
  const missing = []
  for (const [file, cls] of privateRoutes.filter(([, c]) => c === 'shopper' || c === 'merchant')) {
    const full = path.join(root, file)
    const text = readFileSync(full, 'utf8')
    const scope = [text, ...localImports(full, text).map(p => readFileSync(p, 'utf8'))]
    if (!scope.some(part => NO_STORE.test(part))) missing.push(`${file} (${cls})`)
  }
  assert.deepEqual(missing, [], 'private routes without a no-store marker')
})

test('the internal route answers only through the server with a private 404 and never public content', () => {
  const text = readFileSync(path.join(root, 'shopper-redirect/route.ts'), 'utf8')
  assert.ok(text.includes('shopperOriginAnswer(request, appOrigin())') && text.includes('private 404'), 'the pass check is the only answer')
})
