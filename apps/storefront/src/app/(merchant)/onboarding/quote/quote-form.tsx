'use client'

import { useActionState, useEffect, useRef, useState } from 'react'
import styles from './quote.module.css'
import {
  catalogSizes, checkQuoteText, copy, fieldMessage, isQuoteField, label, launchWindows, limitText, stockSources,
  type QuoteFeedback, type QuoteField, type QuoteInput, type TextField,
} from './view'

export type QuoteAction = (previous: QuoteFeedback, formData: FormData) => Promise<QuoteFeedback>

const empty = (requestKey: string): QuoteInput => ({ requestKey, businessName: '', productSummary: '', catalogSize: '', stockSource: '', launchWindow: '', note: '', consent: false })
const textFields: TextField[] = ['businessName', 'productSummary', 'note']

function SubmitButton({ pending, children, busy }: { pending: boolean; children: React.ReactNode; busy: string }) {
  // Both labels share one grid cell, so the button keeps its size while it waits.
  return <button type="submit" className={styles.primary} disabled={pending} aria-disabled={pending}>
    <span className={styles.stack} aria-live="polite">
      <span aria-hidden={pending}>{children}</span>
      <span aria-hidden={!pending}>{busy}</span>
    </span>
  </button>
}

// The same reviewed request, sent again. Nothing here is editable, so the digest cannot change and the key stays valid.
function Recap({ input, action, pending }: { input: QuoteInput; action: (formData: FormData) => void; pending: boolean }) {
  const rows: [string, string][] = [
    [copy.summaryLabels.businessName, input.businessName],
    [copy.summaryLabels.productSummary, input.productSummary],
    [copy.summaryLabels.catalogSize, label('catalogSize', input.catalogSize)],
    [copy.summaryLabels.stockSource, label('stockSource', input.stockSource)],
    [copy.summaryLabels.launchWindow, label('launchWindow', input.launchWindow)],
    ...(input.note ? [[copy.summaryLabels.note, input.note] as [string, string]] : []),
  ]
  return <form action={action} className={styles.form}>
    <p>{copy.retryBody}</p>
    <h2>{copy.recapTitle}</h2>
    <dl className={styles.summary}>{rows.map(([term, value]) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}</dl>
    {Object.entries({ requestKey: input.requestKey, businessName: input.businessName, productSummary: input.productSummary, catalogSize: input.catalogSize,
      stockSource: input.stockSource, launchWindow: input.launchWindow, note: input.note }).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
    <input type="hidden" name="consent" value="true" />
    <div className={styles.actions}>
      <SubmitButton pending={pending} busy={copy.sending}>{copy.retrySend}</SubmitButton>
      <a href="/onboarding/quote" className={styles.link}>{copy.retryStartOver}</a>
    </div>
  </form>
}

export default function QuoteForm({ requestKey, contactEmail, action, initialFeedback, retry }: {
  requestKey: string; contactEmail: string; action: QuoteAction; initialFeedback?: QuoteFeedback; retry?: QuoteInput
}) {
  const [latest, run, pending] = useActionState<QuoteFeedback, FormData>(action, initialFeedback ?? {}, '/onboarding/quote')
  const start = latest.input ?? empty(requestKey)
  const [values, setValues] = useState<QuoteInput>(start)
  const [touched, setTouched] = useState<Partial<Record<QuoteField, true>>>({})
  const summary = useRef<HTMLDivElement>(null)
  const flagged = latest.error === 'invalid' ? (latest.fields ?? []) : []
  const known = flagged.filter(isQuoteField)
  const unknown = flagged.length > known.length || (latest.error === 'invalid' && known.length === 0)
  // After an answer comes back, the summary takes focus so the correction starts at the top of the problem.
  useEffect(() => { if (latest.error === 'invalid') summary.current?.focus() }, [latest])
  if (retry) return <Recap input={retry} action={run} pending={pending} />

  const set = (field: keyof QuoteInput, value: string | boolean) => { setValues(current => ({ ...current, [field]: value })); setTouched(current => ({ ...current, [field]: true })) }
  const problem = (field: QuoteField) => {
    if (field === 'consent') return known.includes(field) && !touched.consent ? fieldMessage(field) : null
    if (textFields.includes(field as TextField)) {
      const check = checkQuoteText(field as TextField, values[field as TextField])
      if (touched[field] && !check.ok) return fieldMessage(field, check)
      return known.includes(field) && !touched[field] ? fieldMessage(field, check) : null
    }
    return known.includes(field) && !touched[field] && !values[field as keyof QuoteInput] ? fieldMessage(field) : null
  }
  const control = (field: QuoteField) => ({
    id: 'quote-' + field, name: field,
    'aria-invalid': problem(field) ? true as const : undefined,
    'aria-describedby': (textFields.includes(field as TextField) ? `quote-${field}-hint` : '') + (problem(field) ? ` quote-${field}-error` : '') || undefined,
  })
  const fieldError = (field: QuoteField) => problem(field) ? <p id={`quote-${field}-error`} className={styles.error}>{problem(field)}</p> : null
  const hint = (field: TextField) => {
    const check = checkQuoteText(field, values[field])
    return <small id={`quote-${field}-hint`}>{copy.fields[field].hint} Currently {check.count}.</small>
  }
  const choice = (field: 'catalogSize' | 'stockSource' | 'launchWindow', values_: readonly string[]) => <div className={styles.field}>
    <label htmlFor={'quote-' + field}>{copy.fields[field].label}</label>
    <select {...control(field)} required value={values[field]} onChange={event => set(field, event.target.value)}>
      <option value="" disabled>{copy.choose}</option>
      {values_.map(value => <option key={value} value={value}>{label(field, value)}</option>)}
    </select>
    {fieldError(field)}
  </div>

  return <form action={run} className={styles.form}>
    <p className={styles.lead}>{copy.intro}</p>
    <p>{copy.next}</p>
    <p>{copy.contact} <strong className={styles.email}>{contactEmail}</strong></p>
    <p>{copy.noCommitment}</p>
    {latest.error === 'invalid' && <div role="alert" tabIndex={-1} ref={summary} className={styles.summaryBox}>
      <p><strong>{copy.summaryTitle}</strong></p>
      {known.length > 0 && <ul>{known.map(field => <li key={field}><a href={'#quote-' + field}>{field === 'consent' ? copy.consent : (copy.fields as Record<string, { label: string }>)[field].label}</a></li>)}</ul>}
      {unknown && <p>{copy.summaryFallback}</p>}
    </div>}
    {latest.error === 'limit' && <p role="alert" className={styles.error}>{limitText(latest.nextAt)}</p>}
    {latest.error === 'large' && <p role="alert" className={styles.error}>{copy.tooLarge}</p>}
    {latest.error === 'service' && <p role="alert" className={styles.error}>{copy.serviceFeedback}</p>}
    <input type="hidden" name="requestKey" value={latest.input?.requestKey ?? requestKey} />
    <div className={styles.field}>
      <label htmlFor="quote-businessName">{copy.fields.businessName.label}</label>
      <input type="text" {...control('businessName')} required autoComplete="organization" value={values.businessName} onChange={event => set('businessName', event.target.value)} />
      {hint('businessName')}
      {fieldError('businessName')}
    </div>
    <div className={styles.field}>
      <label htmlFor="quote-productSummary">{copy.fields.productSummary.label}</label>
      <textarea {...control('productSummary')} required rows={4} value={values.productSummary} onChange={event => set('productSummary', event.target.value)} />
      {hint('productSummary')}
      {fieldError('productSummary')}
    </div>
    {choice('catalogSize', catalogSizes)}
    {choice('stockSource', stockSources)}
    {choice('launchWindow', launchWindows)}
    <div className={styles.field}>
      <label htmlFor="quote-note">{copy.fields.note.label}</label>
      <textarea {...control('note')} rows={4} value={values.note} onChange={event => set('note', event.target.value)} />
      {hint('note')}
      {fieldError('note')}
    </div>
    <div className={styles.field}>
      <div className={styles.check}>
        <input type="checkbox" {...control('consent')} value="true" required checked={values.consent} onChange={event => set('consent', event.target.checked)} />
        <label htmlFor="quote-consent">{copy.consent}</label>
      </div>
      {fieldError('consent')}
    </div>
    <div className={styles.actions}><SubmitButton pending={pending} busy={copy.sending}>{copy.send}</SubmitButton></div>
  </form>
}
