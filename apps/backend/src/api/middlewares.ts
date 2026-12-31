import { authenticate, defineMiddlewares, errorHandler, getHttpResponseFromError } from '@medusajs/framework/http'
import { internalIngressAllowed } from '../modules/buyer-ownership/ingress'
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { MedusaError } from '@medusajs/framework/utils'
import { supplierRoutingProofEnabled } from '../modules/supplier/routing-proof-target'
import { allowAuthMethod } from './merchant/auth-method'
import { supplierAuthentication } from './admin/supplier/access'
import { checkoutUnavailable, completionPath } from './store/carts/completion-access'
import { orderUnavailable, privateOrderResponse } from './store/orders/access'
import { setupDatabaseVerified, setupProofEnabled } from '../modules/merchant-applicant/setup-view'
import { presentationEnabled, presentationProofEnabled } from '../modules/merchant-presentation/presentation'
import { publicationEnabled, publicationProofEnabled } from '../modules/merchant-publication/publication'
import { quoteEnabled, quoteProofEnabled } from '../modules/merchant-quote/quote'
import { supplierApplicationEnabled, supplierApplicationProofEnabled } from '../modules/supplier-application/application'
import { c5Enabled, c5ProofEnabled } from '../modules/supplier-review/gate'
import { paymentProofAuthentication } from './admin/payment-proof/owner'

const buyerOrderListPath = /^\/store\/orders\/?$/i
const buyerOrderPath = /^\/store\/orders(?:\/[^/]+(?:\/transfer\/[^/]+)?)?\/?$/i
import { cartOfPaymentCollection, guardTransferCartMutation, transferCartProtected, transferProofRequested } from '../modules/buyer-ownership/service'
import { refuseProtectedCart } from '../modules/buyer-ownership/cart-guard'
import { carriesReservedKey, nativeTotalsUnconfirmed } from '../modules/buyer-ownership/owner-edit'

const buyerTransferPath = /^\/internal\/buyer\/transfer\/?$/i
const buyerBindingPath = /^\/internal\/buyer\/(?:session|orders|profile|saved|addresses)\/?$/i
const buyerCartPath = /^\/internal\/buyer\/cart(?:\/(?:edit|outcome|totals))?\/?$/i
const nativeCartPath = /^\/store\/carts(?:\/|$)/i

// C1-EDIT-1, transfer proof only: the owner edit's reserved metadata key is refused at every untrusted line input, before any
// workflow runs. Unrelated metadata passes unchanged.
function refuseReservedField(lines: (body: Record<string, unknown>) => unknown[]) {
  return (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    const body = (req.body ?? {}) as Record<string, unknown>
    if (lines(body).some(line => carriesReservedKey((line as { metadata?: unknown } | null)?.metadata))) {
      res.setHeader('Cache-Control', 'private, no-store')
      res.status(400).json({ code: 'RESERVED_FIELD' })
      return
    }
    next()
  }
}
const bodyItems = (body: Record<string, unknown>) => Array.isArray(body.items) ? body.items : []

// A fence refusal (SQLSTATE P0001 with its fixed message) anywhere in an error's cause chain. The message is matched only.
function ownerEditRefusal(error: unknown) {
  for (let current = error, depth = 0; current && typeof current === 'object' && depth < 5; depth++) {
    const { code, sqlState, message } = current as { code?: unknown; sqlState?: unknown; message?: unknown }
    if ((code === 'P0001' || sqlState === 'P0001') && /merqloom owner edit refused: /.test(String(message))) return true
    current = (current as { cause?: unknown; originalError?: unknown }).cause ?? (current as { originalError?: unknown }).originalError
  }
  return false
}
const activationPath = /^\/merchant\/applicant\/activation\/?$/i
const setupPath = /^\/merchant\/applicant\/setup\/?$/i
const presentationPath = /^\/merchant\/applicant\/(?:presentation|preview)\/?$/i

// Presentation v1 private headers on every status, including disabled 404s and errors.
function presentationHeaders(res:MedusaResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Robots-Tag', 'noindex, nofollow')
  res.setHeader('Referrer-Policy', 'no-referrer')
}
// Outside the verified proof: an empty 404 before authentication or any read. Preview has no write method.
async function presentationGate(req:MedusaRequest, res:MedusaResponse, next:MedusaNextFunction) {
  presentationHeaders(res)
  const preview = /\/preview\/?$/i.test(req.path)
  if (!(preview && req.method === 'POST') && await presentationEnabled(req.scope)) { next(); return }
  res.status(404).end()
}

