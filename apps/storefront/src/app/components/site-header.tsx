import ActionIcon from './action-icon'
import Link from "next/link"
import { Appearance } from "./appearance"
import Brand from "./brand"
import { navItems, type NavKind } from "./site-content"
import SiteMenu from "./site-menu"
import styles from "./site.module.css"

// The header sits over the first band of every page, so its colours are the band's.
export default function SiteHeader({signedIn, kind, account, other=false}:{signedIn:boolean; kind:NavKind; account?:React.ReactNode; other?:boolean}) {
  return <header className={styles.header}><div className={styles.wrap}>
    <Link href="/" className={styles.brand} aria-label="Merqloom home"><Brand /></Link>
    <nav className={styles.desktopNav} aria-label="Site">
      {navItems(kind).map(item => item.href.startsWith("#") ? <a key={item.href} href={item.href}><ActionIcon to={item.href}/>{item.label}</a> : <Link key={item.href} href={item.href}><ActionIcon to={item.href}/>{item.label}</Link>)}
      <Link href="/store" prefetch={false}><ActionIcon name="store"/>Store ↗</Link>
    </nav>
    <div className={styles.utilities}>
      <Appearance />
      {account && <div className={styles.account} data-account-slot>{account}</div>}
      {/* SESSION + TOAST v1: a signed-in shopper or supplier-proof buyer is offered no merchant sign-in. */}
      {(signedIn || (!account && !other)) && <Link className={styles.login} href={signedIn ? "/onboarding" : "/sign-in"}><ActionIcon name={signedIn ? 'setup' : 'sign-in'}/>{signedIn ? "Shop setup" : "Merchant sign-in"}</Link>}
      <Link className={styles.startLink} href="/start"><ActionIcon name="shop"/>Start selling</Link>
      <SiteMenu signedIn={signedIn} kind={kind} shopper={Boolean(account)} other={other} />
    </div>
  </div></header>
}
