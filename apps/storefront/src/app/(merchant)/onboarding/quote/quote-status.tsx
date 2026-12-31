import ActionIcon from '../../../components/action-icon'
import PendingButton from '../../../store/pending-button'
import QuoteForm, { type QuoteAction } from './quote-form'
import styles from './quote.module.css'
import {
  closedText, contactedText, copy, label, limitText, outcome, submittedText,
  type QuoteFeedback, type QuoteInput, type QuoteNotice, type QuoteProblemKind, type QuoteSummary, type QuoteView,
} from './view'

// The merchant pages pass data and actions. Every visible sentence on the quote page lives in view.ts or in these components.
export function QuoteProblem({ kind }: { kind: QuoteProblemKind }) {
  return <div className={styles.quote}>
    <h1>{kind === 'expired' ? copy.expired.title : kind === 'unavailable' ? copy.unavailable.title : copy.service.title}</h1>
    {kind === 'expired' && <><p>{copy.expired.body}</p><a className={styles.link} href="/sign-in?return=%2Fonboarding%2Fquote">{copy.expired.action}</a></>}
    {kind === 'unavailable' && <a className={styles.link} href="/onboarding">{copy.back}</a>}
    {kind === 'service' && <a className={styles.link} href="/onboarding/quote">{copy.service.action}</a>}
  </div>
}

function Summary({ request }: { request: QuoteSummary }) {
  const rows: [string, string][] = [
    [copy.summaryLabels.businessName, request.businessName],
    [copy.summaryLabels.productSummary, request.productSummary],
    [copy.summaryLabels.catalogSize, label('catalogSize', request.catalogSize)],
    [copy.summaryLabels.stockSource, label('stockSource', request.stockSource)],
    [copy.summaryLabels.launchWindow, label('launchWindow', request.launchWindow)],
    ...(request.note ? [[copy.summaryLabels.note, request.note] as [string, string]] : []),
  ]
  return <dl className={styles.summary}>{rows.map(([term, value]) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}</dl>
}

function Contact({ email }: { email: string }) {
  return <>
    <p>{copy.next}</p>
    <p>{copy.contact} <strong className={styles.email}>{email}</strong></p>
    <p>{copy.noCommitment}</p>
  </>
}

function Withdraw({ request, action }: { request: QuoteSummary; action: (formData: FormData) => void | Promise<void> }) {
  return <details className={styles.withdraw}>
    <summary>{copy.withdrawSummary}</summary>
    <form action={action} className={styles.form}>
      <p>{copy.withdrawWarning}</p>
      <input type="hidden" name="id" value={request.id} />
      <input type="hidden" name="revision" value={request.revision} />
      <div className={styles.actions}><PendingButton pending={copy.withdrawing} icon={<ActionIcon name="withdraw"/>}>{copy.withdraw}</PendingButton></div>
    </form>
  </details>
}

export default function QuoteStatus({ view, notice, retry, submit, withdraw, initialFeedback }: {
  view: QuoteView
  notice?: QuoteNotice
  retry?: QuoteInput
  submit: QuoteAction
  withdraw: (formData: FormData) => void | Promise<void>
  initialFeedback?: QuoteFeedback
}) {
  if (notice === 'expired' || notice === 'unavailable') return <QuoteProblem kind={notice} />
  const banner = notice === 'conflict' ? <p role="status" className={styles.notice}>{copy.conflict}</p>
    : notice === 'withdraw-conflict' ? <p role="status" className={styles.notice}>{copy.withdrawConflict}</p>
    : notice === 'uncertain' && retry && (view.state === 'none' || view.state === 'closed') && view.canRequest ? <p role="alert" className={styles.notice}>{copy.retryNotice}</p>
    : null

  if (view.state === 'open' || view.state === 'contacted') {
    const { request } = view
    return <div className={styles.quote}>
      {banner}
      <h1>{view.state === 'open' ? copy.received : copy.contacted}</h1>
      <p>{submittedText(request.createdAt)}</p>
      {view.state === 'contacted' && request.contactedAt && <p>{contactedText(request.contactedAt)}</p>}
      <Summary request={request} />
      <Contact email={view.contactEmail} />
      <Withdraw request={request} action={withdraw} />
    </div>
  }

  const closed = view.state === 'closed' ? view : null
  const form = view.canRequest
    ? <section aria-labelledby="quote-new" className={styles.new}>
      {closed && <h2 id="quote-new">{copy.title}</h2>}
      <QuoteForm requestKey={view.requestKey} contactEmail={view.contactEmail} action={submit} initialFeedback={initialFeedback} retry={retry} />
    </section>
    : <p role="status" className={styles.notice}>{limitText(view.nextAt)}</p>
  return <div className={styles.quote}>
    {banner}
    <h1>{closed ? copy.closed : copy.title}</h1>
    {closed && <>
      <p>{outcome(closed.request.closeReason)}</p>
      {closed.request.closedAt && <p>{closedText(closed.request.closedAt)}</p>}
      <Summary request={closed.request} />
      {view.canRequest && <p>{copy.closedNew}</p>}
    </>}
    {form}
  </div>
}

export function QuoteCard({ view }: { view: QuoteView }) {
  const line = view.state === 'open' ? copy.received
    : view.state === 'contacted' ? copy.contacted
    : view.state === 'closed' && view.canRequest ? outcome(view.request.closeReason)
    : view.canRequest ? copy.card.none : copy.limit
  const link = view.state === 'open' || view.state === 'contacted' ? copy.card.view
    : view.canRequest ? (view.state === 'closed' ? copy.card.again : copy.card.request) : copy.card.view
  return <section className={styles.card} aria-labelledby="quote-card">
    <h2 id="quote-card">{copy.card.title}</h2>
    <p>{line}</p>
    <a className={styles.link} href="/onboarding/quote">{link}</a>
  </section>
}
