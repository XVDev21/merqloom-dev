import { NextResponse, type NextRequest } from 'next/server'
import { aliasOf, loginPath, loginQuery, shopperState } from './shopper-origin'

// AUTH-01 addendum A. A browser that already holds store state at a loopback alias is not moved (shopper-origin.ts), so its
// sign-in cannot work there. Instead of the bare refusal it is shown where sign-in works, and that any cart here stays here.
export const recoveryPath = '/store/account/recovery'
const privateHeaders = { 'Cache-Control': 'private, no-store' }

const holdsState = (has: (name: string) => boolean) => shopperState.some(has)

// Called by the proxy before the sign-in handler. From the shopper sign-in route only, on a supported alias with store state. The Location is relative, so the browser stays on
// the address it is on; it carries only the approved login options.
export function recoveryRedirect(request: NextRequest, base: URL | null) {
  if (!base || request.method !== 'GET' || request.nextUrl.pathname !== loginPath) return null
  if (!aliasOf(base, request.headers.get('host')) || !holdsState(name => request.cookies.has(name))) return null
  return new NextResponse(null, { status: 303, headers: { ...privateHeaders, Location: recoveryPath + loginQuery(request.nextUrl.searchParams) } })
}

// What the page shows, or null when this browser is not in that situation. Both links are built from the configured address or
// are relative; none comes from the request host.
export function recoveryView(base: URL | null, host: string | null, has: (name: string) => boolean, asked: URLSearchParams) {
  if (!base || !aliasOf(base, host) || !holdsState(has)) return null
  return { here: host as string, there: base.host, signIn: base.origin + loginPath + loginQuery(asked), cart: '/store/cart' }
}
