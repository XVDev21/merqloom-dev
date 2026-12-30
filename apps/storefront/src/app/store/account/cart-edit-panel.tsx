/* eslint-disable @next/next/no-html-link-for-pages -- Try again and Check again must issue a fresh document request. */
'use client'

// CART-EDIT: the saved cart with quantity forms. Rendering only: the view says what is known, the server actions decide.
// A client component because each form shows its own waiting state; without JavaScript the same forms post natively.
import ActionIcon from '../../components/action-icon'
import { useEffect, useRef } from 'react'
import { useFormStatus } from 'react-dom'
import { checkCartEdit, editCartLine, refreshCartTotals } from './cart-edit'
import type { EditNotice, OwnerCartEditView } from './ownership'
import { CartThumbnail } from '../product-image'
import store from '../store.module.css'
import layout from '../transaction.module.css'
import account from './account.module.css'
import styles from './cart-edit-panel.module.css'

type View = Exclude<OwnerCartEditView, { state: 'access' }>
// Formatted by the page, and only for a verified view.
export type Amounts = { lines: Record<string, string>; subtotal: string }
type Said = { alert: boolean; text: string }

const said = (text: string): Said => ({ alert: false, text })
const warned = (text: string): Said => ({ alert: true, text })

const SAVED = 'Your quantity change was saved.'
const UNCHANGED = 'Your cart has not changed.'
const UNKNOWN = 'We couldn’t confirm whether that change was saved.'
const BUSY = 'A cart change is already in progress. Please wait and try again.'
const refused = {
  unchanged: said('Your cart already has that quantity.'),
  quantity: warned('Enter a whole quantity of at least one.'),
  stock: warned('That item or quantity is no longer available. Check the available stock and try again.'),
  unavailable: warned('That item is no longer available, so it couldn’t be changed. Your cart has not changed.'),
  cart: warned('This saved cart can’t be changed right now. Your cart has not changed.'),
  busy: warned(BUSY),
  stale: warned('Nothing was changed, because your cart changed since this page was shown. Check the quantities and try again.'),
}

// What the last action achieved, worded to agree with the totals this read reports.
function answer(notice: EditNotice, verified: boolean): Said | null {
  if (notice.action === 'check') return said(notice.outcome === 'written' ? SAVED : UNCHANGED)
  if (notice.action === 'totals') {
    if (notice.code === 'busy') return warned(BUSY)
    if (notice.code === 'refreshed') return verified ? said('Totals updated.') : null
    return verified ? null : warned('Your totals are still not confirmed. Try updating them again.')
  }
  if (notice.outcome === 'written') {
    if (!verified) return warned('Your quantity change was saved, but we couldn’t finish updating your totals.')
    return said(notice.code === 'updated' ? 'Cart updated.' : SAVED)
  }
  return notice.code === 'unknown' || notice.code === 'updated' || notice.code === 'saved' ? warned(UNKNOWN) : refused[notice.code]
}

// An action was submitted from this document and its answer has not been said yet. Next remounts the page after the action's
// redirect, so this cannot live in the component. A new document starts without it: an ordinary load never takes focus.
let answering = false
const submitted = () => { answering = true }

// This submit was refused because another change held the cart: it sent nothing, and must not say how that other one went.
const wasRefusedBusy = (view: View) => view.notice?.action !== 'check' && view.notice?.code === 'busy'

function result(view: View): Said | null {
  if (view.state !== 'ready' && wasRefusedBusy(view)) return warned(BUSY)
  if (view.state === 'updating') return said('This cart is being updated. Check again in a moment.')
  if (view.state === 'unknown') return warned(UNKNOWN)
  if (view.state === 'read-failed') {
    const { notice } = view
    if (view.pendingEdit) return warned(UNKNOWN)
    if (!notice) return null
    if (notice.action === 'totals') return warned('Your totals are still not confirmed.')
    if (notice.outcome === 'written') return said(SAVED)
    return warned(notice.outcome === 'no-write' ? UNCHANGED : UNKNOWN)
  }
  const verified = view.totals === 'verified'
  return (view.notice && answer(view.notice, verified)) ||
    (!verified ? said('Your totals aren’t confirmed yet.') : view.adopted ? null : said('This is the cart saved to your account.'))
}

function Submit({ pending, icon, children }: { pending: string; icon: React.ReactNode; children: React.ReactNode }) {
  const busy = useFormStatus().pending
  return <button type="submit" disabled={busy} aria-disabled={busy}>{icon}<span aria-live="polite">{busy ? pending : children}</span></button>
}

