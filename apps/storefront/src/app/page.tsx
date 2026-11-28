import type { Metadata } from "next"
import Image from "next/image"
import Link from "next/link"
import Brand from "./components/brand"
import StudioMenu from "./components/studio-menu"
import NavigationPending from "./store/navigation-pending"
import styles from "./studio.module.css"

export const metadata: Metadata = {
  title: "Merqloom | Every order in view",
  description: "Explore a demo store and follow a test order from checkout to manual fulfillment.",
}

const questions = [
  ["What can I try in the Store?", "Browse the catalog, compare finishes, and place a test order for an available desk tray. The organizer pouch is browse-only."],
  ["Will I be charged?", "No. Payment and shipping are simulated. No payment is collected and nothing ships."],
  ["Who can fulfill an order?", "An authorized merchant can review and manually fulfill a direct-stock order in Admin, then record a simulated shipment."],
]

function StoreAction() {
  return <Link className={styles.button} href="/store" prefetch={false}>
    Try the demo store <span aria-hidden="true">↗</span><NavigationPending label="Loading the store…" />
  </Link>
}

export default function Studio() {
  return <div className={styles.studio}>
    <a className={styles.skip} href="#studio-content">Skip to content</a>
    <header className={styles.header}>
      <div className={`${styles.wrap} ${styles.headInner}`}>
        <a className={styles.brandLink} href="#studio-content"><Brand reverse /></a>
        <nav className={styles.desktopNav} aria-label="Studio">
          <a href="#showcase">Storefront</a><a href="#operations">Operations</a><a href="#questions">Questions</a>
        </nav>
        <div className={styles.headAction}><StoreAction /></div>
        <StudioMenu />
      </div>
    </header>

    <main id="studio-content" tabIndex={-1}>
      <section className={styles.hero}>
        <div className={`${styles.wrap} ${styles.heroSplit}`}>
          <div>
            <h1>Every order.<br />In view.</h1>
            <p className={styles.lead}>Give shoppers a clear path to checkout and merchants a clear view of what happens next.</p>
            <div className={styles.actions}><StoreAction /><a className={styles.quiet} href="#operations">See an order</a></div>
            <p className={styles.entryNotice}>Fictional products. No charges or deliveries.</p>
          </div>
          <div>
            <div className={styles.proofFrame}>
              <figure className={styles.proof}>
                <div className={styles.frameBar}><span>Merchant fulfillment</span><span>Recorded preview</span></div>
                <Image src="/studio/recorded-fulfillment.png" alt="Recorded merchant fulfillment showing one Natural tray marked shipped from Demo warehouse." width={740} height={218} unoptimized priority />
              </figure>
              <div className={styles.orderEvidence}>
                <div><small>Test order total</small><strong>PHP 460</strong></div>
                <div><small>Marked shipped in Admin</small><strong>1 Natural tray</strong></div>
              </div>
            </div>
            <p className={styles.caption}>Same test order in the Store and in merchant fulfillment.</p>
          </div>
        </div>
      </section>

      <div className={styles.proofStrip}>
        <ul className={styles.wrap}>
          <li><strong>Storefront</strong><span>Catalog, finishes and stock</span></li>
          <li><strong>Checkout</strong><span>Review item and shipping totals</span></li>
          <li><strong>Fulfillment</strong><span>Work the order in merchant Admin</span></li>
        </ul>
      </div>

      <section className={styles.block} id="showcase" tabIndex={-1}>
        <div className={styles.wrap}>
          <div className={styles.blockHead}>
            <h2>From choice to confirmation.</h2>
            <p className={styles.sub}>See the decisions shoppers make and the order your team receives.</p>
          </div>
          <div className={styles.storyGrid}>
            <article className={styles.storyCard}>
              <h3>Compare a finish</h3>
              <p className={styles.sub}>Clear options and visible price changes make it easier to decide.</p>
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
                <p className={styles.previewNote}>Recorded prices; see current prices in Store.</p>
                <Link className={styles.quiet} href="/store/desk-tray" prefetch={false}>View product in Store ↗<NavigationPending label="Loading the product…" /></Link>
              </div>
            </article>
            <article className={styles.storyCard}>
              <h3>Review the total</h3>
              <p className={styles.sub}>Follow what the shopper sees from cart through order confirmation.</p>
              <figure className={styles.receipt}>
                <Image src="/studio/recorded-confirmation.png" alt="Recorded Store confirmation: one Natural tray, PHP 450; simulated shipping, PHP 10; tax, PHP 0; total, PHP 460." width={354} height={304} unoptimized />
                <figcaption className={styles.caption}>Recorded Store confirmation</figcaption>
              </figure>
            </article>
            <article className={`${styles.storyCard} ${styles.operations}`} id="operations" tabIndex={-1}>
              <div>
                <h3>Know what to fulfill</h3>
                <p className={styles.sub}>An authorized merchant can review the order and handle direct-stock fulfillment.</p>
                <figure className={styles.concept}>
                  <Image src="/studio/concept-visualization.webp" alt="Concept visualization of a tray and pouch" width={1400} height={934} unoptimized />
                  <figcaption className={styles.caption}>Desk accessories · concept visualization</figcaption>
                </figure>
              </div>
              <ol className={styles.steps}>
                <li><strong>Make a product choice</strong><span>Compare finishes, prices, and stock before adding to cart.</span></li>
                <li><strong>Review a test order</strong><span>Check items, delivery, and totals before confirming.</span></li>
                <li><strong>See it through in Admin</strong><span>Review the same order and record manual fulfillment from merchant stock.</span></li>
              </ol>
            </article>
          </div>
        </div>
      </section>

      <section className={`${styles.block} ${styles.faq}`} id="questions" tabIndex={-1}>
        <div className={`${styles.wrap} ${styles.faqLayout}`}>
          <h2>What to expect</h2>
          <div>{questions.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div>
        </div>
      </section>
      <section className={`${styles.block} ${styles.closing}`}>
        <div className={`${styles.wrap} ${styles.closeLayout}`}>
          <div><h2>Follow an order.</h2><p className={styles.sub}>Choose a finish and follow a test order through checkout.</p></div>
          <div><StoreAction /><p className={styles.caption}>No charges or deliveries.</p></div>
        </div>
      </section>
    </main>
    <footer className={styles.footer}>
      <div className={`${styles.wrap} ${styles.footInner}`}>
        <a className={styles.brandLink} href="#studio-content"><Brand /></a>
        <nav aria-label="Footer"><a href="#showcase">Storefront</a><a href="#operations">Operations</a><Link href="/store">Demo store</Link></nav>
      </div>
    </footer>
  </div>
}
