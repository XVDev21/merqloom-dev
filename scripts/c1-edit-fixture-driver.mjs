// C1-EDIT-1 · fixture driver: connects the runner-only fixtures (scripts/c1-edit-fixtures.mjs) to the browser lifecycle of
// scripts/c1-edit-browser-live.mjs (beforePhase and afterPhase). Runner only; nothing in apps/ refers to it.
//
// The driver side runs in the runner process. It copies the fixture module and this file into the candidate's backend
// container and keeps one `docker exec -i <backend> node … agent` alive for the stack's lifetime. That agent holds the two
// database sessions (the runner's and the holder's, from the container's DATABASE_URL), the held advisory lock and the
// native-read adapter. No new service: it lives inside the backend container's own memory cap and network. If the agent or
// the container ends, PostgreSQL drops its sessions and with them the held lock.
//
// Phases (U's browser body, scripts/c1-edit-browser.js):
//   fixture-setup     after: find the one open saved cart of the fixture buyer (binding subject `<ctx.run>|c1edit-fixture`)
//                     and its line for `variant` (default Walnut)
//   pending           before: arm one post-commit refresh failure; after: it fired, and the line, lease and totals agree
//   unknown           before: hold that cart's next writer after it used its grant; after: the writer is still held
//   other-device      before: the writer is still held
//   unknown-resolved  before: release, and wait until the writer's transaction ended; after: the outcome is terminal
//   read-failed       before: hide the native read of that cart; after: restore, and the adapter saw the hidden read
import { spawn as nodeSpawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createFixtures, faultHookPath, faultHookSource, fixtureFlag, nativeReadAdapter } from './c1-edit-fixtures.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
export const adapterPort = 19100
export const agentDirectory = '/tmp/c1-edit-fixtures'
const holdKey = 7_310_001
const holdSeconds = 300 // unknown plus other-device with their captures; above the 20 s call and grant; the fixture maximum

// ---- The agent: runs inside the backend container. ----

// The fixture buyer is found by its binding subject (the wire stand-in signs in as `<run>|<identity>`), never by email: the
// edit phase leaves another buyer's saved cart open in the same database.
const cartQuery = `select c.id as cart, l.id as line, l.quantity::int as quantity from cart c
  join customer cu on cu.id = c.customer_id and cu.deleted_at is null and cu.created_by like 'merqloom:c1-buyer:%'
  join buyer_binding b on b.customer_id = cu.id and b.subject = $2 and b.revoked_at is null and b.deleted_at is null
  join cart_line_item l on l.cart_id = c.id and l.deleted_at is null and l.variant_title = $1
  where c.deleted_at is null and c.completed_at is null`
const stateQuery = `select l.quantity::int as quantity, coalesce(l.metadata ? 'merqloom_owner_edit', false) as keyed,
  t.generation::int as generation, t.pending_generation::int as pending,
  e.quantity as lease_quantity, e.used_at is not null as used, e.cancelled_at is not null as cancelled, e.reason
  from cart_line_item l left join buyer_cart_totals t on t.cart_id = l.cart_id
  left join lateral (select quantity, used_at, cancelled_at, reason from buyer_owner_edit_lease
    where cart_id = l.cart_id and line_id = l.id order by created_at desc limit 1) e on true
  where l.id = $1 and l.cart_id = $2`

// One handler per operation. client and holder are pg Client-like; the adapter forwards to the backend on loopback.
export function createAgent({ client, holder, adapter }) {
  const fixtures = createFixtures({ client, holder })
  let listening = null
  return async function handle(op, args = {}) {
    switch (op) {
      case 'ready': {
        const { assertDisposable } = await import('./c1-edit-fixtures.mjs')
        const database = await assertDisposable(client)
        await assertDisposable(holder)
        listening ??= await adapter.listen()
        return { database, adapter: listening }
      }
      case 'discover': {
        if (typeof args.subject !== 'string' || !/^[^|\s]+\|[a-z0-9-]+$/.test(args.subject)) throw new Error('discover needs the fixture subject')
        const { rows } = await client.query(cartQuery, [args.variant, args.subject])
        if (rows.length !== 1) throw new Error(`expected one open saved C1 buyer cart line, found ${rows.length}`)
        return rows[0]
      }
      case 'armPending': return fixtures.armPendingOnce(args)
      case 'pendingFired': return fixtures.pendingFired(args)
      case 'armUnknown': return fixtures.armUnknownOnce(args)
      case 'waitHeld': return fixtures.waitForHeldWriter(args)
      case 'release': return fixtures.releaseUnknown(args)
      case 'hide': adapter.hide(args.cartId); return true
      case 'restore': adapter.restore(args.cartId); return { ...adapter.counts }
      case 'counts': return { ...adapter.counts }
      case 'state': {
        const { rows } = await client.query(stateQuery, [args.lineId, args.cartId])
        if (rows.length !== 1) throw new Error('the fixture line is gone')
        return rows[0]
      }
      case 'cleanup': {
        const result = await fixtures.cleanup()
        await adapter.close().catch(error => result.errors.push(`adapter: ${error.message}`))
        return { ok: result.errors.length === 0, errors: result.errors }
      }
      default: throw new Error(`unknown fixture operation ${op}`)
    }
  }
}

