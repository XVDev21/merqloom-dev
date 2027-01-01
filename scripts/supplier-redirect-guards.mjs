// SUPPLIER-REDIRECT (Q, Milestone A): the memory guards and the phase verdict of the opt-in supplier run in scripts/dx-a-runner.mjs.
// Pure functions only: the runner calls them, and scripts/supplier-redirect-runner.test.mjs checks them offline.
import { parseMeminfo } from './host-memory.mjs'

const GiB = 1024 ** 2 // KiB per GiB, the unit /proc/meminfo reports in
export const hostFloorKiB = 2 * GiB
export const guestFloorKiB = 5 * GiB

// Refuses when the host cannot say how much memory is free: an unknown reading never passes the guard.
export function hostMemoryOk(availableKiB) {
  return typeof availableKiB === 'number' && availableKiB >= hostFloorKiB
}

// The guest is the disposable worker: its MemAvailable read from /proc/meminfo inside the container.
export function guestMemoryOk(meminfoText) {
  const availableKiB = parseMeminfo(meminfoText)
  return availableKiB !== null && availableKiB >= guestFloorKiB
}

// The buyer and product page come from the worker's state file. Anything else is refused before the browser runs.
export function supplierInputsOk(state) {
  return Boolean(state && typeof state.productPage === 'string' && /^\/store\/[a-z0-9-]+$/.test(state.productPage) &&
    state.supplierBuyer && typeof state.supplierBuyer.email === 'string' && typeof state.supplierBuyer.password === 'string' &&
    /@example\.test$/.test(state.supplierBuyer.email))
}

// The phase passes only with one after-side result, no findings, and the journeys the spec reports as seen.
export function supplierVerdict(result) {
  if (!result || result.phase !== 'supplier' || result.side !== 'after') return { ok:false, reason:'the result is not the supplier after-side result' }
  if (!Array.isArray(result.findings) || result.findings.length !== 0) return { ok:false, reason:`findings: ${(result.findings ?? ['none reported']).join('; ')}` }
  return { ok:true }
}

// Every form the synthetic password can take in browser output: the literal, and its URL-encoded form. Each becomes [redacted].
export function redactSecrets(text, secrets) {
  let out = String(text ?? '')
  for (const secret of secrets) {
    if (typeof secret !== 'string' || secret.length === 0) continue
    for (const form of new Set([secret, encodeURIComponent(secret)])) out = out.split(form).join('[redacted]')
  }
  return out
}

export const excerptLimit = 3000

// The part of a run-code output worth printing: the ### Error block when there is one, otherwise the tail. Redaction runs on the
// whole output first, so a secret is never cut in two; then a trailing partial prefix of a secret is dropped before the cap.
export function failureExcerpt(output, secrets) {
  const redacted = redactSecrets(output, secrets)
  const at = redacted.indexOf('### Error')
  let part = at === -1 ? redacted.slice(-excerptLimit) : redacted.slice(at, at + excerptLimit)
  const forms = secrets.filter(secret => typeof secret === 'string' && secret.length > 0)
    .flatMap(secret => [secret, encodeURIComponent(secret)])
  for (let cut = true; cut;) {
    cut = false
    for (const form of forms) {
      for (let k = Math.min(form.length - 1, part.length); k > 0; k -= 1) {
        if (part.endsWith(form.slice(0, k))) { part = part.slice(0, part.length - k); cut = true; break }
      }
      if (cut) break
    }
  }
  return part
}
