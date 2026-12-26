import type { NextRequest } from 'next/server'
import { appOrigin } from '../store/account/auth0'
import { shopperOriginAnswer } from '../store/account/shopper-origin'

// AUTH-01: the proxy rewrites a fresh shopper's first request at a loopback alias here (shopper-origin.ts). A request that names
// this path itself is refused by the proxy; the handler still trusts nothing the proxy decided and checks it all again.
export const dynamic = 'force-dynamic'

export function GET(request: NextRequest) {
  return shopperOriginAnswer(request, appOrigin())
}
export const HEAD = GET
