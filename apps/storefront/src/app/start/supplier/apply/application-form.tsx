'use client'
import ActionIcon from '../../../components/action-icon'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import site from '../../../components/site.module.css'
import styles from './apply.module.css'

type Field = { name: string; label: string; min?: number; max: number; type?: string; autoComplete?: string; hint?: string; rows?: number; optional?: boolean }
const fields: Field[] = [
  { name: 'businessName', label: 'Business name', min: 2, max: 80, autoComplete: 'organization' },
  { name: 'contactName', label: 'Your name', min: 2, max: 80, autoComplete: 'name' },
  { name: 'contactEmail', label: 'Contact email', max: 254, type: 'email', autoComplete: 'email' },
  { name: 'country', label: 'Country', min: 2, max: 56, autoComplete: 'country-name' },
  { name: 'categories', label: 'What you supply', min: 2, max: 200, hint: 'Your product categories.' },
  { name: 'fulfilment', label: 'How you fulfil orders', min: 10, max: 280, rows: 3, hint: 'Where the stock is kept and how you ship it.' },
  { name: 'message', label: 'Anything else (optional)', max: 1000, rows: 4, optional: true },
]
const action = '/start/supplier/apply/action'
const received = '/start/supplier/apply?sent=1'
const messages = {
  fields: 'Check the highlighted entries.',
  resent: 'That form was already sent. Review your changes before sending again.',
  full: 'We can’t take more applications right now. Please try again later.',
  service: 'We can’t confirm your application was received. You can send it again.',
}
type Code = keyof typeof messages
const isCode = (value: unknown): value is Code => typeof value === 'string' && Object.hasOwn(messages, value)
const none = () => () => {}
const emailShape = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// A v4 id for the next try. Plain http away from localhost has no randomUUID, so fall back to random bytes.
function newKey() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40; bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function check(field: Field, value: string) {
  const text = value.trim()
  if (!text) return field.optional ? null : `Enter ${field.label.toLowerCase()}.`
  if (field.min && text.length < field.min) return `Use at least ${field.min} characters.`
  if (field.type === 'email' && !emailShape.test(text)) return 'Enter an email address like name@example.com.'
  return null
}

// Without script this is an ordinary form post: the server redirects with the refusal and the person fills the form in again.
// With script the post is sent in the background so a refusal keeps everything typed. It lives in this page's memory only:
// no storage, no cookie, no address.
export default function ApplicationForm({ requestKey, initialMessage }: { requestKey: string; initialMessage: string | null }) {
  // False while the server renders and until the script has taken over, so without script the browser's own checks stay on.
  const ready = useSyncExternalStore(none, () => true, () => false)
  const router = useRouter()
  const [key, setKey] = useState(requestKey)
  const [values, setValues] = useState<Record<string, string>>({})
  const [consent, setConsent] = useState(false)
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [notice, setNotice] = useState<string | null>(initialMessage)
  const [sending, setSending] = useState(false)
  const alert = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (notice && ready) alert.current?.focus() }, [notice, ready])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending) return
    const found: Record<string, string> = {}
    for (const field of fields) { const message = check(field, values[field.name] ?? ''); if (message) found[field.name] = message }
    if (!consent) found.consent = 'Tick the box so we can contact you about this application.'
    setProblems(found)
    if (Object.keys(found).length) { setNotice(messages.fields); return }
    setNotice(null); setSending(true)
    const form = new URLSearchParams({ requestKey: key, consent: 'yes' })
    for (const field of fields) form.set(field.name, values[field.name] ?? '')
    let code: Code = 'service', named: Record<string, string> = {}
    try {
      const response = await fetch(action, { method: 'POST', headers: { accept: 'application/json' }, body: form, cache: 'no-store' })
      const body = await response.json().catch(() => null) as { ok?: unknown; next?: unknown; code?: unknown; fieldErrors?: unknown } | null
      if (response.ok && body?.ok === true && body.next === received) { router.push(received); return }
      if (body?.ok === false && isCode(body.code)) {
        code = body.code
        if (body.fieldErrors && typeof body.fieldErrors === 'object') named = Object.fromEntries(Object.keys(body.fieldErrors).map(name => [name, name === 'consent' ? 'Tick the box so we can contact you about this application.' : 'This entry was not accepted. Check it and send again.']))
      }
    } catch { /* offline or reset: the outcome is unknown, so keep the key and say so */ }
    // A new key after a refusal that saved nothing; the same key when the outcome is unknown, so a second try is not a duplicate.
    if (code !== 'service') setKey(newKey())
    setProblems(named); setNotice(messages[code]); setSending(false)
  }

  const flagged = Object.keys(problems)
  return <form className={styles.form} action={action} method="post" onSubmit={submit} noValidate={ready} aria-busy={sending}>
    <input type="hidden" name="requestKey" value={key} />
    {notice && <p id="apply-error" ref={alert} tabIndex={-1} role="alert" className={styles.error}>{notice}</p>}
    {fields.map(({ name, label, min, max, type = 'text', autoComplete, hint, rows, optional }) => {
      const id = `supplier-${name}`, problem = problems[name]
      const described = [hint ? `${id}-hint` : '', problem ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined
      const shared = {
        id, name, minLength: min, maxLength: max, required: !optional, autoComplete, 'aria-describedby': described,
        'aria-invalid': problem ? true : undefined, value: values[name] ?? '',
        onChange: (event: { target: { value: string } }) => { const next = event.target.value; setValues(current => ({ ...current, [name]: next })); if (problem) setProblems(current => { const { [name]: _gone, ...rest } = current; return rest }) },
      }
      return <div key={name} className={styles.field} data-invalid={problem ? 'true' : undefined}>
        <label htmlFor={id}>{label}</label>
        {hint && <small id={`${id}-hint`}>{hint}</small>}
        {rows ? <textarea {...shared} rows={rows} /> : <input {...shared} type={type} />}
        {problem && <small id={`${id}-error`} className={styles.problem}>{problem}</small>}
      </div>
    })}
    <div className={styles.check} data-invalid={problems.consent ? 'true' : undefined}>
      <input id="supplier-consent" type="checkbox" name="consent" value="yes" required checked={consent} aria-invalid={problems.consent ? true : undefined}
        aria-describedby={problems.consent ? 'supplier-consent-error' : undefined} onChange={event => { setConsent(event.target.checked); if (problems.consent) setProblems(({ consent: _gone, ...rest }) => rest) }} />
      <label htmlFor="supplier-consent">Merqloom may contact me at this address about this application.</label>
      {problems.consent && <small id="supplier-consent-error" className={styles.problem}>{problems.consent}</small>}
    </div>
    <button type="submit" className={`${site.button} ${styles.submit}`} disabled={sending}><ActionIcon name="send"/>{sending ? 'Sending…' : flagged.length ? 'Send application again' : 'Send application'}</button>
  </form>
}
