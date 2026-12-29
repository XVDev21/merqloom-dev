'use client'

import ActionIcon from '../components/action-icon'
import { useState, type MouseEvent, type ReactNode } from 'react'
import site from '../components/site.module.css'
import PendingButton from '../store/pending-button'
import styles from './entry.module.css'

// The single merchant entry page, with its "Sign in / Create account" switch. Without JavaScript the two links reload the
// page in the other mode (server render). With it, a plain click changes the mode in place: no navigation, no server round
// trip and no client-side routing. The URL and tab title follow through the History API, and only the parts that differ change.
export type Mode = 'sign-in' | 'create'
type FormAction = (form: FormData) => void | Promise<void>

// `back` is the protected page the visitor came from, already checked by the server.
export const entryUrl = (mode: Mode, back?: string) => {
  const query = new URLSearchParams({ ...(mode === 'create' && { mode }), ...(back && { return: back }) }).toString()
  return query ? '/sign-in?' + query : '/sign-in'
}
export const entryTitle = (mode: Mode) => mode === 'create' ? 'Create merchant account | Merqloom' : 'Merchant sign-in | Merqloom'

// Modified or non-primary clicks keep the browser's own link behaviour (new tab, new window, download, context menu).
export function plainPrimaryClick(event: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean }) {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

// Both modes live in one grid cell, so the cell is as tall as the taller one and nothing below moves. Only the active
// mode is exposed to assistive technology; the other is hidden by aria-hidden and, visually, by CSS.
const both = (mode: Mode, signIn: ReactNode, create: ReactNode) => [
  <span key="sign-in" data-for="sign-in" aria-hidden={mode !== 'sign-in'}>{signIn}</span>,
  <span key="create" data-for="create" aria-hidden={mode !== 'create'}>{create}</span>,
]

export function EntryPanel({ initial, message, signIn, create, social, back }: {
  initial: Mode; message?: string | false; signIn: FormAction; create: FormAction; social: ReactNode; back?: string
}) {
  const [mode, setMode] = useState<Mode>(initial)
  const [shown, setShown] = useState(message)
  const [switched, setSwitched] = useState(false)
  const [seen, setSeen] = useState({ initial, message })
  // A fresh server answer (a failed submit comes back with ?error=) wins over the local state.
  if (seen.initial !== initial || seen.message !== message) { setSeen({ initial, message }); setMode(initial); setShown(message) }
  const register = mode === 'create'

  const go = (next: Mode) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (!plainPrimaryClick(event)) return
    event.preventDefault()
    if (next === mode) return
    setMode(next); setShown(undefined); setSwitched(true)
    window.history.replaceState(null, '', entryUrl(next, back))
    document.title = entryTitle(next)
  }

  return <div className={styles.entry} data-mode={mode} data-switched={switched ? 'yes' : undefined}>
    {/* The title sits in a band, because the site header lies over the first band of a page. */}
    <div className={`${site.band} ${styles.hero}`}><div className={site.wrap}>
      <h1 className={styles.swap}>{both(mode, 'Merchant sign-in', 'Start your shop.')}</h1>
      <p className={styles.swap}>{both(mode, 'Sign in to check your shop setup.', 'Create an account to start assisted shop setup.')}</p>
    </div></div>
    <div className={site.wrap}><div className={styles.panel}>
    <nav className={styles.modes} aria-label="Account access">
      <span className={styles.indicator} aria-hidden="true"></span>
      <a href={entryUrl('sign-in', back)} aria-current={register ? undefined : 'page'} onClick={go('sign-in')}>Sign in</a>
      <a href={entryUrl('create', back)} aria-current={register ? 'page' : undefined} onClick={go('create')}>Create account</a>
    </nav>
    {shown && <p role="alert">{shown}</p>}
    {social}
    {social && <p className={styles.divider}>Or use your email</p>}
    <form action={register ? create : signIn}>
      {back && <input type="hidden" name="return" value={back} />}
      <label>Email address<input name="email" type="email" autoComplete="username" maxLength={254} required /></label>
      <label>Password<input name="password" type="password" autoComplete={register?'new-password':'current-password'} minLength={register?12:1} maxLength={128} required aria-describedby={register?'password-guidance':undefined} /></label>
      <small id="password-guidance" className={styles.swap}>{both(mode, null, 'Use at least 12 characters.')}</small>
      <PendingButton key={mode} pending={register?'Creating account…':'Signing in…'} icon={<ActionIcon name={register ? 'user-plus' : 'sign-in'}/>}>{register?'Create merchant account':'Sign in'}</PendingButton>
    </form>
    {/* One shared note slot after the button: nothing above the submit button depends on the mode. */}
    <p className={`${styles.methodNote} ${styles.swap}`}>{both(mode, 'Registered with a password? Keep signing in with your email and password.', 'An operator connects your store before you can manage it.')}</p>
    </div></div>
  </div>
}
