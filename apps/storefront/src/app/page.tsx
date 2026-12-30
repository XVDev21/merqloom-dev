import { publicEntryElsewhere } from "./entry-guard"
import type { Metadata } from "next"
import Link from "next/link"
import { readApplicant } from "./(merchant)/session"
import HandOver from "./components/illustrations/hand-over"
import OneLedger from "./components/illustrations/one-ledger"
import OperatorChecklist from "./components/illustrations/operator-checklist"
import OrderRoute from "./components/illustrations/order-route"
import OrderTimeline from "./components/illustrations/order-timeline"
import StepGlyph from "./components/illustrations/step-glyphs"
import { commitment, features, questions, setupSteps, siteAction, trust } from "./components/site-content"
import SiteFrame from "./components/site-frame"
import site from "./components/site.module.css"
import { platformOffer, quoteActionEnabled } from "./offer"
import NavigationPending from "./store/navigation-pending"
import styles from "./platform.module.css"

export const metadata: Metadata = {
  title: "Merqloom | Sell without holding stock",
  description: "Open your own online shop with an operator’s help. Your supplier holds the stock and every order stays in one place.",
}

const reasons = [
  { title: "One place for every order", copy: "Orders from your shop are kept together as records in Admin, so you can see what came in and where each one stands.", art: <OneLedger /> },
  { title: "Set up with a person, not a manual", copy: "An operator reviews your shop with you and assigns your store. You then name your shop and add your products.", art: <OperatorChecklist /> },
  { title: "Shoppers see where their order stands", copy: "Each shopper has an order page on their own account that shows the status of their order.", art: <OrderTimeline /> },
]

