#!/usr/bin/env node
// C1-P3-A · Read-only audit of C1 guest-transfer intents in a disposable proof database.
//
// Test-side detection only: it never repairs, retries or writes. It prints aggregate counts by
// allowlisted bucket and reason, with no identifiers, contact data or raw database errors.
// See docs/verification/C1-TRANSFER-AUDIT.md.
//
// Usage, inside the disposable runner container:
//   node scripts/c1-transfer-audit.mjs [--store <store id>]   (default: MERQLOOM_C1_BINDING_STORE)
// Exit codes: 0 report printed, 2 refused (target not proven disposable), 1 audit failed.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

export const databases = ['c1_buyer_binding_fresh', 'c1_buyer_binding_upgrade']
// The reasons the C1 transfer service records today. Anything else is counted as "other", never printed.
export const reasons = ['revoked', 'native-transfer-failed', 'refresh-failed', 'owner-unconfirmed', 'owner-unadmitted',
  'owner-conflict', 'cart-changed', 'terms-mismatch']
export const limits = { connectMs: 5000, statementMs: 5000, lockMs: 1000, idleMs: 10000 }

export class Refusal extends Error {}

// The marker must be set on the database itself (alter database ... set). current_setting() alone would also accept
// a session value supplied by the client, through URL options or PGOPTIONS.
export const markerSql = `select current_database() as name,
  exists (select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
    where d.datname = current_database() and s.setrole = 0
      and 'merqloom.c1_buyer_binding=enabled' = any (s.setconfig)) as marker`
const refuse = message => { throw new Refusal(message) }

// Everything here runs before any connection is opened.
export function validateTarget(env = process.env, { inContainer = fs.existsSync('/.dockerenv') } = {}) {
  if (!inContainer) refuse('the audit runs only inside a disposable container')
  // libpq-style variables can add options or redirect the connection behind the URL.
  const pg = Object.keys(env).filter(key => /^PG/.test(key) && env[key] !== undefined)
  if (pg.length) refuse('PG* connection variables must not be set')
  if (env.MERQLOOM_C1_BINDING_PROOF !== 'yes' || env.MERQLOOM_C1_CART_TRANSFER_PROOF !== 'yes') refuse('the C1 binding and transfer proof settings are not both enabled')
  const raw = env.MERQLOOM_C1_BINDING_DATABASE_URL
  if (!raw || raw !== env.DATABASE_URL) refuse('DATABASE_URL must equal MERQLOOM_C1_BINDING_DATABASE_URL')
  let url
  try { url = new URL(raw) } catch { refuse('the database URL does not parse') }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') refuse('the database URL is not postgres')
  const name = url.pathname.slice(1)
  if (!databases.includes(name)) refuse('the database is not a C1 disposable proof database')
  if (url.hash) refuse('the database URL has a fragment')
  // Only one connection option is accepted, once: sslmode=disable on the internal network.
  if (!['', '?sslmode=disable'].includes(url.search) || (raw.includes('?') && url.search === '')) {
    refuse('the database URL may carry only sslmode=disable')
  }
  if (!url.username || !url.port || !/^\d{2,5}$/.test(url.port)) refuse('the database URL must name a user and port')
  // A single-label service alias on the container's internal network; never loopback, an IP or a domain name.
  const host = url.hostname
  if (!/^[a-z][a-z0-9-]{0,62}$/.test(host) || host === 'localhost') refuse('the database host is not an internal service alias')
  const store = env.C1_AUDIT_STORE ?? env.MERQLOOM_C1_BINDING_STORE
  if (!store || !/^[A-Za-z0-9_]{1,64}$/.test(store)) refuse('a proof store id is required to scope the audit')
  return { url: raw, name, store }
}

function loadPg() {
  const require = createRequire(new URL('../apps/storefront/package.json', import.meta.url))
  return require('pg')
}

// Opens a connection and a read-only, repeatable-read transaction, then proves the actual target.
export async function openReadOnly(target) {
  const { Client } = loadPg()
  const client = new Client({
    connectionString: target.url, connectionTimeoutMillis: limits.connectMs, statement_timeout: limits.statementMs,
    lock_timeout: limits.lockMs, idle_in_transaction_session_timeout: limits.idleMs, application_name: 'c1-transfer-audit',
  })
  // Driver errors may carry connection details; they are replaced by a fixed message.
  client.on('error', () => {})
  await client.connect()
  try {
    await client.query('begin transaction isolation level repeatable read read only')
    const { rows: [actual] } = await client.query(markerSql)
    const { rows: [mode] } = await client.query("select current_setting('transaction_read_only') as ro")
    if (actual.name !== target.name) refuse('the connected database is not the validated one')
    if (actual.marker !== true) refuse('the connected database lacks the disposable marker')
    if (mode.ro !== 'on') refuse('the transaction is not read-only')
    return client
  } catch (error) {
    await client.end().catch(() => {})
    throw error
  }
}

const reasonCase = `case when unresolved_reason = any($2::text[]) then unresolved_reason else 'other' end`

const scoped = `
  with i as (
    select g.*, b.id as b_id, b.deleted_at as b_deleted, b.revoked_at as b_revoked, b.customer_id as b_customer, b.store_id as b_store,
      c.id as c_id, c.deleted_at as c_deleted, c.customer_id as c_owner, cu.id as cu_id, cu.has_account as cu_account
    from guest_transfer_intent g
    left join buyer_binding b on b.id = g.binding_id
    left join cart c on c.id = g.cart_id
    left join customer cu on cu.id = c.customer_id and cu.deleted_at is null
    where g.store_id = $1 and g.deleted_at is null
  )`

