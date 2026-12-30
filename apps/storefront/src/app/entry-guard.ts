import 'server-only'
import type { NextRequest } from 'next/server'
import { otherActorHome } from './active-session'
import { shopperActive } from './store/account/auth0'

// SESSION + TOAST v1 · the merchant side's only view of the other actors. Merchant code gets a home path or null: never a reader,
// a session or an identity, so no merchant file imports the shopper sign-in (scripts/dx-a-accounts.test.mjs keeps that boundary).
export function merchantEntryElsewhere(request?:NextRequest):Promise<string | null> {
  return otherActorHome('merchant', () => shopperActive(request))
}

// Public pages (landing, start, help) that already read the merchant session: another actor's home, or null for a merchant or guest.
export async function publicEntryElsewhere(signedIn:boolean):Promise<string | null> {
  return signedIn ? null : merchantEntryElsewhere()
}
