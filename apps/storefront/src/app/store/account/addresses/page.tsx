import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import ActionIcon from '../../../components/action-icon'
import PendingButton from '../../pending-button'
import { addressBook, type Address } from '../addresses'
import type { AddressField } from '../address-fields'
import { linkedShopper } from '../linked-shopper'
import { ownershipEnabled } from '../ownership'
import { shopperSignIn } from '../orders/shopper'
import styles from '../settings-panel.module.css'

export const dynamic = 'force-dynamic'
export const metadata = { title:'Saved addresses | Merqloom Store', robots:{ index:false, follow:false } }

const path = '/store/account/addresses'
const most = 10

// Each message names the box to type again: refused input is not kept.
const messages: Record<AddressField, string> = {
  line1: 'Enter your street address again, using at most 120 characters.',
  line2: 'Enter the second address line again, using at most 120 characters.',
  city: 'Enter your city or municipality again.',
  province: 'Enter your province again.',
  postal: 'Enter your 4-digit postal code again.',
  phone: 'Enter your phone number again, as 09XX XXX XXXX or +63 9XX XXX XXXX.',
}
const boxes: [AddressField, string, React.InputHTMLAttributes<HTMLInputElement>][] = [
  ['line1', 'Street address', { autoComplete: 'address-line1', maxLength: 120, required: true }],
  ['line2', 'Unit, building or barangay (optional)', { autoComplete: 'address-line2', maxLength: 120 }],
  ['city', 'City or municipality', { autoComplete: 'address-level2', maxLength: 120, required: true }],
  ['province', 'Province', { autoComplete: 'address-level1', maxLength: 120, required: true }],
  ['postal', 'Postal code', { autoComplete: 'postal-code', inputMode: 'numeric', maxLength: 4, pattern: '[0-9]{4}', title: '4 digits', required: true }],
  ['phone', 'Mobile number (optional)', { autoComplete: 'tel', type: 'tel', maxLength: 24 }],
]
const outcomes: Record<string, { role: 'status' | 'alert'; text: string }> = {
  saved: { role: 'status', text: 'Your addresses are updated.' },
  refused: { role: 'alert', text: 'That change wasn’t accepted. Your saved addresses are shown.' },
  unavailable: { role: 'alert', text: 'We couldn’t confirm that change. Check the addresses shown before you try again.' },
  invalid: { role: 'alert', text: 'Check the marked fields. Nothing was changed.' },
}

const lines = (item: Address) => <address>
  {item.line1}<br/>{item.line2 && <>{item.line2}<br/></>}{item.city}, {item.province} {item.postal}{item.phone && <><br/>{item.phone}</>}
</address>

function Change({ action, id, pending, icon, children }: { action: string; id: string; pending: string; icon: React.ReactNode; children: React.ReactNode }) {
  return <form className={styles.form} action={path + '/action'} method="post">
    <input type="hidden" name="action" value={action}/><input type="hidden" name="id" value={id}/>
    <div className={styles.save}><PendingButton pending={pending} icon={icon}>{children}</PendingButton></div>
  </form>
}

function AddressForm({ address, fields }: { address?: Address; fields: AddressField[] }) {
  return <section className={styles.card} aria-labelledby="address-form-title">
    <h2 id="address-form-title">{address ? 'Edit address' : 'Add an address'}</h2>
    <form className={styles.form} action={path + '/action'} method="post">
      <input type="hidden" name="action" value={address ? 'edit' : 'add'}/>
      {address && <input type="hidden" name="id" value={address.id}/>}
      <div className={styles.fields}>{boxes.map(([name, label, input]) => {
        const id = 'address-' + name, bad = fields.includes(name)
        return <div className={styles.field} key={name}>
          <label htmlFor={id}>{label}</label>
          <input id={id} name={name} defaultValue={bad ? '' : address?.[name] ?? ''} aria-invalid={bad || undefined}
            aria-describedby={bad ? id + '-error' : undefined} autoFocus={fields[0] === name} {...input}/>
          {bad && <p id={id + '-error'} className={styles.problem}>{messages[name]}</p>}
        </div>
      })}</div>
      {!address && <div className={styles.choices}><label><input type="checkbox" name="makeDefault" value="yes"/>Make this my default address</label></div>}
      <div className={styles.save}>
        <PendingButton pending="Saving…" icon={<ActionIcon name="save"/>}>Save address</PendingButton>
        <Link className={styles.link} href={path} prefetch={false}>Cancel</Link>
      </div>
    </form>
  </section>
}

