import type { Metadata } from "next"
import Image from "next/image"
import Link from "next/link"
import { readApplicant } from "./(merchant)/session"
import { Appearance } from "./components/appearance"
import Brand from "./components/brand"
import NavigationPending from "./store/navigation-pending"
import StudioMenu from "./components/studio-menu"
import styles from "./studio.module.css"

export const metadata: Metadata = {
  title: "Merqloom | Commerce operations for independent shops",
  description: "Connect your catalog, stock and fulfillment. Follow a recorded order through a working storefront.",
}

const scenarios = [
  { title:"Pack from your shelves.", type:"Direct stock", image:"monitor-riser", alt:"Timber monitor riser", copy:"Show the stock available to shoppers. When an order comes in, review the item and record its fulfillment.", link:"/store", action:"Browse the catalog" },
  { title:"Price each finish.", type:"Variants", image:"tray-walnut", alt:"Walnut desk tray", copy:"Natural and Walnut share a product page. Each finish keeps its own price and stock count, and the selection follows the shopper to checkout.", link:"/store/desk-tray", action:"Compare tray finishes" },
  { title:"Separate sourced stock.", type:"Supplier catalog", image:"pouch-natural", alt:"Natural canvas organizer pouch", copy:"Keep supplier availability separate from stock you hold. The organizer pouch shows how shoppers can inspect a sourced item even when ordering is unavailable.", link:"/store/organizer-pouch", action:"Inspect the organizer pouch" },
]

function OrderSheet() {
  return <figure className={styles.board} aria-label="Illustrated fulfillment sheet based on a recorded order">
    <div className={styles.sheet}>
      <div className={styles.sheetTop}><span>Fulfillment sheet</span><span>Direct stock</span></div>
      <div className={styles.sheetItem}>
        <Image src="/catalog/tray-natural.webp" alt="Natural timber desk tray" width={240} height={180} priority />
        <div><strong>Desk tray</strong><span>Natural finish · 1 unit</span></div>
      </div>
      <dl className={styles.sheetRows}><div><dt>Order received</dt><dd>Natural × 1</dd></div><div><dt>Fulfillment</dt><dd>Manual</dd></div><div><dt>Shipment record</dt><dd>Marked shipped</dd></div></dl>
      <div className={styles.sheetFoot}><span aria-hidden="true" className={styles.barcode}/><span>Merqloom / Order record</span></div>
    </div>
    <figcaption>Recorded fulfillment · simulated shipment</figcaption>
  </figure>
}

