import assert from 'node:assert/strict'
import { allowedDatabases } from '../proof-profile'

export const proofDatabase = 'mq203a_proof'
// The legacy database, plus mq_c5b only under the combined flag (C5b-0 D1).
export const proofDatabaseNames = (env: NodeJS.ProcessEnv = process.env) => allowedDatabases(proofDatabase, env)

export const supplierDispatchProofEnabled = () =>
  process.env.MERQLOOM_SUPPLIER_DISPATCH_PROOF === 'true' && supplierRoutingProofEnabled()

export const supplierMerchantRetryEnabled = () =>
  process.env.MERQLOOM_SUPPLIER_MERCHANT_RETRY_PROOF === 'true' && supplierDispatchProofEnabled()

export function supplierRoutingProofEnabled() {
  if (process.env.MERQLOOM_SUPPLIER_ROUTING_PROOF !== 'true') return false
  try {
    requireProofDatabase(process.env)
    return true
  } catch {
    return false
  }
}

export function requireProofDatabase(env: NodeJS.ProcessEnv) {
  assert.equal(env.MERQLOOM_MQ203A_DISPOSABLE, 'yes', 'verify the disposable routing environment first')
  assert.equal(env.MERQLOOM_SUPPLIER_ROUTING_PROOF, 'true', 'routing proof mode must be enabled for fixture writes')
  assert.ok(env.MQ203A_PROOF_DATABASE_URL && env.DATABASE_URL, 'set both database URLs explicitly')
  assert.ok(env.MQ203A_PROOF_DATABASE_URL === env.DATABASE_URL, 'the proof and backend database URLs must match')
  assert.ok(URL.canParse(env.MQ203A_PROOF_DATABASE_URL), 'invalid disposable database URL')
  const url = new URL(env.MQ203A_PROOF_DATABASE_URL)
  assert.ok(['postgres:', 'postgresql:'].includes(url.protocol) && proofDatabaseNames(env).some(name => url.pathname === `/${name}`),
    'select the dedicated mq203a_proof PostgreSQL database')
  return url
}

export function requireProofOrigin(value: string | undefined) {
  assert.ok(value && URL.canParse(value), 'set the disposable proof API origin explicitly')
  const origin = new URL(value)
  assert.ok(origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && origin.port &&
    origin.pathname === '/' && !origin.username && !origin.password && !origin.search && !origin.hash,
  'the proof API must use a disposable loopback endpoint')
}
