// C1-EDIT-1 · staging helpers for the live lifecycle. Pure functions, offline-tested. The live module drives docker with them.
// Migration and runtime get different inputs on purpose: the migration gets the proof flags and the database (the owner-edit
// module refuses to load without them); the runtime gets what only exists after the seed (store, default channel, binding secret,
// issuer, certificate). Every value here is synthetic and generated per run.
export const dbName = 'c1_buyer_binding_fresh' // the only name the migration accepts with the binding marker
export const faultHook = 'apps/backend/src/workflows/hooks/c1-edit-fixture-fault.ts' // same as faultHookPath in c1-edit-fixtures.mjs
export const issuerHost = 'buyer.example.test'
export const issuerUrl = `https://${issuerHost}/`
const hookPattern = /^apps\/backend\/src\/workflows\/hooks\/[A-Za-z0-9._-]+\.ts$/
const issuerPattern = /^https:\/\/[a-z0-9.-]+\/$/

export function stageName(namespace, run, sha) { return `${namespace}-stage-${run.slice(0, 8)}-${sha.slice(0, 7)}` }
export function builtTag(run, sha) { return `merqloom-c1e-built:${run.slice(0, 8)}-${sha.slice(0, 7)}` }

// A file may only be written to the fault-hook location, and its content must be text.
export function validateSourceFile(file) {
  if (!hookPattern.test(file?.path ?? '') || file.path !== faultHook) throw new Error('source path refused: only the fault hook location is written')
  if (typeof file.content !== 'string') throw new Error('source content must be a string')
  return file
}

// docker exec -i <stage>: writes the file under /workspace, creating its directory. The path was validated above.
export function sourceWriteArgs(stage, file) {
  validateSourceFile(file)
  return ['exec', '-i', stage, 'sh', '-c', `mkdir -p "$(dirname "/workspace/${file.path}")" && cat > "/workspace/${file.path}"`]
}

// Exit 0 when the fault hook is present in the stage, 1 when absent. The caller expects 0 for the candidate, 1 for base.
export function hookPresenceArgs(stage) {
  return ['exec', stage, 'sh', '-c', `test -e "/workspace/${faultHook}"`]
}

function checkDatabase(databaseUrl) {
  const target = new URL(databaseUrl)
  if (!['postgres:', 'postgresql:'].includes(target.protocol) || target.pathname !== `/${dbName}`) {
    throw new Error('the proof needs the disposable fresh database')
  }
}

// Migration inputs. Base carries no C1 flag. The candidate carries the three proofs and the binding database, which must equal
// DATABASE_URL. Boot secrets are per run and synthetic; they are never printed.
export function migrationEnv({ candidate, databaseUrl, redisUrl, bootSecrets }) {
  if (!/^[0-9a-f]{64}$/.test(bootSecrets?.jwt ?? '') || !/^[0-9a-f]{64}$/.test(bootSecrets?.cookie ?? '')) {
    throw new Error('the boot secrets must be 64 hex characters each')
  }
  const shared = { DATABASE_URL: databaseUrl, REDIS_URL: redisUrl, MERQLOOM_LOOPBACK_HTTP: 'true', NODE_ENV: 'production',
    JWT_SECRET: bootSecrets.jwt, COOKIE_SECRET: bootSecrets.cookie }
  checkDatabase(databaseUrl)
  // Both runs carry the binding and transfer proofs (base needs them so its savedCart can adopt). Only the candidate turns the owner edit on.
  const proofs = { MERQLOOM_C1_BINDING_PROOF: 'yes', MERQLOOM_C1_BINDING_DATABASE_URL: databaseUrl, MERQLOOM_C1_CART_TRANSFER_PROOF: 'yes' }
  return candidate ? { ...shared, ...proofs, MERQLOOM_C1_OWNER_EDIT_PROOF: 'yes' } : { ...shared, ...proofs }
}

// Runtime enrichment, added only after the seed has been read. The store and channel are required: the candidate refuses without them.
// Both runs get the binding values (base adopts too); the CA is read by the storefront and backend processes.
export function runtimeEnrichment({ secret, issuer, store, channel, caCertPath }) {
  if (!/^[0-9a-f]{64}$/.test(secret ?? '')) throw new Error('the binding secret must be 64 hex characters')
  if (!issuerPattern.test(issuer ?? '')) throw new Error('the binding issuer must be an https URL with a trailing slash')
  if (!store || !channel) throw new Error('the binding store and channel are required: they are read from the seeded database')
  if (!caCertPath) throw new Error('the issuer certificate path is required')
  return { MERQLOOM_C1_BINDING_SECRET: secret, MERQLOOM_C1_BINDING_ISSUER: issuer, MERQLOOM_C1_BINDING_STORE: store,
    MERQLOOM_C1_BINDING_CHANNEL: channel, NODE_EXTRA_CA_CERTS: caCertPath }
}

