import 'server-only'
import { readApplicant } from './(merchant)/session'
import { activeSupplierBuyer } from './store/account/sign-in/active-supplier'

// SESSION + TOAST v1 · one active actor per browser. While the Auth0 shopper, the merchant applicant or the supplier-proof buyer
// holds a verified session, no other actor's sign-in or sign-up starts; the visitor goes to the active actor's own home.
// Each actor keeps its own session and identity: this only reads them, never links, grants or ends one. A read that fails counts
// as signed out, so guest, expired and recovery paths stay open and no page can loop on a session it cannot read.
export type Actor = 'shopper' | 'merchant' | 'supplier'
export const actorHome: Record<Actor, string> = { shopper:'/store/account', merchant:'/onboarding', supplier:'/store/cart' }

// The shopper reader is passed in by the caller (store/account/auth0.ts), so this module never imports the Auth0 client.
// The shopper's own guard passes null: it has already read its own session.
export async function otherActorHome(self:Actor, shopper:(() => Promise<boolean>) | null) {
  if (self !== 'shopper' && shopper && await shopper().catch(() => false)) return actorHome.shopper
  if (self !== 'merchant' && await readApplicant().then(Boolean, () => false)) return actorHome.merchant
  if (self !== 'supplier' && await activeSupplierBuyer().catch(() => false)) return actorHome.supplier
  return null
}
