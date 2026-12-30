import { readApplicant } from '../(merchant)/session'
import { shopperEmail } from '../store/account/identity'
import { ownershipEnabled } from '../store/account/ownership'
import { activeSupplierBuyer } from '../store/account/sign-in/active-supplier'
import AccountMenuPanel from './account-menu-panel'

// Shopper and merchant sign-ins stay separate. Each is read only to label its own links.
// A caller that has already read one of them passes it in, so a page never reads a session twice.
export default async function AccountMenu(known:{ email?:string | null; merchant?:boolean }) {
  const email = known?.email !== undefined ? known.email : await shopperEmail()
  const merchant = known?.merchant ?? await readApplicant().then(Boolean, () => false)
  // SESSION + TOAST v1: a supplier-proof buyer with no shopper or merchant session is offered no other sign-in either.
  // It is read only when the menu would otherwise show the guest links.
  const supplier = email === null && !merchant && await activeSupplierBuyer().catch(() => false)
  return <AccountMenuPanel email={email} merchant={merchant} supplier={supplier} orders={Boolean(email) && ownershipEnabled()} />
}