// The binding from the seeded database, as the transfer matrix runner reads it: `select id from store` and the store's
// default_sales_channel_id. Exactly one store and one non-empty channel, or the run stops before anything else starts.
export function deriveBinding(storeIds, channelIds) {
  const stores = storeIds.map(value => value.trim()).filter(Boolean)
  if (stores.length !== 1) throw new Error(`expected one live store, found ${stores.length}`)
  const channels = channelIds.map(value => value.trim()).filter(Boolean)
  if (channels.length !== 1) throw new Error(`expected one default channel, found ${channels.length}`)
  return { store: stores[0], channel: channels[0] }
}

// The synthetic buyer issuer runs from the built image, from the same source as the candidate (scripts/c1-buyer-ownership.test.mjs).
// It is reachable only as buyer.example.test on the internal network; its key and certificate come from a read-only mount.
// The key and the certificate live in separate directories. Only the issuer mounts the key directory; everything else (backend,
// storefront) mounts the CA directory, which holds the public certificate alone.
export const caDirName = 'ca'
export const issuerDirName = 'issuer'
export const caCertPath = '/ca/issuer.pem'
export const caMountArgs = scratch => ['-v', `${scratch}/${caDirName}:/ca:ro`]

export function issuerArgs({ network, scratch, image, labels, memory }) {
  return ['--network', network, '--network-alias', issuerHost, '--memory', `${memory}m`, '--memory-swap', `${memory}m`, ...labels,
    '-v', `${scratch}/${issuerDirName}:/issuer:ro`, '-v', `${scratch}/${caDirName}:/ca:ro`, '-w', '/workspace', image,
    'node', 'scripts/c1-buyer-ownership.test.mjs', 'issuer', '/issuer/issuer.key', caCertPath]
}

// The host-side certificate, the same shape as the existing runner's (self-signed, the hostname as its SAN, one day).
export function issuerCertArgs(scratch) {
  return ['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-keyout', `${scratch}/${issuerDirName}/issuer.key`, '-out', `${scratch}/${caDirName}/issuer.pem`,
    '-subj', `/CN=${issuerHost}`, '-addext', `subjectAltName=DNS:${issuerHost}`]
}

// Pins, checked before any container exists. Each check says what it asserts; a mismatch refuses the run.
export function pinCommands({ base, candidate }) {
  const checks = []
  for (const sha of [base, candidate]) {
    checks.push({ label: `commit ${sha}`, argv: ['git', 'cat-file', '-t', sha], expect: 'commit' })
  }
  checks.push({ label: 'candidate carries the browser body', argv: ['git', 'cat-file', '-e', `${candidate}:scripts/c1-edit-browser.js`], expect: 0 })
  checks.push({ label: 'candidate carries the fixture driver', argv: ['git', 'cat-file', '-e', `${candidate}:scripts/c1-edit-fixture-driver.mjs`], expect: 0 })
  checks.push({ label: 'candidate carries the owner-edit server', argv: ['git', 'cat-file', '-e', `${candidate}:apps/backend/src/modules/buyer-owner-edit/index.ts`], expect: 0 })
  return checks
}

// Backend CORS, as scripts/dx-a-runner.mjs sets them for the same storefront origin. Both runs get them.
export const backendCorsEnv = { STORE_CORS: 'http://127.0.0.1:8000', ADMIN_CORS: 'http://127.0.0.1:19001', AUTH_CORS: 'http://127.0.0.1:19001' }

// The storefront's Auth0 client id must equal the synthetic issuer's audience: the issuer signs ID tokens with aud = its clientId
// (scripts/c1-buyer-ownership.test.mjs, 'export const clientId'). A test reads that file at the candidate SHA and checks this value.
// Not imported: that file registers its own tests when loaded.
export const issuerClientId = 'synthetic-client'

// Storefront sign-in settings, the same for base and candidate (both runs sign in). The domain must be the issuer's host, because
// the storefront refuses adoption unless MERQLOOM_C1_BINDING_ISSUER is https://<AUTH0_DOMAIN>/. The base URL is a loopback origin
// with its trailing slash, as the storefront requires for APP_BASE_URL under MERQLOOM_LOOPBACK_HTTP.
export function storefrontAuthEnv({ domain, clientId, clientSecret, authSecret, appBaseUrl }) {
  if (domain !== issuerHost) throw new Error('the auth domain must be the issuer host')
  if (!/^[a-f0-9]{64}$/i.test(authSecret ?? '')) throw new Error('the auth secret must be 64 hex characters')
  if (!clientId || !clientSecret) throw new Error('the auth client id and secret are required')
  const url = new URL(appBaseUrl ?? '')
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname) || url.href !== `${url.origin}/`) {
    throw new Error('the app base URL must be a loopback origin with a trailing slash')
  }
  return { AUTH0_DOMAIN: domain, AUTH0_CLIENT_ID: clientId, AUTH0_CLIENT_SECRET: clientSecret, AUTH0_SECRET: authSecret, APP_BASE_URL: appBaseUrl }
}
