// C1-EDIT-1 · runner-only synthetic fixtures for the owner-edit browser phases. Nothing in apps/ imports this file, and
// nothing it installs is committed: the fault hook is copied into a disposable container's source before its build, and the
// database objects live in their own schema of a marked disposable database. Every step refuses any other database.
//
// - Pending (armPendingOnce): Medusa's real refresh fails once, after the edit committed (the F8 pattern). The native undo
//   that follows carries no grant, the fence refuses it, and the edit answers 'saved' with totals pending.
// - Unknown (armUnknownOnce): the real writer is held after it consumed its grant, inside its own transaction, on an advisory
//   lock a separate holder session owns. The resolver then times out (unknown). releaseUnknown lets the writer go and waits
//   until its transaction has ended. Bounded: the writer gives up after holdSeconds, and the lock dies with the holder.
// - Read-failed (nativeReadAdapter): an HTTP adapter in front of the backend answers 503 for GET /store/carts/<hidden id>
//   only. Every other request, the signed lookup included, passes through unchanged.
//
// Each fixture records what it changed; cleanup() reverses the record in reverse order and reports every failure.
import http from 'node:http'

export const disposableDatabase = /^c1_buyer_binding_[a-z_]+$/
export const faultHookPath = 'apps/backend/src/workflows/hooks/c1-edit-fixture-fault.ts'
export const fixtureFlag = 'MERQLOOM_C1_EDIT_FIXTURES'
const schema = 'merqloom_fixture'
const cartId = /^cart_[A-Za-z0-9]{1,100}$/
const safeLabel = /^[a-z0-9-]{1,40}$/

// The fault hook, as copied into the disposable source. Active only with the fixture flag and on a disposable database; it
// fails one refresh per arm row, and the row is removed outside the workflow's transaction, so a rollback cannot re-arm it.
export const faultHookSource = `// Runner-only (scripts/c1-edit-fixtures.mjs). Copied into a disposable container before its build; never committed.
import { ContainerRegistrationKeys } from '@medusajs/framework/utils'
import { refreshCartItemsWorkflow } from '@medusajs/medusa/core-flows'

if (process.env.${fixtureFlag} === 'yes') {
  refreshCartItemsWorkflow.hooks.beforeRefreshingPaymentCollection(async ({ input }, { container }) => {
    const db = container.resolve(ContainerRegistrationKeys.PG_CONNECTION)
    const named = await db.raw('select current_database() as name').catch(() => null)
    if (!${disposableDatabase}.test(named?.rows?.[0]?.name ?? '')) return
    const fired = await db.raw("delete from ${schema}.arm where kind = 'refresh-fault' and cart_id = ? returning cart_id",
      [input.cart_id]).catch(() => null)
    if (fired?.rows?.length) throw new Error('c1-edit fixture: refresh fault')
  })
}
`

const install = [
  `create schema if not exists ${schema}`,
  `create table if not exists ${schema}.arm (kind text not null check (kind in ('refresh-fault', 'hold')), cart_id text not null,
    label text not null, lock_key bigint, hold_seconds integer, armed_at timestamptz not null default now(),
    primary key (kind, cart_id), check ((kind = 'hold') = (lock_key is not null and hold_seconds between 1 and 300)))`,
  // After the fence consumed the grant (used_at set), in the writer's own transaction: wait on the holder's key, bounded.
  `create or replace function ${schema}.hold() returns trigger language plpgsql as $$
declare
  held record;
begin
  select lock_key, hold_seconds into held from ${schema}.arm where kind = 'hold' and cart_id = new.cart_id;
  if not found then return null; end if;
  perform set_config('lock_timeout', held.hold_seconds || 's', true);
  perform pg_advisory_xact_lock(held.lock_key);
  return null;
end $$`,
  `drop trigger if exists merqloom_fixture_hold on public.buyer_owner_edit_lease`,
  `create trigger merqloom_fixture_hold after update of used_at on public.buyer_owner_edit_lease for each row
    when (old.used_at is null and new.used_at is not null) execute function ${schema}.hold()`,
]
const uninstall = [`drop trigger if exists merqloom_fixture_hold on public.buyer_owner_edit_lease`, `drop schema if exists ${schema} cascade`]
// The exact statements, for review and for the disposable database proof.
export const fixtureSql = { install, uninstall }