type Query = Partial<Record<'add' | 'edit' | 'delete' | 'result' | 'fields', string | string[]>>

export default async function AddressBook({ searchParams }: { searchParams: Promise<Query> }) {
  if (!ownershipEnabled()) notFound()
  const query = await searchParams
  const buyer = await linkedShopper()
  if (buyer === 'signed-out') redirect(shopperSignIn(path))
  if (buyer === 'unlinked') redirect('/store/account')
  const answer = await addressBook(buyer, { purpose: 'addresses' })
  // The route refuses a plain read only where the address book is switched off or not for this account.
  if (answer === 'refused') notFound()
  const back = <p className={styles.more}><Link className={styles.link} href="/store/account" prefetch={false}>Back to your account</Link></p>
  if (answer === 'unavailable') return <section className={styles.settings}>
    <div className={`${styles.intro} ${styles.long}`}><p>Shopper account</p><h1>Saved addresses</h1></div>
    <p className={styles.notice} role="alert">We couldn’t load your addresses. Nothing was changed.</p>
    <p className={styles.more}><Link className={styles.link} href={path} prefetch={false}>Try again</Link></p>
    {back}
  </section>

  const { addresses } = answer
  const full = addresses.length >= most
  const editing = addresses.find(item => item.id === query.edit)
  const deleting = addresses.find(item => item.id === query.delete && !item.default)
  const adding = query.add === '1' && !full
  const result = typeof query.result === 'string' && Object.hasOwn(outcomes, query.result) ? query.result : undefined
  const named = result === 'invalid' && typeof query.fields === 'string' ? query.fields.split(',') : []
  const fields = boxes.map(([name]) => name).filter(name => named.includes(name))
  const outcome = result ? outcomes[result] : undefined

  return <section className={styles.settings}>
    <div className={`${styles.intro} ${styles.long}`}><p>Shopper account</p><h1>Saved addresses</h1></div>
    {outcome && <p className={styles.notice} role={outcome.role} tabIndex={-1} autoFocus={!fields.length}>{outcome.text}</p>}
    {deleting ? <section className={styles.card} aria-labelledby="delete-title">
      <h2 id="delete-title">Delete this address?</h2>
      {lines(deleting)}
      <div className={styles.save}>
        <Change action="delete" id={deleting.id} pending="Deleting…" icon={<ActionIcon name="remove"/>}>Delete address</Change>
        <Link className={styles.link} href={path} prefetch={false}>Keep address</Link>
      </div>
    </section> : adding || editing ? <AddressForm address={editing} fields={fields}/> : <>
      {addresses.length === 0 ? <p>No saved address yet.</p> : <div className={styles.cards}>
        {addresses.map((item, index) => <section className={styles.card} key={item.id} aria-labelledby={item.id + '-title'}>
          <h2 id={item.id + '-title'}>{item.default ? 'Default address' : 'Address ' + (index + 1)}</h2>
          {lines(item)}
          <div className={styles.save}>
            <Link className={styles.link} href={`${path}?edit=${item.id}`} prefetch={false} aria-label={`Edit address: ${item.line1}`}>Edit</Link>
            {!item.default && <>
              <Change action="default" id={item.id} pending="Saving…" icon={<ActionIcon name="save"/>}>Make default</Change>
              <Link className={styles.link} href={`${path}?delete=${item.id}`} prefetch={false} aria-label={`Delete address: ${item.line1}`}>Delete</Link>
            </>}
          </div>
          {item.default && addresses.length > 1 && <p>To delete this address, make another one the default first.</p>}
        </section>)}
      </div>}
      {full ? <p>You have {most} saved addresses, the most allowed. Delete one to add another.</p>
        : <p className={styles.more}><Link className={styles.link} href={path + '?add=1'} prefetch={false}>Add an address</Link></p>}
    </>}
    {back}
  </section>
}
