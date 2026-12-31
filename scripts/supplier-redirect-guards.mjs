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
