// C1-EDIT-1 · the fixture driver, offline: the agent's operations over stand-in sessions, the JSON-lines transport, and the
// driver's per-phase calls against an in-process agent behind a fake `docker exec`.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { adapterPort, agentDirectory, createAgent, createFixtureDriver, loadPg, pgFrom, serve } from './c1-edit-fixture-driver.mjs'
import { faultHookPath, faultHookSource } from './c1-edit-fixtures.mjs'

function session({ name = 'c1_buyer_binding_fresh', rows = {} } = {}) {
  const statements = []
  return {
    statements,
    async query(text, params = []) {
      statements.push({ text:text.replace(/\s+/g, ' ').trim(), params })
      if (text.includes('current_database()')) return { rows:[{ name, marker:'enabled' }] }
      for (const [match, answer] of Object.entries(rows)) if (text.includes(match)) return { rows:typeof answer === 'function' ? answer(params) : answer }
      if (text.includes('from pg_locks')) return { rows:[{ granted:0, waiting:1 }] }
      if (text.includes('count(*)::int as n')) return { rows:[{ n:0 }] }
      return { rows:[] }
    },
  }
}
const fakeAdapter = () => {
  const hidden = new Set()
  return { hidden, counts:{ hidden:0, passed:0 }, listens:0, closed:0,
    async listen() { this.listens += 1; return 'http://0.0.0.0:19100' }, hide(cart) { hidden.add(cart) },
    restore(cart) { hidden.delete(cart) }, async close() { this.closed += 1 } }
}

test('the agent checks both sessions, listens once, finds exactly one fixture line and refuses unknown operations', async () => {
  const adapter = fakeAdapter()
  const one = [{ cart:'cart_1', line:'cali_w', quantity:2 }]
  const handle = createAgent({ client:session({ rows:{ 'join customer cu':one } }), holder:session(), adapter })
  assert.deepEqual(await handle('ready'), { database:'c1_buyer_binding_fresh', adapter:'http://0.0.0.0:19100' })
  await handle('ready')
  assert.equal(adapter.listens, 1)
  assert.deepEqual(await handle('discover', { variant:'Walnut', subject:'r1|c1edit-fixture' }), one[0])
  await assert.rejects(handle('discover', { variant:'Walnut' }), /needs the fixture subject/)
  await assert.rejects(handle('discover', { variant:'Walnut', subject:'r1-c1edit-fixture@example.test' }), /needs the fixture subject/)
  await assert.rejects(handle('nope'), /unknown fixture operation/)
  for (const found of [[], [...one, { ...one[0], cart:'cart_2' }]]) {
    const other = createAgent({ client:session({ rows:{ 'join customer cu':found } }), holder:session(), adapter:fakeAdapter() })
    await assert.rejects(other('discover', { variant:'Walnut', subject:'r1|c1edit-fixture' }), new RegExp(`found ${found.length}`))
  }
  const refused = createAgent({ client:session(), holder:session({ name:'medusa' }), adapter:fakeAdapter() })
  await assert.rejects(refused('ready'), /not a marked disposable database/, 'the holder is checked too')
})

test('the agent hides and restores only through the adapter, reads state, and cleans up everything', async () => {
  const adapter = fakeAdapter()
  const client = session({ rows:{ 'from cart_line_item l left join':[{ quantity:3, keyed:false, generation:2, pending:null, lease_quantity:3,
    used:true, cancelled:false, reason:null }] } })
  const handle = createAgent({ client, holder:session(), adapter })
  await handle('hide', { cartId:'cart_1' })
  assert.ok(adapter.hidden.has('cart_1'))
  adapter.counts.hidden = 2
  assert.deepEqual(await handle('restore', { cartId:'cart_1' }), { hidden:2, passed:0 })
  assert.equal(adapter.hidden.size, 0)
  assert.equal((await handle('state', { cartId:'cart_1', lineId:'cali_w' })).lease_quantity, 3)
  assert.deepEqual(client.statements.at(-1).params, ['cali_w', 'cart_1'])
  await handle('armPending', { cartId:'cart_1', label:'pending' })
  assert.deepEqual(await handle('cleanup'), { ok:true, errors:[] })
  assert.equal(adapter.closed, 1)
  assert.ok(client.statements.some(statement => statement.text === 'drop schema if exists merqloom_fixture cascade'))
})

test('the transport answers each line in order and reports only an error message', async () => {
  const input = new PassThrough(), output = new PassThrough()
  const replies = []
  output.on('data', chunk => replies.push(...String(chunk).split('\n').filter(Boolean).map(line => JSON.parse(line))))
  const served = serve(async (op, args) => { if (op === 'boom') throw new Error('synthetic'); return { op, args } }, input, output)
  input.write('{"id":1,"op":"a","args":{"x":1}}\n{"id":2,"op":"boom"}\nnot json\n')
  input.end()
  await served
  assert.deepEqual(replies, [{ id:1, ok:true, value:{ op:'a', args:{ x:1 } } }, { id:2, ok:false, error:'synthetic' },
    { id:null, ok:false, error:'malformed request' }])
})

