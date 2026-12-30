import { readApplicant } from '../(merchant)/session'
import { shopperEmail } from '../store/account/identity'
import { ownershipEnabled } from '../store/account/ownership'
import AccountMenuPanel from './account-menu-panel'

// Shopper and merchant sign-ins stay separate. Each is read only to label its own links.
// A caller that has already read one of them passes it in, so a page never reads a session twice.
export default async function AccountMenu(known:{ email?:string | null; merchant?:boolean }) {
  const email = known?.email !== undefined ? known.email : await shopperEmail()
  const merchant = known?.merchant ?? await readApplicant().then(Boolean, () => false)
  return <AccountMenuPanel email={email} merchant={merchant} orders={Boolean(email) && ownershipEnabled()} />
}
