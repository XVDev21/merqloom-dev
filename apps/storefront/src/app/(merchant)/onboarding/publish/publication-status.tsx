'use client'

import { useEffect, useRef } from 'react'

// The success banner of a publish or restore. Rendered on the server like any paragraph (so it is present without
// JavaScript), and focused after hydration and whenever the live version changes, because a server-action redirect is a
// client navigation and the HTML autofocus attribute does not apply to it. Parent reviews stay server components.
export default function PublicationStatus({ version, className, children }: { version: number; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => { ref.current?.focus() }, [version])
  return <p ref={ref} role="status" tabIndex={-1} className={className}>{children}</p>
}