const publicationPath = /^\/merchant\/applicant\/publication(?:\/[^/]*)?\/?$/i
const publicPresentationPath = /^\/store\/shop-presentation\/?$/i
// C2-PUB v1 private headers on every status, including disabled 404s and errors (the presentation set).
const publicationHeaders = presentationHeaders
// Outside the verified proof: an empty 404 before authentication or any read. The version detail has no write method.
async function publicationGate(req:MedusaRequest, res:MedusaResponse, next:MedusaNextFunction) {
  publicationHeaders(res)
  const detail = !/\/publication\/?$/i.test(req.path)
  if (!(detail && req.method === 'POST') && await publicationEnabled(req.scope)) { next(); return }
  res.status(404).end()
}
// The public shop introduction is uncached and sends no referrer; outside the proof an empty 404 before any read.
function publicPresentationHeaders(res:MedusaResponse) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
}
async function publicPresentationGate(req:MedusaRequest, res:MedusaResponse, next:MedusaNextFunction) {
  publicPresentationHeaders(res)
  if (await publicationEnabled(req.scope)) { next(); return }
  res.status(404).end()
}

const quotePath = /^\/merchant\/applicant\/quote-request(?:\/withdraw)?\/?$/i
// C3 v1 private headers on every status, including disabled 404s and errors (the presentation set).
const quoteHeaders = presentationHeaders
// Outside the verified proof: an empty 404 before authentication or any read. Withdraw has no read method.
async function quoteGate(req:MedusaRequest, res:MedusaResponse, next:MedusaNextFunction) {
  quoteHeaders(res)
  const withdraw = /\/withdraw\/?$/i.test(req.path)
  if (!(withdraw && req.method !== 'POST') && await quoteEnabled(req.scope)) { next(); return }
  res.status(404).end()
}

const supplierApplicationPath = /^\/store\/supplier-application\/?$/i
// DX-P private headers on every status. Outside the verified proof: an empty 404 before any read.
const supplierApplicationHeaders = presentationHeaders
async function supplierApplicationGate(req:MedusaRequest, res:MedusaResponse, next:MedusaNextFunction) {
  supplierApplicationHeaders(res)
  if (await supplierApplicationEnabled(req.scope)) { next(); return }
  res.status(404).end()
}

// C5a supplier mapping review routes. Outside the verified proof (flag and database marker) they are an empty private 404 before
// authentication or any read; gate-off supplier routes are untouched.
const c5Path = /^\/admin\/supplier\/(?:mappings(?:\/[^/]+(?:\/(?:adopt|approve|cost|retire))?)?|exceptions)\/?$/i
async function c5Gate(req:MedusaRequest, res:MedusaResponse, next:MedusaNextFunction) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (await c5Enabled(req.scope).catch(() => false)) { next(); return }
  res.status(404).end()
}

// Only fixed strings may leave this mapping: paths and query strings can contain
// cart IDs, payment IDs, or arbitrary customer-supplied data.
const routes: [RegExp, string][] = [
  [/^\/store\/regions$/, '/store/regions'],
  [/^\/store\/products$/, '/store/products'],
  [/^\/store\/products\/[^/]+$/, '/store/products/:id'],
  [/^\/store\/carts$/, '/store/carts'],
  [/^\/store\/carts\/[^/]+$/, '/store/carts/:id'],
  [/^\/store\/carts\/[^/]+\/line-items$/, '/store/carts/:id/line-items'],
  [/^\/store\/carts\/[^/]+\/line-items\/[^/]+$/, '/store/carts/:id/line-items/:line_id'],
  [/^\/store\/carts\/[^/]+\/shipping-methods$/, '/store/carts/:id/shipping-methods'],
  [completionPath, '/store/carts/:id/complete'],
  [/^\/store\/supplier-proof\/carts\/[^/]+\/complete$/, '/store/supplier-proof/carts/:id/complete'],
  [/^\/store\/shipping-options$/, '/store/shipping-options'],
  [/^\/store\/shop-presentation$/, '/store/shop-presentation'],
  [/^\/store\/payment-collections$/, '/store/payment-collections'],
  [/^\/store\/payment-collections\/[^/]+\/payment-sessions$/, '/store/payment-collections/:id/payment-sessions'],
  [buyerOrderListPath, '/store/orders'],
  [/^\/store\/orders\/[^/]+$/, '/store/orders/:id'],
]

