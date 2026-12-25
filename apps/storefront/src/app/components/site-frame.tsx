import SiteFooter from "./site-footer"
import SiteHeader from "./site-header"
import type { NavKind } from "./site-content"
import palette from "./site-palette.module.css"
import styles from "./site.module.css"

// The frame of every marketing page: the palette scope, the skip link, the header, the main landmark and the footer.
export default function SiteFrame({signedIn, kind, action, destination, children}:{signedIn:boolean; kind:NavKind; action:string; destination:string; children:React.ReactNode}) {
  return <div id="site-top" className={`${palette.site} ${styles.page}`}>
    <a className={styles.skip} href="#site-content">Skip to content</a>
    <SiteHeader signedIn={signedIn} kind={kind} />
    <main id="site-content" tabIndex={-1}>{children}</main>
    <SiteFooter signedIn={signedIn} action={action} destination={destination} />
  </div>
}
