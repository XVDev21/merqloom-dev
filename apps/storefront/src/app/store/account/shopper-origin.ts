import { NextRequest, NextResponse } from 'next/server'
import { shopperReturn } from './return-path'

// AUTH-01 · shopper sign-in is bound to one address: APP_BASE_URL. A local preview is also reachable at the other loopback
// names (127.0.0.1 next to localhost), where the sign-in must refuse. A fresh shopper who arrives at such an alias is sent to
// the configured address before any cart or sign-in exists there. Nothing else is redirected.

const loopback = ['localhost', '127.0.0.1', '[::1]']
export const loginPath = '/store/account/auth/login'
// Store pages: plain segments only, so no empty, dot or encoded-slash trick reaches the target.
const storePage = /^\/store(?:\/[A-Za-z0-9._~%-]{1,128}){0,4}\/?$/
const plainQuery = /^\?[A-Za-z0-9_=&%+.*-]{1,256}$/
// Any of these means the browser already holds a cart or a sign-in at this address. It is left there (see AUTH-01.md).
// They are session.ts sessionCookie, buyer-session.ts and the Auth0 session cookie in auth0.ts; scripts/auth-01.test.mjs holds them equal.
export const shopperState = ['merqloom_session', 'merqloom_buyer', 'merqloom_store_account']

export function aliasOf(base: URL, host: string | null) {
  if (base.protocol !== 'http:' || !host) return false
  const aliases = loopback.filter(name => name !== base.hostname).map(name => base.port ? `${name}:${base.port}` : name)
  return aliases.includes(host)
}

// The login options a link may carry across: sign-up, a known provider and a validated return page. Nothing else.
export function loginQuery(asked: URLSearchParams) {
  const kept = new URLSearchParams()
  if (asked.get('mode') === 'signup') kept.set('mode', 'signup')
  const provider = asked.get('provider')
  if (provider === 'google' || provider === 'apple') kept.set('provider', provider)
  const from = asked.get('returnTo')
  if (from !== null) kept.set('returnTo', shopperReturn(from) ?? '/store')
  const query = kept.toString()
  return query ? '?' + query : ''
}

// The fixed internal handler that answers the move (app/shopper-redirect/route.ts). Next 16.5.3 turns any Location a proxy answers
// into a relative one when its host is the server's own listen host (adapter.js, then resolve-routes.js), which would loop the
// alias back onto itself. A route handler's own Location is sent as given.
export const originRoute = '/shopper-redirect'
const privateHeaders = { 'Cache-Control': 'private, no-store' }

// The page, path and query, that a fresh shopper at an alias should open at the configured address, or null. base is
// appOrigin() from auth0.ts.
export function freshEntry(request: NextRequest, base: URL | null) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null
  if (!base || !aliasOf(base, request.headers.get('host'))) return null
  const path = request.nextUrl.pathname
  const login = path === loginPath
  if (!login && (!storePage.test(path) || path.startsWith('/store/account/auth/') || /\/action\/?$/.test(path))) return null
  if (shopperState.some(name => request.cookies.has(name))) return null
  const search = request.nextUrl.search
  return path + (login ? loginQuery(request.nextUrl.searchParams) : plainQuery.test(search) ? search : '')
}

// In the proxy: a qualifying request is rewritten to the handler, carrying only the validated page.
export function shopperOriginRewrite(request: NextRequest, base: URL | null) {
  const page = freshEntry(request, base)
  if (!page) return null
  const target = new URL(originRoute, request.url)
  target.search = new URLSearchParams({ page }).toString()
  return NextResponse.rewrite(target)
}

// In the proxy, before anything else: the handler path asked for from outside. Next runs the proxy once, on the path the browser
// asked for, so its own rewrite to the handler never comes here; anything that names the handler path directly does, and is a
// private 404 with no Location, whatever it carries. Encoded spellings of the path are refused too.
export function directOriginRequest(request: NextRequest) {
  const path = request.nextUrl.pathname
  let decoded = path
  try { decoded = decodeURIComponent(path) } catch {}
  const named = [path, decoded].some(value => { const lower = value.toLowerCase(); return lower === originRoute || lower.startsWith(originRoute + '/') })
  return named ? new NextResponse(null, { status: 404, headers: privateHeaders }) : null
}

// In the handler: everything is checked again, as if the page itself had been asked for with this request's method, host and
// cookies. Anything else is a private 404. Direct requests never get here (directOriginRequest).
export function shopperOriginAnswer(request: NextRequest, base: URL | null) {
  const refused = new NextResponse(null, { status: 404, headers: privateHeaders })
  const asked = request.nextUrl.searchParams
  const page = asked.get('page')
  if (!base || request.nextUrl.pathname !== originRoute || [...asked.keys()].length !== 1 || asked.getAll('page').length !== 1) return refused
  if (!page || !page.startsWith('/') || page.startsWith('//') || page.includes('\\')) return refused
  const original = new NextRequest(new URL(page, request.url), { method: request.method, headers: request.headers })
  if (freshEntry(original, base) !== page) return refused
  return new NextResponse(null, { status: 303, headers: { ...privateHeaders, Location: base.origin + page } })
}
