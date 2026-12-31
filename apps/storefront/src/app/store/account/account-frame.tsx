import ActionIcon from '../../components/action-icon'
import SectionNav, { type NavItem } from '../../components/section-nav'
import { addressBook } from './addresses'
import { buyerAuth } from './auth0'
import { shopperEmail } from './identity'
import { ownershipEnabled } from './ownership'
import styles from './account-frame.module.css'

// The address page answers not-found when the address book refuses, so it is linked only when its own list answers.
async function addressesOpen() {
  const session = await buyerAuth()?.getSession()
  if (!session) return false
  return typeof await addressBook({ sub:session.user.sub, sid:session.internal.sid }, { purpose:'addresses' }) !== 'string'
}

// Milestone A: the signed-in shopper's account pages with their navigation. Anyone else sees the page as it is: each page
// keeps its own guard, and this grants nothing.
export default async function AccountFrame({ current, addresses, children }:{ current:string; addresses?:boolean; children:React.ReactNode }) {
  if (await shopperEmail() === null) return <>{children}</>
  const history = ownershipEnabled()
  const book = addresses ?? (history && await addressesOpen().catch(() => false))
  const items:NavItem[] = [
    { href:'/store/account', label:'Your account', icon:'account' },
    { href:'/store/account#personal-details', label:'Personal details', icon:'edit' },
    ...(book ? [{ href:'/store/account/addresses', label:'Addresses', icon:'supplier' } as const] : []),
    ...(history ? [{ href:'/store/account/orders', label:'Orders', icon:'orders' } as const,
      { href:'/store/account/notifications', label:'Order updates', icon:'bell' } as const] : []),
    { href:'/store/account/security', label:'Account security', icon:'sign-in' },
  ]
  return <div className={styles.frame}>
    <SectionNav label="Account sections" items={items} current={current}
      // A plain link: the sign-out route is answered before any page, so it must never be prefetched.
      // eslint-disable-next-line @next/next/no-html-link-for-pages
      end={<a href="/store/account/auth/logout"><ActionIcon name="sign-out"/>Sign out</a>}/>
    <div className={styles.body}>{children}</div>
  </div>
}
