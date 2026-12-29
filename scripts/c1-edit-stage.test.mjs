// Offline checks for the staging helpers (no docker). The migration and the runtime get different inputs: the migration gets the
// proof flags only, and the runtime gets the values read after the seed.
import assert from 'node:assert/strict'
import test from 'node:test'
import { builtTag, dbName, deriveBinding, faultHook, hookPresenceArgs, issuerArgs, issuerCertArgs, migrationEnv, pinCommands, runtimeEnrichment, sourceWriteArgs, stageName, validateSourceFile } from './c1-edit-stage.mjs'

const run = 'a1b2c3d4e5f60708'
const sha = '1234567890abcdef1234567890abcdef12345678'
const databaseUrl = `postgres://c1:${'p'.repeat(16)}@postgres:5432/${dbName}`
const boot = { jwt: 'a'.repeat(64), cookie: 'b'.repeat(64) }
const runtimeInput = { candidate: true, secret: 'ab'.repeat(32), issuer: 'https://buyer.example.test/', store: 'store_synthetic_1', channel: 'sc_synthetic_1', caCertPath: '/ca/issuer.pem' }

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

test('the write and the presence check address the same staged path, with the file on stdin', () => {
  const write = sourceWriteArgs('c1e-q-stage-a1b2c3d4-1234567', { path: faultHook, content: 'x' })
  assert.deepEqual(write.slice(0, 3), ['exec', '-i', 'c1e-q-stage-a1b2c3d4-1234567'])
  assert.ok(write.at(-1).includes(`cat > "/workspace/${faultHook}"`))
  assert.ok(hookPresenceArgs('c1e-q-stage-a1b2c3d4-1234567').at(-1).includes(`test -e "/workspace/${faultHook}"`))
})

test('migration inputs: the proof flags and the database, and nothing that exists only after the seed', () => {
  const env = migrationEnv({ candidate: true, databaseUrl, redisUrl: 'redis://redis:6379', bootSecrets: boot })
  assert.equal(env.MERQLOOM_C1_BINDING_PROOF, 'yes')
  assert.equal(env.MERQLOOM_C1_CART_TRANSFER_PROOF, 'yes')
  assert.equal(env.MERQLOOM_C1_OWNER_EDIT_PROOF, 'yes')
  assert.equal(env.MERQLOOM_C1_BINDING_DATABASE_URL, env.DATABASE_URL)
  for (const key of ['MERQLOOM_C1_BINDING_STORE', 'MERQLOOM_C1_BINDING_CHANNEL', 'MERQLOOM_C1_BINDING_SECRET', 'MERQLOOM_C1_BINDING_ISSUER']) {
    assert.equal(key in env, false, `${key} is runtime, not migration`)
  }
  const base = migrationEnv({ candidate: false, databaseUrl, redisUrl: 'redis://redis:6379', bootSecrets: boot })
  assert.equal(base.MERQLOOM_C1_BINDING_PROOF, 'yes', 'base carries the binding proof so its savedCart can adopt')
  assert.equal(base.MERQLOOM_C1_CART_TRANSFER_PROOF, 'yes', 'base carries the transfer proof')
  assert.equal(base.MERQLOOM_C1_OWNER_EDIT_PROOF, undefined, 'base has the owner edit off')
  assert.equal(base.MERQLOOM_C1_BINDING_SECRET, undefined, 'the secret is runtime only, base included')
})

test('runtime enrichment: the binding values from the seed, the secret and the CA, for both runs', () => {
  const env = runtimeEnrichment(runtimeInput)
  assert.equal(env.MERQLOOM_C1_BINDING_STORE, 'store_synthetic_1')
  assert.equal(env.MERQLOOM_C1_BINDING_CHANNEL, 'sc_synthetic_1')
  assert.equal(env.NODE_EXTRA_CA_CERTS, '/ca/issuer.pem')
  assert.equal(env.MERQLOOM_C1_OWNER_EDIT_PROOF, undefined, 'the owner edit is not part of the runtime enrichment')
})

test('migration and runtime proof flags agree: the same three flags, the same database', () => {
  const migration = migrationEnv({ candidate: true, databaseUrl, redisUrl: 'redis://redis:6379', bootSecrets: boot })
  for (const key of ['MERQLOOM_C1_BINDING_PROOF', 'MERQLOOM_C1_BINDING_DATABASE_URL', 'MERQLOOM_C1_CART_TRANSFER_PROOF', 'MERQLOOM_C1_OWNER_EDIT_PROOF']) {
    assert.equal(migration[key], key === 'MERQLOOM_C1_BINDING_DATABASE_URL' ? databaseUrl : 'yes')
  }
})