// JSON lines in and out. Errors are reported with their message only; no row data or settings are printed.
export async function serve(handle, input = process.stdin, output = process.stdout) {
  let buffer = ''
  let queue = Promise.resolve()
  input.setEncoding?.('utf8')
  for await (const chunk of input) {
    buffer += chunk
    let newline
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      if (!line.trim()) continue
      queue = queue.then(async () => {
        let request
        try { request = JSON.parse(line) } catch { output.write(JSON.stringify({ id: null, ok: false, error: 'malformed request' }) + '\n'); return }
        try { output.write(JSON.stringify({ id: request.id, ok: true, value: await handle(request.op, request.args) }) + '\n') }
        catch (error) { output.write(JSON.stringify({ id: request.id, ok: false, error: String(error?.message ?? error) }) + '\n') }
      })
    }
  }
  await queue
}

// pg is declared by the storefront, not the backend: under pnpm only the storefront's package resolves it (checked in the
// pinned deps image). The first candidate that resolves wins.
export const pgFrom = ['/workspace/apps/storefront/package.json', '/workspace/apps/backend/package.json']
export function loadPg(candidates = pgFrom, requireFrom = createRequire) {
  for (const from of candidates) {
    try { return requireFrom(from)('pg') } catch { /* the next candidate */ }
  }
  throw new Error('pg is not resolvable in this container')
}

async function agentMain() {
  const { Client } = loadPg()
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set')
  const client = new Client({ connectionString: url, application_name: 'c1-edit-fixture' })
  const holder = new Client({ connectionString: url, application_name: 'c1-edit-fixture-holder' })
  await client.connect()
  await holder.connect()
  const adapter = nativeReadAdapter({ target: 'http://127.0.0.1:19000', host: '0.0.0.0', port: adapterPort })
  try {
    await serve(createAgent({ client, holder, adapter }))
  } finally {
    await adapter.close().catch(() => {})
    await Promise.allSettled([client.end(), holder.end()])
  }
}

// ---- The driver: runs in the runner process. ----

