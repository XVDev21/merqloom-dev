import 'server-only'
import { Auth0Client } from '@auth0/nextjs-auth0/server'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHmac, randomBytes } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { merchantEntryElsewhere } from '../entry-guard'
import { merchantGoogleSettings, type MerchantGoogleSettings } from './google-config'
import { applicantCookie, applicantCookieOptions, applicantSignedIn, endApplicantSession, exchangeGoogleApplicant, googleSession,
  openApplicantSession } from './session'

// MG v1 merchant Google entry (docs/handoffs/MERCHANT-GOOGLE.md, Amendment 1; docs/architecture/MERCHANT_GOOGLE.md).
// One Google route serves both entry modes (Amendment 2: /merchant-auth/google): after the provider proves the Google identity, the native register exchange
// resumes a known merchant or creates one waiting applicant. The pinned Auth0 SDK validates the OIDC login. Its session
// cookie is never sent to the browser: the only merchant session is the existing short-lived opaque applicant session.
export const merchantAuthPath = '/merchant-auth'
export const merchantRoutes = { start:merchantAuthPath + '/google', callback:merchantAuthPath + '/callback' }
const sdkSessionCookie = 'merqloom_merchant_sdk'
const transactionPrefix = 'merqloom_merchant_tx_'
const privateHeaders = { 'Cache-Control':'private, no-store', 'X-Robots-Tag':'noindex, nofollow', 'Referrer-Policy':'no-referrer' }
const audience = 'merqloom:merchant-applicant'
const googleSubject = /^google-oauth2\|[\x21-\x7e]{1,150}$/
const emailAddress = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/

type Verified = { sub:string; email:string }
type Outcome = { verified?:Verified; cancelled?:boolean }
// Carries the SDK's validated callback result back to the request that holds the browser's cookies.
const callback = new AsyncLocalStorage<Outcome>()
let cached: { key:string; client:Auth0Client } | undefined

function merchantAuth(settings:MerchantGoogleSettings) {
  const key = JSON.stringify(settings)
  if (cached?.key === key) return cached.client
  const secure = settings.origin.protocol === 'https:'
  const client = new Auth0Client({
    domain:settings.domain, clientId:settings.clientId, clientSecret:settings.clientSecret, secret:settings.secret,
    appBaseUrl:settings.origin.origin, signInReturnToPath:'/onboarding', enableAccessTokenEndpoint:false,
    routes:{ login:merchantRoutes.start, callback:merchantRoutes.callback, logout:merchantAuthPath + '/logout' },
    // Interactive Google authentication on every merchant entry. A shared Auth0 or Google session alone never suffices:
    // max_age=0 makes the SDK reject an ID token whose auth_time is not fresh.
    authorizationParameters:{ scope:'openid profile email', connection:settings.connection, prompt:'login', max_age:0 },
    session:{ rolling:false, absoluteDuration:60, cookie:{ name:sdkSessionCookie, path:merchantRoutes.callback, secure } },
    transactionCookie:{ prefix:transactionPrefix, path:merchantAuthPath, secure },
    onCallback:async (error, _context, session) => {
      const outcome = callback.getStore()
      if (outcome && !error && session) {
        const { iss, sub, email, email_verified } = session.user
        const address = typeof email === 'string' ? email.trim().toLowerCase() : ''
        if (iss === settings.issuer && typeof sub === 'string' && googleSubject.test(sub) && email_verified === true &&
          address.length <= 254 && emailAddress.test(address)) outcome.verified = { sub, email:address }
      }
      if (outcome && (error?.cause as { code?:string } | undefined)?.code === 'access_denied') outcome.cancelled = true
      return NextResponse.redirect(new URL('/onboarding', settings.origin), 303)
    },
  })
  cached = { key, client }
  return client
}

// A one-use, 30-second assertion for the native merchant-google provider (MG-S exchange v1). Server-to-server only.
function assertion(settings:MerchantGoogleSettings, { sub, email }:Verified) {
  const iat = Math.floor(Date.now() / 1000)
  const claims = { v:1, aud:audience, iss:settings.issuer, sub, email, email_verified:true, intent:'register',
    nonce:randomBytes(32).toString('hex'), iat, exp:iat + 30 }
  const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url')
  const mac = createHmac('sha256', Buffer.from(settings.assertionSecret, 'hex')).update('v1.' + payload, 'utf8').digest('hex')
  return `v1.${payload}.${mac}`
}

// Next requires an absolute Location. Next itself rewrites a Location on its own request URL to a relative one, so
// passing request.nextUrl keeps the browser on the origin it already uses (and whose cookies it holds).
function leave(error:'google' | 'cancelled' | 'unavailable', base:URL) {
  return new NextResponse(null, { status:303, headers:{ ...privateHeaders, Location:new URL('/sign-in?error=' + error, base.origin).href } })
}

