import Link from "next/link"
import Brand from "./brand"
import styles from "./site.module.css"

// SESSION + TOAST v1: another actor (shopper or supplier-proof buyer, no merchant session) is offered no merchant sign-in or sign-up.
export default function SiteFooter({signedIn, elsewhere=false, action, destination}:{signedIn:boolean; elsewhere?:boolean; action:string; destination:string}) {
  const merchantEntry = signedIn || !elsewhere
  return <footer className={styles.footer}><div className={styles.wrap}>
    <div className={styles.footerBrand}><Link href="/" aria-label="Merqloom home"><Brand/></Link><p>Commerce for independent shops.</p></div>
    <nav className={styles.footerNav} aria-label="Footer">
      <div><h3>Start selling</h3><Link href="/start">How it works</Link><Link href="/start/merchant">Become a merchant</Link><Link href="/start/supplier">Become a supplier</Link></div>
      {merchantEntry && <div><h3>Merchants</h3><Link href={destination}>{action}</Link>{!signedIn && <Link href="/sign-in">Merchant sign-in</Link>}</div>}
      <div><h3>Shoppers</h3><Link href="/store" prefetch={false}>Browse the Store</Link><Link href="/store/cart">View cart</Link></div>
      <div><h3>Help</h3><Link href="/help">Help Center</Link><Link href="/help/stock-and-orders">Stock and orders</Link><Link href="/help/checkout">Checkout and carts</Link></div>
    </nav>
    <div className={styles.footerBack}><a href="#site-top">Back to top <span aria-hidden="true">↑</span></a></div>
  </div></footer>
}
