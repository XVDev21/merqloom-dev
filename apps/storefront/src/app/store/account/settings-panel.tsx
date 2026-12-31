import ActionIcon from '../../components/action-icon'
import Link from 'next/link'
import PendingButton from '../pending-button'
import type { FieldName, ShopperProfile } from './profile-fields'
import type { SettingsProfile } from './settings-profile'
import styles from './settings-panel.module.css'

// Sign-in routes are handlers, not pages: a plain link, so nothing fetches them ahead of a click.
const login = '/store/account/auth/login'
const logout = '/store/account/auth/logout'

// The signed-in shopper's account: their saved details, how they sign in, and where the password is managed. Passwords and
// two-step verification are never changed here, and nothing is claimed about a setting this page cannot see.
type Method = { name: string; password: string; twoStep: string; change?: { href: string; label: string }; manage?: { href: string; label: string } }
const methods: Record<SettingsProfile['provider'], Method> = {
  google: { name: 'Google', password: 'Your password is managed in your Google Account.', twoStep: 'Managed by Google.',
    change: { href: 'https://myaccount.google.com/security', label: 'Change password' },
    manage: { href: 'https://myaccount.google.com/signinoptions/two-step-verification', label: 'Open Google 2-Step Verification' } },
  apple: { name: 'Apple', password: 'Your password is managed in your Apple Account.', twoStep: 'Managed by Apple.',
    change: { href: 'https://account.apple.com/', label: 'Change password' } },
  // The reset mode asks the sign-in route for the sign-in page even while a sign-in is still active.
  password: { name: 'Email and password', password: 'On the sign-in page, choose Forgot password.', twoStep: 'Not available yet.',
    change: { href: login + '?mode=reset', label: 'Change password' } },
  other: { name: 'Another sign-in provider', password: 'Change it with the provider you used to sign in.', twoStep: 'Managed by your sign-in provider.' },
}

// The server drops spaces, dashes and brackets before it checks a number, so the browser allows them too.
const gap = '[ \\(\\)\\-]*'
const mobile = `${gap}(0|\\+${gap}6${gap}3)${gap}9(${gap}[0-9]){9}${gap}`

// Each message names the field to type again: refused input is not kept, so the saved value is what shows.
const messages: Record<FieldName, string> = {
  firstName: 'Enter your first name again, using at most 80 characters.',
  lastName: 'Enter your last name again, using at most 80 characters.',
  phone: 'Enter your phone number again, as 09XX XXX XXXX or +63 9XX XXX XXXX.',
  work: 'Choose Company, Self-employed or Prefer not to say again.',
  company: 'Enter your company name again, using at most 120 characters.',
  line1: 'Enter your street address again. An address needs street, city, province and postal code.',
  line2: 'Enter the second address line again, using at most 120 characters.',
  city: 'Enter your city or municipality again. An address needs street, city, province and postal code.',
  province: 'Enter your province again. An address needs street, city, province and postal code.',
  postal: 'Enter your 4-digit postal code again.',
}

export type ProfileStatus = 'saved' | 'invalid' | 'unavailable'
// `profile` is null when there is nothing to edit. `status` and `fields` describe the last save.
export type ProfileDetails = { profile: ShopperProfile | null; status?: ProfileStatus; fields?: FieldName[] }

// Only known words from the address are used; anything else there is ignored and never printed.
export function profileQuery(profile?: unknown, fields?: unknown): { status?: ProfileStatus; fields: FieldName[] } {
  const status = profile === 'saved' || profile === 'invalid' || profile === 'unavailable' ? profile : undefined
  const named = status === 'invalid' && typeof fields === 'string' ? fields.split(',') : []
  return { status, fields: (Object.keys(messages) as FieldName[]).filter(name => named.includes(name)) }
}

type InputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'name' | 'value'>