function attachDiagnostic(req: MedusaRequest, res: MedusaResponse) {
  if (res.locals.merqloomDiagnosticAttached) return
  res.locals.merqloomDiagnosticAttached = true
  const path = req.originalUrl.split('?', 1)[0]
  const route = routes.find(([pattern]) => pattern.test(path))?.[1] ?? '/store/:other'
  const method = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'].includes(req.method) ? req.method : 'OTHER'
  res.on('finish', () => {
    const status = Number.isInteger(res.statusCode) && res.statusCode >= 100 && res.statusCode <= 599 ? res.statusCode : 500
    const code = status >= 500 ? 'HTTP_SERVER_ERROR' : status >= 400 ? 'HTTP_CLIENT_ERROR' : 'HTTP_OK'
    process.stdout.write(`${JSON.stringify({ event: 'medusa_http', method, route, status, code })}\n`)
  })
}

// PREVIEW-BINDING: on the local preview, internal buyer routes answer only a TCP peer inside the explicit Compose subnet, and not its
// gateway (host-port traffic arrives from the gateway). The Host header is never read. Anything else gets the same 404 as a binding
// denial, before any work.
const buyerIngressGuard = (req: any, res: any, next: () => void) => {
  if (internalIngressAllowed(process.env, req.socket?.remoteAddress)) return next()
  res.status(404).json({ code: 'BUYER_BINDING_UNAVAILABLE' })
}
const nativeErrorHandler = errorHandler()
const protectedByScope = (req: any, cart: string) => transferCartProtected(req.scope, cart)

// MQ-401-1 (G-W3-4, G-W3-5): answers that depend on who is asking are private to that caller.
// Medusa's own handlers set no Cache-Control (only the two SSE subscribe routes, which write their own head and are left alone),
// so one header before the handler is enough. The framework registers its own body parser, CORS and /admin auth ahead of this
// list (router.js:155), so an anonymous /admin 401 (authenticate-middleware.js:80) is answered before this runs.
const nativePrivatePath = /^\/(?:auth|admin)(?:\/|$)|^\/store\/(?:carts|customers\/me|payment-collections)(?:\/|$)/i
function privateNoStore(_req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  res.setHeader('Cache-Control', 'private, no-store')
  next()
}

