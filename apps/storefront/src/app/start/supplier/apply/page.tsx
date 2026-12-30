import { publicEntryElsewhere } from "../../../entry-guard"
import { randomUUID } from "node:crypto"
import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { readApplicant } from "../../../(merchant)/session"
import { siteAction } from "../../../components/site-content"
import SiteFrame from "../../../components/site-frame"
import site from "../../../components/site.module.css"
import { quoteActionEnabled } from "../../../offer"
import ApplicationForm from "./application-form"
import { supplierApplicationsEnabled } from "./enabled"
import { confirmReceipt } from "./receipt"
import styles from "./apply.module.css"

export const metadata: Metadata = {
  title: "Merqloom | Apply as a supplier",
  description: "Tell us what you hold and how you ship it.",
}

// What a plain form post shows after a refusal: its input is gone, so it asks for the form again. With script the form keeps the
// input and says what happened itself (application-form.tsx).
const errors: Record<string, string> = {
  fields: "One of the entries was not accepted. Please fill in the form again.",
  resent: "That form was already sent. Review your changes before sending again.",
  full: "We can’t take more applications right now. Please try again later.",
  service: "We can’t confirm your application was received. Please try again later.",
}

export default async function ApplyAsSupplier({ searchParams }: { searchParams: Promise<{ sent?: string; error?: string | string[] }> }) {
  // Read first, so the gate below is decided for each request and never at build time.
  const query = await searchParams
  if (!supplierApplicationsEnabled()) notFound()
  const signedIn = !!await readApplicant().catch(()=>null)
  const elsewhere = await publicEntryElsewhere(signedIn)
  const { destination, action } = siteAction(signedIn, quoteActionEnabled(), elsewhere)
  const error = typeof query.error === "string" && Object.hasOwn(errors, query.error) ? errors[query.error] : null
  // A query alone never confirms: the page says "received" only for this browser's own one-time receipt.
  const confirmed = query.sent === "1" && await confirmReceipt()
  return <SiteFrame signedIn={signedIn} kind="site" action={action} destination={destination}>
    <section className={`${site.band} ${styles.hero}`}><div className={site.wrap}>
      <h1>Apply as a supplier</h1>
      <p>Tell us what you hold and how you ship it. An operator reviews every application.</p>
    </div></section>

    <section className={site.section}><div className={`${site.wrap} ${styles.body}`}>
      {confirmed ? <>
        <p role="status" className={styles.notice}>We’ve received your application. An operator will review it.</p>
        <Link href="/start/supplier" className={site.textLink}>Back to the supplier page</Link>
      </> : <ApplicationForm requestKey={randomUUID()} initialMessage={error} />}
    </div></section>
  </SiteFrame>
}