export async function audit(client, target) {
  const q = async (sql, fields) => (await client.query(sql, fields)).rows
  const [state] = await q(`${scoped}
    select
      count(*)::int as total,
      count(*) filter (where unresolved_at is not null)::int as unresolved,
      count(*) filter (where completed_at is not null and unresolved_at is null)::int as completed,
      count(*) filter (where completed_at is null and unresolved_at is null and admitted_at is not null)::int as admitted_open,
      count(*) filter (where completed_at is null and unresolved_at is null and admitted_at is null)::int as claimed_open,
      count(*) filter (where completed_at is null and unresolved_at is null and expires_at <= now())::int as open_expired,
      count(*) filter (where completed_at is not null and unresolved_at is not null)::int as completed_and_unresolved
    from i`, [target.store])
  const byReason = Object.fromEntries([...reasons, 'other'].map(reason => [reason, 0]))
  for (const row of await q(`${scoped} select ${reasonCase} as reason, count(*)::int as n from i
      where unresolved_at is not null group by 1`, [target.store, reasons])) byReason[row.reason] = row.n

  // Completed intents whose native cart owner is not the bound customer. The original guest is not
  // persisted, so a guest-account owner is reported as such and never assumed to be the original guest.
  const [owner] = await q(`${scoped}
    select
      count(*) filter (where c_id is not null and c_deleted is null and c_owner = customer_id)::int as matches_bound_customer,
      count(*) filter (where c_id is null or c_deleted is not null)::int as cart_missing,
      count(*) filter (where c_id is not null and c_deleted is null and c_owner is null)::int as owner_none,
      count(*) filter (where c_deleted is null and c_owner <> customer_id and cu_account = false)::int as owner_guest_account_original_unknown,
      count(*) filter (where c_deleted is null and c_owner <> customer_id and cu_account = true)::int as owner_other_registered,
      count(*) filter (where c_deleted is null and c_owner is not null and c_owner <> customer_id and cu_id is null)::int as owner_customer_unknown
    from i where completed_at is not null and unresolved_at is null`, [target.store])

  // Binding state for intents that are not already unresolved (an unresolved intent carries its own reason).
  const binding = {}
  for (const phase of ['completed', 'open']) {
    const where = phase === 'completed' ? 'completed_at is not null and unresolved_at is null' : 'completed_at is null and unresolved_at is null'
    const [row] = await q(`${scoped}
      select
        count(*) filter (where b_id is not null and b_deleted is null and b_revoked is null and b_customer = customer_id
          and b_store = store_id)::int as live_matching,
        count(*) filter (where b_id is null or b_deleted is not null)::int as missing,
        count(*) filter (where b_deleted is null and b_revoked is not null)::int as revoked,
        count(*) filter (where b_deleted is null and b_revoked is null and b_customer is distinct from customer_id)::int as owner_changed,
        count(*) filter (where b_deleted is null and b_store is distinct from store_id)::int as store_mismatch
      from i where ${where}`, [target.store])
    binding[phase] = row
  }
  const [outside] = await q('select count(*)::int as n from guest_transfer_intent where store_id <> $1 or deleted_at is not null', [target.store])

  const attention = owner.cart_missing + owner.owner_none + owner.owner_guest_account_original_unknown +
    owner.owner_other_registered + owner.owner_customer_unknown + binding.completed.missing + binding.completed.revoked +
    binding.completed.owner_changed + binding.completed.store_mismatch + binding.open.store_mismatch + state.open_expired + state.completed_and_unresolved
  return {
    audit: 'c1-transfer-audit', version: 1, readOnly: true, database: target.name,
    intents: state, unresolvedByReason: byReason, completedNativeOwner: owner, binding,
    outOfScopeIntents: outside.n,
    // A sum of bucket counts, not a number of intents: one intent can appear in more than one bucket.
    attentionSignals: attention + state.unresolved,
    notDetermined: [
      'the original guest customer of a transferred cart (not persisted)',
      'whether a browser session was disconnected (sessions live in Redis, not in this database)',
      'buyer identity by email or contact data (never read)',
    ],
  }
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const store = argv[0] === '--store' ? argv[1] : undefined
  if (argv.length && (argv[0] !== '--store' || argv.length !== 2)) throw new Refusal('usage: c1-transfer-audit.mjs [--store <id>]')
  const target = validateTarget(store ? { ...env, C1_AUDIT_STORE: store } : env)
  const client = await openReadOnly(target)
  try { return await audit(client, target) }
  finally {
    await client.query('rollback').catch(() => {})
    await client.end().catch(() => {})
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  main().then(report => console.log('C1_TRANSFER_AUDIT ' + JSON.stringify(report)), error => {
    if (error instanceof Refusal) {
      console.error(`C1_TRANSFER_AUDIT REFUSED ${error.message}`)
      process.exitCode = 2
    } else {
      // Raw driver errors are not printed: they can echo hosts, names or values.
      const kind = typeof error?.code === 'string' && /^[0-9A-Z]{5}$/.test(error.code) ? `sqlstate ${error.code}` : 'connection or runtime error'
      console.error(`C1_TRANSFER_AUDIT FAILED ${kind}`)
      process.exitCode = 1
    }
  })
}
