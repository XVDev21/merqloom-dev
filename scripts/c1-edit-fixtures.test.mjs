// C1-EDIT-1 · the runner-only fixtures, offline. A recording client stands in for PostgreSQL; the adapter runs against a local
// HTTP server. The database behaviour of the hold trigger is proven on a disposable PostgreSQL (docs/verification/C1-EDIT-S.md).
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { assertDisposable, createFixtures, disposableDatabase, faultHookPath, faultHookSource, fixtureFlag, nativeReadAdapter }
  from './c1-edit-fixtures.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// A pg Client stand-in: answers the disposable check, the advisory-lock probe and counts; records every statement.
function recorder({ name = 'c1_buyer_binding_fresh', marker = 'enabled', fail = () => false, locks = () => ({ granted:0, waiting:0 }) } = {}) {
  const statements = []
  return {
    statements,
    async query(text, params = []) {
      statements.push({ text:text.replace(/\s+/g, ' ').trim(), params })
      if (fail(text)) throw new Error('synthetic failure')
      if (text.includes('current_database()')) return { rows:[{ name, marker }] }
      if (text.includes('from pg_locks')) return { rows:[locks()] }
      if (text.includes('count(*)::int as n')) return { rows:[{ n:0 }] }
      return { rows:[] }
    },
  }
}
const writes = client => client.statements.filter(statement => !/current_database|pg_locks/.test(statement.text))

test('only a marked disposable database is accepted, and nothing is written before the check', async () => {
  assert.equal(await assertDisposable(recorder()), 'c1_buyer_binding_fresh')
  for (const [label, options] of [['another name', { name:'medusa' }], ['no marker', { marker:null }], ['a marker for something else', { marker:'yes' }]]) {
    const client = recorder(options)
    await assert.rejects(assertDisposable(client), /not a marked disposable database/, label)
    const fixtures = createFixtures({ client })
    await assert.rejects(fixtures.armPendingOnce({ cartId:'cart_1', label:'pending' }), /not a marked disposable database/, label)
    assert.deepEqual(writes(client), [], label + ': nothing written')
  }
  assert.ok(disposableDatabase.test('c1_buyer_binding_fresh') && !disposableDatabase.test('c1_buyer_binding_') &&
    !disposableDatabase.test('c1_buyer_binding_x;drop'))
})

test('pending: one armed refresh failure per cart, recorded and reversed', async () => {
  const client = recorder()
  const fixtures = createFixtures({ client })
  await assert.rejects(fixtures.armPendingOnce({ cartId:"cart_1'", label:'pending' }), /unexpected cart id/)
  await assert.rejects(fixtures.armPendingOnce({ cartId:'cart_1', label:'Pending Phase' }), /unexpected label/)
  await fixtures.armPendingOnce({ cartId:'cart_1', label:'pending' })
  const texts = writes(client).map(statement => statement.text)
  assert.ok(texts[0].startsWith('create schema if not exists merqloom_fixture'))
  assert.ok(texts.some(text => text.startsWith('create trigger merqloom_fixture_hold after update of used_at on public.buyer_owner_edit_lease')))
  assert.deepEqual(writes(client).at(-1), { text:"insert into merqloom_fixture.arm (kind, cart_id, label) values ('refresh-fault', $1, $2)",
    params:['cart_1', 'pending'] })
  assert.equal(await fixtures.pendingFired({ cartId:'cart_1' }), true)
  assert.deepEqual(fixtures.ledger(), ['install', 'pending:pending'])
  const before = writes(client).length
  assert.deepEqual(await fixtures.cleanup(), { ok:true, errors:[] })
  assert.deepEqual(writes(client).slice(before).map(statement => statement.text), [
    "delete from merqloom_fixture.arm where kind = 'refresh-fault' and cart_id = $1",
    'drop trigger if exists merqloom_fixture_hold on public.buyer_owner_edit_lease', 'drop schema if exists merqloom_fixture cascade'])
})

