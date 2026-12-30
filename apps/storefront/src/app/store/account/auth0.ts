import 'server-only'
import { Auth0Client } from '@auth0/nextjs-auth0/server'
import { AsyncLocalStorage } from 'node:async_hooks'
import { NextRequest, NextResponse } from 'next/server'
import { otherActorHome } from '../../active-session'
import { browserSession, readSession, sessionCookie } from '../session'
import { buyerCancelled, buyerRevoked, buyerSignedIn, buyerSignedOut, buyerSubject, ownershipEnabled, type VerifiedBuyer } from './ownership'
import { shopperReturn } from './return-path'

export const accountPath = '/store/account'
// SETTINGS: a moved cart, a conflict or a refusal is explained on the protected saved-cart page.
export const savedCartPath = '/store/account/saved-cart'
const authPath = accountPath + '/auth'
export const buyerRoutes = {
  login: authPath + '/login',
  callback: authPath + '/callback',
  logout: authPath + '/logout',
}
const privateHeaders = { 'Cache-Control': 'private, no-store' }
// The SDK session cookie configured in buyerAuth (scripts/auth-02.test.mjs checks the two names match).
const accountCookie = 'merqloom_store_account'
// The SDK splits a large session cookie into numbered parts (name__0, name__1; older releases name.0).
const accountCookiePart = /^merqloom_store_account(?:__|\.)\d+$/
const hasAccountCookie = (request: NextRequest) =>
  request.cookies.getAll().some(({ name }) => name === accountCookie || accountCookiePart.test(name))
let client: Auth0Client | undefined
// Carries the SDK's verified callback result back to the request that holds the browser's cookies.
const callback = new AsyncLocalStorage<{ buyer?: VerifiedBuyer; cancelled?: boolean }>()

export function appOrigin() {
  const value = process.env.APP_BASE_URL
  if (!value) return null
  const url = URL.parse(value)
  if (!url || url.href !== url.origin + '/') return null
  if (url.protocol === 'https:') return url
  return process.env.MERQLOOM_LOOPBACK_HTTP === 'true' && url.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ? url : null
}

export function socialConnections() {
  return {
    google: process.env.MERQLOOM_AUTH0_GOOGLE_CONNECTION?.trim(),
    apple: process.env.MERQLOOM_AUTH0_APPLE_CONNECTION?.trim(),
  }
}

export function buyerAuth() {
  if (client) return client
  const base = appOrigin()
  const domain = process.env.AUTH0_DOMAIN?.trim()
  const clientId = process.env.AUTH0_CLIENT_ID?.trim()
  const clientSecret = process.env.AUTH0_CLIENT_SECRET?.trim()
  const secret = process.env.AUTH0_SECRET?.trim()
  if (!base || !domain || !clientId || !clientSecret || !secret || !/^[a-f\d]{64}$/i.test(secret)) return null
  try {
    client = new Auth0Client({
      domain, clientId, clientSecret, secret, appBaseUrl:base.origin, routes:buyerRoutes,
      signInReturnToPath:accountPath, enableAccessTokenEndpoint:false,
      authorizationParameters:{scope:'openid profile email'},
      session:{rolling:false, absoluteDuration:3600, cookie:{name:'merqloom_store_account', path:'/', secure:base.protocol === 'https:'}},
      transactionCookie:{prefix:'merqloom_store_tx_', path:authPath, secure:base.protocol === 'https:'},
      onCallback:async (error, context, session) => {
        const result = callback.getStore()
        if (result && !error && session) result.buyer = { sub:session.user.sub, email:session.user.email,
          sid:session.internal?.sid ?? '', createdAt:session.internal?.createdAt ?? Math.floor(Date.now() / 1000) }
        if (result && (error?.cause as { code?: string } | undefined)?.code === 'access_denied') result.cancelled = true
        const target = error ? accountPath+'?error=auth' : shopperReturn(context.returnTo) ?? accountPath
        return NextResponse.redirect(new URL(target, base), 303)
      },
    })
  } catch {
    return null
  }
  return client
}

// SIGNED-IN-GUARD: true only for a shopper sign-in this store still honours, so that no second sign-in or sign-up starts over
// it. Ended, revoked, unreadable or another account's state reads as signed out, the same way the account page reads it: the
// account page must never offer a sign-in that would only send the shopper back.
// SESSION + TOAST v1: also read by the merchant and supplier entries (no request: a page, action or route reads its cookies).
export async function shopperActive(request?:NextRequest) {
  try {
    const auth = buyerAuth()
    const session = auth && await (request ? auth.getSession(request) : auth.getSession())
    if (!session) return false
    if (!ownershipEnabled()) return true
    const browser = request ? await browserSession(request.cookies.get(sessionCookie)?.value) : await readSession()
    if (await buyerRevoked(session.internal.sid)) return false
    const subject = buyerSubject(session.user.sub)
    const expiry = browser.expiredAccount
    if (expiry?.subject === subject && (!expiry.signIn || expiry.signIn === buyerSubject(session.internal.sid))) return false
    const store = browser.session
    return store?.entry !== 'expired' && (!store?.account || store.account.subject === subject)
  } catch {
    return false
  }
}

function recover(base:URL) {
  return new NextResponse(null, {status:303, headers:{...privateHeaders, Location:new URL(accountPath+'?error=auth', base).href}})
}

