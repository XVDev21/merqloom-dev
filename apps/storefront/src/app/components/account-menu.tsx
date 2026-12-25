import { readApplicant } from '../(merchant)/session'
import { shopperEmail } from '../store/account/identity'
import { ownershipEnabled } from '../store/account/ownership'
import AccountMenuPanel from './account-menu-panel'

// Shopper and merchant sign-ins stay separate. Each is read only to label its own links.
export default async function AccountMenu() {
  const email = await shopperEmail()
  const merchant = await readApplicant().then(Boolean, () => false)
  return <AccountMenuPanel email={email} merchant={merchant} orders={Boolean(email) && ownershipEnabled()} />
}