export default defineMiddlewares({
  routes: [
    ...['/auth{/*rest}', '/store/carts{/*rest}', '/store/customers/me{/*rest}', '/store/payment-collections{/*rest}', '/admin{/*rest}']
      .map(matcher => ({ matcher, middlewares: [privateNoStore] })),
    { matcher: '/internal/buyer/transfer', method:['POST'], bodyParser:{sizeLimit:'1kb'} },
    { matcher: '/internal/buyer/cart', method:['POST'], bodyParser:{sizeLimit:'1kb'} },
    ...['/internal/buyer/cart/edit', '/internal/buyer/cart/outcome', '/internal/buyer/cart/totals']
      .map(matcher => ({ matcher, method:['POST' as const], bodyParser:{sizeLimit:'1kb'} })),
    ...(transferProofRequested() ? [
      { matcher: '/store/carts', method:['POST' as const], middlewares: [refuseReservedField(bodyItems)] },
      { matcher: '/store/carts/:id/line-items', method:['POST' as const], middlewares: [refuseReservedField(body => [body])] },
      { matcher: '/store/carts/:id/line-items/:line_id', method:['POST' as const], middlewares: [refuseReservedField(body => [body])] },
      // C1-EDIT-1 backstop: no native amounts for a cart whose totals are pending or whose owner edit is unresolved, whatever the
      // edit switches say (installed schema only). The account view reads such a cart through the signed lookup instead.
      { matcher: '/store/carts/:id', method:['GET' as const],
        middlewares: [async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
          try {
            if (!await nativeTotalsUnconfirmed(req.scope, req.params.id)) { next(); return }
            res.setHeader('Cache-Control', 'private, no-store')
            res.status(409).json({ code: 'CART_TOTALS_UNCONFIRMED' })
          } catch (error) { next(error) }
        }] },
      // Narrowed (Xyrel, option A): these refuse only a protected cart; an ordinary preview cart works as before.
      { matcher: '/store/carts/:id/line-items/:line_id', method:['DELETE' as const],
        middlewares: [refuseProtectedCart(req => Promise.resolve(req.params.id), { isProtected: protectedByScope }, res => checkoutUnavailable(res))] },
      { matcher: '/store/carts/:id/complete', method:['POST' as const],
        middlewares: [async (req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) => {
          try { await guardTransferCartMutation(req.scope, req.params.id); next() }
          catch (error) { next(error) }
        }] },
      { matcher: '/store/carts/:id/promotions', method:['POST' as const, 'DELETE' as const],
        middlewares: [refuseProtectedCart(req => Promise.resolve(req.params.id), { isProtected: protectedByScope }, res => checkoutUnavailable(res))] },
      { matcher: '/store/carts/:id/taxes', method:['POST' as const],
        middlewares: [refuseProtectedCart(req => Promise.resolve(req.params.id), { isProtected: protectedByScope }, res => checkoutUnavailable(res))] },
      // The cart of a new collection comes from body.cart_id; a missing or invalid one goes to native validation.
      { matcher: '/store/payment-collections', method:['POST' as const],
        middlewares: [refuseProtectedCart(req => { const id = req.body?.cart_id; return Promise.resolve(typeof id === 'string' && id ? id : undefined) },
          { isProtected: protectedByScope }, res => checkoutUnavailable(res))] },
      // The cart of an existing collection comes from its cart link; a collection with no live link is refused.
      { matcher: '/store/payment-collections/:id/payment-sessions', method:['POST' as const],
        middlewares: [refuseProtectedCart(req => cartOfPaymentCollection(req.scope, req.params.id), { isProtected: protectedByScope }, res => checkoutUnavailable(res))] },
    ] : []),
    { matcher: '/internal/buyer/{*rest}', middlewares: [buyerIngressGuard] },
    { matcher: '/internal/buyer/session', method:['POST'], bodyParser:{sizeLimit:'1kb'} },
    { matcher: '/internal/buyer/orders', method:['POST'], bodyParser:{sizeLimit:'1kb'} },
    { matcher: '/internal/buyer/profile', method:['POST'], bodyParser:{sizeLimit:'1kb'} },
    // B1: account saved items (Opus) and the address book (Q). The assertion travels in the header; the body is {}.
    { matcher: '/internal/buyer/saved', method:['POST'], bodyParser:{sizeLimit:'1kb'} },
    { matcher: '/internal/buyer/addresses', method:['POST'], bodyParser:{sizeLimit:'2kb'} },
    { matcher: '/auth/:actor/:provider{/*rest}', middlewares:[allowAuthMethod] },
    { matcher: '/merchant/applicant', method:['POST'], middlewares:[
      privateNoStore,
      authenticate('merchant_applicant', ['bearer'], { allowUnregistered:true }),
    ] },
    { matcher: '/merchant/applicant', method:['GET'], middlewares:[privateNoStore, authenticate('merchant_applicant', ['bearer'])] },
    { matcher: '/merchant/applicant/activation', method:['GET','HEAD','POST'], bodyParser:{sizeLimit:'2kb'}, middlewares:[
      (_req,res,next) => { res.setHeader('Cache-Control','private, no-store'); next() },
      authenticate('merchant_applicant', ['bearer']),
    ] },
    // SetupView v1 exists only in the verified disposable commercial proof: otherwise an empty private 404
    // before authentication or any setup read. Unauthenticated requests reach the handler, which answers 401.
    { matcher: '/merchant/applicant/setup', method:['GET','HEAD'], middlewares:[
      async (req, res, next) => {
        res.setHeader('Cache-Control','private, no-store')
        if (setupProofEnabled() && await setupDatabaseVerified(req.scope)) { next(); return }
        res.status(404).end()
      },
      authenticate('merchant_applicant', ['bearer'], { allowUnauthenticated:true }),
    ] },
    { matcher: '/merchant/applicant/presentation', method:['GET','HEAD','POST'], bodyParser:{sizeLimit:'16kb'}, middlewares:[
      presentationGate, authenticate('merchant_applicant', ['bearer'], { allowUnauthenticated:true }),
    ] },
    { matcher: '/merchant/applicant/preview', method:['GET','HEAD','POST'], middlewares:[
      presentationGate, authenticate('merchant_applicant', ['bearer'], { allowUnauthenticated:true }),
    ] },
    { matcher: '/merchant/applicant/publication', method:['GET','HEAD','POST'], bodyParser:{sizeLimit:'16kb'}, middlewares:[
      publicationGate, authenticate('merchant_applicant', ['bearer'], { allowUnauthenticated:true }),
    ] },
    { matcher: '/merchant/applicant/publication/:number', method:['GET','HEAD','POST'], bodyParser:{sizeLimit:'1kb'}, middlewares:[
      publicationGate, authenticate('merchant_applicant', ['bearer'], { allowUnauthenticated:true }),
    ] },
    { matcher: '/store/shop-presentation', method:['GET','HEAD'], middlewares:[publicPresentationGate] },
    { matcher: '/merchant/applicant/quote-request', method:['GET','HEAD','POST'], bodyParser:{sizeLimit:'8kb'}, middlewares:[
      quoteGate, authenticate('merchant_applicant', ['bearer'], { allowUnauthenticated:true }),
    ] },
    { matcher: '/merchant/applicant/quote-request/withdraw', method:['GET','HEAD','POST'], bodyParser:{sizeLimit:'1kb'}, middlewares:[
      quoteGate, authenticate('merchant_applicant', ['bearer'], { allowUnauthenticated:true }),
    ] },
    { matcher: '/store/supplier-application', method:['GET','HEAD','POST'], bodyParser:{sizeLimit:'16kb'}, middlewares:[supplierApplicationGate] },
    { matcher: '/store/{*splat}', middlewares: [(req, res, next) => { attachDiagnostic(req, res); next() }] },
    { matcher: buyerOrderPath, middlewares:[(_req, res, next) => { privateOrderResponse(res); next() }] },
    { matcher: '/store/orders/:id', method:['GET','HEAD'], middlewares:[
      authenticate('customer', ['session', 'bearer'], {allowUnauthenticated:true}),
    ] },
    ...(supplierRoutingProofEnabled() ? [{
      matcher: '/store/supplier-proof/carts/:id/complete', method: ['POST' as const],
      middlewares: [authenticate('customer', ['bearer'])],
    }] : []),
    // Each supplier handler opts out of the default Admin API-key path.
    { matcher: '/admin/supplier/imports', method:['POST'], bodyParser:{sizeLimit:'512kb'},
      middlewares:supplierAuthentication },
    { matcher: '/admin/supplier/imports/:id', method:['GET'],
      middlewares:supplierAuthentication },
    { matcher: '/admin/supplier/overview', method:['GET'], middlewares:supplierAuthentication },
    { matcher: '/admin/supplier/orders', method:['GET'], middlewares:supplierAuthentication },
    { matcher: '/admin/supplier/requests/:id', method:['GET'], middlewares:supplierAuthentication },
    { matcher: '/admin/supplier/requests/:id/retry', method:['POST'], bodyParser:{sizeLimit:'2kb'},
      middlewares:supplierAuthentication },
    { matcher: '/admin/supplier/mappings', method:['GET', 'POST'], bodyParser:{sizeLimit:'4kb'}, middlewares:[c5Gate, ...supplierAuthentication] },
    { matcher: '/admin/supplier/mappings/:id', method:['GET'], middlewares:[c5Gate, ...supplierAuthentication] },
    { matcher: '/admin/supplier/mappings/:id/adopt', method:['POST'], bodyParser:{sizeLimit:'2kb'}, middlewares:[c5Gate, ...supplierAuthentication] },
    { matcher: '/admin/supplier/mappings/:id/approve', method:['POST'], bodyParser:{sizeLimit:'2kb'}, middlewares:[c5Gate, ...supplierAuthentication] },
    { matcher: '/admin/supplier/mappings/:id/cost', method:['POST'], bodyParser:{sizeLimit:'2kb'}, middlewares:[c5Gate, ...supplierAuthentication] },
    { matcher: '/admin/supplier/mappings/:id/retire', method:['POST'], bodyParser:{sizeLimit:'2kb'}, middlewares:[c5Gate, ...supplierAuthentication] },
    { matcher: '/admin/supplier/exceptions', method:['GET'], middlewares:[c5Gate, ...supplierAuthentication] },
    // C4-0 payment proof reads: an empty private 404 before authentication outside the verified proof.
    { matcher: '/admin/payment-proof/orders/:id', method:['GET'], middlewares:paymentProofAuthentication },
    { matcher: '/admin/payment-proof/sessions/:id', method:['GET'], middlewares:paymentProofAuthentication },
  ],
  errorHandler: async (error: unknown, req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    if (presentationPath.test(req.path)) {
      // Body-parser failures can precede the gate, so the gate is rechecked here. No error text leaves.
      presentationHeaders(res)
      const enabled = req.scope ? await presentationEnabled(req.scope).catch(() => false) : presentationProofEnabled()
      if (!enabled) { res.status(404).end(); return }
      const { statusCode } = getHttpResponseFromError(error)
      const type = (error as { type?:unknown } | null)?.type
      if (statusCode === 413 || type === 'entity.too.large') { res.status(413).json({code:'PRESENTATION_TOO_LARGE'}); return }
      if (type === 'entity.parse.failed' || (statusCode === 400 && type !== undefined)) {
        res.status(400).json({code:'INVALID_PRESENTATION', field:'form'})
        return
      }
      res.status(503).json({code:'PREVIEW_UNAVAILABLE'})
      return
    }
    if (publicationPath.test(req.path)) {
      // Body-parser failures can precede the gate, so the gate is rechecked here. Only fixed codes leave.
      publicationHeaders(res)
      const enabled = req.scope ? await publicationEnabled(req.scope).catch(() => false) : publicationProofEnabled()
      if (!enabled) { res.status(404).end(); return }
      const { statusCode } = getHttpResponseFromError(error)
      const type = (error as { type?:unknown } | null)?.type
      if (statusCode === 413 || type === 'entity.too.large') { res.status(413).json({version:1, code:'TOO_LARGE'}); return }
      if (type === 'entity.parse.failed' || (statusCode === 400 && type !== undefined)) {
        res.status(400).json({version:1, code:'INVALID_INPUT'})
        return
      }
      res.status(503).json({version:1, code:'SERVICE_UNAVAILABLE'})
      return
    }
    if (quotePath.test(req.path)) {
      // Body-parser failures can precede the gate, so the gate is rechecked here. Only fixed codes leave.
      quoteHeaders(res)
      const enabled = req.scope ? await quoteEnabled(req.scope).catch(() => false) : quoteProofEnabled()
      if (!enabled) { res.status(404).end(); return }
      const { statusCode } = getHttpResponseFromError(error)
      const type = (error as { type?:unknown } | null)?.type
      if (statusCode === 413 || type === 'entity.too.large') { res.status(413).json({code:'TOO_LARGE'}); return }
      if (type === 'entity.parse.failed' || (statusCode === 400 && type !== undefined)) {
        res.status(400).json({code:'INVALID', fields:['form']})
        return
      }
      res.status(503).json({code:'UNAVAILABLE'})
      return
    }
    if (supplierApplicationPath.test(req.path)) {
      // Body-parser failures can precede the gate, so the gate is rechecked here. Only fixed codes leave.
      supplierApplicationHeaders(res)
      const enabled = req.scope ? await supplierApplicationEnabled(req.scope).catch(() => false) : supplierApplicationProofEnabled()
      if (!enabled) { res.status(404).end(); return }
      attachDiagnostic(req, res)
      const { statusCode } = getHttpResponseFromError(error)
      const type = (error as { type?:unknown } | null)?.type
      if (statusCode === 413 || type === 'entity.too.large') { res.status(413).json({code:'TOO_LARGE'}); return }
      if (type === 'entity.parse.failed' || (statusCode === 400 && type !== undefined)) {
        res.status(400).json({code:'INVALID', fields:['form']})
        return
      }
      res.status(503).json({code:'UNAVAILABLE'})
      return
    }
    // A native failure on a private path (for example a missing publishable key) is as private as its success.
    if (nativePrivatePath.test(req.path) && !res.getHeader('Cache-Control')) res.setHeader('Cache-Control', 'private, no-store')
    if (req.originalUrl.startsWith('/store/')) attachDiagnostic(req, res)
    if (publicPresentationPath.test(req.path)) {
      // Native Store rules answer an invalid publishable key; any other failure is an empty 503, never a body.
      publicPresentationHeaders(res)
      const enabled = req.scope ? await publicationEnabled(req.scope).catch(() => false) : publicationProofEnabled()
      if (!enabled) { res.status(404).end(); return }
      const { statusCode } = getHttpResponseFromError(error)
      if (statusCode < 500 && req.scope) { nativeErrorHandler(error, req, res, next); return }
      res.status(503).end()
      return
    }
    if (buyerTransferPath.test(req.path)) {
      res.setHeader('Cache-Control','private, no-store')
      res.status(404).json({code:'BUYER_TRANSFER_UNAVAILABLE'})
      return
    }
    if (buyerCartPath.test(req.path)) {
      // F4: a body-parser or other error leaves the saved-cart lookup as its one uniform refusal.
      res.setHeader('Cache-Control','private, no-store')
      res.status(404).json({code:'BUYER_CART_UNAVAILABLE'})
      return
    }
    if (buyerBindingPath.test(req.path)) {
      const { statusCode } = getHttpResponseFromError(error)
      res.setHeader('Cache-Control','private, no-store')
      res.status(statusCode >= 500 ? 503 : 404).json({code:'BUYER_BINDING_UNAVAILABLE'})
      return
    }
    if (activationPath.test(req.path)) {
      const { statusCode } = getHttpResponseFromError(error)
      res.setHeader('Cache-Control','private, no-store')
      res.status(statusCode >= 500 ? 503 : statusCode).json({code:statusCode >= 500 ? 'ACTIVATION_UNAVAILABLE' : 'REQUEST_REJECTED'})
      return
    }
    if (setupPath.test(req.path)) {
      res.setHeader('Cache-Control','private, no-store')
      res.status(503).json({code:'SETUP_UNAVAILABLE'})
      return
    }
    if (completionPath.test(req.path)) {
      const { statusCode } = getHttpResponseFromError(error)
      const disallowed = error instanceof MedusaError && error.type === MedusaError.Types.NOT_ALLOWED
      const status = disallowed || statusCode === 401 || statusCode === 403 ? 404 : statusCode
      checkoutUnavailable(res, status >= 500 ? 503 : status)
      return
    }
    if (buyerOrderPath.test(req.path)) {
      const { statusCode } = getHttpResponseFromError(error)
      const invalidListQuery = statusCode === 400 && buyerOrderListPath.test(req.path)
      orderUnavailable(res, statusCode >= 500 ? 503 : invalidListQuery ? 400 : 404)
      return
    }
    if (c5Path.test(req.path)) {
      // Body-parser failures can precede the gate, so the gate is rechecked here. Only fixed codes leave.
      res.setHeader('Cache-Control', 'private, no-store')
      const enabled = req.scope ? await c5Enabled(req.scope).catch(() => false) : c5ProofEnabled()
      if (!enabled) { res.status(404).end(); return }
      const { statusCode } = getHttpResponseFromError(error)
      const type = (error as { type?:unknown } | null)?.type
      if (statusCode === 401 || statusCode === 403) { res.status(statusCode).json({error:{code:statusCode === 401 ? 'SUPPLIER_UNAUTHORIZED' : 'SUPPLIER_FORBIDDEN'}}); return }
      if (statusCode === 413 || type === 'entity.too.large' || type === 'entity.parse.failed' || (statusCode === 400 && type !== undefined)) {
        res.status(400).json({error:{code:'INVALID_REQUEST'}})
        return
      }
      res.status(statusCode >= 500 ? 503 : statusCode).json({error:{code:statusCode >= 500 ? 'SUPPLIER_UNAVAILABLE' : 'SUPPLIER_REQUEST_REJECTED'}})
      return
    }
    if (req.originalUrl.startsWith('/admin/supplier/')) {
      const { statusCode } = getHttpResponseFromError(error)
      res.setHeader('Cache-Control', 'private, no-store')
      res.status(statusCode).json({error:{code:statusCode >= 500 ? 'SUPPLIER_UNAVAILABLE' : 'SUPPLIER_REQUEST_REJECTED'}})
      return
    }
    if (nativeCartPath.test(req.path) && ownerEditRefusal(error)) {
      res.setHeader('Cache-Control', 'private, no-store')
      res.status(409).json({ code: 'CART_EDIT_REFUSED' })
      return
    }
    if (req.scope) { nativeErrorHandler(error, req, res, next); return }
    // The native fallback uses console.error with the raw error when scope is absent.
    const { statusCode, body } = getHttpResponseFromError(error)
    res.status(statusCode).json(body)
  },
})
