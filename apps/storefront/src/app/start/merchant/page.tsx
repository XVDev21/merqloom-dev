import { publicEntryElsewhere } from "../../entry-guard"
import type { Metadata } from "next"
import Link from "next/link"
import { readApplicant } from "../../(merchant)/session"
import StepGlyph from "../../components/illustrations/step-glyphs"
import { setupSteps, siteAction } from "../../components/site-content"
import SiteFrame from "../../components/site-frame"
import site from "../../components/site.module.css"
import { platformOffer, quoteActionEnabled } from "../../offer"
import styles from "../start.module.css"

export const metadata: Metadata = {
  title: "Merqloom | Become a merchant",
  description: "Create a merchant account and an operator connects you to your own store, sets it up with you and lets you preview it privately.",
}

export default async function BecomeMerchant() {
  const signedIn = !!await readApplicant().catch(()=>null)
  const elsewhere = await publicEntryElsewhere(signedIn)
  const quote = quoteActionEnabled()
  const offer = platformOffer()
  const { destination, action } = siteAction(signedIn, quote, elsewhere)
  const steps = setupSteps(quote)
  return <SiteFrame signedIn={signedIn} kind="site" action={action} destination={destination}>
    <section className={`${site.band} ${styles.hero}`}><div className={site.wrap}><div className={`${styles.heroGrid} ${styles.single}`}>
      <div className={styles.pitch}>
        <h1>Open your shop with an operator’s help.</h1>
        <p className={styles.lead}>Create a merchant account, and an operator connects you to your own store. You name your shop, add products and preview it privately.</p>
        <div className={site.actions}>
          <Link href={destination} className={site.button}>{action} <span aria-hidden="true">→</span></Link>
          <Link href="/start" className={site.textLink}>How it works</Link>
        </div>
      </div>
    </div></div></section>

    <section id="who" className={site.section} aria-labelledby="who-title"><div className={site.wrap}><div className={styles.split}>
      <h2 id="who-title">Who it’s for</h2>
      <div className={`${styles.stack} ${site.reveal}`}>
        <p className={styles.copy}>Independent sellers who want to sell products without buying and storing stock first.</p>
        <p className={styles.copy}>Your supplier holds the stock. You run the shop: the name, the catalog and the customers.</p>
      </div>
    </div></div></section>

    <section id="setup" className={`${site.section} ${styles.alt}`} aria-labelledby="setup-title"><div className={site.wrap}>
      <div className={styles.head}><h2 id="setup-title">What setup looks like</h2></div>
      <ol className={`${styles.stepList} ${styles.three}`}>{steps.map((step, index) => <li key={step.title} className={site.reveal}><StepGlyph index={index} /><h3>{step.title}</h3><p>{step.copy}</p></li>)}</ol>
    </div></section>

    <section id="operator" className={site.section} aria-labelledby="operator-title"><div className={site.wrap}><div className={styles.split}>
      <h2 id="operator-title">What the operator does</h2>
      <div className={`${styles.stack} ${site.reveal}`}>
        <p className={styles.copy}>An operator talks through your shop with you, assigns your store and helps you finish setup.</p>
        <p className={styles.copy}>Your Admin account is separate from your merchant sign-in, so you authorize it on its own.</p>
      </div>
    </div></div></section>

    {offer && <section id="offer" className={`${site.section} ${styles.offer}`} aria-labelledby="offer-title"><div className={site.wrap}>
      <div className={styles.head}><h2 id="offer-title">What assisted setup includes</h2></div>
      <div className={styles.offerBody}>
        <h3>{offer.label}</h3>
        <p>Included</p><ul>{offer.includes.map(item=><li key={item}>{item}</li>)}</ul>
        <p>Not included</p><ul>{offer.excludes.map(item=><li key={item}>{item}</li>)}</ul>
        <p>{offer.quoteBasis}</p>
        <p>{offer.replyWindow}</p>
      </div>
    </div></section>}

    <section id="begin" className={`${site.band} ${styles.closing}`} aria-labelledby="begin-title"><div className={site.wrap}><div className={styles.closingGrid}>
      <h2 id="begin-title">Make room for your shop.</h2>
      <div className={styles.closingAction}>
        <p>{signedIn ? "Return to your merchant workspace or check where you are in setup." : quote ? "Create a merchant account, then ask for a quote to start assisted setup." : "Create a merchant account to start assisted setup. Come back with the same sign-in to check your assignment."}</p>
        <Link href={destination} className={site.button}>{action} <span aria-hidden="true">→</span></Link>
      </div>
    </div></div></section>
  </SiteFrame>
}