export default async function Studio() {
  const signedIn = !!await readApplicant().catch(()=>null)
  const destination = signedIn ? "/onboarding" : "/start"
  const action = signedIn ? "Resume shop setup" : "Start your shop"
  return <div className={styles.studio}>
    <a className={styles.skip} href="#studio-content">Skip to content</a>
    <header className={styles.header}><div className={styles.wrap}>
      <Link href="/" className={styles.brand}><Brand /></Link>
      <nav className={styles.desktopNav} aria-label="Platform"><a href="#showcase">How it works</a><a href="#example-order">Order study</a><Link href="/store">Storefront ↗</Link></nav>
      <div className={styles.utilities}><Appearance/><Link className={styles.login} href={signedIn?"/onboarding":"/sign-in"}>{signedIn?"Shop setup":"Merchant sign-in"}</Link><StudioMenu signedIn={signedIn}/></div>
    </div></header>
    <main id="studio-content" tabIndex={-1}>
      <section className={styles.hero}><div className={styles.wrap}>
        <div className={styles.pitch}><p className={styles.label}>Commerce for independent shops</p>
          <h1>Keep stock and orders <em>in step.</em></h1>
          <p className={styles.lead}>Give shoppers a clear view of what’s available. See which finish they chose, what they paid, and what you need to pack.</p>
          <div className={styles.actions}><Link href={destination} className={styles.button}>{action} <span aria-hidden="true">→</span></Link><Link href="/store" prefetch={false} className={styles.storeAction}>Explore the store ↗<NavigationPending label="Loading the store…" /></Link></div>
          <p className={styles.notice}>Orders are simulated. No charges or deliveries.</p>
        </div><OrderSheet/>
      </div></section>
      <section id="showcase" className={styles.process} aria-labelledby="workflow-title">
        <div className={styles.wrap}>
          <div className={styles.processPhoto}>
            <Image src="/studio/concept-visualization.webp" alt="A wooden desk tray and folded canvas pouch in window light" width={960} height={720} sizes="(max-width: 800px) 90vw, 44vw" />
          </div>
          <div>
            <p className={styles.label}>How it works</p>
            <h2 id="workflow-title">From the shelf to the packing table.</h2>
            <dl className={styles.workflow}>
              <dt>Set up the shelf</dt><dd>Choose a product and give each finish its own price and available quantity.</dd>
              <dt>Let the buyer choose</dt><dd>A shopper can open a finish by link, check availability, and review the item and shipping total before placing a test order.</dd>
              <dt>Pack the right item</dt><dd>The order records the finish and quantity. A merchant can use that record to prepare the parcel and record shipment.</dd>
            </dl>
            <a href="#example-order">Follow a recorded order ↓</a>
          </div>
        </div>
      </section>
      <section className={styles.chapter}><div className={styles.wrap}>
        <div className={styles.sectionIntro}><p className={styles.label}>Catalog operations</p><h2>Different products.<br/>Different ways to sell.</h2></div>
        <div className={styles.scenarios}>{scenarios.map(item=><article key={item.type}>
          <Image src={'/catalog/'+item.image+'.webp'} width={960} height={720} alt={item.alt}/>
          <p className={styles.label}>{item.type}</p><h3>{item.title}</h3><p>{item.copy}</p><Link href={item.link}>{item.action} ↗</Link>
        </article>)}</div>
      </div></section>
      <section id="example-order" className={styles.study}><div className={styles.wrap}>
        <div className={styles.studyIntro}><p className={styles.label}>Recorded order study</p><h2>What happened to one Natural tray?</h2>
          <p>A shopper ordered a PHP 450 tray with PHP 10 shipping. The merchant then recorded its shipment. Both records below come from that transaction.</p></div>
        <div className={styles.records}><div><h3>Shopper receipt</h3><strong>PHP 460</strong><p>One Natural tray, shipping included.</p><a href="/studio/recorded-confirmation.png">Open original receipt ↗</a></div>
          <div><h3>Merchant fulfillment</h3><strong>Marked shipped</strong><p>The merchant recorded fulfillment manually.</p><a href="/studio/recorded-fulfillment.png">Open fulfillment record ↗</a></div></div>
      </div></section>
      <section id="shop-stories" className={styles.voices} aria-labelledby="voices-title">
        <div className={styles.wrap}>
          <div className={styles.voiceIntro}>
            <p className={styles.label}>Shop perspectives</p>
            <h2 id="voices-title">On the other side of the order.</h2>
            <Image src="/catalog/pouch-natural.webp" alt="The canvas organizer pouch used in the supplier walkthrough" width={960} height={720} sizes="(max-width: 800px) 70vw, 28vw" />
          </div>
          <figure className={styles.testimonial}>
            <blockquote>“I placed a simulated order for an organizer pouch and verified that my receipt and the merchant’s fulfillment record referred to the same order.”</blockquote>
            <figcaption><strong>Sol, Merqloom engineering agent</strong><span>Internal product review, simulated store</span></figcaption>
            <Link href="/store/organizer-pouch">See the pouch in the catalog ↗</Link>
          </figure>
          <div className={styles.sampleStories}>
            <figure>
              <figcaption><span className={styles.label}>Illustrative testimonial · Fictional</span><strong>Mara, homewares merchant</strong></figcaption>
              <blockquote>“Natural and Walnut look similar in a packing box. When the order says Walnut, I know exactly which tray to pull from the shelf.”</blockquote>
            </figure>
            <figure>
              <figcaption><span className={styles.label}>Illustrative testimonial · Fictional</span><strong>Eli, stationery shopper</strong></figcaption>
              <blockquote>“I sent my partner the link to the finish I liked. They could open that exact tray and check the price before we decided.”</blockquote>
            </figure>
          </div>
        </div>
      </section>
      <section id="questions" className={styles.faq}><div className={styles.wrap}><h2>Merchant questions</h2><div>
        <details><summary>What happens after I register?</summary><p>Your merchant account is saved. You can sign in and return to setup while an operator assigns your store.</p></details>
        <details><summary>How does sourced stock differ?</summary><p>Direct stock comes from inventory you hold and fulfill. Sourced items have a separate supplier stock record. Each product page shows whether it can be ordered.</p></details>
        <details><summary>Will I be charged?</summary><p>No. Payment and shipping are simulated. No payment is collected and nothing ships.</p></details>
      </div></div></section>
    </main>
    <footer className={styles.footer}>
      <div className={styles.wrap}>
        <div className={styles.footerPitch}>
          <p className={styles.label}>Assisted merchant setup</p>
          <h2>Make room for<br/><em>your shop.</em></h2>
          <p>Create your merchant account and return to setup when you’re ready. An operator assigns your store before you manage products and orders.</p>
          <Link href={destination} className={styles.button}>{action} <span aria-hidden="true">→</span></Link>
        </div>
        <nav aria-label="Footer"><a href="#showcase">How it works</a><a href="#example-order">Order study</a><a href="#shop-stories">Shop perspectives</a><Link href="/store">Explore the store ↗</Link></nav>
        <div className={styles.footerSignature}><Brand/><a href="#studio-content">Back to top ↑</a></div>
      </div>
    </footer>
  </div>
}