test('the migration refuses a non-disposable database, and the runtime refuses a short secret, a bad issuer, or missing values', () => {
  assert.throws(() => migrationEnv({ candidate: true, databaseUrl: 'postgres://c1:x@postgres:5432/merqloom', redisUrl: 'redis://x', bootSecrets: boot }), /disposable fresh database/)
  assert.throws(() => runtimeEnrichment({ ...runtimeInput, secret: 'abc' }), /64 hex/)
  assert.throws(() => runtimeEnrichment({ ...runtimeInput, issuer: 'http://buyer.example.test/' }), /issuer/)
  assert.throws(() => runtimeEnrichment({ ...runtimeInput, store: '' }), /store and channel are required/)
  assert.throws(() => runtimeEnrichment({ ...runtimeInput, channel: undefined }), /store and channel are required/)
})

test('deriving the binding from the seeded database: exactly one live store and one default channel, or refused', () => {
  assert.deepEqual(deriveBinding(['store_01'], ['sc_01']), { store: 'store_01', channel: 'sc_01' })
  assert.throws(() => deriveBinding([], ['sc_01']), /expected one live store, found 0/)
  assert.throws(() => deriveBinding(['store_01', 'store_02'], ['sc_01']), /expected one live store, found 2/)
  assert.throws(() => deriveBinding(['store_01'], []), /expected one default channel, found 0/)
  assert.throws(() => deriveBinding(['store_01'], ['']), /expected one default channel, found 0/)
})

test('the synthetic issuer: a network alias for its hostname, the key and certificate mounted read-only, no published port', () => {
  const args = issuerArgs({ network: 'c1e-q-net-a1b2c3d4', scratch: '/tmp/c1e-issuer-x', image: 'merqloom-c1e-built:a1b2c3d4-1234567', labels: ['--label', 'merqloom.c1-edit=c1e-q'], memory: 256 })
  assert.ok(args.includes('buyer.example.test') && args.includes('--network-alias'))
  assert.ok(args.includes('/tmp/c1e-issuer-x/issuer:/issuer:ro'), 'the key directory is mounted into the issuer only')
  assert.ok(args.includes('/tmp/c1e-issuer-x/ca:/ca:ro'))
  assert.equal(args.includes('-p') || args.includes('--publish'), false, 'nothing is published')
  assert.ok(args.join(' ').includes('scripts/c1-buyer-ownership.test.mjs issuer /issuer/issuer.key /ca/issuer.pem'))
})

test('the synthetic certificate is generated on the host with the hostname as its subject alternative name', () => {
  const args = issuerCertArgs('/tmp/c1e-issuer-x')
  assert.equal(args[0], 'openssl')
  assert.ok(args.includes('/tmp/c1e-issuer-x/issuer/issuer.key'), 'the key goes to the issuer directory')
  assert.ok(args.includes('/tmp/c1e-issuer-x/ca/issuer.pem'), 'the certificate goes to the CA directory')
  assert.ok(args.includes('subjectAltName=DNS:buyer.example.test'))
})

test('pins: each SHA is a commit, the candidate carries the browser body and the driver, and refusals name the check', () => {
  const checks = pinCommands({ base: '1111111', candidate: '2222222' })
  assert.ok(checks.some(check => check.label.startsWith('commit 1111111') && check.expect === 'commit'))
  assert.ok(checks.some(check => check.label === 'candidate carries the browser body' && check.argv.includes('2222222:scripts/c1-edit-browser.js')))
  assert.ok(checks.some(check => check.label === 'candidate carries the fixture driver' && check.argv.includes('2222222:scripts/c1-edit-fixture-driver.mjs')))
})

import { storefrontAuthEnv } from './c1-edit-stage.mjs'

const authInput = { domain: 'buyer.example.test', clientId: 'c1e-synthetic-client', clientSecret: 'cs-synthetic', authSecret: 'ab'.repeat(32), appBaseUrl: 'http://127.0.0.1:8000/' }

test('storefront auth env: the domain is the issuer host, the secret is 64 hex, the base URL is a loopback origin with a slash', () => {
  const env = storefrontAuthEnv(authInput)
  assert.equal(env.AUTH0_DOMAIN, 'buyer.example.test')
  assert.equal(env.AUTH0_SECRET, 'ab'.repeat(32))
  assert.equal(env.APP_BASE_URL, 'http://127.0.0.1:8000/')
  assert.equal(env.AUTH0_CLIENT_ID, 'c1e-synthetic-client')
  assert.equal(env.AUTH0_CLIENT_SECRET, 'cs-synthetic')
})

test('storefront auth env refuses a domain other than the issuer host, a short secret, missing client values, and a non-loopback base URL', () => {
  assert.throws(() => storefrontAuthEnv({ ...authInput, domain: 'other.example.test' }), /domain must be the issuer host/)
  assert.throws(() => storefrontAuthEnv({ ...authInput, authSecret: 'abc' }), /64 hex/)
  assert.throws(() => storefrontAuthEnv({ ...authInput, clientId: '' }), /client id and secret/)
  assert.throws(() => storefrontAuthEnv({ ...authInput, clientSecret: '' }), /client id and secret/)
  assert.throws(() => storefrontAuthEnv({ ...authInput, appBaseUrl: 'https://example.test/' }), /loopback origin/)
})
