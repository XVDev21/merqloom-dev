'use client'

import Link from 'next/link'
import { useActionState, useState } from 'react'
import styles from './presentation-form.module.css'

// Structural copies of the contract bodies. The strict decoder and the server action stay with the integration route.
export type AssignedDraft = { name: string; revision: number; tagline: string; introduction: string; preset: 'sage' }
export type PresentationFeedback = {
  error?: 'invalid' | 'service' | 'conflict'
  field?: 'tagline' | 'introduction' | 'revision' | 'preset' | 'form'
  input?: { tagline: string; introduction: string; preset: 'sage' }
  current?: AssignedDraft
}

const limits = { tagline: 120, introduction: 600 } as const
type Field = keyof typeof limits
type Check = { ok: true; count: number } | { ok: false; reason: 'length' | 'characters'; count?: number }

// Same rules as the contract reference: NFC, CRLF only in the introduction, forbidden characters before trim, code points.
export function checkPresentationText(field: Field, raw: string): Check {
  const intro = field === 'introduction'
  if (!raw.isWellFormed()) return { ok: false, reason: 'characters' }
  const value = (intro ? raw.replaceAll('\r\n', '\n') : raw).normalize('NFC')
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(intro ? value.replaceAll('\n', '') : value)) return { ok: false, reason: 'characters' }
  const count = [...value.trim()].length
  return count <= limits[field] ? { ok: true, count } : { ok: false, reason: 'length', count }
}

export function countPresentationText(raw: string, intro = false) {
  return [...(intro ? raw.replaceAll('\r\n', '\n') : raw).normalize('NFC').trim()].length
}

// What the server would store for typed text (CRLF to LF in the introduction, NFC, trim), so a saved draft is not "edited".
const canonical = (field: Field, raw: string) => (field === 'introduction' ? raw.replaceAll('\r\n', '\n') : raw).normalize('NFC').trim()
export function presentationDirty(draft: Pick<AssignedDraft, Field>, edited: Partial<Record<Field, string>>) {
  return (['tagline', 'introduction'] as const).some(field => edited[field] !== undefined && canonical(field, edited[field]) !== draft[field])
}

function message(field: Field, check: Check) {
  if (check.ok) return null
  return check.reason === 'characters'
    ? 'Remove invisible or formatting characters, such as hidden spaces or joined emoji. Line breaks are fine in the introduction.'
    : `Use up to ${limits[field]} characters. This is ${check.count}.`
}

export default function PresentationForm({ draft, action, initialFeedback, saved, icons }: {
  draft: AssignedDraft
  // True right after a save redirect. The confirmation lives in the form so it can never sit beside an error.
  saved?: boolean
  action: (previous: PresentationFeedback, formData: FormData) => Promise<PresentationFeedback>
  initialFeedback?: PresentationFeedback
  // Decoration from the server page; this form imports only its own folder.
  icons?: { save?: React.ReactNode; preview?: React.ReactNode }
}) {
  const [latest, submit, pending] = useActionState<PresentationFeedback, FormData>(action, initialFeedback ?? {}, '/onboarding/presentation')
  const [edited, setEdited] = useState<Partial<Record<Field, string>>>({})
  const [ignored, setIgnored] = useState<PresentationFeedback>()
  // The feedback that was already on screen when the last submit started. A successful save redirects and never returns,
  // so feedback still equal to this is history; anything the action returned is a different object and must show.
  const [submittedWith, setSubmittedWith] = useState<PresentationFeedback>()
  // A successful save redirects, which keeps this component (and its last feedback) alive. Once the saved draft arrives
  // and nothing differs from it, the earlier feedback is history, so it stops showing and the confirmation can.
  const dirty = presentationDirty(draft, { tagline: latest.input?.tagline, introduction: latest.input?.introduction, ...edited })
  if (saved && !pending && !dirty && latest === submittedWith && latest !== ignored && (latest.error || latest.input)) setIgnored(latest)
  const feedback = latest === ignored ? {} : latest
  const value = (field: Field) => edited[field] ?? feedback.input?.[field] ?? draft[field]
  const conflict = feedback.error === 'conflict' && feedback.current
  const revision = feedback.current?.revision ?? draft.revision
  const fields = (['tagline', 'introduction'] as const).map(field => {
    const check = checkPresentationText(field, value(field))
    const server = feedback.error === 'invalid' && feedback.field === field && edited[field] === undefined
    const text = !check.ok ? message(field, check) : server ? message(field, { ok: false, reason: 'characters' }) : null
    return { field, check, text }
  })
  const common = (field: Field, text: string | null) => ({
    id: 'presentation-' + field, name: field, value: value(field), 'aria-invalid': text ? true as const : undefined,
    'aria-describedby': 'presentation-' + field + '-hint' + (text ? ' presentation-' + field + '-error' : ''),
    onChange: (event: { target: { value: string } }) => setEdited(current => ({ ...current, [field]: event.target.value })),
  })
  const confirmed = !!saved && !pending && !feedback.error && !dirty
  return <form action={submit} onSubmit={() => setSubmittedWith(latest)} className={styles.form}>
    {confirmed && <p role="status" className={styles.confirmed}>Presentation saved.</p>}
    {fields.map(({ field, check, text }) => <div key={field} className={styles.field}>
      <label htmlFor={'presentation-' + field}>{field === 'tagline' ? 'Tagline (optional)' : 'Introduction (optional)'}</label>
      {field === 'tagline'
        ? <input type="text" autoComplete="off" {...common(field, text)} />
        : <textarea rows={7} {...common(field, text)} />}
      <small id={'presentation-' + field + '-hint'}>
        Up to {limits[field]} characters{field === 'introduction' ? ', line breaks allowed' : ''}. Currently {check.count ?? countPresentationText(value(field), field === 'introduction')}.
      </small>
      {text && <p id={'presentation-' + field + '-error'} role="alert" className={styles.error}>{text}</p>}
    </div>)}
    <p className={styles.style}>Style: <strong>Sage</strong></p>
    <input type="hidden" name="preset" value="sage" />
    <input type="hidden" name="revision" value={revision} />
    {feedback.error === 'service' && <p role="alert" className={styles.error}>We couldn’t confirm the save. Your text is still here. Try again to check and save it.</p>}
    {feedback.error === 'invalid' && (feedback.field === 'form' || feedback.field === 'preset') && <p role="alert" className={styles.error}>We couldn’t save this form. Check the fields and try again.</p>}
    {conflict && <div role="alert" className={styles.conflict}>
      <p>This was saved somewhere else while you were editing. Your text is still here.</p>
      <dl>
        <dt>Saved tagline</dt><dd>{feedback.current!.tagline || 'None'}</dd>
        <dt>Saved introduction</dt><dd className={styles.saved}>{feedback.current!.introduction || 'None'}</dd>
      </dl>
    </div>}
    <div className={styles.actions}>
      <button type="submit" name="intent" value="save" className={styles.primary} disabled={pending}>
        {icons?.save}{pending ? 'Saving…' : conflict ? 'Save my version' : 'Save'}
      </button>
      {!conflict && <button type="submit" name="intent" value="preview" className={styles.secondary} disabled={pending}>{icons?.preview}Save and preview</button>}
      {conflict && <Link href="/onboarding/presentation" prefetch={false} className={styles.link}>Use the saved version</Link>}
    </div>
  </form>
}
