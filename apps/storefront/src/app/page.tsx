import type { Metadata } from "next"
import Image from "next/image"
import Link from "next/link"
import { readApplicant } from "./(merchant)/session"
import { Appearance } from "./components/appearance"
import ShopPerspectives from "./components/shop-perspectives"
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
  { title:"Price each finish.", type:"Variants", image:"tray-walnut", alt:"Walnut desk tray", copy:"Natural and Walnut share a product page. Each finish keeps its own price and stock count, and the selection follows the shopper into the cart.", link:"/store/desk-tray", action:"Compare tray finishes" },
  { title:"Separate sourced stock.", type:"Supplier catalog", image:"pouch-natural", alt:"Natural canvas organizer pouch", copy:"Keep supplier availability separate from stock you hold. The organizer pouch shows how shoppers can inspect a sourced item even when ordering is unavailable.", link:"/store/organizer-pouch", action:"Inspect the organizer pouch" },
]

const setupSteps = [
  { title:"Create your merchant account", copy:"Register with an email you can return to. Sign in later to check the same application." },
  { title:"Wait for your store assignment", copy:"An operator connects your account to a store. When the assignment is ready, save the shop name you want to see in your workspace." },
  { title:"Open Products in Admin", copy:"Use your workspace to open Products. Your separately authorized Admin account gives you access to the catalog and stock tools." },
]

const questions = [
  { question:"What happens after I create an account?", answer:"You can return to setup with the same merchant sign-in. An operator assigns your store before you can name your shop and open your workspace.", href:"/help", label:"Read the setup guide" },
  { question:"Does saving a shop name publish my store?", answer:"Saving updates only the name in your private workspace. To view and manage the catalog, open Products and sign in with your authorized Admin account." },
  { question:"How does sourced stock differ from stock I hold?", answer:"Direct stock is inventory you hold and fulfill. Sourced items use a separate supplier stock record. Check availability on the product page before adding an item to the cart.", href:"/help/stock-and-orders", label:"Read about stock and orders" },
  { question:"Can a shopper share a particular finish?", answer:"Yes. Choose a finish on the product page and copy the address. The recipient opens the same finish and sees its current price and availability.", href:"/help/shopping", label:"Read about products and finishes" },
  { question:"Will trying the public Store charge me or send a parcel?", answer:"No. The public Store lets you browse products and review a cart. The recorded receipt and shipment come from a separate simulated order. No charge or delivery occurs.", href:"/help/checkout", label:"Read about checkout and receipts" },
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
  const destination = signedIn ? "/onboarding" : "/sign-in?mode=create"
  const action = signedIn ? "Resume shop setup" : "Start your shop"
  return <div id="studio-top" className={styles.studio}>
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
          <p className={styles.notice}>The order study is simulated. No charges or deliveries.</p>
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
              <dt>Let the buyer choose</dt><dd>A shopper can open a finish by link, check availability, and review the selected item and its subtotal in the cart.</dd>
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
      <section id="merchant-setup" className={styles.setup} aria-labelledby="setup-title"><div className={styles.wrap}>
        <div className={styles.setupIntro}>
          <p className={styles.label}>Assisted setup</p>
          <h2 id="setup-title">From account to catalog.</h2>
          <p>Start with an account and follow the steps to your first product. You can leave and pick up setup when your store is assigned.</p>
          <Link href="/help">See the merchant setup guide <span aria-hidden="true">↗</span></Link>
        </div>
        <ol className={styles.setupSteps}>{setupSteps.map(step=><li key={step.title}>
          <h3>{step.title}</h3><p>{step.copy}</p>
        </li>)}</ol>
      </div></section>
      <section id="shop-stories" className={styles.voices} aria-labelledby="voices-title">
        <div className={styles.wrap}>
          <div className={styles.voiceIntro}>
            <p className={styles.label}>Shop perspectives</p>
            <h2 id="voices-title">On the other side of the order.</h2>
            <Image src="/catalog/pouch-natural.webp" alt="The canvas organizer pouch used in the supplier walkthrough" width={960} height={720} sizes="(max-width: 800px) 70vw, 28vw" />
          </div>
          <ShopPerspectives/>
        </div>
      </section>
      <section id="questions" className={styles.faq} aria-labelledby="questions-title"><div className={styles.wrap}>
        <div><h2 id="questions-title">Frequently asked questions</h2><Link href="/help">Visit the Help Center <span aria-hidden="true">↗</span></Link></div>
        <div className={styles.questions}>{questions.map(({question,answer,href,label})=><details key={question}>
          <summary>{question}<span className={styles.disclosure} aria-hidden="true"/></summary>
          <div className={styles.answer}><p>{answer}</p>{href && <Link href={href}>{label} <span aria-hidden="true">↗</span></Link>}</div>
        </details>)}</div>
      </div></section>
      <section className={styles.closing} aria-labelledby="closing-title"><div className={styles.wrap}>
        <div className={styles.closingPanel}>
          <h2 id="closing-title">Make room for <em>your shop.</em></h2>
          <div className={styles.closingAction}>
            <p>{signedIn ? "Return to your merchant workspace or check where you are in setup." : "Create a merchant account to start assisted setup. Come back with the same sign-in to check your assignment."}</p>
            <Link href={destination} className={styles.button}>{action} <span aria-hidden="true">→</span></Link>
          </div>
        </div>
      </div></section>
    </main>
    <footer className={styles.footer}><div className={styles.wrap}>
      <div className={styles.footerBrand}><Link href="/" aria-label="Merqloom home"><Brand/></Link><p>Commerce for independent shops.</p></div>
      <nav className={styles.footerNav} aria-label="Footer">
        <div><h3>Merchants</h3><Link href={destination}>{action}</Link>{!signedIn && <Link href="/sign-in">Merchant sign-in</Link>}<a href="#merchant-setup">How setup works</a></div>
        <div><h3>Shoppers</h3><Link href="/store">Browse the Store</Link><Link href="/store/cart">View cart</Link><a href="#example-order">Recorded order</a></div>
        <div><h3>Help</h3><Link href="/help">Help Center</Link><Link href="/help/stock-and-orders">Stock and orders</Link><Link href="/help/checkout">Checkout and receipts</Link></div>
      </nav>
      <div className={styles.footerSignature}><a href="#studio-top">Back to top <span aria-hidden="true">↑</span></a></div>
      </div>
    </footer>
  </div>
}
