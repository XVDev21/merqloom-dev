import { publicEntryElsewhere } from "../entry-guard"
import type { Metadata } from "next"
import Link from "next/link"
import { readApplicant } from "../(merchant)/session"
import OrderRoute from "../components/illustrations/order-route"
import { features, siteAction } from "../components/site-content"
import SiteFrame from "../components/site-frame"
import site from "../components/site.module.css"
import { quoteActionEnabled } from "../offer"
import styles from "./start.module.css"

export const metadata: Metadata = {
  title: "Merqloom | How selling without stock works",
  description: "You run the shop and your suppliers hold the stock. Merqloom keeps every order in one place.",
}

const model = [
  { title: "You run the shop", copy: "You choose what to sell, name your shop and manage your catalog." },
  { title: "Suppliers hold the stock", copy: "A supplier keeps the stock and ships the orders for it." },
  { title: "Merqloom routes the order", copy: "An order from your shop is recorded once and handed to whoever holds the stock." },
  { title: "You see everything in one place", copy: "Orders and their status stay together in Admin." },
]

export default async function Start() {
  const signedIn = !!await readApplicant().catch(()=>null)
  const elsewhere = await publicEntryElsewhere(signedIn)
  const { destination, action } = siteAction(signedIn, quoteActionEnabled(), elsewhere)
  return <SiteFrame signedIn={signedIn} kind="site" action={action} destination={destination}>
    <section className={`${site.band} ${styles.hero}`}><div className={site.wrap}><div className={styles.heroGrid}>
      <div className={styles.pitch}>
        <h1>How selling without stock works.</h1>
        <p className={styles.lead}>You run the shop. Your suppliers hold the stock. Merqloom connects the two and keeps every order in one place.</p>
        <div className={site.actions}>
          <Link href="/start/merchant" className={site.button}>Become a merchant <span aria-hidden="true">→</span></Link>
          <Link href="/start/supplier" className={`${site.button} ${site.outline}`}>Become a supplier</Link>
        </div>
      </div>
      <div className={styles.art}><OrderRoute /></div>
    </div></div></section>

    <section id="model" className={site.section} aria-labelledby="model-title"><div className={site.wrap}>
      <div className={styles.head}><h2 id="model-title">The model, in four steps</h2></div>
      <ol className={`${styles.stepList} ${styles.four}`}>{model.map((step, index) => <li key={step.title} className={site.reveal}><span className={styles.num} aria-hidden="true">{index + 1}</span><h3>{step.title}</h3><p>{step.copy}</p></li>)}</ol>
    </div></section>

    <section id="today" className={`${site.section} ${styles.alt}`} aria-labelledby="today-title"><div className={site.wrap}><div className={styles.split}>
      <div className={styles.head}><h2 id="today-title">What Merqloom does for you today</h2></div>
      <ul className={styles.plain}>{features.map(item => <li key={item.title} className={site.reveal}><strong>{item.title}.</strong> {item.copy}</li>)}</ul>
    </div></div></section>

    <section id="choose" className={`${site.band} ${styles.closing}`} aria-labelledby="choose-title"><div className={site.wrap}><div className={styles.closingGrid}>
      <h2 id="choose-title">Which are you?</h2>
      <div className={styles.closingAction}>
        <p>Open a shop of your own, or supply the shops that sell without stock.</p>
        <div className={site.actions}>
          <Link href="/start/merchant" className={site.button}>Become a merchant <span aria-hidden="true">→</span></Link>
          <Link href="/start/supplier" className={`${site.button} ${site.outline}`}>Become a supplier</Link>
        </div>
      </div>
    </div></div></section>
  </SiteFrame>
}
