// Offline checks for the staging helpers (no docker). Red first: these exports do not exist until c1-edit-stage.mjs is written.
import assert from 'node:assert/strict'
import test from 'node:test'
import { builtTag, dbName, faultHook, hookPresenceArgs, proofEnv, sourceWriteArgs, stageName, validateSourceFile } from './c1-edit-stage.mjs'

const run = 'a1b2c3d4e5f60708'
const sha = '1234567890abcdef1234567890abcdef12345678'
const databaseUrl = `postgres://c1:${'p'.repeat(16)}@postgres:5432/${dbName}`
const proofInput = { candidate: true, databaseUrl, redisUrl: 'redis://redis:6379', secret: 'ab'.repeat(32), issuer: 'https://buyer.example.test/', store: 'store_synthetic_1', channel: 'sc_synthetic_1' }

test('stage and built-image names are per run and per commit', () => {
  assert.equal(stageName('c1e-q', run, sha), 'c1e-q-stage-a1b2c3d4-1234567')
  assert.equal(builtTag(run, sha), 'merqloom-c1e-built:a1b2c3d4-1234567')
  assert.notEqual(builtTag(run, sha), builtTag(run, 'fedcba9876543210fedcba9876543210fedcba98'))
})

test('the source-write path is fixed to the hook location; anything else is refused', () => {
  assert.equal(faultHook, 'apps/backend/src/workflows/hooks/c1-edit-fixture-fault.ts')
  assert.doesNotThrow(() => validateSourceFile({ path: faultHook, content: 'x' }))
  assert.throws(() => validateSourceFile({ path: '../../etc/passwd', content: 'x' }), /source path refused/)
  assert.throws(() => validateSourceFile({ path: 'apps/backend/src/other.ts', content: 'x' }), /source path refused/)
  assert.throws(() => validateSourceFile({ path: faultHook, content: 42 }), /content must be a string/)
})

test('the write and the presence check address the same staged path, through docker exec with the file on stdin', () => {
  const write = sourceWriteArgs('c1e-q-stage-a1b2c3d4-1234567', { path: faultHook, content: 'x' })
  assert.deepEqual(write.slice(0, 3), ['exec', '-i', 'c1e-q-stage-a1b2c3d4-1234567'])
  assert.match(write.at(-1), new RegExp(`cat > "/workspace/${faultHook.replace(/[.]/g, '\\.')}"`))
  const presence = hookPresenceArgs('c1e-q-stage-a1b2c3d4-1234567')
  assert.match(presence.at(-1), new RegExp(`test -e "/workspace/${faultHook.replace(/[.]/g, '\\.')}"`))
})

test('proof env: the candidate gets the three proof flags, the binding database and the secret; base gets none', () => {
  const env = proofEnv(proofInput)
  assert.equal(env.MERQLOOM_C1_BINDING_PROOF, 'yes')
  assert.equal(env.MERQLOOM_C1_CART_TRANSFER_PROOF, 'yes')
  assert.equal(env.MERQLOOM_C1_OWNER_EDIT_PROOF, 'yes')
  assert.equal(env.MERQLOOM_C1_BINDING_DATABASE_URL, env.DATABASE_URL, 'the binding database must equal DATABASE_URL')
  const base = proofEnv({ ...proofInput, candidate: false })
  for (const key of Object.keys(base)) assert.doesNotMatch(key, /^MERQLOOM_C1_/, `base has no C1 flag: ${key}`)
  assert.equal(base.DATABASE_URL, databaseUrl)
})

test('proof env refuses a non-disposable database, a short secret, a bad issuer, and a missing store or channel', () => {
  assert.throws(() => proofEnv({ ...proofInput, databaseUrl: 'postgres://c1:x@postgres:5432/merqloom' }), /disposable fresh database/)
  assert.throws(() => proofEnv({ ...proofInput, secret: 'abc' }), /64 hex/)
  assert.throws(() => proofEnv({ ...proofInput, issuer: 'http://buyer.example.test/' }), /issuer/)
  assert.throws(() => proofEnv({ ...proofInput, store: '' }), /store and channel are required/)
  assert.throws(() => proofEnv({ ...proofInput, channel: undefined }), /store and channel are required/)
})
