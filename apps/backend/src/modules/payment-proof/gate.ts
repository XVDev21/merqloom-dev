// C4-0 gate (docs/handoffs/C4-0-PAYMENT-STATES.md, E2). Config time can only see the environment and the database name; the
// database marker is checked by the guarded migration and by the provider before it answers anything.
export const PROOF_DATABASE = 'mq_c4'
export const PROOF_MARKER = 'merqloom.c4_payment=enabled'

export function c4ProofRequested(env: NodeJS.ProcessEnv = process.env) {
  return env.MERQLOOM_C4_PAYMENT_PROOF === 'yes'
}

export function c4ProofDatabase(env: NodeJS.ProcessEnv = process.env) {
  const target = URL.parse(env.DATABASE_URL ?? '')
  return !!target && ['postgres:', 'postgresql:'].includes(target.protocol) && target.pathname === `/${PROOF_DATABASE}`
}
