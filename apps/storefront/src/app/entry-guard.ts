import 'server-only'
import type { NextRequest } from 'next/server'
import { otherActorHome } from './active-session'
import { shopperActive } from './store/account/auth0'

// SESSION + TOAST v1 · the merchant side's only view of the other actors. Merchant code gets a home path or null: never a reader,
// a session or an identity, so no merchant file imports the shopper sign-in (scripts/dx-a-accounts.test.mjs keeps that boundary).
export function merchantEntryElsewhere(request?:NextRequest):Promise<string | null> {
  return otherActorHome('merchant', () => shopperActive(request))
}