export async function handleBuyerAuth(request:NextRequest) {
  const path = request.nextUrl.pathname
  if (!Object.values(buyerRoutes).includes(path)) return new NextResponse(null, {status:404, headers:privateHeaders})
  if (request.method !== 'GET') return new NextResponse(null, {status:405, headers:{...privateHeaders, Allow:'GET'}})
  const auth = buyerAuth()
  const base = appOrigin()
  if (!base || request.headers.get('host') !== base.host) {
    return new NextResponse('<p>Buyer sign-in is unavailable at this address.</p><a href="/store/cart">Return to cart</a>',
      {status:503, headers:{...privateHeaders, 'Content-Type':'text/html; charset=utf-8'}})
  }
  if (!auth) return recover(base)
  const url = new URL(path, base)
  // SESSION + TOAST v1: a merchant or supplier session closes every shopper sign-in, sign-up, reset and callback. Sign-out stays open.
  const elsewhere = async () => {
    const home = path === buyerRoutes.logout ? null : await otherActorHome('shopper', null)
    return home && new NextResponse(null, {status:303, headers:{...privateHeaders, Location:new URL(home, base).href}})
  }
  // SESSION + TOAST v1: the shopper signed in now. A callback for another account, from a sign-in left open in another tab or a
  // Change password form where someone else signed in, never replaces it. The same account (Change password) completes as before.
  let holder: string | undefined
  if (path === buyerRoutes.callback) {
    const away = await elsewhere()
    if (away) return away
    // Fail closed: a shopper who is signed in but cannot be read again is still the one to keep ('' matches no account).
    if (await shopperActive(request)) holder = (await auth.getSession(request).catch(() => null))?.user.sub ?? ''
    url.search = request.nextUrl.search
  } else if (path === buyerRoutes.login) {
    const mode = request.nextUrl.searchParams.get('mode')
    const provider = request.nextUrl.searchParams.get('provider')
    // The header names the page it was on. The account page names none and keeps the account as its return.
    const from = request.nextUrl.searchParams.get('returnTo')
    // Change password is the one sign-in a signed-in shopper may open.
    if (mode !== 'reset' && await shopperActive(request)) {
      return new NextResponse(null, {status:303, headers:{...privateHeaders, Location:new URL(shopperReturn(from) ?? accountPath, base).href}})
    }
    const away = await elsewhere()
    if (away) return away
    if (mode === 'signup') url.searchParams.set('screen_hint', 'signup')
    // Forgot password: the hosted login form must show, so an existing sign-in cannot skip it, and no provider is chosen.
    if (mode === 'reset') url.searchParams.set('prompt', 'login')
    if (from !== null) url.searchParams.set('returnTo', shopperReturn(from) ?? '/store')
    if (provider && mode !== 'reset') {
      const connections = socialConnections()
      const connection = provider === 'google' || provider === 'apple' ? connections[provider] : undefined
      if (!connection) return recover(base)
      url.searchParams.set('connection', connection)
    }
  } else {
    url.searchParams.set('returnTo', new URL(accountPath, base).href)
  }
  let disconnected = false
  const cleanup = (response: NextResponse) => {
    if (disconnected) response.cookies.delete(sessionCookie)
    return response
  }
  try {
    if (path === buyerRoutes.logout) {
      // AUTH-02. A current session passes its sid, or '' when its ID token named none (the SDK stores an empty sid). With
      // no readable session (none, damaged, expired or a read error) the sign-in cookie still being sent only asks for the
      // browser's cart to be disconnected: '' revokes nothing, proves no identity and claims no provider sign-out. Only a
      // browser without that cookie is a guest: undefined.
      const session = await auth.getSession(request).catch(() => null)
      const sid = session ? session.internal?.sid ?? '' : hasAccountCookie(request) ? '' : undefined
      disconnected = Boolean(await buyerSignedOut(request, sid))
    }
    const result: { buyer?: VerifiedBuyer; cancelled?: boolean } = {}
    const response = await callback.run(result, () => auth.middleware(new NextRequest(url, {headers:request.headers})))
    if (response.status >= 400) {
      const recovery = recover(base)
      for (const cookie of response.cookies.getAll()) recovery.cookies.set(cookie)
      return cleanup(recovery)
    }
    response.headers.set('Cache-Control', privateHeaders['Cache-Control'])
    if (holder !== undefined && result.buyer && result.buyer.sub !== holder) {
      // Only the SDK's transaction cleanup is kept: the other account's session cookie never reaches the browser.
      const kept = new NextResponse(null, {status:303, headers:{...privateHeaders, Location:new URL(accountPath, base).href}})
      for (const cookie of response.cookies.getAll()) if (cookie.name.startsWith('merqloom_store_tx_')) kept.cookies.set(cookie)
      return kept
    }
    if (result.buyer) {
      // A moved or retrieved cart, a conflict or a refusal is shown on the saved-cart page, so it is never skipped past.
      const state = await buyerSignedIn(request, response, result.buyer)
      if (state && state !== 'linked') response.headers.set('Location', new URL(savedCartPath, base).href)
    }
    if (result.cancelled && await buyerCancelled(request, response)) {
      response.headers.set('Location', new URL(accountPath, base).href)
    }
    return cleanup(response)
  } catch {
    return cleanup(recover(base))
  }
}
