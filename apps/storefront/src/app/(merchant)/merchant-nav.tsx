import ActionIcon from '../components/action-icon'
import SectionNav, { type NavItem } from '../components/section-nav'
import PendingButton from '../store/pending-button'
import { quoteProofEnabled } from '../offer'
import { signOutApplicant } from './actions'
import { presentationEnabled, publicationEnabled } from './session'
import styles from './merchant.module.css'

// Milestone A: the merchant console's navigation. An entry shows only when its gate is on, so none leads to a not-found page.
// `shop` is an assigned store with a saved name: before that the shop pages have nothing to show.
export default function MerchantNav({ current, shop }:{ current?:string; shop?:boolean }) {
  const items:NavItem[] = [
    { href:'/onboarding', label:'Setup', icon:'setup' },
    ...(shop && presentationEnabled() ? [{ href:'/onboarding/presentation', label:'Presentation', icon:'edit' } as const,
      { href:'/onboarding/preview', label:'Preview', icon:'preview' } as const] : []),
    ...(shop && publicationEnabled() ? [{ href:'/onboarding/publish', label:'Publish', icon:'publish' } as const,
      { href:'/onboarding/publish/versions', label:'Versions', icon:'restore' } as const] : []),
    ...(quoteProofEnabled() ? [{ href:'/onboarding/quote', label:'Quote', icon:'send' } as const] : []),
    { href:'/help', label:'Help', icon:'help' },
    { href:'/store', label:'View store', icon:'store' },
  ]
  return <aside className={styles.rail} aria-label="Merchant workspace">
    <p className={styles.railLabel}>Workspace</p>
    <SectionNav label="Workspace pages" items={items} current={current}
      end={<form action={signOutApplicant} className={styles.signOut}><PendingButton pending="Signing out…" icon={<ActionIcon name="sign-out"/>}>Sign out</PendingButton></form>}/>
  </aside>
}