// Refuses before any change unless the session is on a marked disposable database.
export async function assertDisposable(client) {
  const { rows } = await client.query("select current_database() as name, current_setting('merqloom.c1_buyer_binding', true) as marker")
  const { name, marker } = rows?.[0] ?? {}
  if (!disposableDatabase.test(name ?? '') || marker !== 'enabled') throw new Error('fixtures refused: not a marked disposable database')
  return name
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
// Other sessions on this advisory key: granted (the released writer, until its transaction ends) or waiting (the held writer).
const onKey = `select count(*) filter (where granted)::int as granted, count(*) filter (where not granted)::int as waiting
  from pg_locks where locktype = 'advisory' and pid <> pg_backend_pid() and objsubid = 1
  and ((classid::bigint << 32) | objid::bigint) = $1`

// client: the runner's session. holder: a second session, only for armUnknownOnce. Both are pg Client-like ({ query }).
export function createFixtures({ client, holder } = {}) {
  if (!client?.query) throw new Error('fixtures need a database client')
  const ledger = []
  let installed = false
  const record = (label, undo) => { ledger.push({ label, undo }); return label }
  const ensure = async () => {
    await assertDisposable(client)
    if (installed) return
    for (const statement of install) await client.query(statement)
    installed = true
    record('install', async () => { for (const statement of uninstall) await client.query(statement) })
  }
  const check = (cart, label) => {
    if (!cartId.test(cart ?? '')) throw new Error('fixtures refused: unexpected cart id')
    if (!safeLabel.test(label ?? '')) throw new Error('fixtures refused: unexpected label')
  }
  let held = null

  return {
    ledger: () => ledger.map(entry => entry.label),

    async armPendingOnce({ cartId: cart, label }) {
      check(cart, label)
      await ensure()
      await client.query(`insert into ${schema}.arm (kind, cart_id, label) values ('refresh-fault', $1, $2)`, [cart, label])
      return record(`pending:${label}`, () => client.query(`delete from ${schema}.arm where kind = 'refresh-fault' and cart_id = $1`, [cart]))
    },
    // True once the armed refresh failed (the row is gone).
    async pendingFired({ cartId: cart }) {
      const { rows } = await client.query(`select count(*)::int as n from ${schema}.arm where kind = 'refresh-fault' and cart_id = $1`, [cart])
      return rows[0].n === 0
    },
    async disarmPending({ cartId: cart }) {
      await client.query(`delete from ${schema}.arm where kind = 'refresh-fault' and cart_id = $1`, [cart])
    },

    async armUnknownOnce({ cartId: cart, key, label, holdSeconds = 60 }) {
      check(cart, label)
      if (!holder?.query) throw new Error('armUnknownOnce needs a separate holder session')
      if (!Number.isSafeInteger(key) || key <= 0) throw new Error('fixtures refused: the lock key must be a positive integer')
      if (!Number.isInteger(holdSeconds) || holdSeconds < 1 || holdSeconds > 300) throw new Error('fixtures refused: holdSeconds 1-300')
      if (held) throw new Error('fixtures refused: a writer is already held')
      await assertDisposable(holder)
      await ensure()
      await holder.query('select pg_advisory_lock($1)', [key])
      held = { cart, key }
      record(`unknown-lock:${label}`, async () => { if (held?.key === key) { await holder.query('select pg_advisory_unlock($1)', [key]); held = null } })
      await client.query(`insert into ${schema}.arm (kind, cart_id, label, lock_key, hold_seconds) values ('hold', $1, $2, $3, $4)`,
        [cart, label, key, holdSeconds])
      return record(`unknown:${label}`, () => client.query(`delete from ${schema}.arm where kind = 'hold' and cart_id = $1`, [cart]))
    },
    // Resolves once a writer waits on the held key (it consumed its grant and is still open).
    async waitForHeldWriter({ timeoutMs = 30000, everyMs = 200 } = {}) {
      if (!held) throw new Error('no writer is held')
      for (const end = Date.now() + timeoutMs; Date.now() < end; await pause(everyMs)) {
        if ((await client.query(onKey, [held.key])).rows[0].waiting > 0) return true
      }
      return false
    },
    // Disarms first (no later consumption waits), lets the writer go, then waits until its transaction ended.
    async releaseUnknown({ timeoutMs = 30000, everyMs = 200 } = {}) {
      if (!held) throw new Error('no writer is held')
      const { cart, key } = held
      await client.query(`delete from ${schema}.arm where kind = 'hold' and cart_id = $1`, [cart])
      await holder.query('select pg_advisory_unlock($1)', [key])
      held = null
      for (const end = Date.now() + timeoutMs; Date.now() < end; await pause(everyMs)) {
        const { granted, waiting } = (await client.query(onKey, [key])).rows[0]
        if (granted === 0 && waiting === 0) return true
      }
      return false
    },
    async disarmUnknown({ cartId: cart }) {
      await client.query(`delete from ${schema}.arm where kind = 'hold' and cart_id = $1`, [cart])
      if (held?.cart === cart) { await holder.query('select pg_advisory_unlock($1)', [held.key]); held = null }
    },

    // Reverses everything recorded, newest first. Every undo runs; failures are returned, never thrown.
    async cleanup() {
      const errors = []
      while (ledger.length) {
        const { label, undo } = ledger.pop()
        try { await undo() } catch (error) { errors.push(`${label}: ${error.message}`) }
      }
      installed = false
      return { ok: errors.length === 0, errors }
    },
  }
}

// The native-read adapter. Point the storefront's MEDUSA_BACKEND_URL at its url for the stack's lifetime; hide(cart) makes
// GET /store/carts/<cart> answer 503 until restore(). Nothing else changes: same method, path, headers and body both ways.
export function nativeReadAdapter({ target, host = '127.0.0.1', port = 0 }) {
  const upstream = new URL(target)
  const hidden = new Set()
  const counts = { hidden: 0, passed: 0 }
  const server = http.createServer((request, response) => {
    const path = new URL(request.url, 'http://adapter').pathname
    const read = request.method === 'GET' && /^\/store\/carts\/([^/]+)$/.exec(path)
    if (read && hidden.has(decodeURIComponent(read[1]))) {
      counts.hidden += 1
      request.resume()
      response.writeHead(503, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      response.end('{"message":"fixture: native read unavailable"}')
      return
    }
    counts.passed += 1
    const forward = http.request({ protocol: upstream.protocol, hostname: upstream.hostname, port: upstream.port, method: request.method,
      path: request.url, headers: { ...request.headers, host: upstream.host } }, answer => {
      response.writeHead(answer.statusCode, answer.headers)
      answer.pipe(response)
    })
    forward.on('error', () => { if (!response.headersSent) response.writeHead(502); response.end() })
    request.pipe(forward)
  })
  return {
    counts,
    async listen() {
      await new Promise((resolve, reject) => server.once('error', reject).listen(port, host, resolve))
      const address = server.address()
      return `http://${host}:${address.port}`
    },
    hide(cart) { if (!cartId.test(cart ?? '')) throw new Error('fixtures refused: unexpected cart id'); hidden.add(cart) },
    restore(cart) { if (cart) hidden.delete(cart); else hidden.clear() },
    close: () => new Promise(resolve => { hidden.clear(); server.close(() => resolve()); server.closeAllConnections?.() }),
  }
}
