import { NextRequest, NextResponse } from 'next/server'

// Every answer of a storefront form handler is private to the browser that posted it (MQ-401-1, G-W3-3).
export const PRIVATE_CACHE = 'private, no-store'
export function sameOrigin(request: NextRequest) {
  try {
    const origin = new URL(request.headers.get('origin') ?? '')
    const loopback = process.env.MERQLOOM_LOOPBACK_HTTP === 'true' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
    return origin.host === request.headers.get('host') && (origin.protocol === 'https:' || (loopback && origin.protocol === 'http:'))
  } catch {
    return false
  }
}
export function redirectForm(request: NextRequest, path: string) {
  const response = NextResponse.redirect(new URL(path, request.headers.get('origin')!), 303)
  response.headers.set('Cache-Control', PRIVATE_CACHE)
  return response
}
export function privateResponse(status: number, body: string | null = null) {
  return new NextResponse(body, { status, headers: { 'Cache-Control': PRIVATE_CACHE } })
}
