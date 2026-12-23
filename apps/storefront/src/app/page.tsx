import type { Metadata } from "next"
import Image from "next/image"
import Link from "next/link"
import { readApplicant } from "./(merchant)/session"
import { Appearance } from "./components/appearance"
import Brand from "./components/brand"
import PlatformMenu from "./components/platform-menu"
import { platformOffer, quoteActionEnabled } from "./offer"
import NavigationPending from "./store/navigation-pending"
import styles from "./platform.module.css"

export const metadata: Metadata = {
  title: "Merqloom | Assisted setup for independent shops",
  description: "Create a merchant account and an operator connects you to your own store. Explore the demo store, which uses fictional products.",
}

const capabilities = [
  "An operator connects your account to a store.",
  "You save the shop name you want to see in your workspace.",
  "You open Products in Admin to manage your catalog and stock.",
  "You preview your shop privately.",
]

type Question = { question:string; answer:string; href?:string; label?:string }
const questions: Question[] = [
  { question:"What happens after I create an account?", answer:"You can return to setup with the same merchant sign-in. An operator assigns your store before you can name your shop and open your workspace.", href:"/help", label:"Read the setup guide" },
  { question:"Does saving a shop name publish my store?", answer:"Saving updates only the name in your private workspace. To view and manage the catalog, open Products and sign in with your authorized Admin account." },
  { question:"How does sourced stock differ from stock I hold?", answer:"Direct stock is inventory you hold and fulfill. Sourced items use a separate supplier stock record. Check availability on the product page before adding an item to the cart.", href:"/help/stock-and-orders", label:"Read about stock and orders" },
  { question:"Will trying the public Store charge me or send a parcel?", answer:"No. The public Store lets you browse products and review a cart. No charge or delivery occurs.", href:"/help/checkout", label:"Read about checkout" },
]
const commitment: Question = { question:"Is a quote request a commitment?", answer:"A quote request doesn’t assign a store, publish anything, take payment or create a commitment." }

