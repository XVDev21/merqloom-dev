import { NextResponse, type NextRequest } from 'next/server'
import { appOrigin } from './auth0'
import { shopperReturn } from './return-path'

// AUTH-01 · shopper sign-in is bound to one address: APP_BASE_URL. A local preview is also reachable at the other loopback
// names (127.0.0.1 next to localhost), where the sign-in must refuse. A fresh shopper who arrives at such an alias is sent to
// the configured address before any cart or sign-in exists there. Nothing else is redirected.

const loopback = ['localhost', '127.0.0.1', '[::1]']
const loginPath = '/store/account/auth/login'
// Store pages: plain segments only, so no empty, dot or encoded-slash trick reaches the target.
const storePage = /^\/store(?:\/[A-Za-z0-9._~%-]{1,128}){0,4}\/?$/
const plainQuery = /^\?[A-Za-z0-9_=&%+.*-]{1,256}$/
// Any of these means the browser already holds a cart or a sign-in at this address. It is left there (see AUTH-01.md).
// They are session.ts sessionCookie, buyer-session.ts and the Auth0 session cookie in auth0.ts; scripts/auth-01.test.mjs holds them equal.
const shopperState = ['merqloom_session', 'merqloom_buyer', 'merqloom_store_account']

function aliasOf(base: URL, host: string | null) {
  if (base.protocol !== 'http:' || !host) return false
  const aliases = loopback.filter(name => name !== base.hostname).map(name => base.port ? `${name}:${base.port}` : name)
  return aliases.includes(host)
}

function loginQuery(request: NextRequest) {
  const asked = request.nextUrl.searchParams, kept = new URLSearchParams()
  if (asked.get('mode') === 'signup') kept.set('mode', 'signup')
  const provider = asked.get('provider')
  if (provider === 'google' || provider === 'apple') kept.set('provider', provider)
  const from = asked.get('returnTo')
  if (from !== null) kept.set('returnTo', shopperReturn(from) ?? '/store')
  const query = kept.toString()
  return query ? '?' + query : ''
}

export function shopperOriginRedirect(request: NextRequest) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null
  const base = appOrigin()
  if (!base || !aliasOf(base, request.headers.get('host'))) return null
  const path = request.nextUrl.pathname
  const login = path === loginPath
  if (!login && (!storePage.test(path) || path.startsWith('/store/account/auth/') || /\/action\/?$/.test(path))) return null
  if (shopperState.some(name => request.cookies.has(name))) return null
  const search = request.nextUrl.search
  const query = login ? loginQuery(request) : plainQuery.test(search) ? search : ''
  return new NextResponse(null, { status: 303, headers: { Location: base.origin + path + query, 'Cache-Control': 'private, no-store' } })
}