test('the fault hook fails one refresh per arm row, only with the flag and on a disposable database', async () => {
  assert.equal(faultHookPath, 'apps/backend/src/workflows/hooks/c1-edit-fixture-fault.ts')
  assert.match(faultHookSource, new RegExp(`if \\(process\\.env\\.${fixtureFlag} === 'yes'\\)`))
  assert.match(faultHookSource, /refreshCartItemsWorkflow\.hooks\.beforeRefreshingPaymentCollection\(/)
  assert.match(faultHookSource, /\/\^c1_buyer_binding_\[a-z_\]\+\$\/\.test\(/)
  // Removed outside the workflow's transaction (PG_CONNECTION, autocommit), so a rollback cannot re-arm it.
  assert.match(faultHookSource, /delete from merqloom_fixture\.arm where kind = 'refresh-fault' and cart_id = \? returning cart_id/)
  assert.match(faultHookSource, /if \(fired\?\.rows\?\.length\) throw new Error\('c1-edit fixture: refresh fault'\)/)
  // Run the hook body against a stand-in: it throws exactly once per row, and never off a disposable database.
  const body = faultHookSource.slice(faultHookSource.indexOf('async ({ input }'), faultHookSource.lastIndexOf('})\n}') + 1)
  const handler = new Function('ContainerRegistrationKeys', `return ${body}`)({ PG_CONNECTION:'pg' })
  const db = (name, rows) => ({ raw:async sql => (sql.includes('current_database') ? { rows:[{ name }] } : { rows:rows.splice(0) }) })
  const container = database => ({ resolve:() => database })
  const armed = db('c1_buyer_binding_fresh', [{ cart_id:'cart_1' }])
  await assert.rejects(handler({ input:{ cart_id:'cart_1' } }, { container:container(armed) }), /refresh fault/)
  await handler({ input:{ cart_id:'cart_1' } }, { container:container(armed) })
  await handler({ input:{ cart_id:'cart_1' } }, { container:container(db('medusa', [{ cart_id:'cart_1' }])) })
})

test('unknown: the holder locks before arming; release disarms, unlocks, then waits for the writer to end', async () => {
  const client = recorder()
  await assert.rejects(createFixtures({ client }).armUnknownOnce({ cartId:'cart_1', key:7, label:'unknown' }), /separate holder session/)
  const holder = recorder()
  const bad = createFixtures({ client, holder })
  for (const [options, reason] of [[{ key:0 }, /positive integer/], [{ key:1.5 }, /positive integer/], [{ key:7, holdSeconds:0 }, /holdSeconds/],
    [{ key:7, holdSeconds:301 }, /holdSeconds/]]) {
    await assert.rejects(bad.armUnknownOnce({ cartId:'cart_1', label:'unknown', ...options }), reason)
  }
  assert.deepEqual(writes(holder), [], 'nothing locked for a refused arm')

  let phase = 'held'
  const lockClient = recorder({ locks:() => (phase === 'held' ? { granted:0, waiting:1 } : phase === 'ending' ? { granted:1, waiting:0 }
    : { granted:0, waiting:0 }) })
  const lockHolder = recorder()
  const fixtures = createFixtures({ client:lockClient, holder:lockHolder })
  await fixtures.armUnknownOnce({ cartId:'cart_1', key:7, label:'unknown', holdSeconds:45 })
  await assert.rejects(fixtures.armUnknownOnce({ cartId:'cart_1', key:8, label:'second' }), /already held/)
  assert.deepEqual(writes(lockHolder).map(statement => [statement.text, statement.params]), [['select pg_advisory_lock($1)', [7]]])
  assert.deepEqual(writes(lockClient).at(-1).params, ['cart_1', 'unknown', 7, 45])
  assert.equal(await fixtures.waitForHeldWriter({ timeoutMs:200, everyMs:10 }), true)
  phase = 'ending'
  setTimeout(() => { phase = 'ended' }, 60)
  const released = fixtures.releaseUnknown({ timeoutMs:2000, everyMs:10 })
  assert.equal(await released, true, 'resolves only after the writer\'s transaction ended')
  const order = [...writes(lockClient), ...writes(lockHolder)].map(statement => statement.text)
  assert.ok(order.includes("delete from merqloom_fixture.arm where kind = 'hold' and cart_id = $1"))
  assert.deepEqual(writes(lockHolder).at(-1), { text:'select pg_advisory_unlock($1)', params:[7] })
  await assert.rejects(fixtures.releaseUnknown(), /no writer is held/)

  // Bounded: a writer that never ends gives false, not a hang.
  const stuck = createFixtures({ client:recorder({ locks:() => ({ granted:1, waiting:0 }) }), holder:recorder() })
  await stuck.armUnknownOnce({ cartId:'cart_2', key:9, label:'stuck' })
  assert.equal(await stuck.releaseUnknown({ timeoutMs:50, everyMs:10 }), false)
})

test('cleanup runs every undo newest first, unlocks a held key, and reports failures without throwing', async () => {
  const client = recorder({ fail:text => text.startsWith('drop schema') })
  const holder = recorder()
  const fixtures = createFixtures({ client, holder })
  await fixtures.armPendingOnce({ cartId:'cart_1', label:'pending' })
  await fixtures.armUnknownOnce({ cartId:'cart_2', key:11, label:'unknown' })
  assert.deepEqual(fixtures.ledger(), ['install', 'pending:pending', 'unknown-lock:unknown', 'unknown:unknown'])
  const result = await fixtures.cleanup()
  assert.deepEqual(result, { ok:false, errors:['install: synthetic failure'] })
  assert.deepEqual(writes(holder).at(-1), { text:'select pg_advisory_unlock($1)', params:[11] })
  assert.deepEqual(fixtures.ledger(), [])
})

test('the native-read adapter fails only GET /store/carts/<hidden id>; everything else passes unchanged', async () => {
  const seen = []
  const backend = http.createServer((request, response) => {
    let body = ''
    request.on('data', chunk => { body += chunk })
    request.on('end', () => {
      seen.push({ method:request.method, url:request.url, body, authorization:request.headers.authorization })
      response.writeHead(200, { 'content-type':'application/json', 'x-upstream':'yes' })
      response.end(JSON.stringify({ ok:true, url:request.url }))
    })
  })
  await new Promise(resolve => backend.listen(0, '127.0.0.1', resolve))
  const adapter = nativeReadAdapter({ target:`http://127.0.0.1:${backend.address().port}` })
  const url = await adapter.listen()
  try {
    assert.throws(() => adapter.hide('../admin'), /unexpected cart id/)
    adapter.hide('cart_1')
    const read = await fetch(`${url}/store/carts/cart_1?fields=%2Bitems.total`)
    assert.deepEqual([read.status, (await read.json()).message], [503, 'fixture: native read unavailable'])
    const lookup = await fetch(`${url}/internal/buyer/cart`, { method:'POST', headers:{ authorization:'Merqloom-Buyer v1.x.y' }, body:'{}' })
    assert.deepEqual([lookup.status, lookup.headers.get('x-upstream')], [200, 'yes'])
    const other = await fetch(`${url}/store/carts/cart_2`)
    const write = await fetch(`${url}/store/carts/cart_1/line-items`, { method:'POST', body:'{"quantity":1}' })
    assert.deepEqual([other.status, write.status], [200, 200], 'another cart and any non-GET pass')
    adapter.restore('cart_1')
    assert.equal((await fetch(`${url}/store/carts/cart_1`)).status, 200)
    assert.deepEqual(seen.map(request => [request.method, request.url, request.body]), [
      ['POST', '/internal/buyer/cart', '{}'], ['GET', '/store/carts/cart_2', ''], ['POST', '/store/carts/cart_1/line-items', '{"quantity":1}'],
      ['GET', '/store/carts/cart_1', '']])
    assert.equal(seen[0].authorization, 'Merqloom-Buyer v1.x.y', 'headers pass unchanged')
    assert.deepEqual(adapter.counts, { hidden:1, passed:4 })
  } finally {
    await adapter.close()
    await new Promise(resolve => backend.close(resolve))
  }
})

test('no shipped product file refers to the fixtures', async () => {
  const found = []
  const walk = async directory => {
    for (const entry of await readdir(directory, { withFileTypes:true })) {
      if (['node_modules', '.next', '.medusa', 'dist'].includes(entry.name)) continue
      const full = path.join(directory, entry.name)
      if (entry.isDirectory()) await walk(full)
      else if (/\.(ts|tsx|js|mjs|json)$/.test(entry.name)) {
        const text = await readFile(full, 'utf8')
        if (/merqloom_fixture|c1-edit-fixture|MERQLOOM_C1_EDIT_FIXTURES/.test(text)) found.push(path.relative(root, full))
      }
    }
  }
  await walk(path.join(root, 'apps'))
  assert.deepEqual(found, [])
})