export default async function Platform() {
  const signedIn = !!await readApplicant().catch(()=>null)
  const quote = quoteActionEnabled()
  const offer = platformOffer()
  // One label and one destination for the primary action, repeated in the hero and the closing section.
  const destination = quote ? (signedIn ? "/onboarding/quote" : "/sign-in?mode=create") : (signedIn ? "/onboarding" : "/sign-in?mode=create")
  const action = quote ? "Request a quote" : signedIn ? "Resume shop setup" : "Start your shop"
  const faq = quote ? [...questions, commitment] : questions
  const closing = signedIn
    ? (quote ? "Ask for a quote to start assisted setup, or check where you are in setup." : "Return to your merchant workspace or check where you are in setup.")
    : (quote ? "Create a merchant account, then ask for a quote to start assisted setup." : "Create a merchant account to start assisted setup. Come back with the same sign-in to check your assignment.")
  const steps = [
    { title: quote ? "Request a quote" : "Create your account", copy: quote ? "Sign in, then tell us about your shop. An operator reviews your request." : "Register with an email you can return to. Sign in later to check the same application." },
    { title: "We review your shop with you", copy: "Before setup begins, an operator talks through your shop and what you want to sell." },
    { title: "An operator assigns your store and you finish setup", copy: "When your store is ready, you name your shop and open Products in Admin with your separately authorized Admin account." },
  ]
  return <div id="platform-top" className={styles.platform}>
    <a className={styles.skip} href="#platform-content">Skip to content</a>
    <header className={styles.header}><div className={styles.wrap}>
      <Link href="/" className={styles.brand}><Brand /></Link>
      <nav className={styles.desktopNav} aria-label="Platform"><a href="#how-it-works">How it works</a><a href="#included">What’s included</a><Link href="/store">Storefront ↗</Link></nav>
      <div className={styles.utilities}><Appearance/><Link className={styles.login} href={signedIn?"/onboarding":"/sign-in"}>{signedIn?"Shop setup":"Merchant sign-in"}</Link><PlatformMenu signedIn={signedIn}/></div>
    </div></header>
    <main id="platform-content" tabIndex={-1}>
      <section className={styles.hero}><div className={styles.wrap}>
        <div className={styles.pitch}>
          <h1>Set up your own shop with an operator’s help.</h1>
          <p className={styles.lead}>Create a merchant account and an operator connects you to your own store. You name your shop, add products and preview it privately.</p>
          <div className={styles.actions}>
            <Link href={destination} className={styles.button}>{action} <span aria-hidden="true">→</span></Link>
            <Link href="/store" prefetch={false} className={styles.storeAction}>Explore the store ↗<NavigationPending label="Loading the store…" /></Link>
          </div>
          {quote && !signedIn && <p className={styles.aside}>You’ll create a merchant account first.</p>}
          <p className={styles.notice}>The demo store uses fictional products. No charges or deliveries.</p>
        </div>
        <figure className={styles.figure}>
          <Image src="/catalog/tray-natural.webp" alt="A natural timber desk tray from the demo store" width={960} height={720} sizes="(max-width: 800px) 90vw, 40vw" priority />
          <figcaption>Demo store with fictional products</figcaption>
        </figure>
      </div></section>
      <section id="included" className={`${styles.section} ${styles.includes}`} aria-labelledby="included-title"><div className={styles.wrap}>
        <div className={styles.intro}><h2 id="included-title">What assisted setup includes</h2><p>These steps are available now.</p></div>
        <ul className={styles.list}>{capabilities.map(item=><li key={item}>{item}</li>)}</ul>
        {offer && <aside className={styles.offer}>
          <h3>{offer.label}</h3>
          <p>Included</p><ul>{offer.includes.map(item=><li key={item}>{item}</li>)}</ul>
          <p>Not included</p><ul>{offer.excludes.map(item=><li key={item}>{item}</li>)}</ul>
          <p>{offer.quoteBasis}</p>
          <p>{offer.replyWindow}</p>
        </aside>}
      </div></section>
      <section id="how-it-works" className={`${styles.section} ${styles.steps}`} aria-labelledby="how-it-works-title"><div className={styles.wrap}>
        <h2 id="how-it-works-title">How it works</h2>
        <ol className={styles.stepList}>{steps.map(step=><li key={step.title}><h3>{step.title}</h3><p>{step.copy}</p></li>)}</ol>
      </div></section>
      <section id="not-yet" className={`${styles.section} ${styles.later}`} aria-labelledby="not-yet-title"><div className={styles.wrap}>
        <div className={styles.intro}><h2 id="not-yet-title">What is not available yet</h2></div>
        <div className={styles.plain}>
          <p>Live payments, supplier ordering and delivery tracking are not available yet.</p>
          <p>The demo store simulates checkout. No payment is taken and nothing is delivered.</p>
        </div>
      </div></section>
      <section id="questions" className={`${styles.section} ${styles.faq}`} aria-labelledby="questions-title"><div className={styles.wrap}>
        <div className={styles.intro}><h2 id="questions-title">Frequently asked questions</h2><Link href="/help">Visit the Help Center <span aria-hidden="true">↗</span></Link></div>
        <div className={styles.questions}>{faq.map(({question,answer,href,label})=><details key={question}>
          <summary>{question}<span className={styles.disclosure} aria-hidden="true"/></summary>
          <div className={styles.answer}><p>{answer}</p>{href && <Link href={href}>{label} <span aria-hidden="true">↗</span></Link>}</div>
        </details>)}</div>
      </div></section>
      <section className={`${styles.section} ${styles.closing}`} aria-labelledby="closing-title"><div className={styles.wrap}>
        <h2 id="closing-title">Make room for your shop.</h2>
        <div className={styles.closingAction}>
          <p>{closing}</p>
          <Link href={destination} className={styles.button}>{action} <span aria-hidden="true">→</span></Link>
        </div>
      </div></section>
    </main>
    <footer className={styles.footer}><div className={styles.wrap}>
      <div className={styles.footerBrand}><Link href="/" aria-label="Merqloom home"><Brand/></Link><p>Commerce for independent shops.</p></div>
      <nav className={styles.footerNav} aria-label="Footer">
        <div><h3>Merchants</h3><Link href={destination}>{action}</Link>{!signedIn && <Link href="/sign-in">Merchant sign-in</Link>}<a href="#how-it-works">How setup works</a></div>
        <div><h3>Shoppers</h3><Link href="/store">Browse the Store</Link><Link href="/store/cart">View cart</Link></div>
        <div><h3>Help</h3><Link href="/help">Help Center</Link><Link href="/help/stock-and-orders">Stock and orders</Link><Link href="/help/checkout">Checkout and carts</Link></div>
      </nav>
      <div className={styles.footerBack}><a href="#platform-top">Back to top <span aria-hidden="true">↑</span></a></div>
    </div></footer>
  </div>
}
