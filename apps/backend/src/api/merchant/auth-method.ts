import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from '@medusajs/framework/http'

const login = '/auth/merchant_applicant/merchant-emailpass'
const nativeActions = /^\/auth\/(?:token\/refresh|verification\/(?:request|confirm)|mfa\/(?:recovery-codes|factors(?:\/[^/]+(?:\/verify)?)?|challenges\/[^/]+\/verify))$/

// Medusa's native allowlist permits unconfigured actor types. Close that default
// while preserving its token, verification, MFA and invited-user handlers.
export function allowAuthMethod(req:MedusaRequest, res:MedusaResponse, next:MedusaNextFunction) {
  const path = req.originalUrl.split('?',1)[0].replace(/\/$/,'')
  const {actor, provider} = req.params
  if (nativeActions.test(path)) return next()
  // Native Admin discovers its configured sign-in providers before showing the form.
  if (path === '/auth/user/providers' && (req.method === 'GET' || req.method === 'HEAD')) return next()
  if ((actor === 'customer' || actor === 'user') && provider === 'emailpass') return next()
  if (path === '/auth/emailpass/user') return next()

  if (req.method !== 'POST' || (path !== login && path !== login+'/register')) {
    res.sendStatus(404)
    return
  }
  const {email, password} = (req.body ?? {}) as {email?:unknown;password?:unknown}
  if (typeof email !== 'string' || email.length > 254 || email !== email.trim().toLowerCase()
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== 'string'
    || password.length > 128 || password.length < (path === login ? 1 : 12)) {
    res.sendStatus(400)
    return
  }
  next()
}