// The explicit loopback development pair: localhost and 127.0.0.1 on the configured port, only for plain HTTP.
function alias(origin:URL) {
  if (origin.protocol !== 'http:') return undefined
  if (origin.hostname === 'localhost') return '127.0.0.1:' + origin.port
  if (origin.hostname === '127.0.0.1') return 'localhost:' + origin.port
  return undefined
}

export async function handleMerchantAuth(request:NextRequest) {
  const path = request.nextUrl.pathname
  if (path !== merchantRoutes.start && path !== merchantRoutes.callback) return new NextResponse(null, { status:404, headers:privateHeaders })
  if (request.method !== 'GET') return new NextResponse(null, { status:405, headers:{ ...privateHeaders, Allow:'GET' } })
  const settings = merchantGoogleSettings()
  if (!settings) return leave('unavailable', request.nextUrl)
  const { origin } = settings
  const host = request.headers.get('host')
  if (host !== origin.host) {
    // An allowed alias start moves to the exact canonical start before any SDK call or cookie. No query, return
    // target or cookie crosses origins. Alias callbacks and unknown hosts fail closed.
    if (path === merchantRoutes.start && host && host === alias(origin)) {
      return new NextResponse(null, { status:303, headers:{ ...privateHeaders, Location:new URL(merchantRoutes.start, origin).href } })
    }
    return path === merchantRoutes.callback && host === alias(origin) ? leave('google', request.nextUrl) : new NextResponse(null, { status:404, headers:privateHeaders })
  }
  const current = request.cookies.get(applicantCookie)?.value
  let auth: Auth0Client
  try { auth = merchantAuth(settings) } catch { return leave('unavailable', origin) }

  // SESSION + TOAST v1: a shopper or supplier session starts no merchant Google entry and completes none left open in another tab.
  try {
    const home = await merchantEntryElsewhere(request)
    if (home) return new NextResponse(null, { status:303, headers:{ ...privateHeaders, Location:new URL(home, origin).href } })
  } catch {
    return leave('google', origin)
  }
  if (path === merchantRoutes.start) {
    try {
      // An applicant already signed in on this origin resumes without switching accounts.
      if (await applicantSignedIn(current)) {
        return new NextResponse(null, { status:303, headers:{ ...privateHeaders, Location:new URL('/onboarding', origin).href } })
      }
      // The incoming query is never forwarded: the SDK sees only the fixed canonical start.
      const response = await auth.startInteractiveLogin({}, new NextRequest(new URL(merchantRoutes.start, origin), { headers:request.headers }))
      if (response.status >= 400 || !response.headers.get('location')) return leave('google', origin)
      for (const [name, value] of Object.entries(privateHeaders)) response.headers.set(name, value)
      return response
    } catch {
      return leave('google', origin)
    }
  }

  const outcome: Outcome = {}
  const url = new URL(merchantRoutes.callback, origin)
  url.search = request.nextUrl.search
  let validated: NextResponse
  try {
    validated = await callback.run(outcome, () => auth.middleware(new NextRequest(url, { headers:request.headers })))
  } catch {
    return leave('google', origin)
  }
  let result: NextResponse
  try {
    if (outcome.cancelled) result = leave('cancelled', origin)
    else if (!outcome.verified) result = leave('google', origin)
    else if (await applicantSignedIn(current)) {
      result = new NextResponse(null, { status:303, headers:{ ...privateHeaders, Location:new URL('/onboarding', origin).href } })
    } else {
      const verified = outcome.verified
      const token = await exchangeGoogleApplicant(() => assertion(settings, verified))
      if (!token) result = leave('google', origin)
      else {
        result = new NextResponse(null, { status:303, headers:{ ...privateHeaders, Location:new URL('/onboarding', origin).href } })
        result.cookies.set(applicantCookie, await openApplicantSession(token, current, 'google'), applicantCookieOptions())
      }
    }
  } catch {
    result = leave('google', origin)
  }
  // Only the SDK's transaction cleanup reaches the browser. Its session cookie is discarded, never set.
  for (const cookie of validated.cookies.getAll()) if (cookie.name.startsWith(transactionPrefix)) result.cookies.set(cookie)
  for (const { name } of request.cookies.getAll()) if (name === sdkSessionCookie || name.startsWith(sdkSessionCookie + '__')) {
    result.cookies.set(name, '', { path:merchantRoutes.callback, maxAge:0 })
  }
  return result
}

// With merchant Google turned off, a session that Google opened ends at once and the merchant sees the fixed
// "unavailable" message on the entry page. The backend independently refuses such sessions (MG-S switch-off).
export async function refuseDisabledGoogleSession(request:NextRequest) {
  const id = request.cookies.get(applicantCookie)?.value
  if (!id || merchantGoogleSettings()) return null
  try {
    if (!await googleSession(id)) return null
    await endApplicantSession(id)
  } catch {
    return null
  }
  const response = leave('unavailable', request.nextUrl)
  response.cookies.delete(applicantCookie)
  return response
}