// exec(args, { input, allowFailure, timeout }) → { status, stdout } runs `docker <args>` (the runner's ledger.docker).
// spawn(command, args) → a child process with stdin/stdout streams (node:child_process by default).
export function createFixtureDriver({ exec, spawn = nodeSpawn, log = () => {}, variant = 'Walnut', identity = 'c1edit-fixture',
  requestTimeoutMs = 60000 } = {}) {
  if (typeof exec !== 'function') throw new Error('the fixture driver needs exec')
  let child = null
  let pending = new Map()
  let sequence = 0
  let exited = null
  const fixture = { cart: null, line: null }

  const request = (op, args = {}, timeout = requestTimeoutMs) => new Promise((resolve, reject) => {
    if (!child || exited) { reject(new Error('the fixture agent is not running')); return }
    const id = ++sequence
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`fixture ${op} timed out`)) }, timeout)
    pending.set(id, { resolve, reject, timer, op })
    child.stdin.write(JSON.stringify({ id, op, args }) + '\n')
  })
  const expect = (condition, message) => { if (!condition) throw new Error(`fixture check failed: ${message}`) }
  const needCart = () => expect(fixture.cart && fixture.line, 'fixture-setup did not find the saved cart')

  const before = {
    async pending() { needCart(); await request('armPending', { cartId: fixture.cart, label: 'pending' }) },
    async unknown() {
      needCart()
      await request('armUnknown', { cartId: fixture.cart, key: holdKey, label: 'unknown', holdSeconds })
    },
    async 'other-device'() { expect(await request('waitHeld', { timeoutMs: 2000 }), 'the writer is no longer held') },
    async 'unknown-resolved'() {
      expect(await request('release', { timeoutMs: 30000 }, 40000), "the released writer's transaction did not end")
    },
    async 'read-failed'() { needCart(); await request('hide', { cartId: fixture.cart }) },
  }
  const after = {
    async 'fixture-setup'(ctx) {
      if (typeof ctx?.run !== 'string' || !ctx.run) throw new Error('fixture-setup needs ctx.run')
      const found = await request('discover', { variant, subject: `${ctx.run}|${identity}` })
      fixture.cart = found.cart
      fixture.line = found.line
      log(`fixture cart found (line quantity ${found.quantity})`)
    },
    async pending() {
      expect(await request('pendingFired', { cartId: fixture.cart }), 'the armed refresh failure did not fire')
      const state = await request('state', { cartId: fixture.cart, lineId: fixture.line })
      expect(state.quantity === 3 && state.lease_quantity === 3 && state.used, 'the committed edit is quantity 3 with its grant used')
      expect(!state.keyed, 'no reserved key on the line')
      expect(state.pending === null, 'Update totals cleared pending')
    },
    async unknown() { expect(await request('waitHeld', { timeoutMs: 30000 }), 'no writer is held after the unknown phase') },
    async 'unknown-resolved'() {
      const state = await request('state', { cartId: fixture.cart, lineId: fixture.line })
      expect(state.lease_quantity === 4 && (state.used || state.cancelled), 'the held edit is terminal')
      // Held past the 20 s grant, the commit is refused after release: no-write, quantity unchanged.
      expect(state.used ? state.quantity === 4 : state.quantity === 3, 'the line agrees with the outcome')
      expect(!state.keyed, 'no reserved key on the line')
    },
    async 'read-failed'() {
      const counts = await request('restore', { cartId: fixture.cart })
      expect(counts.hidden >= 1, 'the native read was hidden at least once')
      expect(counts.passed >= 1, 'other requests, the lookup included, passed')
    },
  }

  return {
    sourceFiles: () => [{ path: faultHookPath, content: faultHookSource }],
    backendEnv: () => ({ [fixtureFlag]: 'yes' }),
    storefrontEnv: () => ({ MEDUSA_BACKEND_URL: `http://backend:${adapterPort}` }),
    fixture: () => ({ ...fixture }),

    async start({ backend }) {
      if (!/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(backend ?? '')) throw new Error('the fixture driver needs the backend container name')
      if (child) throw new Error('the fixture agent is already running')
      for (const name of ['c1-edit-fixtures.mjs', 'c1-edit-fixture-driver.mjs']) {
        const copied = await exec(['exec', '-i', backend, 'sh', '-c', `mkdir -p ${agentDirectory} && cat > ${agentDirectory}/${name}`],
          { input: readFileSync(path.join(here, name), 'utf8'), allowFailure: true, timeout: 30000 })
        if (copied.status !== 0) throw new Error(`copying ${name} into the backend exited ${copied.status}`)
      }
      child = spawn('docker', ['exec', '-i', backend, 'node', `${agentDirectory}/c1-edit-fixture-driver.mjs`, 'agent'], { stdio: ['pipe', 'pipe', 'pipe'] })
      exited = null
      let buffer = ''
      child.stdout.setEncoding?.('utf8')
      child.stdout.on('data', chunk => {
        buffer += chunk
        let newline
        while ((newline = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newline)
          buffer = buffer.slice(newline + 1)
          let reply
          try { reply = JSON.parse(line) } catch { continue }
          const waiting = pending.get(reply.id)
          if (!waiting) continue
          pending.delete(reply.id)
          clearTimeout(waiting.timer)
          if (reply.ok) waiting.resolve(reply.value)
          else waiting.reject(new Error(`fixture ${waiting.op}: ${reply.error}`))
        }
      })
      child.stderr?.on?.('data', () => {}) // never echoed: it could carry connection details
      child.on('exit', code => {
        exited = { code }
        for (const waiting of pending.values()) { clearTimeout(waiting.timer); waiting.reject(new Error(`the fixture agent exited ${code}`)) }
        pending = new Map()
      })
      const ready = await request('ready', {}, 30000)
      log(`fixture agent ready on ${ready.database}`)
      return ready
    },

    async beforePhase(phase) { await before[phase]?.() },
    async afterPhase(phase, ctx) { await after[phase]?.(ctx) },

    async stop() {
      if (!child) return { ok: true, errors: [] }
      let result = { ok: false, errors: [] }
      try { result = await request('cleanup', {}, 30000) } catch (error) { result = { ok: false, errors: [error.message] } }
      const current = child
      child = null
      if (!exited) {
        current.stdin.end()
        const ended = await Promise.race([new Promise(resolve => current.once('exit', () => resolve(true))),
          new Promise(resolve => setTimeout(() => resolve(false), 10000))])
        if (!ended) { current.kill('SIGKILL'); result.errors.push('the fixture agent was killed after 10 s') }
      }
      return { ok: result.ok && result.errors.length === 0, errors: result.errors }
    },
  }
}

if (process.argv[2] === 'agent' && path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  agentMain().catch(error => { process.stderr.write(`fixture agent: ${error.message}\n`); process.exitCode = 1 })
}
