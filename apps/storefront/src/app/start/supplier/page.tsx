import { publicEntryElsewhere } from "../../entry-guard"
import type { Metadata } from "next"
import Link from "next/link"
import { readApplicant } from "../../(merchant)/session"
import HandOver from "../../components/illustrations/hand-over"
import { siteAction } from "../../components/site-content"
import SiteFrame from "../../components/site-frame"
import site from "../../components/site.module.css"
import { quoteActionEnabled } from "../../offer"
import styles from "../start.module.css"
import { supplierApplicationsEnabled } from "./apply/enabled"

export const metadata: Metadata = {
  title: "Merqloom | Become a supplier",
  description: "Suppliers keep the stock and ship the orders for it. See what a supplier provides and what Merqloom does with it.",
}

const provides = [
  { title: "Stock records", copy: "What you hold and how much of it." },
  { title: "Prices", copy: "A price for each product you supply." },
  { title: "Where orders ship from", copy: "The place each order ships from." },
]

export default async function BecomeSupplier() {
  const signedIn = !!await readApplicant().catch(()=>null)
  const elsewhere = await publicEntryElsewhere(signedIn)
  const { destination, action } = siteAction(signedIn, quoteActionEnabled(), elsewhere)
  return <SiteFrame signedIn={signedIn} kind="site" action={action} destination={destination}>
    <section className={`${site.band} ${styles.hero}`}><div className={site.wrap}><div className={styles.heroGrid}>
      <div className={styles.pitch}>
        <h1>Supply the shops that sell without stock.</h1>
        <p className={styles.lead}>Merchants on Merqloom sell products that suppliers hold. A supplier keeps the stock and ships the orders for it.</p>
        <div className={site.actions}>
          {supplierApplicationsEnabled() && <Link href="/start/supplier/apply" className={site.button}>Apply <span aria-hidden="true">→</span></Link>}
          <Link href="/start" className={site.textLink}>See how it works <span aria-hidden="true">→</span></Link>
          <Link href="/start/merchant" className={site.textLink}>Become a merchant instead</Link>
        </div>
      </div>
      <div className={styles.art}><HandOver /></div>
    </div></div></section>

    <section id="who" className={site.section} aria-labelledby="who-title"><div className={site.wrap}><div className={styles.split}>
      <h2 id="who-title">Who it’s for</h2>
      <div className={`${styles.stack} ${site.reveal}`}>
        <p className={styles.copy}>Businesses that hold stock and can ship orders to shoppers.</p>
      </div>
    </div></div></section>

    <section id="provide" className={`${site.section} ${styles.alt}`} aria-labelledby="provide-title"><div className={site.wrap}><div className={styles.split}>
      <h2 id="provide-title">What a supplier provides</h2>
      <ul className={styles.plain}>{provides.map(item => <li key={item.title} className={site.reveal}><strong>{item.title}.</strong> {item.copy}</li>)}</ul>
    </div></div></section>

    <section id="then" className={site.section} aria-labelledby="then-title"><div className={site.wrap}><div className={styles.split}>
      <h2 id="then-title">What Merqloom does with it</h2>
      <div className={`${styles.stack} ${site.reveal}`}>
        <p className={styles.copy}>Merqloom keeps your stock as a separate supplier stock record, so merchants can see what is available.</p>
        <p className={styles.copy}>Orders for your stock are recorded with their status.</p>
      </div>
    </div></div></section>

    <section id="merchants" className={`${site.band} ${styles.closing}`} aria-labelledby="merchants-title"><div className={site.wrap}><div className={styles.closingGrid}>
      <h2 id="merchants-title">Selling for a shop instead?</h2>
      <div className={styles.closingAction}>
        <p>Open your own shop and let a supplier hold the stock.</p>
        <Link href="/start/merchant" className={site.button}>Become a merchant <span aria-hidden="true">→</span></Link>
      </div>
    </div></div></section>
  </SiteFrame>
}
