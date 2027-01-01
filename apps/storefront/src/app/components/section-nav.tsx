import Link from 'next/link'
import ActionIcon, { type IconName } from './action-icon'
import styles from './section-nav.module.css'

export type NavItem = { href:string; label:string; icon:IconName }

// Milestone A: the one section navigation, for the shopper account and the merchant console. A row that scrolls sideways on
// narrow screens and a column on wide ones; plain links, so it works without script. `end` is the sign-out control.
export default function SectionNav({ label, items, current, end }:{ label:string; items:NavItem[]; current?:string; end?:React.ReactNode }) {
  return <nav className={styles.nav} aria-label={label}>
    <ul>
      {items.map(item => <li key={item.href}>
        <Link className={styles.item} href={item.href} prefetch={false} aria-current={item.href === current ? 'page' : undefined}>
          <ActionIcon name={item.icon}/>{item.label}
        </Link>
      </li>)}
      {end && <li>{end}</li>}
    </ul>
  </nav>
}
