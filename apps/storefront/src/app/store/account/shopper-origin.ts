import { randomBytes } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { sessionRedis } from '../session'
import { shopperReturn } from './return-path'

// AUTH-01 · shopper sign-in is bound to one address: APP_BASE_URL. A local preview is also reachable at the other loopback
// names (127.0.0.1 next to localhost), where the sign-in must refuse. A fresh shopper who arrives at such an alias is sent to
// the configured address before any cart or sign-in exists there. Nothing else is redirected.

const loopback = ['localhost', '127.0.0.1', '[::1]']
export const loginPath = '/store/account/auth/login'
// Store pages: plain segments only, so no empty, dot or encoded-slash trick reaches the target.
const storePage = /^\/store(?:\/[A-Za-z0-9._~%-]{1,128}){0,4}\/?$/
// The store's own page options that may cross to the configured address, by route, each checked as its page reads it
// (catalog.ts readFilters, [handle]/page.tsx): the catalog's search, collection and page, and on a product page also its
// variant. Every other name is dropped, so nothing unknown, a code or token included, ever crosses. A name given twice is
// dropped too, except a product's variant (below). null: do not move.
const reservedStore = new Set(['account', 'cart', 'checkout', 'confirmation', 'support'])
const catalogOptions: Record<string, RegExp> = {
  q: /^[^\u0000-\u001f\u007f]{1,100}$/u,
  collection: /^[A-Za-z0-9._~-]{1,128}$/,
  page: /^(?:[2-9]|[1-9][0-9]{1,3}|10000)$/,
}
const productOptions: Record<string, RegExp> = { ...catalogOptions, variant: /^[A-Za-z0-9_-]{1,128}$/ }
function pageQuery(path: string, asked: URLSearchParams) {
  const segments = path.split('/').filter(Boolean)
  const allowed = segments.length === 1 ? catalogOptions
    : segments.length === 2 && !reservedStore.has(segments[1].toLowerCase()) ? productOptions : null
  // A product link that names its variant twice or badly is not moved: dropping the variant would let the page pick the first
  // one, where it otherwise shows that a choice is needed ([handle]/page.tsx). The page answers at the alias instead.
  if (allowed === productOptions && asked.has('variant')) {
    const variants = asked.getAll('variant')
    if (variants.length !== 1 || !productOptions.variant.test(variants[0])) return null
  }
  // Likewise a single search or collection the allowlist refuses: the page would cut the search or show the collection as
  // unavailable (catalog.ts readFilters), where dropping it would show every product. A repeated one is read as none there too,
  // so it is simply dropped.
  if (allowed) for (const name of ['q', 'collection']) {
    const values = asked.getAll(name)
    if (values.length === 1 && values[0] !== '' && !allowed[name].test(values[0])) return null
  }
  const kept = new URLSearchParams()
  if (allowed) for (const [name, shape] of Object.entries(allowed)) {
    const values = asked.getAll(name)
    if (values.length === 1 && shape.test(values[0])) kept.set(name, values[0])
  }
  return kept.size ? '?' + kept.toString() : ''
}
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
  const query = login ? loginQuery(request.nextUrl.searchParams) : pageQuery(path, request.nextUrl.searchParams)
  return query === null ? null : path + query
}

// Option B (addendum D). The proxy runs again for its own rewrite target, exactly as for a direct request, and Next returns the
// rewrite URL to the browser in x-middleware-rewrite. So the move is authorised by an opaque one-use pass that never leaves the
// server: 32 random bytes, stored with the validated host, page and method for 10 seconds, handed to the handler only as an
// overridden request header, and consumed there with GETDEL. Nothing a caller sends is trusted; without a stored pass the handler
// answers a private 404.
export const passHeader = 'x-merqloom-origin-pass'
const passSeconds = 10
const passShape = /^[a-f0-9]{64}$/
const passKey = (pass: string) => `merqloom:origin:pass:${pass}`
// A Redis call that does not answer in time counts as unavailable, so an outage never holds a page.
function bounded<T>(work: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Origin pass store did not answer')), 500) })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

// In the proxy: a qualifying request is rewritten to the bare handler path with its pass in a request header. When the pass cannot be stored the request is left alone: the alias page answers itself, with no move and no loop.
export async function shopperOriginRewrite(request: NextRequest, base: URL | null) {
  const page = freshEntry(request, base)
  if (!page) return null
  const pass = randomBytes(32).toString('hex')
  const record = JSON.stringify({ host: request.headers.get('host'), page, method: request.method })
  const stored = await bounded(sessionRedis().set(passKey(pass), record, 'EX', passSeconds, 'NX')).catch(() => null)
  if (stored !== 'OK') return null
  // The page travels in the record only: Next decodes a rewrite's query once more before the handler reads it, and the browser
  // sees the rewrite URL, so the URL carries nothing at all.
  const target = new URL(originRoute, request.url)
  const headers = new Headers(request.headers)
  headers.set(passHeader, pass)
  return NextResponse.rewrite(target, { request: { headers } })
}

// In the handler: the pass is consumed first, so it works once whatever follows. The recorded host must be an alias of the
// configured address (Next gives the handler the rewrite target's host, so the host is read from the record, never from a
// header), the method must match, and the recorded page must still be a fresh entry for that host with this browser's cookies.
// Anything else is a private 404 with no Location.
export async function shopperOriginAnswer(request: NextRequest, base: URL | null) {
  const refused = new NextResponse(null, { status: 404, headers: privateHeaders })
  const pass = request.headers.get(passHeader) ?? ''
  const internal = request.nextUrl.pathname === originRoute
  if (!base || (internal && request.nextUrl.search) || !passShape.test(pass)) return refused
  const saved = await bounded(sessionRedis().getdel(passKey(pass))).catch(() => null)
  if (!saved) return refused
  let record: { host?: unknown; page?: unknown; method?: unknown }
  try { record = JSON.parse(saved) } catch { return refused }
  const page = record.page
  if (typeof record.host !== 'string' || !aliasOf(base, record.host) || typeof page !== 'string' || !page.startsWith('/') || page.startsWith('//')
    || record.method !== request.method) return refused
  const headers = new Headers(request.headers)
  headers.set('host', record.host)
  headers.delete(passHeader)
  // Next dev can preserve the original URL on an internal rewrite. Revalidate it
  // against the same stored destination before accepting that representation.
  if (!internal && freshEntry(new NextRequest(request.nextUrl.href, { method: request.method, headers }), base) !== page) return refused
  const original = new NextRequest(new URL(page, request.url), { method: request.method, headers })
  if (freshEntry(original, base) !== page) return refused
  return new NextResponse(null, { status: 303, headers: { ...privateHeaders, Location: base.origin + page } })
}
