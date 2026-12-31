import ActionIcon from '../components/action-icon'
import { Appearance } from "../components/appearance"
import Link from "next/link"
import Brand from "../components/brand"
import palette from "../components/palette.module.css"
import AccountMenu from '../components/account-menu'
import StoreUtilities from './store-utilities'
import { CartToasts } from './add-to-cart'
import styles from "./store.module.css"
import motifs from './store-motifs.module.css'

export default function StoreLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${palette.site} ${styles.store}`}>
    <a className={styles.skip} href="#store-content">Skip to content</a>
    <header className={styles.header}>
      <StoreUtilities />
      <div className={styles.headerRail}>
        <Link className={styles.brand} href="/store"><Brand /> <span className={styles.brandSuffix}>Store</span></Link>
        <nav aria-label="Store">
          <Link href="/"><ActionIcon name="home"/>Merqloom</Link>
          <AccountMenu />
          <Link href="/store/cart"><ActionIcon name="cart"/>Cart</Link><Appearance />
        </nav>
      </div>
    </header>
    <CartToasts />
    <div className={motifs.motifs} aria-hidden="true" data-store-motifs />
    <main id="store-content" tabIndex={-1}>{children}</main>
    <footer className={styles.footer}>
      <span>Merqloom Store</span>
      <span><Link href="/store/support">Support and returns</Link> · <Link href="/">About Merqloom</Link></span>
    </footer>
  </div>
}
