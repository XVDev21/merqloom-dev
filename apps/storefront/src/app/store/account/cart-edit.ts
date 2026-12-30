'use server'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { readSession } from '../session'
import { appOrigin, buyerAuth } from './auth0'
import { buyerSubject, checkPendingEdit, refreshTotals, submitCartEdit, type VerifiedBuyer } from './ownership'

// C1-EDIT-1: the account page's three owner edit actions (proof only). Each answers with a 303 to the account page whatever
// happened. The outcome stays on the server, kept for this submission alone; the address carries at most a fresh opaque value
// that names it (never a lease, cart, identity, authorization or status). Same origin, the current sign-in and the session it
// was linked to are required before anything is sent.
async function signedIn(): Promise<{ token: string; buyer: VerifiedBuyer } | null> {
  const head = await headers()
  const site = head.get('sec-fetch-site')
  if (!appOrigin() || head.get('origin') !== appOrigin()!.origin || (site && site !== 'same-origin')) return null
  const current = await readSession()
  const sdk = current.token ? await buyerAuth()?.getSession().catch(() => null) : null
  if (!current.token || !sdk || current.session?.account?.subject !== buyerSubject(sdk.user.sub)) return null
  return { token: current.token, buyer: { sub: sdk.user.sub, email: sdk.user.email, sid: sdk.internal.sid,
    createdAt: sdk.internal.createdAt } }
}

const back = (feedback: string | undefined) => redirect(feedback ? `/store/account/saved-cart?r=${feedback}` : '/store/account/saved-cart')

const field = (form: FormData, name: string) => {
  const value = form.get(name)
  return typeof value === 'string' && value.length <= 120 ? value : undefined
}

export async function editCartLine(form: FormData) {
  let feedback: string | undefined
  try {
    const who = await signedIn()
    if (who) feedback = await submitCartEdit(who.token, who.buyer, { line: field(form, 'line'), shown: field(form, 'shown'),
      revision: field(form, 'revision'), quantity: field(form, 'quantity') })
  } catch {}
  back(feedback)
}

export async function checkCartEdit(_form: FormData) {
  let feedback: string | undefined
  try {
    const who = await signedIn()
    if (who) feedback = await checkPendingEdit(who.token, who.buyer)
  } catch {}
  back(feedback)
}

export async function refreshCartTotals(form: FormData) {
  let feedback: string | undefined
  try {
    const who = await signedIn()
    if (who) feedback = await refreshTotals(who.token, who.buyer, field(form, 'revision'))
  } catch {}
  back(feedback)
}