export default async function Platform() {
  const signedIn = !!await readApplicant().catch(()=>null)
  const elsewhere = await publicEntryElsewhere(signedIn)
  const quote = quoteActionEnabled()
  const offer = platformOffer()
  // One label and one destination for the primary action, repeated in the hero, the closing band and the footer.
  const { destination, action } = siteAction(signedIn, quote, elsewhere)
  const faq = quote ? [...questions, commitment] : questions
  const steps = setupSteps(quote)
  const closing = signedIn
    ? (quote ? "Ask for a quote to start assisted setup, or check where you are in setup." : "Return to your merchant workspace or check where you are in setup.")
    : (quote ? "Create a merchant account, then ask for a quote to start assisted setup." : "Create a merchant account to start assisted setup. Come back with the same sign-in to check your assignment.")
  return <SiteFrame signedIn={signedIn} kind="landing" action={action} destination={destination}>
    <section className={`${site.band} ${styles.hero}`}><div className={site.wrap}><div className={styles.heroGrid}>
      <div className={styles.pitch}>
        <h1>Sell without holding stock.</h1>
        <p className={styles.lead}>Merqloom sets up your online shop with an operator, connects it to supplier stock and keeps every order in one place.</p>
        <div className={site.actions}>
          <Link href={destination} className={site.button}>{action} <span aria-hidden="true">→</span></Link>
          <Link href="/store" prefetch={false} className={site.textLink}>Explore the store ↗<NavigationPending label="Loading the store…" /></Link>
        </div>
        {quote && !signedIn && <p className={styles.aside}>You’ll create a merchant account first.</p>}
        <p className={styles.quiet}>Assisted setup. A private preview before you publish.</p>
      </div>
      <div className={styles.heroArt}><OrderRoute /></div>
    </div></div></section>

    <section id="story" className={`${site.section} ${styles.story}`} aria-labelledby="story-title"><div className={site.wrap}><div className={styles.storyGrid}>
      <div className={`${styles.storyText} ${site.reveal}`}>
        <h2 id="story-title">Start a shop, not a warehouse.</h2>
        <p>Starting to sell online usually means buying stock, finding somewhere to keep it and wiring up a way to ship it, before the first sale.</p>
        <p>With Merqloom, your supplier holds the stock. You run the shop: the name, the catalog and the customers. An operator sets it up with you.</p>
        <Link href="/start" className={styles.more}>See how it works <span aria-hidden="true">→</span></Link>
      </div>
      <div className={`${styles.storyArt} ${site.reveal}`}><HandOver /></div>
    </div></div></section>

    <section id="why" className={site.section} aria-labelledby="why-title"><div className={site.wrap}>
      <div className={styles.sectionHead}><h2 id="why-title">Why Merqloom</h2></div>
      <ul className={styles.reasons}>{reasons.map(reason => <li key={reason.title}>
        <div className={`${styles.reasonText} ${site.reveal}`}><h3>{reason.title}</h3><p>{reason.copy}</p></div>
        <div className={`${styles.reasonArt} ${site.reveal}`}>{reason.art}</div>
      </li>)}</ul>
    </div></section>

    <section id="how-it-works" className={`${site.section} ${styles.steps}`} aria-labelledby="how-it-works-title"><div className={site.wrap}>
      <div className={styles.sectionHead}><h2 id="how-it-works-title">How it works</h2></div>
      <ol className={styles.stepList}>{steps.map((step, index) => <li key={step.title} className={site.reveal}><StepGlyph index={index} /><h3>{step.title}</h3><p>{step.copy}</p></li>)}</ol>
    </div></section>

    <section id="features" className={site.section} aria-labelledby="features-title"><div className={site.wrap}>
      <div className={styles.sectionHead}><h2 id="features-title">What you get</h2></div>
      <ul className={styles.featureList}>{features.map(item => <li key={item.title} className={site.reveal}><h3>{item.title}</h3><p>{item.copy}</p></li>)}</ul>
    </div></section>

    <section id="trust" className={`${site.section} ${styles.trust}`} aria-labelledby="trust-title"><div className={site.wrap}>
      <div className={styles.sectionHead}><h2 id="trust-title">What you can rely on</h2></div>
      <ul className={styles.trustList}>{trust.map(item => <li key={item.title} className={site.reveal}><h3>{item.title}</h3><p>{item.copy}</p></li>)}</ul>
    </div></section>

    {offer && <section id="offer" className={`${site.section} ${styles.offer}`} aria-labelledby="offer-title"><div className={site.wrap}>
      <div className={styles.sectionHead}><h2 id="offer-title">What assisted setup includes</h2></div>
      <div className={styles.offerBody}>
        <h3>{offer.label}</h3>
        <p>Included</p><ul>{offer.includes.map(item=><li key={item}>{item}</li>)}</ul>
        <p>Not included</p><ul>{offer.excludes.map(item=><li key={item}>{item}</li>)}</ul>
        <p>{offer.quoteBasis}</p>
        <p>{offer.replyWindow}</p>
      </div>
    </div></section>}

    <section id="questions" className={site.section} aria-labelledby="questions-title"><div className={site.wrap}><div className={styles.faqGrid}>
      <div className={styles.faqIntro}><h2 id="questions-title">Questions, answered</h2><Link href="/help">Visit the Help Center <span aria-hidden="true">↗</span></Link></div>
      <div className={styles.questions}>{faq.map(({question,answer,href,label})=><details key={question}>
        <summary>{question}<span className={styles.disclosure} aria-hidden="true"/></summary>
        <div className={styles.answer}><p>{answer}</p>{href && <Link href={href}>{label} <span aria-hidden="true">↗</span></Link>}</div>
      </details>)}</div>
    </div></div></section>

    <section id="closing" className={`${site.band} ${styles.closing}`} aria-labelledby="closing-title"><div className={site.wrap}><div className={styles.closingGrid}>
      <h2 id="closing-title">Make room for your shop.</h2>
      <div className={styles.closingAction}>
        <p>{closing}</p>
        <Link href={destination} className={site.button}>{action} <span aria-hidden="true">→</span></Link>
      </div>
    </div></div></section>
  </SiteFrame>
}
