import 'server-only'
import { Auth0Client } from '@auth0/nextjs-auth0/server'
import { NextRequest, NextResponse } from 'next/server'

export const accountPath = '/store/account'
const authPath = accountPath + '/auth'
export const buyerRoutes = {
  login: authPath + '/login',
  callback: authPath + '/callback',
  logout: authPath + '/logout',
}
const privateHeaders = { 'Cache-Control': 'private, no-store' }
let client: Auth0Client | undefined

function appOrigin() {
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
      session:{rolling:false, absoluteDuration:3600, cookie:{name:'merqloom_store_account', path:accountPath, secure:base.protocol === 'https:'}},
      transactionCookie:{prefix:'merqloom_store_tx_', path:authPath, secure:base.protocol === 'https:'},
      onCallback:async error => NextResponse.redirect(new URL(error ? accountPath+'?error=auth' : accountPath, base), 303),
    })
  } catch {
    return null
  }
  return client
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
  if (path === buyerRoutes.callback) {
    url.search = request.nextUrl.search
  } else if (path === buyerRoutes.login) {
    const mode = request.nextUrl.searchParams.get('mode')
    const provider = request.nextUrl.searchParams.get('provider')
    if (mode === 'signup') url.searchParams.set('screen_hint', 'signup')
    if (provider) {
      const connections = socialConnections()
      const connection = provider === 'google' || provider === 'apple' ? connections[provider] : undefined
      if (!connection) return recover(base)
      url.searchParams.set('connection', connection)
    }
  } else {
    url.searchParams.set('returnTo', new URL(accountPath, base).href)
  }
  try {
    const response = await auth.middleware(new NextRequest(url, {headers:request.headers}))
    if (response.status >= 400) {
      const recovery = recover(base)
      for (const cookie of response.cookies.getAll()) recovery.cookies.set(cookie)
      return recovery
    }
    response.headers.set('Cache-Control', privateHeaders['Cache-Control'])
    return response
  } catch {
    return recover(base)
  }
}
