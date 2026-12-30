'use client'

import { useEffect, useRef, useState } from 'react'

// `icon` is decoration beside the label: it stays while the button waits and is not part of what is announced.
export default function PendingButton({ children, pending = 'Please wait…', autoFocus, icon }: { children: React.ReactNode; pending?: string; autoFocus?: boolean; icon?: React.ReactNode }) {
  const ref = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const button = ref.current
    const form = button?.form
    if (!button || !form) return
    const onSubmit = (event: SubmitEvent) => {
      if (event.submitter && event.submitter !== button) return
      // React's delegated validation runs later in the same submit event.
      window.setTimeout(() => { if (!event.defaultPrevented) setBusy(true) }, 0)
    }
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) setBusy(false) }
    form.addEventListener('submit', onSubmit)
    window.addEventListener('pageshow', onPageShow)
    return () => { form.removeEventListener('submit', onSubmit); window.removeEventListener('pageshow', onPageShow) }
  }, [])
  return <button ref={ref} type="submit" disabled={busy} aria-disabled={busy} autoFocus={autoFocus}>{icon}<span aria-live="polite">{busy ? pending : children}</span></button>
}
