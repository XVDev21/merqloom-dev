import { shopperEmail } from "../store/account/identity"
import AccountMenu from "./account-menu"
import SiteFooter from "./site-footer"
import SiteHeader from "./site-header"
import type { NavKind } from "./site-content"
import palette from "./palette.module.css"
import styles from "./site.module.css"

// The frame of every marketing page: the palette scope, the skip link, the header, the main landmark and the footer.
// signedIn is the merchant sign-in, which the page has already read. The shopper sign-in is read here, once.
export default async function SiteFrame({signedIn, kind, action, destination, children}:{signedIn:boolean; kind:NavKind; action:string; destination:string; children:React.ReactNode}) {
  const email = await shopperEmail()
  // Signed out there is no slot at all, so the public header stays as designed.
  const account = email === null ? undefined : <AccountMenu email={email} merchant={signedIn} />
  return <div id="site-top" className={`${palette.site} ${styles.page}`}>
    <a className={styles.skip} href="#site-content">Skip to content</a>
    <SiteHeader signedIn={signedIn} kind={kind} account={account} />
    <main id="site-content" tabIndex={-1}>{children}</main>
    <SiteFooter signedIn={signedIn} shopper={email !== null} action={action} destination={destination} />
  </div>
}
