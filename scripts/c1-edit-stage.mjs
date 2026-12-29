// C1-EDIT-1 · staging helpers for the live lifecycle. Pure functions, no docker, offline-tested. The live module drives docker with them.
// The candidate's source is copied into a build worker (git archive → docker cp), the fault hook is written into the candidate only,
// the worker builds, and the worker is committed to an image. Runtime containers and the migration run from that committed image,
// so the compiled output, the hook and the proof flags are the same revision everywhere. Values here are synthetic.
export const dbName = 'c1_buyer_binding_fresh' // the only name the migration accepts with the binding marker
export const faultHook = 'apps/backend/src/workflows/hooks/c1-edit-fixture-fault.ts' // same as faultHookPath in c1-edit-fixtures.mjs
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

// The one environment shared by the migration and the runtime backend. Base carries no C1 flag. The candidate carries the three
// proofs, the binding database (which must equal DATABASE_URL), and the synthetic binding values. Store and channel must be read
// from the seeded disposable database; until that exists the candidate refuses to start (see the preflight list).
export function proofEnv({ candidate, databaseUrl, redisUrl, secret, issuer, store, channel }) {
  const shared = { DATABASE_URL: databaseUrl, REDIS_URL: redisUrl, MERQLOOM_LOOPBACK_HTTP: 'true', NODE_ENV: 'production' }
  if (!candidate) return shared
  const target = new URL(databaseUrl)
  if (!['postgres:', 'postgresql:'].includes(target.protocol) || target.pathname !== `/${dbName}`) {
    throw new Error('the proof needs the disposable fresh database')
  }
  if (!/^[0-9a-f]{64}$/.test(secret ?? '')) throw new Error('the binding secret must be 64 hex characters')
  if (!issuerPattern.test(issuer ?? '')) throw new Error('the binding issuer must be an https URL with a trailing slash')
  if (!store || !channel) throw new Error('the binding store and channel are required: preflight gap until read from the seeded database')
  return {
    ...shared,
    MERQLOOM_C1_BINDING_PROOF: 'yes',
    MERQLOOM_C1_BINDING_DATABASE_URL: databaseUrl,
    MERQLOOM_C1_CART_TRANSFER_PROOF: 'yes',
    MERQLOOM_C1_OWNER_EDIT_PROOF: 'yes',
    MERQLOOM_C1_BINDING_SECRET: secret,
    MERQLOOM_C1_BINDING_ISSUER: issuer,
    MERQLOOM_C1_BINDING_STORE: store,
    MERQLOOM_C1_BINDING_CHANNEL: channel,
  }
}
