import type { NextRequest } from 'next/server'
import { appOrigin } from '../store/account/auth0'
import { shopperOriginAnswer } from '../store/account/shopper-origin'

// AUTH-01: the proxy rewrites a fresh shopper's first request at a loopback alias here (shopper-origin.ts) with a one-use pass
// that only the server knows. Without a stored pass, a direct request included, the answer is a private 404.
export const dynamic = 'force-dynamic'

export function GET(request: NextRequest) {
  return shopperOriginAnswer(request, appOrigin())
}
export const HEAD = GET