// A `docker exec -i … agent` stand-in: the driver's stdin feeds an in-process agent, whose replies come back on stdout.
function fakeDocker(handle) {
  const calls = { exec:[], spawn:[], children:[] }
  const exec = async (args, options) => { calls.exec.push({ args, input:options?.input?.length ?? 0 }); return { status:0, stdout:'' } }
  const spawn = (command, args) => {
    calls.spawn.push([command, ...args])
    const child = new EventEmitter()
    child.stdin = new PassThrough()
    child.stdout = new PassThrough()
    child.stderr = new PassThrough()
    child.kill = () => { child.emit('exit', null) }
    serve(handle, child.stdin, child.stdout).then(() => child.emit('exit', 0))
    calls.children.push(child)
    return child
  }
  return { calls, exec, spawn }
}

test('the driver starts one agent in the backend container and drives every fixture phase in order', async () => {
  const seen = []
  let state = {}
  const handle = async (op, args) => {
    seen.push([op, args])
    if (op === 'ready') return { database:'c1_buyer_binding_fresh', adapter:'http://0.0.0.0:19100' }
    if (op === 'discover') { assert.equal(args.subject, 'r1|c1edit-fixture'); return { cart:'cart_1', line:'cali_w', quantity:2 } }
    if (op === 'pendingFired' || op === 'waitHeld' || op === 'release') return true
    if (op === 'state') return state
    if (op === 'restore') return { hidden:1, passed:5 }
    if (op === 'cleanup') return { ok:true, errors:[] }
    return true
  }
  const docker = fakeDocker(handle)
  const driver = createFixtureDriver({ exec:docker.exec, spawn:docker.spawn })
  assert.deepEqual(driver.sourceFiles(), [{ path:faultHookPath, content:faultHookSource }])
  assert.deepEqual([driver.backendEnv(), driver.storefrontEnv()], [{ MERQLOOM_C1_EDIT_FIXTURES:'yes' }, { MEDUSA_BACKEND_URL:`http://backend:${adapterPort}` }])
  await assert.rejects(driver.start({ backend:'bad name;' }), /backend container name/)
  await driver.start({ backend:'c1e-q-backend-abc' })
  assert.deepEqual(docker.calls.exec.map(call => call.args.at(-1)), [`mkdir -p ${agentDirectory} && cat > ${agentDirectory}/c1-edit-fixtures.mjs`,
    `mkdir -p ${agentDirectory} && cat > ${agentDirectory}/c1-edit-fixture-driver.mjs`])
  assert.ok(docker.calls.exec.every(call => call.input > 1000), 'the files are sent on stdin')
  assert.deepEqual(docker.calls.spawn, [['docker', 'exec', '-i', 'c1e-q-backend-abc', 'node', `${agentDirectory}/c1-edit-fixture-driver.mjs`, 'agent']])
  await assert.rejects(driver.beforePhase('pending'), /fixture-setup did not find the saved cart/)

  const run = async phase => { await driver.beforePhase(phase, { phase, run:'r1' }); await driver.afterPhase(phase, { phase, run:'r1' }) }
  await run('edit')
  await run('fixture-setup')
  assert.deepEqual(driver.fixture(), { cart:'cart_1', line:'cali_w' })
  state = { quantity:3, keyed:false, generation:2, pending:null, lease_quantity:3, used:true, cancelled:false }
  await run('pending')
  await run('unknown')
  await run('other-device')
  state = { quantity:3, keyed:false, generation:2, pending:null, lease_quantity:4, used:false, cancelled:true, reason:'expired' }
  await run('unknown-resolved')
  await run('read-failed')
  await run('visual')
  assert.deepEqual(seen.map(([op]) => op), ['ready', 'discover', 'armPending', 'pendingFired', 'state', 'armUnknown', 'waitHeld', 'waitHeld',
    'release', 'state', 'hide', 'restore'])
  assert.deepEqual(seen.find(([op]) => op === 'armUnknown')[1], { cartId:'cart_1', key:7310001, label:'unknown', holdSeconds:300 })
  assert.deepEqual(await driver.stop(), { ok:true, errors:[] })
  assert.equal(seen.at(-1)[0], 'cleanup')
})

