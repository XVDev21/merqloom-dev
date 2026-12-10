import { authenticate, defineMiddlewares, errorHandler, getHttpResponseFromError } from '@medusajs/framework/http'
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { MedusaError } from '@medusajs/framework/utils'
import { supplierRoutingProofEnabled } from '../modules/supplier/routing-proof-target'
import { supplierAuthentication } from './admin/supplier/access'
import { checkoutUnavailable, completionPath } from './store/carts/completion-access'
import { orderUnavailable, privateOrderResponse } from './store/orders/access'

const buyerOrderListPath = /^\/store\/orders\/?$/i
const buyerOrderPath = /^\/store\/orders(?:\/[^/]+(?:\/transfer\/[^/]+)?)?\/?$/i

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

const nativeErrorHandler = errorHandler()

export default defineMiddlewares({
  routes: [
    { matcher: '/auth/:actor/:provider{/*rest}', middlewares: [(req, res, next) => {
      const { actor, provider } = req.params
      // Native non-provider endpoints have their own authentication middleware.
      if ((actor === 'mfa' && ['challenges','factors','recovery-codes'].includes(String(provider)))
        || (actor === 'verification' && ['request','confirm'].includes(String(provider)))
        || (actor === 'token' && provider === 'refresh')) return next()
      const allowed = actor === 'merchant_applicant' ? provider === 'merchant-emailpass'
        : (actor === 'customer' || actor === 'user') ? provider === 'emailpass'
        : actor === 'emailpass' && provider === 'user'
      if (!allowed) { res.sendStatus(404); return }
      if (actor === 'merchant_applicant') {
        const route = req.originalUrl.split('?',1)[0].replace(/\/$/,'')
        const login = '/auth/merchant_applicant/merchant-emailpass'
        if (req.method !== 'POST' || (route !== login && route !== login+'/register')) { res.sendStatus(404); return }
        const { email, password } = (req.body ?? {}) as { email?:unknown; password?:unknown }
        if (typeof email !== 'string' || email.length > 254 || email !== email.trim().toLowerCase()
          || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== 'string'
          || password.length > 128 || password.length < (route === login ? 1 : 12)) {
          res.sendStatus(400); return
        }
      }
      next()
    }] },
    { matcher: '/merchant/applicant', method:['POST'], middlewares:[
      authenticate('merchant_applicant', ['bearer'], { allowUnregistered:true }),
    ] },
    { matcher: '/merchant/applicant', method:['GET'], middlewares:[authenticate('merchant_applicant', ['bearer'])] },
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
    { matcher: '/admin/supplier/requests/:id', method:['GET'], middlewares:supplierAuthentication },
    { matcher: '/admin/supplier/requests/:id/retry', method:['POST'], bodyParser:{sizeLimit:'2kb'},
      middlewares:supplierAuthentication },
  ],
  errorHandler: (error: unknown, req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    if (req.originalUrl.startsWith('/store/')) attachDiagnostic(req, res)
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
    if (req.originalUrl.startsWith('/admin/supplier/')) {
      const { statusCode } = getHttpResponseFromError(error)
      res.setHeader('Cache-Control', 'private, no-store')
      res.status(statusCode).json({error:{code:statusCode >= 500 ? 'SUPPLIER_UNAVAILABLE' : 'SUPPLIER_REQUEST_REJECTED'}})
      return
    }
    if (req.scope) { nativeErrorHandler(error, req, res, next); return }
    // The native fallback uses console.error with the raw error when scope is absent.
    const { statusCode, body } = getHttpResponseFromError(error)
    res.status(statusCode).json(body)
  },
})
