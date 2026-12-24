// C6 late and sending thresholds and the submit fault knob (docs/handoffs/C6-JOURNEYS.md, D4). Nothing here has a default: outside the C6 guard
// (the combined profile, the flag and the database marker, see proof-profile.ts) every function answers "off".
export const LATE_ENV = 'MERQLOOM_C6_LATE_SECONDS'
export const FAIL_ENV = 'MERQLOOM_C6_FAIL_SUBMITS'
export const MIN_LATE_SECONDS = 30
export const MAX_LATE_SECONDS = 86_400
export const MAX_FAIL_SUBMITS = 3

type Env = Record<string, string | undefined>

// Whole seconds, clamped. Anything else (a sign, a decimal, a space, hex) is ignored.
export function lateSeconds(active: boolean, env: Env = process.env) {
  const value = env[LATE_ENV]
  if (!active || value === undefined || !/^\d{1,9}$/.test(value)) return null
  return Math.min(MAX_LATE_SECONDS, Math.max(MIN_LATE_SECONDS, Number(value)))
}

// Fail a submit while the request's own attempt count is below N. The count lives on the request row, so it survives a restart.
export function shouldFailSubmit(active: boolean, env: Env, attempts: number) {
  const value = env[FAIL_ENV]
  if (!active || value === undefined || !/^[0-3]$/.test(value)) return false
  return attempts < Number(value)
}

export const expectedByDate = (start: Date | null, seconds: number | null) =>
  start && seconds !== null ? new Date(start.getTime() + seconds * 1000) : null
