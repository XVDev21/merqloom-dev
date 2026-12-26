// DX-P · the public submit route, the storefront handler and the operator command against the real backend and database.
// Runs inside scripts/dx-a-runner.mjs --supplier. DXP_STATE says which servers were started: off (without the flag), on,
// or after (on, once the browser journeys have run).
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { connect } from './c6-fixtures.mjs'

const state = process.env.DXP_STATE
const api = 'http://127.0.0.1:19001/store/supplier-application'
const store = 'http://127.0.0.1:8000'
const key = JSON.parse(readFileSync('/tmp/c6-fixture.json', 'utf8')).defaultKey
const valid = changes => ({ requestKey:randomUUID(), businessName:'Synthetic Supply Co', contactName:'Test Person',
  contactEmail:'dxp-api@example.test', country:'Philippines', categories:'Desk accessories',
  fulfilment:'We hold stock and ship in two days.', message:'', consent:true, ...changes })
const post = (body, headers = { 'x-publishable-api-key':key }) => fetch(api, { method:'POST',
  headers:{ 'content-type':'application/json', ...headers }, body:typeof body === 'string' ? body : JSON.stringify(body) })
const rows = async email => {
  const db = await connect()
  try { return (await db.query('select * from supplier_application where contact_email=$1 order by created_at', [email])).rows }
  finally { await db.end() }
}
const private_ = response => assert.equal(response.headers.get('cache-control'), 'private, no-store')
const command = (values, flag = 'yes') => execFileSync('pnpm', ['--dir', 'apps/backend', 'exec', 'medusa', 'exec',
  './src/scripts/supplier-application.ts'], { encoding:'utf8', stdio:['ignore', 'pipe', 'pipe'], timeout:300_000,
  env:{ ...process.env, MERQLOOM_SUPPLIER_APPLICATION_PROOF:flag, ...values } })
// The command's own line is the last JSON one that is not the logger's. The safe logger hides error text, so a refusal
// is seen as a failed exit that changed nothing.
const answer = output => JSON.parse(output.split('\n').filter(line => /^[[{]/.test(line) && !line.startsWith('{"event"')).at(-1))

test('without the flag every request is an empty private 404 and the command refuses', { skip:state !== 'off' }, async () => {
  for (const request of [() => post(valid()), () => post('x'.repeat(20 * 1024)), () => post('{'),
    () => fetch(api, { headers:{ 'x-publishable-api-key':key } })]) {
    const response = await request()
    assert.equal(response.status, 404)
    assert.equal(await response.text(), '')
    private_(response)
  }
  assert.deepEqual(await rows('dxp-api@example.test'), [])
  assert.throws(() => command({ MERQLOOM_SUPPLIER_ACTION:'list' }, ''), { status:1 })
})

test('the route stores once, refuses with fixed codes and keeps every answer private', { skip:state !== 'on' }, async () => {
  assert.equal((await post(valid(), {})).status, 400, 'a publishable key is required')
  const first = valid()
  for (let send = 0; send < 2; send++) {
    const response = await post(first)
    assert.equal(response.status, 200)
    private_(response)
    assert.deepEqual(await response.json(), { status:'received' })
  }
  const copy = await post({ ...first, requestKey:randomUUID() })
  assert.equal(copy.status, 200)
  assert.deepEqual(await copy.json(), { status:'received' })
  const cases = [[{ ...first, message:'changed' }, 409, { code:'REQUEST_REUSED' }],
    [valid({ consent:false }), 400, { code:'INVALID', fields:['consent'] }],
    [{ ...valid(), extra:'x' }, 400, { code:'INVALID', fields:['form'] }],
    ['{"requestKey":', 400, { code:'INVALID', fields:['form'] }],
    [JSON.stringify(valid()) + ' '.repeat(16 * 1024), 413, { code:'TOO_LARGE' }]]
  for (const [body, status, expected] of cases) {
    const response = await post(body)
    assert.equal(response.status, status)
    private_(response)
    assert.deepEqual(await response.json(), expected)
  }
  assert.equal((await post(JSON.stringify(valid({ requestKey:first.requestKey })) + ' '.repeat(12 * 1024))).status, 200, 'under the cap')
  assert.equal((await rows('dxp-api@example.test')).length, 1)
})

test('the storefront handler carries a form into one stored row, a resend included', { skip:state !== 'on' }, async () => {
  const form = { ...valid({ contactEmail:'dxp-form@example.test', fulfilment:'We hold stock.\r\nWe ship in two days.' }), consent:'yes' }
  const send = origin => fetch(store + '/start/supplier/apply/action', { method:'POST', redirect:'manual',
    headers:{ origin, 'content-type':'application/x-www-form-urlencoded' }, body:new URLSearchParams(form).toString() })
  assert.equal((await send('https://elsewhere.example.test')).status, 403)
  const response = await send(store)
  assert.equal(response.status, 303)
  assert.match(response.headers.get('location'), /\/start\/supplier\/apply\?sent=1$/)
  private_(response)
  assert.match((await send(store)).headers.get('location'), /\?sent=1$/, 'the same form sent twice is confirmed')
  const stored = await rows('dxp-form@example.test')
  assert.equal(stored.length, 1)
  const [row] = stored
  assert.equal(row.fulfilment, 'We hold stock.\nWe ship in two days.')
  assert.equal(row.status, 'received')
})

test('the operator command lists, shows and answers an application', { skip:state !== 'on' }, async () => {
  const [row] = await rows('dxp-api@example.test')
  const run = (action, revision) => answer(command({ MERQLOOM_SUPPLIER_ACTION:action, MERQLOOM_SUPPLIER_ID:row.id,
    MERQLOOM_SUPPLIER_REVISION:revision }))
  const listed = answer(command({ MERQLOOM_SUPPLIER_ACTION:'list' }))
  assert.ok(listed.some(item => item.id === row.id) && listed.every(item => !('contactEmail' in item)))
  assert.equal(run('show').contactEmail, 'dxp-api@example.test')
  assert.deepEqual(run('contacted', '1'), { id:row.id, result:'applied' })
  assert.deepEqual(run('contacted', '1'), { id:row.id, result:'repeated' })
  assert.throws(() => run('accept', '1'), { status:1 })
  assert.equal((await rows('dxp-api@example.test'))[0].revision, 2, 'a stale step changes nothing')
  assert.deepEqual(run('accept', '2'), { id:row.id, result:'applied' })
  assert.equal((await rows('dxp-api@example.test'))[0].status, 'accepted')
})

test('the browser journeys stored one row each', { skip:state !== 'after' }, async () => {
  assert.equal((await rows('dxp-keyboard@example.test')).length, 1)
  assert.equal((await rows('dxp-nojs@example.test')).length, 1)
})