function Field({ name, label, value, invalid, ...input }: { name: FieldName; label: string; value: string; invalid: boolean }
  & InputProps) {
  const id = 'profile-' + name
  return <div className={styles.field}>
    <label htmlFor={id}>{label}</label>
    <input id={id} name={name} defaultValue={value} aria-invalid={invalid || undefined} aria-describedby={invalid ? id + '-error' : undefined} {...input}/>
    {invalid && <p id={id + '-error'} className={styles.problem}>{messages[name]}</p>}
  </div>
}

// One form and one save for both sections. After a refusal the first refused field takes focus, with or without script.
function ProfileForm({ saved, fields = [], email }: { saved: ShopperProfile; fields?: FieldName[]; email: React.ReactNode }) {
  const bad = (name: FieldName) => fields.includes(name)
  const first = (Object.keys(messages) as FieldName[]).find(bad)
  // A refused company name keeps Company chosen, so its box and message are on screen.
  const work = bad('company') ? 'company' : saved.work
  const address = saved.address
  const text = (name: FieldName, label: string, value: string, input: InputProps) =>
    <Field name={name} label={label} value={value} invalid={bad(name)} autoFocus={first === name} {...input}/>
  return <form className={styles.form} action="/store/account/profile/action" method="post">
    <Section id="personal-details" icon={<ActionIcon name="account"/>} title="Personal details">
      {email}
      <div className={styles.fields}>
        {text('firstName', 'First name', saved.firstName, { autoComplete: 'given-name', maxLength: 80 })}
        {text('lastName', 'Last name', saved.lastName, { autoComplete: 'family-name', maxLength: 80 })}
        {text('phone', 'Mobile number', saved.phone, { type: 'tel', inputMode: 'tel', autoComplete: 'tel', maxLength: 24, pattern: mobile, title: '09XX XXX XXXX or +63 9XX XXX XXXX' })}
      </div>
      <fieldset className={styles.work} aria-describedby={bad('work') ? 'profile-work-error' : undefined}>
        <legend>Work</legend>
        <div className={styles.choices}>{([['company', 'Company'], ['self-employed', 'Self-employed'], ['none', 'Prefer not to say']] as const).map(([value, label]) =>
          <label key={value}><input type="radio" name="work" value={value} defaultChecked={work === value} autoFocus={first === 'work' && value === 'company'}/>{label}</label>)}</div>
        {bad('work') && <p id="profile-work-error" className={styles.problem}>{messages.work}</p>}
        <div className={styles.company}>{text('company', 'Company name', saved.company, { autoComplete: 'organization', maxLength: 120 })}</div>
      </fieldset>
    </Section>
    <Section id="delivery-address" icon={<ActionIcon name="supplier"/>} title="Delivery address">
      <fieldset className={styles.address}>
        <legend>Address in the Philippines</legend>
        <div className={styles.fields}>
          {text('line1', 'Street address', address?.line1 ?? '', { autoComplete: 'address-line1', maxLength: 120 })}
          {text('line2', 'Unit, building or barangay (optional)', address?.line2 ?? '', { autoComplete: 'address-line2', maxLength: 120 })}
          {text('city', 'City or municipality', address?.city ?? '', { autoComplete: 'address-level2', maxLength: 120 })}
          {text('province', 'Province', address?.province ?? '', { autoComplete: 'address-level1', maxLength: 120 })}
          {text('postal', 'Postal code', address?.postal ?? '', { inputMode: 'numeric', autoComplete: 'postal-code', maxLength: 4, pattern: '[0-9]{4}', title: '4 digits' })}
        </div>
      </fieldset>
    </Section>
    <div className={styles.save}>
      <p>Saves your personal details and delivery address.</p>
      <PendingButton pending="Saving…" icon={<ActionIcon name="save"/>}>Save details</PendingButton>
    </div>
  </form>
}

