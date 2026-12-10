import { readApplicant } from "./(merchant)/session"
import { Appearance } from "./components/appearance"
import type { Metadata } from "next"
import Image from "next/image"
import Link from "next/link"
import Brand from "./components/brand"
import StudioMenu from "./components/studio-menu"
import NavigationPending from "./store/navigation-pending"
import styles from "./studio.module.css"

export const metadata: Metadata = {
  title: "Merqloom | Storefront and fulfillment",
  description: "Explore the store and follow a desk tray order from checkout to merchant fulfillment.",
}

const questions = [
  ["How do I open a shop?", "Setup is assisted. An operator configures your store and grants access to its merchant workspace."],
  ["What can I try in the Store?", "Browse the catalog, compare finishes, and place a test order for available items. The organizer pouch is browse-only."],
  ["Will I be charged?", "No. Payment and shipping are simulated. No payment is collected and nothing ships."],
  ["Who can fulfill an order?", "An authorized merchant can review and manually fulfill a direct-stock order in Admin, then record a simulated shipment."],
]

function StoreAction() {
  return <Link className={styles.button} href="/store" prefetch={false}>
    Explore the store <span aria-hidden="true">↗</span><NavigationPending label="Loading the store…" />
  </Link>
}

export default async function Studio() {
  const signedIn = !!await readApplicant().catch(() => null)
  return <div className={styles.studio}>
    <a className={styles.skip} href="#studio-content">Skip to content</a>
    <header className={styles.header}>
      <div className={`${styles.wrap} ${styles.headInner}`}>
        <a className={styles.brandLink} href="#studio-content"><Brand reverse /></a>
        <nav className={styles.desktopNav} aria-label="Studio">
          <a href="#showcase">Storefront</a><a href="#example-order">Example order</a><Link href={signedIn ? "/onboarding" : "/sign-in"}>{signedIn ? "Shop setup" : "Merchant sign-in"}</Link>
        </nav>
        <div className={styles.headAction}><StoreAction /></div>
        <Appearance /><StudioMenu signedIn={signedIn} />
      </div>
    </header>

    <main id="studio-content" tabIndex={-1}>
      <section className={styles.hero}>
        <div className={`${styles.wrap} ${styles.heroSplit}`}>
          <div>
            <p className={styles.kicker}>Merqloom for merchants</p>
            <h1>Run your shop<br />from stock to shipment.</h1>
            <p className={styles.lead}>Price each product, show shoppers what’s available, and see exactly which items to pack when an order comes in.</p>
            <div className={styles.actions}>
              <Link className={styles.button} href={signedIn ? "/onboarding" : "/start"}>{signedIn ? "Resume shop setup" : "Start your shop"}</Link>
              <a className={styles.quiet} href="#example-order">Follow the order</a>
            </div>
            <p className={styles.entryNotice}>Orders are simulated. No charges or deliveries.</p>
          </div>
          <figure className={styles.heroObject}>
            <Image src="/studio/concept-visualization.webp" alt="Desk tray and canvas pouch in warm window light, concept illustration" width={1400} height={934} priority />
            <figcaption><span>Natural desk tray<strong>PHP 460 total</strong></span><span>Example order<strong>Marked shipped</strong></span></figcaption>
          </figure>
        </div>
      </section>
      <section className={styles.workflow} aria-label="Order workflow"><div className={styles.wrap}>
        <article><h2>Catalog</h2><p>Give each finish its own price and availability.</p></article>
        <article><h2>Checkout</h2><p>Show the selected finish, shipping and total before the order is placed.</p></article>
        <article><h2>Fulfillment</h2><p>Review the order and record shipment from the merchant workspace.</p></article>
      </div></section>
      <section className={styles.orderSection} id="example-order" tabIndex={-1}>
        <div className={styles.wrap}>
          <h2>Inside a PHP 460 order.</h2>
          <p className={styles.sub}>A shopper picked Natural. Shipping added PHP 10. Here’s what the shopper received and what the merchant recorded next.</p>
          <div className={styles.orderPair}>
            <article className={styles.receiptPaper}>
              <h3>Shopper receipt</h3>
              <dl>{[["Natural desk tray × 1", "PHP 450"], ["Shipping", "PHP 10"], ["Tax", "PHP 0"], ["Order total", "PHP 460"]].map(([label, amount]) =>
                <div key={label}><dt>{label}</dt><dd>{amount}</dd></div>)}</dl>
              <a href="/studio/recorded-confirmation.png">Open original receipt</a>
            </article>
            <article className={styles.record}>
              <h3>Merchant fulfillment</h3>
              <p>The merchant manually marked the tray as shipped.</p>
              <Image src="/studio/recorded-fulfillment.png" alt="Fulfillment record showing the tray marked shipped" width={740} height={218} unoptimized />
              <a href="/studio/recorded-fulfillment.png">Open full-size record</a>
            </article>
          </div>
        </div>
      </section>

      <section className={styles.block} id="showcase" tabIndex={-1}>
        <div className={styles.wrap}>
          <div className={styles.finishChapter}>
            <div><h2>One product. Two finishes.</h2><p className={styles.sub}>Compare the Natural and Walnut desk trays, then open the store for current pricing and stock.</p></div>
              <div className={styles.finishPreview}>
                <fieldset>
                  <legend>Desk tray finish</legend>
                  <div className={styles.chips}>
                    <input type="radio" name="finish" id="finish-natural" defaultChecked />
                    <label htmlFor="finish-natural">Natural<span className={styles.sr}> · recorded price PHP 450</span></label>
                    <input type="radio" name="finish" id="finish-walnut" />
                    <label htmlFor="finish-walnut">Walnut<span className={styles.sr}> · recorded price PHP 520</span></label>
                    <div className={styles.finishScreen} aria-hidden="true">
                      <Image className={styles.natural} src="/catalog/tray-natural.webp" alt="" width={960} height={720} unoptimized />
                      <Image className={styles.walnut} src="/catalog/tray-walnut.webp" alt="" width={960} height={720} unoptimized />
                    </div>
                    <div className={styles.finishInfo}>
                      <span className={styles.natural}>Natural · PHP 450</span><span className={styles.walnut}>Walnut · PHP 520</span>
                      <span>Catalog illustration</span>
                    </div>
                  </div>
                </fieldset>
                <p className={styles.previewNote}>Example prices in Philippine pesos.</p>
                <Link className={styles.quiet} href="/store/desk-tray" prefetch={false}>View desk tray<NavigationPending label="Loading the product…" /></Link>
              </div>
          </div>
        </div>
      </section>

      <section className={`${styles.block} ${styles.faq}`} id="questions" tabIndex={-1}>
        <div className={`${styles.wrap} ${styles.faqLayout}`}>
          <h2>What to expect</h2>
          <div>{questions.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div>
        </div>
      </section>
    </main>
    <footer className={styles.footer}>
      <div className={`${styles.wrap} ${styles.footInner}`}>
        <a className={styles.brandLink} href="#studio-content"><Brand /></a>
        <nav aria-label="Footer"><a href="#showcase">Storefront</a><a href="#example-order">Example order</a><Link href="/store">Store</Link></nav>
      </div>
    </footer>
  </div>
}
