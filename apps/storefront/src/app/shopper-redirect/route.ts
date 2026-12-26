import type { NextRequest } from 'next/server'
import { appOrigin } from '../store/account/auth0'
import { shopperOriginAnswer } from '../store/account/shopper-origin'

// AUTH-01: the proxy rewrites a fresh shopper's first request at a loopback alias here (shopper-origin.ts). This path is outside
// the proxy matcher; the handler trusts nothing the proxy decided and checks it all again.
export const dynamic = 'force-dynamic'

export function GET(request: NextRequest) {
  return shopperOriginAnswer(request, appOrigin())
}
export const HEAD = GET
