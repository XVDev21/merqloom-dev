import type { Metadata } from "next"
import Link from "next/link"
import NavigationPending from "./store/navigation-pending"
import styles from "./studio.module.css"

export const metadata: Metadata = {
  title: "Merqloom | From storefront to fulfillment",
  description: "Browse a sample store, place a demo order, and see how an authorized merchant can fulfill it.",
}

const questions = [
  ["What can I try?", "Browse the sample products, choose an available desk tray finish, and place a demo order."],
  ["Will I be charged or receive a delivery?", "No. Products are fictional, and payment and shipping are simulated. Nothing is charged or shipped."],
  ["Can I order the organizer pouch?", "The pouch is a sample to browse. It is not available to order in this demo."],
  ["What happens after an order?", "An authorized merchant can find the demo order, fulfill it manually, and record a simulated shipment."],
]

export default function Studio() {
  return <div className={styles.studio}>
    <a className={styles.skip} href="#studio-content">Skip to content</a>
    <header className={`${styles.wrap} ${styles.header}`}>
      <span className={styles.brand}>Merqloom <span>Studio</span></span>
      <nav aria-label="Studio">
        <a href="#journey">How it works</a>
        <a href="#faq">FAQs</a>
      </nav>
    </header>

    <main id="studio-content" tabIndex={-1}>
      <div className={`${styles.wrap} ${styles.hero}`}>
        <div>
          <h1>From storefront<br />to fulfillment.</h1>
          <p className={styles.lead}>Browse a sample store, place a demo order, and see what happens on the merchant side.</p>
          <p className={styles.notice}>Fictional products. No charges or deliveries.</p>
          <div className={styles.actions}>
            <Link className={styles.button} href="/store" prefetch={false}>Try the demo store<NavigationPending label="Loading the store…" /></Link>
            <a href="#journey">See how it works</a>
          </div>
        </div>

        <figure className={styles.flow}>
          <div className={styles.objects} aria-hidden="true">
            <div className={styles.tray} />
            <div className={styles.pouch} />
          </div>
          <figcaption>Illustrated sample products</figcaption>
          <dl>
            <div><dt>Desk tray</dt><dd>Choose a finish</dd></div>
            <div><dt>Organizer pouch</dt><dd>Browse-only sample</dd></div>
          </dl>
          <a href="#journey">Follow the demo journey</a>
        </figure>

        <section className={styles.platform}>
          <h2>See an order take shape</h2>
          <p>Explore the details a shopper needs, then follow a demo order from the cart to the merchant&apos;s fulfillment view.</p>
        </section>
      </div>

      <div className={styles.dark}>
        <div className={`${styles.wrap} ${styles.pair}`}>
          <section>
            <h2>For shoppers</h2>
            <p>Search the sample catalog, compare finishes and prices, and add an available tray to your cart.</p>
            <Link href="/store">Browse sample products</Link>
          </section>
          <section>
            <h2>For merchants</h2>
            <p>An authorized merchant can find a direct-stock demo order, fulfill it manually, and record a simulated shipment.</p>
            <a href="#journey">See the order journey</a>
          </section>
        </div>
      </div>

      <div className={styles.warm}>
        <section id="journey" className={`${styles.wrap} ${styles.section} ${styles.split}`}>
          <div>
            <h2>One demo order, from start to finish</h2>
            <p>Follow a desk tray from product selection to a simulated order and manual fulfillment.</p>
            <Link href="/store">Try the demo store</Link>
          </div>
          <ol className={styles.steps}>
            <li><strong>Choose a finish.</strong> Browse the sample store and select an available desk tray.</li>
            <li><strong>Place a demo order.</strong> Add the tray to your cart, enter fictional details, and review the total. No payment is collected and nothing ships.</li>
            <li><strong>See the merchant side.</strong> An authorized merchant can find the order, fulfill it manually, and mark a simulated shipment.</li>
          </ol>
        </section>
      </div>

      <section id="faq" className={`${styles.wrap} ${styles.section} ${styles.split}`}>
        <h2>Common questions</h2>
        <div className={styles.disclosures}>
          {questions.map(([question, answer]) => <details key={question}>
            <summary>{question}</summary>
            <p>{answer}</p>
          </details>)}
        </div>
      </section>

      <div className={styles.dark}>
        <section className={`${styles.wrap} ${styles.section} ${styles.split}`}>
          <h2>See the journey for yourself</h2>
          <div>
            <p>Explore sample products and place a demo order with fictional details.</p>
            <Link href="/store">Try the demo store</Link>
          </div>
        </section>
      </div>
    </main>

    <footer className={`${styles.wrap} ${styles.footer}`}>
      <span className={styles.brand}>Merqloom</span>
      <p>Fictional products. No charges or deliveries.</p>
      <Link href="/store">Try the demo store</Link>
    </footer>
  </div>
}