test('a failed post-state check throws a fixed message, and an ended agent fails pending requests at once', async () => {
  let state = { quantity:2, keyed:false, pending:null, lease_quantity:3, used:true }
  const handle = async op => (op === 'ready' ? { database:'c1_buyer_binding_fresh' } : op === 'discover' ? { cart:'cart_1', line:'cali_w', quantity:2 }
    : op === 'state' ? state : op === 'pendingFired' ? false : op === 'cleanup' ? { ok:false, errors:['install: synthetic'] } : true)
  const docker = fakeDocker(handle)
  const driver = createFixtureDriver({ exec:docker.exec, spawn:docker.spawn })
  await driver.start({ backend:'c1e-q-backend-abc' })
  await assert.rejects(driver.afterPhase('fixture-setup', {}), /needs ctx.run/)
  await driver.afterPhase('fixture-setup', { run:'r1' })
  await assert.rejects(driver.afterPhase('pending'), /fixture check failed: the armed refresh failure did not fire/)
  state = { quantity:4, keyed:true, lease_quantity:4, used:false, cancelled:true }
  await assert.rejects(driver.afterPhase('unknown-resolved'), /fixture check failed: the line agrees with the outcome/)
  assert.deepEqual(await driver.stop(), { ok:false, errors:['install: synthetic'] })
  await assert.rejects(driver.beforePhase('read-failed'), /the fixture agent is not running/)

  const silent = createFixtureDriver({ exec:docker.exec, spawn:() => {
    const child = new EventEmitter()
    child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.kill = () => child.emit('exit', null)
    setTimeout(() => child.emit('exit', 1), 20)
    return child
  } })
  await assert.rejects(silent.start({ backend:'c1e-q-backend-abc' }), /the fixture agent exited 1/)
})

test('a copy failure stops the start before any agent runs; importing the driver starts nothing', async () => {
  const spawned = []
  const driver = createFixtureDriver({ exec:async () => ({ status:1 }), spawn:(...args) => { spawned.push(args); throw new Error('unexpected') } })
  await assert.rejects(driver.start({ backend:'c1e-q-backend-abc' }), /copying c1-edit-fixtures\.mjs into the backend exited 1/)
  assert.deepEqual(spawned, [])
  assert.throws(() => createFixtureDriver({}), /needs exec/)
})

test('pg is taken from the storefront package first, as the pinned workspace resolves it', () => {
  assert.equal(pgFrom[0], '/workspace/apps/storefront/package.json')
  const tried = []
  const fake = from => () => { tried.push(from); if (from.includes('storefront')) return { Client:'pg' }; throw new Error('MODULE_NOT_FOUND') }
  assert.deepEqual(loadPg(['/workspace/apps/backend/package.json', '/workspace/apps/storefront/package.json'], fake), { Client:'pg' })
  assert.deepEqual(tried, ['/workspace/apps/backend/package.json', '/workspace/apps/storefront/package.json'])
  assert.throws(() => loadPg(['/nowhere/package.json'], () => () => { throw new Error('x') }), /not resolvable/)
})

// U's review: the edit phase leaves c1edit-owner's saved cart open in the same database. Discovery must pick the fixture
// buyer by binding subject, so a second buyer's open Walnut cart is not counted. A stand-in that applies the query's filters.
test('discovery takes only the fixture buyer by binding subject, with another buyer’s open cart present', async () => {
  const carts = [
    { cart:'cart_owner', line:'cali_o', quantity:2, subject:'r1|c1edit-owner', revoked:false },
    { cart:'cart_fix', line:'cali_f', quantity:2, subject:'r1|c1edit-fixture', revoked:false },
    { cart:'cart_old', line:'cali_x', quantity:2, subject:'r0|c1edit-fixture', revoked:false },
    { cart:'cart_rev', line:'cali_r', quantity:2, subject:'r2|c1edit-fixture', revoked:true },
  ]
  let text = ''
  const client = session({ rows:{ 'join customer cu':(params) => carts.filter(c => c.subject === params[1] && !c.revoked)
    .map(({ cart, line, quantity }) => ({ cart, line, quantity })) } })
  const original = client.query
  client.query = async (sql, params) => { if (sql.includes('join customer cu')) text = sql; return original(sql, params) }
  const handle = createAgent({ client, holder:session(), adapter:fakeAdapter() })
  assert.deepEqual(await handle('discover', { variant:'Walnut', subject:'r1|c1edit-fixture' }), { cart:'cart_fix', line:'cali_f', quantity:2 })
  assert.match(text, /join buyer_binding b on b\.customer_id = cu\.id and b\.subject = \$2 and b\.revoked_at is null and b\.deleted_at is null/)
  assert.doesNotMatch(text, /email/, 'never by email')
  await assert.rejects(handle('discover', { variant:'Walnut', subject:'r2|c1edit-fixture' }), /found 0/, 'a revoked binding is not the fixture')
})