// The currency code may wrap away from the number; the number never breaks.
function Amount({ text, value }: { text: string; value: number }) {
  const [code, number] = text.split(/\s+/)
  return <>{code} <data className={styles.amount} value={value}>{number}</data></>
}

export default function CartEditPanel({ view, amounts }: { view: View; amounts?: Amounts }) {
  const line = result(view)
  const message = useRef<HTMLParagraphElement>(null)
  const seen = useRef(view)
  // An action's answer arrives as a new view, usually in a newly mounted panel: move focus to what it says.
  useEffect(() => {
    const changed = seen.current !== view
    seen.current = view
    if (!changed && !answering) return
    answering = false
    message.current?.focus()
  }, [view])
  const status = line && <p id="saved-cart" ref={message} tabIndex={-1} role={line.alert ? 'alert' : 'status'}
    className={`${line.alert ? `${store.error} ${styles.problem}` : store.notice} ${styles.result}`}>{line.text}</p>

  if (view.state === 'read-failed') return <div className={styles.panel} data-saved-cart="unavailable">
    {status}
    <p role="alert">We couldn’t load your saved cart right now.</p>
    <div className={account.actions}><a className={layout.action} href="/store/account/saved-cart"><ActionIcon name="refresh"/>Try again</a></div>
  </div>

  const checkout = <p>Checkout isn’t available. No order or payment has been submitted.</p>
  if (view.state === 'updating') return <div className={styles.panel} data-saved-cart="updating">
    {status}
    <div className={styles.recover}><a className={account.secondary} href="/store/account/saved-cart"><ActionIcon name="refresh"/>Check again</a></div>
    {checkout}
  </div>

  const verified = view.state === 'ready' && view.totals === 'verified' ? view : null
  const shown = verified && amounts
  const fixed = view.state === 'ready' && view.notice?.action === 'edit' && view.notice.code === 'cart'
  const editable = view.state === 'ready' && !fixed
  // An unconfirmed change can outlive the lines that could be read: then only what is known is said.
  const listed = view.lines.length > 0
  return <div className={styles.panel} data-saved-cart="saved" data-totals={view.state === 'ready' ? view.totals : 'unknown'}>
    {status}
    {listed && <ul className={layout.receiptLines}>{view.lines.map(item => <li key={item.id}>
      <CartThumbnail sku={item.sku}/>
      <span><strong>{item.title}</strong><small>{editable ? item.variantTitle : `${item.variantTitle} · Qty ${item.quantity}`}</small></span>
      {shown && <b><Amount text={shown.lines[item.id]} value={verified.lines.find(priced => priced.id === item.id)!.total}/></b>}
      {editable && <div className={`${store.lineActions} ${styles.edit}`}>
        <form action={editCartLine} onSubmit={submitted} autoComplete="off">
          <input type="hidden" name="line" value={item.id}/>
          <input type="hidden" name="shown" value={item.quantity}/>
          <input type="hidden" name="revision" value={view.revision}/>
          <label>Quantity <input key={item.quantity} type="number" name="quantity" min="1" max="999" step="1" required
            defaultValue={item.quantity} aria-label={`Quantity, ${item.title} ${item.variantTitle}`}/></label>
          <Submit pending="Updating…" icon={<ActionIcon name="update"/>}>Update<span className={layout.srOnly}> {item.title} {item.variantTitle}</span></Submit>
        </form>
      </div>}
    </li>)}</ul>}
    {editable && <p className={styles.fixed}>Items can’t be removed here. You can change quantities.</p>}
    {listed && <dl className={layout.totals}><div><dt>Item subtotal</dt>
      <dd>{shown ? <Amount text={shown.subtotal} value={verified.subtotal}/> : 'Not confirmed'}</dd></div></dl>}
    {view.state === 'unknown' && <div className={styles.recover}>
      {!wasRefusedBusy(view) && <p>Check again doesn’t send your change again.</p>}
      <form className={styles.check} action={checkCartEdit} onSubmit={submitted}><Submit pending="Checking…" icon={<ActionIcon name="refresh"/>}>Check again</Submit></form>
    </div>}
    {view.state === 'ready' && view.totals === 'pending' && !fixed && <div className={styles.recover}>
      <p>Update totals doesn’t change your quantities. Check again doesn’t update totals.</p>
      <form className={account.actions} action={refreshCartTotals} onSubmit={submitted}>
        <input type="hidden" name="revision" value={view.revision}/>
        <Submit pending="Updating…" icon={<ActionIcon name="orders"/>}>Update totals</Submit>
      </form>
      <div className={styles.check}><a className={account.secondary} href="/store/account/saved-cart"><ActionIcon name="refresh"/>Check again</a></div>
    </div>}
    {checkout}
  </div>
}