// Each part of the account has its own anchor, so the links at the top work with no script.
function Section({ id, icon, title, children }: { id: string; icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return <section className={styles.card} id={id} aria-labelledby={id + '-title'}>
    <h2 id={id + '-title'}>{icon}{title}</h2>
    {children}
  </section>
}

// `failed`: the saved details could not be read this time. Without it, no profile means saving is switched off here.
export default function SettingsPanel({ profile, details, failed: unread, addressBook }: { profile: SettingsProfile; details?: ProfileDetails; failed?: boolean; addressBook?: boolean }) {
  const { name, email, emailVerified, orders } = profile
  const method = methods[profile.provider] ?? methods.other
  const saved = details?.profile
  const failed = !saved && unread
  const emailRow = email && <div><dt>Email</dt><dd>{email}{emailVerified !== undefined && <small>{emailVerified ? 'Verified' : 'Not verified'}</small>}</dd></div>
  const sections = [['personal-details', 'Personal details'], ...(saved ? [['delivery-address', 'Delivery address']] : []), ['security', 'Security'], ...(orders ? [['orders', 'Orders']] : [])]
  // The outcome of a save is shown only beside the saved record it speaks about. Refused fields take the focus themselves.
  const outcome = !saved ? undefined
    : details.status === 'saved' ? { role: 'status', text: 'Your details are saved.' }
    : details.status === 'unavailable' ? { role: 'alert', text: "We couldn't save your details. Nothing was changed. Try again." }
    : details.status !== 'invalid' ? undefined
    : { role: 'alert', text: details.fields?.length ? 'Check the marked fields. Your saved details are shown; nothing was changed.'
      : "We couldn't accept those details. Nothing was changed. Enter them again." }
  const marked = details?.status === 'invalid' && Boolean(details.fields?.length)
  return <section className={styles.settings}>
    <div className={styles.intro}>
      <p>Shopper account</p>
      <h1>Your account</h1>
    </div>
    <nav className={styles.sections} aria-label="Account sections">
      {sections.map(([id, label]) => <a key={id} className={styles.link} href={'#' + id}>{label}</a>)}
    </nav>
    {outcome && <p className={styles.notice} role={outcome.role} tabIndex={-1} autoFocus={!marked}>{outcome.text}</p>}
    {saved ? <ProfileForm saved={saved} fields={details.fields} email={emailRow && <><dl className={styles.email}>{emailRow}</dl>
      <p className={styles.hint}>Your email comes from your sign-in and can&apos;t be changed here.</p></>}/>
    : <Section id="personal-details" icon={<ActionIcon name="account"/>} title="Personal details">
      {name || email ? <dl>{name && <div><dt>Name</dt><dd>{name}</dd></div>}{emailRow}</dl> : <p>Your sign-in provider did not share a name or email.</p>}
      {failed ? <>
        <p className={styles.notice} role="alert">We couldn&apos;t load your saved details. Nothing was changed.</p>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a full GET, so the details are read again */}
        <a className={styles.link} href="/store/account"><ActionIcon name="refresh"/>Try again</a>
      </> : <p className={styles.off}>Saving your details isn&apos;t available on this store yet.</p>}
    </Section>}
    {addressBook && <p className={styles.more}><Link className={styles.link} href="/store/account/addresses" prefetch={false}>Manage saved addresses</Link></p>}
    <div className={styles.cards}>
      <Section id="security" icon={<ActionIcon name="sign-in"/>} title="Security">
        <h3>Sign-in method</h3>
        <p className={styles.method}>{method.name}</p>
        <h3>Password</h3>
        <p>{method.password}</p>
        {method.change && <a className={styles.link} href={method.change.href}>{method.change.label}<ActionIcon name="forward"/></a>}
        <h3>Two-step verification</h3>
        <p>{method.twoStep}</p>
        {method.manage && <a className={styles.link} href={method.manage.href}>{method.manage.label}<ActionIcon name="forward"/></a>}
      </Section>
      {orders && <Section id="orders" icon={<ActionIcon name="orders"/>} title="Your orders">
        <Link className={styles.link} href="/store/account/orders">Order history<ActionIcon name="forward"/></Link>
      </Section>}
    </div>
    {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- the sign-out handler must not be fetched ahead of a click */}
    <a className={styles.link} href={logout}><ActionIcon name="sign-out"/>Sign out</a>
  </section>
}
