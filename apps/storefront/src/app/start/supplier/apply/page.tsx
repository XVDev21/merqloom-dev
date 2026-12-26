import { randomUUID } from "node:crypto"
import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { readApplicant } from "../../../(merchant)/session"
import { siteAction } from "../../../components/site-content"
import SiteFrame from "../../../components/site-frame"
import site from "../../../components/site.module.css"
import { quoteActionEnabled } from "../../../offer"
import { supplierApplicationsEnabled } from "./enabled"
import styles from "./apply.module.css"

export const metadata: Metadata = {
  title: "Merqloom | Apply as a supplier",
  description: "Tell us what you hold and how you ship it.",
}

const errors: Record<string, string> = {
  fields: "One of the entries was not accepted. Nothing was saved. Please fill in the form again.",
  resent: "That form was already sent. Please fill it in again to send your changes.",
  full: "We can’t take more applications right now. Nothing was saved. Please try again later.",
  service: "Something went wrong and we can’t confirm your application was received. Please try again later.",
}

type Field = { name: string; label: string; min?: number; max: number; type?: string; autoComplete?: string; hint?: string; rows?: number; optional?: boolean }
const fields: Field[] = [
  { name: "businessName", label: "Business name", min: 2, max: 80, autoComplete: "organization" },
  { name: "contactName", label: "Your name", min: 2, max: 80, autoComplete: "name" },
  { name: "contactEmail", label: "Contact email", max: 254, type: "email", autoComplete: "email" },
  { name: "country", label: "Country", min: 2, max: 56, autoComplete: "country-name" },
  { name: "categories", label: "What you supply", min: 2, max: 200, hint: "Your product categories." },
  { name: "fulfilment", label: "How you fulfil orders", min: 10, max: 280, rows: 3, hint: "Where the stock is kept and how you ship it." },
  { name: "message", label: "Anything else (optional)", max: 1000, rows: 4, optional: true },
]

export default async function ApplyAsSupplier({ searchParams }: { searchParams: Promise<{ sent?: string; error?: string | string[] }> }) {
  // Read first, so the gate below is decided for each request and never at build time.
  const query = await searchParams
  if (!supplierApplicationsEnabled()) notFound()
  const signedIn = !!await readApplicant().catch(()=>null)
  const { destination, action } = siteAction(signedIn, quoteActionEnabled())
  const error = typeof query.error === "string" && Object.hasOwn(errors, query.error) ? errors[query.error] : null
  return <SiteFrame signedIn={signedIn} kind="site" action={action} destination={destination}>
    <section className={`${site.band} ${styles.hero}`}><div className={site.wrap}>
      <h1>Apply as a supplier</h1>
      <p>Tell us what you hold and how you ship it. An operator reviews every application.</p>
    </div></section>

    <section className={site.section}><div className={`${site.wrap} ${styles.body}`}>
      {query.sent === "1" ? <>
        <p role="status" className={styles.notice}>We’ve received your application. An operator will review it.</p>
        <Link href="/start/supplier" className={site.textLink}>Back to the supplier page</Link>
      </> : <>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <form className={styles.form} action="/start/supplier/apply/action" method="post">
          <input type="hidden" name="requestKey" value={randomUUID()} />
          {fields.map(({ name, label, min, max, type = "text", autoComplete, hint, rows, optional }) => {
            const id = `supplier-${name}`
            const shared = { id, name, minLength: min, maxLength: max, required: !optional, autoComplete, "aria-describedby": hint ? `${id}-hint` : undefined }
            return <div key={name} className={styles.field}>
              <label htmlFor={id}>{label}</label>
              {hint && <small id={`${id}-hint`}>{hint}</small>}
              {rows ? <textarea {...shared} rows={rows} /> : <input {...shared} type={type} />}
            </div>
          })}
          <div className={styles.check}>
            <input id="supplier-consent" type="checkbox" name="consent" value="yes" required />
            <label htmlFor="supplier-consent">Merqloom may contact me at this address about this application.</label>
          </div>
          <button type="submit" className={`${site.button} ${styles.submit}`}>Send application</button>
        </form>
      </>}
    </div></section>
  </SiteFrame>
}
