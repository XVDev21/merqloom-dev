import { readBuyer } from '../../buyer-session'
import { readSession } from '../../session'

// SIGNED-IN-GUARD: the supplier-proof buyer is its own actor, apart from the Auth0 shopper. It counts as signed in only while its
// session still matches this browser's cart, as buyerForCart checks; a different or ended buyer may sign in again.
export async function activeSupplierBuyer() {
  try {
    const { session } = await readSession()
    return Boolean(session?.supplierBuyerId && (await readBuyer())?.customer.id === session.supplierBuyerId)
  } catch {
    return false
  }
}
