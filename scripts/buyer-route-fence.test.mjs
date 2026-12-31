// PREVIEW-BINDING (Q): every /internal/buyer/* route goes through the same ingress guard and the one binding target. Text checks, offline.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { test } from 'node:test'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const buyerDir = 'apps/backend/src/api/internal/buyer'
const service = read('apps/backend/src/modules/buyer-ownership/service.ts')
const middlewares = read('apps/backend/src/api/middlewares.ts')

test('the internal buyer routes are exactly the reviewed set: a new route fails until it is reviewed here', () => {
  const routes = readdirSync(new URL('../' + buyerDir, import.meta.url), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
  assert.deepEqual(routes, ['addresses', 'cart', 'orders', 'profile', 'saved', 'session', 'transfer'])
  for (const route of routes) assert.ok(existsSync(new URL(`../${buyerDir}/${route}/route.ts`, import.meta.url)), `${route} has route.ts`)
})

test('every internal buyer route is behind the one ingress guard, which reads the peer address and nothing else', () => {
  assert.ok(middlewares.includes("{ matcher: '/internal/buyer/{*rest}', middlewares: [buyerIngressGuard] }"), 'the wildcard guard covers every internal buyer path')
  assert.ok(middlewares.includes('const buyerIngressGuard = (req: any, res: any, next: () => void) => {\n  if (internalIngressAllowed(process.env, req.socket?.remoteAddress)) return next()'), 'the guard admits by peer address')
  assert.equal(middlewares.includes('req.headers.host'), false, 'the Host header is never read')
})

test('the saved and address routes are declared with their size limits, as profile is', () => {
  assert.ok(middlewares.includes("{ matcher: '/internal/buyer/saved', method:['POST'], bodyParser:{sizeLimit:'1kb'} }"))
  assert.ok(middlewares.includes("{ matcher: '/internal/buyer/addresses', method:['POST'], bodyParser:{sizeLimit:'2kb'} }"))
})

// Each route reaches the one binding target through a shared entry point; the entry point itself must call bindingTarget.
const reach = {
  session: { route: 'session/route.ts', via: 'resolveBuyerBinding' },
  orders: { route: 'orders/route.ts', via: "boundCustomer } from './binding'" },
  profile: { route: 'profile/deps.ts', via: "boundCustomer as bindCustomer } from '../orders/binding'" },
  saved: { route: 'saved/deps.ts', via: "boundCustomer as bindCustomer } from '../orders/binding'" },
  addresses: { route: 'addresses/deps.ts', via: "boundCustomer as bindCustomer } from '../orders/binding'" },
  cart: { route: 'cart/route.ts', via: 'findSavedCart' },
  transfer: { route: 'transfer/route.ts', via: 'adoptGuestCartWorkflow' },
}

for (const [route, { route: file, via }] of Object.entries(reach)) {
  test(`${route} reaches the one binding target through ${via}`, () => {
    assert.ok(read(`${buyerDir}/${file}`).includes(via), `${route} uses ${via}`)
  })
}

test('the shared entry points all call the one binding target, and the saved-cart and transfer paths read through transferDatabase', () => {
  assert.ok(read(`${buyerDir}/orders/binding.ts`).includes('bindingTarget(process.env'), 'orders/binding.ts checks the target')
  const resolve = service.slice(service.indexOf('export async function resolveBuyerBinding'), service.indexOf('export const transferProofRequested'))
  assert.ok(resolve.includes('bindingTarget(process.env'), 'resolveBuyerBinding checks the target')
  const database = service.slice(service.indexOf('export async function transferDatabase'), service.indexOf('export async function transferDatabase') + 600)
  assert.ok(database.includes('bindingTarget(process.env'), 'transferDatabase checks the target')
  const saved = service.slice(service.indexOf('export async function findSavedCart'), service.indexOf('export async function findSavedCart') + 400)
  assert.ok(saved.includes('transferDatabase(container)'), 'findSavedCart reads through transferDatabase')
})
