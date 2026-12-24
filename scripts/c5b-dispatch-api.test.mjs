import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'

// C5b-0-S (docs/handoffs/C5B-0-PAYMENT-DISPATCH.md, D1 to D7).
//
// Stage `unit` (the default, no C5B_STAGE) is offline: no stack, no network, no clock. Every module under test is loaded per call
// inside its test, so a missing module fails that test by name and never crashes the file at load (the strict red relies on this).
// Stage `api` runs under the C5b-0-T runner against a booted backend on the disposable mq_c5b database, one boot per C5B_CASE.
const stage = process.env.C5B_STAGE ?? 'unit'

process.env.TS_NODE_PROJECT = new URL('../apps/backend/tsconfig.json', import.meta.url).pathname
const require = createRequire(new URL('../apps/backend/package.json', import.meta.url))
require('ts-node/register/transpile-only')
const profileModule = () => require('./src/modules/proof-profile.ts')
const paymentGate = () => require('./src/modules/supplier/proof-payment-gate.ts')
const routingTarget = () => require('./src/modules/supplier/routing-proof-target.ts')
const c4Gate = () => require('./src/modules/payment-proof/gate.ts')
const backendSource = path => readFileSync(new URL(`../apps/backend/src/${path}`, import.meta.url), 'utf8')

const SYSTEM = 'pp_system_default'
const MQSIM = 'pp_mq-sim_mq-sim'
const C4_MARKER = 'merqloom.c4_payment=enabled'
const C5B_MARKER = 'merqloom.c5b_dispatch=enabled'
const URL_C5B = 'postgres://fixture:invalid@127.0.0.1:5432/mq_c5b'
const REQUIRED = {
  MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'yes', MERQLOOM_C4_PAYMENT_PROOF: 'yes', MERQLOOM_MQ203A_DISPOSABLE: 'yes',
  MERQLOOM_SUPPLIER_ROUTING_PROOF: 'true', MERQLOOM_SUPPLIER_DISPATCH_PROOF: 'true',
  MQ203A_PROOF_DATABASE_URL: URL_C5B, DATABASE_URL: URL_C5B,
}
const without = (env, name) => Object.fromEntries(Object.entries(env).filter(([key]) => key !== name))

if (stage === 'unit') {
  test('allowedDatabases returns the base name alone, and adds mq_c5b only for the exact flag value yes (D1)', () => {
    const { allowedDatabases } = profileModule()
    assert.deepEqual(allowedDatabases('mq203a_proof', {}), ['mq203a_proof'])
    assert.deepEqual(allowedDatabases('mq_c4', {}), ['mq_c4'])
    for (const value of ['true', 'YES', '1', '', 'no', ' yes']) {
      assert.deepEqual(allowedDatabases('mq_c4', {MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: value}), ['mq_c4'], `flag value ${JSON.stringify(value)}`)
    }
    assert.deepEqual(allowedDatabases('mq203a_proof', {MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'yes'}), ['mq203a_proof', 'mq_c5b'])
    assert.deepEqual(allowedDatabases('mq_c4', {MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'yes'}), ['mq_c4', 'mq_c5b'])
  })

  test('the profile constants are the contract literals', () => {
    const profile = profileModule()
    assert.equal(profile.COMBINED_FLAG, 'MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF')
    assert.equal(profile.COMBINED_DATABASE, 'mq_c5b')
    assert.equal(profile.C4_MARKER, C4_MARKER)
    assert.equal(profile.C5B_MARKER, C5B_MARKER)
    assert.equal(profile.combinedRequested({MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'yes'}), true)
    assert.equal(profile.combinedRequested({MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'true'}), false)
    assert.equal(profile.combinedRequested({}), false)
  })

  test('missingFlags names every required flag that is absent, wrong or mismatched, in a fixed order (D1)', () => {
    const { missingFlags } = profileModule()
    assert.deepEqual(missingFlags(REQUIRED), [])
    for (const name of Object.keys(REQUIRED).filter(key => key !== 'DATABASE_URL')) {
      assert.deepEqual(missingFlags(without(REQUIRED, name)), [name], `${name} removed`)
    }
    assert.deepEqual(missingFlags({...REQUIRED, MERQLOOM_C4_PAYMENT_PROOF: 'true'}), ['MERQLOOM_C4_PAYMENT_PROOF'], 'C4 flag is exactly yes')
    assert.deepEqual(missingFlags({...REQUIRED, MERQLOOM_SUPPLIER_ROUTING_PROOF: 'yes'}), ['MERQLOOM_SUPPLIER_ROUTING_PROOF'], 'routing flag is exactly true')
    assert.deepEqual(missingFlags({...REQUIRED, DATABASE_URL: URL_C5B.replace('/mq_c5b', '/mq_c5b_other')}), ['MQ203A_PROOF_DATABASE_URL'], 'the two URLs must match')
    assert.deepEqual(missingFlags({...REQUIRED, DATABASE_URL: undefined}), ['MQ203A_PROOF_DATABASE_URL'])
    assert.deepEqual(missingFlags({}), Object.keys(REQUIRED).filter(key => key !== 'DATABASE_URL'))
  })

  test('decideProfile: default without the flag or off mq_c5b, combined only when everything holds, otherwise refused (fail closed, D1)', () => {
    const { decideProfile } = profileModule()
    const all = {c4Marker: true, c5bMarker: true}
    for (const [env, database] of [
      [{}, 'mq203a_proof'], [{}, 'mq_c4'], [{}, 'mq_c5b'], [{MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'true'}, 'mq_c5b'],
      [REQUIRED, 'mq203a_proof'], [REQUIRED, 'mq_c4'], [REQUIRED, 'mq_c5b_other'], [REQUIRED, 'merqloom'],
    ]) assert.equal(decideProfile({env, database, ...all}), 'default', `${JSON.stringify(database)} ${Object.keys(env).length} vars`)
    assert.equal(decideProfile({env: REQUIRED, database: 'mq_c5b', ...all}), 'combined')
    for (const name of Object.keys(REQUIRED).filter(key => key !== 'DATABASE_URL')) {
      assert.equal(decideProfile({env: without(REQUIRED, name), database: 'mq_c5b', ...all}), name === 'MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF' ? 'default' : 'refused', `${name} removed`)
    }
    assert.equal(decideProfile({env: REQUIRED, database: 'mq_c5b', c4Marker: false, c5bMarker: true}), 'refused', 'C4 marker missing')
    assert.equal(decideProfile({env: REQUIRED, database: 'mq_c5b', c4Marker: true, c5bMarker: false}), 'refused', 'c5b marker missing')
    assert.equal(decideProfile({env: REQUIRED, database: 'mq_c5b', c4Marker: false, c5bMarker: false}), 'refused', 'both markers missing')
  })

  test('the resolver asks the database nothing when the flag is off or the URL is not mq_c5b, so flag-off behaviour cannot change (D1)', async () => {
    const { createProfileResolver } = profileModule()
    let calls = 0
    const query = async () => { calls += 1; return [] }
    assert.equal(await createProfileResolver(query, {})(), 'default')
    assert.equal(await createProfileResolver(query, {...REQUIRED, MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: undefined})(), 'default')
    assert.equal(await createProfileResolver(query, {...REQUIRED, DATABASE_URL: 'postgres://x:y@127.0.0.1:5432/mq203a_proof'})(), 'default')
    assert.equal(calls, 0)
  })

  test('the resolver reads the connected database and both database-level markers, caches only combined, retries a refusal and never throws (D1)', async () => {
    const { createProfileResolver } = profileModule()
    const world = {database: 'mq_c5b', markers: new Set([C4_MARKER])}
    const seen = []
    const query = async (sql, params = []) => {
      seen.push({sql, params})
      if (/pg_db_role_setting/.test(sql)) { assert.match(sql, /setrole = 0/); return [{ok: world.markers.has(params[0])}] }
      assert.match(sql, /current_database\(\) as database/)
      return [{database: world.database}]
    }
    const resolve = createProfileResolver(query, REQUIRED)
    assert.equal(await resolve(), 'refused', 'the c5b marker is missing')
    world.markers.add(C5B_MARKER)
    assert.equal(await resolve(), 'combined', 'a refusal is asked again, so adding the marker takes effect')
    const afterCombined = seen.length
    assert.equal(await resolve(), 'combined')
    assert.equal(seen.length, afterCombined, 'combined is cached for the life of the process')
    assert.ok(seen.every(({params}) => params.every(value => !Array.isArray(value))), 'no array binding (Medusa inlines parameters)')
    world.database = 'mq_c5b_other'
    assert.equal(await createProfileResolver(query, REQUIRED)(), 'refused', 'a connected database that is not mq_c5b is refused, whatever the URL says')
    world.database = 'mq_c5b'
    assert.equal(await createProfileResolver(async () => { throw new Error('connection lost') }, REQUIRED)(), 'refused', 'a failed query is never a yes')
    assert.equal(await createProfileResolver(async () => [], REQUIRED)(), 'refused', 'no row is a no')
    assert.equal(await createProfileResolver(async (sql) => /pg_db_role_setting/.test(sql) ? [{ok: 'true'}] : [{database: 'mq_c5b'}], REQUIRED)(), 'refused', 'only boolean true counts')
  })

  test('combinedEnvironment is the synchronous check used to switch the subscriber and job files (D1, D4)', () => {
    const { combinedEnvironment } = profileModule()
    assert.equal(combinedEnvironment(REQUIRED), true)
    assert.equal(combinedEnvironment({}), false)
    for (const name of Object.keys(REQUIRED).filter(key => key !== 'DATABASE_URL')) assert.equal(combinedEnvironment(without(REQUIRED, name)), false, `${name} removed`)
    assert.equal(combinedEnvironment({...REQUIRED, DATABASE_URL: URL_C5B.replace('/mq_c5b', '/mq203a_proof'), MQ203A_PROOF_DATABASE_URL: URL_C5B.replace('/mq_c5b', '/mq203a_proof')}), false)
    assert.equal(combinedEnvironment({...REQUIRED, DATABASE_URL: 'not a url', MQ203A_PROOF_DATABASE_URL: 'not a url'}), false)
  })

  test('requireProofDatabase accepts mq_c5b only under the combined flag, and every other result is unchanged (D1, flag-off literals)', () => {
    const { proofDatabase, proofDatabaseNames, requireProofDatabase } = routingTarget()
    const base = {MERQLOOM_MQ203A_DISPOSABLE: 'yes', MERQLOOM_SUPPLIER_ROUTING_PROOF: 'true'}
    const legacy = 'postgres://fixture:invalid@127.0.0.1:5432/mq203a_proof'
    assert.equal(proofDatabase, 'mq203a_proof')
    assert.deepEqual(proofDatabaseNames({}), ['mq203a_proof'])
    assert.deepEqual(proofDatabaseNames({MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'yes'}), ['mq203a_proof', 'mq_c5b'])
    assert.equal(requireProofDatabase({...base, MQ203A_PROOF_DATABASE_URL: legacy, DATABASE_URL: legacy}).pathname, '/mq203a_proof')
    assert.equal(requireProofDatabase({...base, MQ203A_PROOF_DATABASE_URL: legacy, DATABASE_URL: legacy, MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'yes'}).pathname, '/mq203a_proof')
    const c5b = {...base, MQ203A_PROOF_DATABASE_URL: URL_C5B, DATABASE_URL: URL_C5B}
    assert.throws(() => requireProofDatabase(c5b), /dedicated/, 'mq_c5b is refused without the flag')
    assert.throws(() => requireProofDatabase({...c5b, MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'true'}), /dedicated/, 'only the exact value yes')
    assert.equal(requireProofDatabase({...c5b, MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'yes'}).pathname, '/mq_c5b')
    assert.throws(() => requireProofDatabase({...c5b, MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'yes', MQ203A_PROOF_DATABASE_URL: URL_C5B.replace('/mq_c5b', '/mq_c5b_other'), DATABASE_URL: URL_C5B.replace('/mq_c5b', '/mq_c5b_other')}), /dedicated/)
    assert.throws(() => requireProofDatabase({...c5b, MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'yes', DATABASE_URL: legacy}), /URLs must match/)
  })

  test('the MQ-203 feature flags follow the allowlist through the process environment and nothing else changes (D1)', () => {
    const keys = Object.keys(REQUIRED).concat('MERQLOOM_SUPPLIER_MERCHANT_RETRY_PROOF')
    const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]))
    const apply = env => { for (const key of keys) { if (env[key] === undefined) delete process.env[key]; else process.env[key] = env[key] } }
    try {
      const { supplierDispatchProofEnabled, supplierRoutingProofEnabled } = routingTarget()
      apply({...REQUIRED, MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: undefined})
      assert.equal(supplierRoutingProofEnabled(), false, 'mq_c5b without the combined flag')
      assert.equal(supplierDispatchProofEnabled(), false)
      apply(REQUIRED)
      assert.equal(supplierRoutingProofEnabled(), true)
      assert.equal(supplierDispatchProofEnabled(), true)
      const legacy = 'postgres://fixture:invalid@127.0.0.1:5432/mq203a_proof'
      apply({...REQUIRED, MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: undefined, DATABASE_URL: legacy, MQ203A_PROOF_DATABASE_URL: legacy})
      assert.equal(supplierRoutingProofEnabled(), true, 'the legacy database is untouched')
    } finally { apply(saved) }
  })

  test('c4ProofDatabase accepts mq_c5b only under the combined flag, and mq_c4 as before (D1)', () => {
    const { c4ProofDatabase } = c4Gate()
    const url = name => ({DATABASE_URL: `postgres://fixture:invalid@127.0.0.1:5432/${name}`})
    assert.equal(c4ProofDatabase(url('mq_c4')), true)
    assert.equal(c4ProofDatabase(url('mq_c5b')), false)
    assert.equal(c4ProofDatabase({...url('mq_c5b'), MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'true'}), false)
    assert.equal(c4ProofDatabase({...url('mq_c5b'), MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'yes'}), true)
    assert.equal(c4ProofDatabase({...url('mq_c4'), MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'yes'}), true)
    assert.equal(c4ProofDatabase({...url('mq_c5b_other'), MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'yes'}), false)
    assert.equal(c4ProofDatabase({...url('mq203a_proof'), MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'yes'}), false)
    assert.equal(c4ProofDatabase({}), false)
  })

  test('the C4 marker query is byte-identical without the flag and compares against the allowlist with it, never against itself (D1)', () => {
    const { MARKER_SQL, c4MarkerQuery } = c4Gate()
    assert.deepEqual(c4MarkerQuery({}), {sql: MARKER_SQL, params: ['mq_c4', C4_MARKER]})
    assert.deepEqual(c4MarkerQuery({MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'true'}), {sql: MARKER_SQL, params: ['mq_c4', C4_MARKER]})
    const wide = c4MarkerQuery({MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'yes'})
    assert.match(wide.sql, /current_database\(\) in \(\?, \?\)/)
    assert.match(wide.sql, /pg_db_role_setting/)
    assert.doesNotMatch(wide.sql, /current_database\(\)\s*=\s*current_database\(\)/)
    assert.deepEqual(wide.params, ['mq_c4', 'mq_c5b', C4_MARKER])
    assert.ok(wide.params.every(value => !Array.isArray(value)))
  })

  test('the C4 migration guard SQL is unchanged without the flag and allows mq_c5b with it (D1, merged-file edit)', () => {
    const { migrationGuardSql } = c4Gate()
    const flat = text => text.replace(/\s+/g, ' ').trim()
    assert.equal(flat(migrationGuardSql({})), flat(`do $$ begin
      if current_database() <> 'mq_c4' or not exists (
        select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
        where d.datname = current_database() and s.setrole = 0 and 'merqloom.c4_payment=enabled' = any(s.setconfig)
      ) then
        raise exception 'Payment proof migration requires the verified disposable proof database';
      end if;
    end $$`))
    assert.equal(migrationGuardSql({MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'true'}), migrationGuardSql({}))
    const wide = flat(migrationGuardSql({MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF: 'yes'}))
    assert.match(wide, /current_database\(\) not in \('mq_c4', 'mq_c5b'\)/)
    assert.match(wide, /'merqloom\.c4_payment=enabled' = any\(s\.setconfig\)/)
  })

  test('no guard still compares a bare database name, and the migration and fixture use the shared helpers (D1)', () => {
    const ownership = backendSource('modules/supplier/proof-ownership.ts')
    const requests = backendSource('api/admin/supplier/requests.ts')
    const fixture = backendSource('scripts/mq203a-routing-fixture.ts')
    const migration = backendSource('modules/payment-proof/migrations/Migration20261224200000.ts')
    assert.doesNotMatch(ownership, /database\s*!==\s*proofDatabase/)
    assert.match(ownership, /proofDatabaseNames/)
    assert.doesNotMatch(requests, /===\s*proofDatabase/)
    assert.match(requests, /proofDatabaseNames/)
    assert.doesNotMatch(fixture, /assert\.equal\(rows\[0\]\?\.database,\s*proofDatabase/)
    assert.match(fixture, /proofDatabaseNames/)
    assert.doesNotMatch(migration, /<>\s*'mq_c4'/)
    assert.match(migration, /migrationGuardSql/)
  })

  // The predicates below are the golden tables. `default` rows are the literal results of the MQ-203 code on main (proof-checkout.ts
  // matchesCartPayment, pendingAuthorization, requireAuthorizedOrder and the payment part of verifiedOrderState); they must never change.
  const state = (over = {}) => ({
    collection_id: 'paycol_1', collection_status: 'authorized', collection_amount: '25', collection_currency: 'usd',
    status: 'authorized', session_amount: '25', session_currency: 'usd', session_provider: SYSTEM,
    payment_id: 'pay_1', payment_amount: '25', payment_currency: 'usd', payment_collection_id: 'paycol_1', payment_provider: SYSTEM,
    canceled_at: null, captured_at: null, ...over,
  })
  const simState = (over = {}) => state({session_provider: MQSIM, payment_provider: MQSIM, ...over})
  const cart = {currency_code: 'usd', total: 25}
  const order = {status: 'pending', currency_code: 'usd', total: 25}

  test('matchesCartPayment, default: exactly today (system provider, same currency, positive total, equal amounts)', () => {
    const { matchesCartPayment } = paymentGate()
    const table = [
      [state(), true], [simState(), false], [state({session_provider: 'pp_other'}), false],
      [state({session_amount: '24'}), false], [state({collection_amount: '26'}), false],
      [state({session_currency: 'php'}), false], [state({collection_currency: 'php'}), false],
    ]
    for (const [row, expected] of table) assert.equal(matchesCartPayment('default', cart, row), expected, JSON.stringify(row))
    assert.equal(matchesCartPayment('default', {currency_code: 'usd', total: 0}, state({session_amount: '0', collection_amount: '0'})), false)
  })

  test('matchesCartPayment, combined: also the mq-sim session, with the same amount and currency rules; refused matches nothing (D3)', () => {
    const { matchesCartPayment } = paymentGate()
    assert.equal(matchesCartPayment('combined', cart, state()), true)
    assert.equal(matchesCartPayment('combined', cart, simState()), true)
    assert.equal(matchesCartPayment('combined', cart, simState({session_amount: '24'})), false)
    assert.equal(matchesCartPayment('combined', cart, simState({collection_currency: 'php'})), false)
    assert.equal(matchesCartPayment('combined', cart, state({session_provider: 'pp_other'})), false)
    assert.equal(matchesCartPayment('refused', cart, state()), false)
    assert.equal(matchesCartPayment('refused', cart, simState()), false)
  })

  test('pendingAuthorization, default: exactly today (a pending session with no payment row)', () => {
    const { pendingAuthorization } = paymentGate()
    assert.equal(pendingAuthorization('default', state({status: 'pending', payment_id: null})), true)
    assert.equal(pendingAuthorization('default', simState({status: 'pending', payment_id: null})), true, 'the old rule never looked at the provider here')
    assert.equal(pendingAuthorization('default', state()), false)
    assert.equal(pendingAuthorization('default', state({status: 'pending'})), false)
    assert.equal(pendingAuthorization('default', state({status: 'authorized', payment_id: null})), false)
  })

  test('pendingAuthorization, combined: an unpaid mq-sim session, or an authorized or captured one with its payment (webhook first); system default as today (D3)', () => {
    const { pendingAuthorization } = paymentGate()
    for (const status of ['pending', 'pending_authorization']) assert.equal(pendingAuthorization('combined', simState({status, payment_id: null})), true, status)
    for (const status of ['authorized', 'captured']) assert.equal(pendingAuthorization('combined', simState({status})), true, `${status} with payment`)
    assert.equal(pendingAuthorization('combined', simState({status: 'authorized', payment_id: null})), false, 'authorized needs its payment row')
    assert.equal(pendingAuthorization('combined', simState({status: 'pending'})), false, 'pending with a payment row is inconsistent')
    for (const status of ['canceled', 'error', 'requires_more']) assert.equal(pendingAuthorization('combined', simState({status, payment_id: null})), false, status)
    assert.equal(pendingAuthorization('combined', state({status: 'pending', payment_id: null})), true)
    assert.equal(pendingAuthorization('combined', state()), false, 'system default keeps the old rule')
    assert.equal(pendingAuthorization('refused', simState({status: 'pending', payment_id: null})), false)
  })

  test('orderPaymentReady, default: exactly today (pending order, authorized session with payment, authorized collection, not cancelled)', () => {
    const { orderPaymentReady } = paymentGate()
    const table = [
      [order, state(), true], [order, simState(), true],
      [{...order, status: 'canceled'}, state(), false], [{...order, status: 'completed'}, state(), false],
      [order, state({payment_id: null}), false], [order, state({status: 'pending'}), false], [order, state({status: 'captured'}), false],
      [order, state({collection_status: 'completed'}), false], [order, state({collection_status: 'awaiting'}), false],
      [order, state({canceled_at: '2026-12-24T00:00:00Z'}), false],
    ]
    for (const [o, row, expected] of table) assert.equal(orderPaymentReady('default', o, row), expected, `${o.status} ${row.status} ${row.collection_status}`)
  })

  test('orderPaymentReady, combined mq-sim: unpaid, authorized and captured orders pass; a cancelled order or payment never does (D3, B1)', () => {
    const { orderPaymentReady } = paymentGate()
    for (const collection_status of ['not_paid', 'awaiting']) {
      for (const status of ['pending', 'pending_authorization']) {
        assert.equal(orderPaymentReady('combined', order, simState({payment_id: null, status, collection_status})), true, `unpaid ${status} ${collection_status}`)
      }
    }
    assert.equal(orderPaymentReady('combined', order, simState({payment_id: null, status: 'pending', collection_status: 'canceled'})), false)
    assert.equal(orderPaymentReady('combined', order, simState({payment_id: null, status: 'pending', collection_status: 'authorized'})), false)
    assert.equal(orderPaymentReady('combined', order, simState()), true, 'authorized')
    assert.equal(orderPaymentReady('combined', order, simState({status: 'captured', collection_status: 'completed'})), true, 'captured')
    assert.equal(orderPaymentReady('combined', order, simState({status: 'authorized', collection_status: 'completed'})), true, 'captured, session still authorized')
    assert.equal(orderPaymentReady('combined', order, simState({collection_status: 'canceled'})), false)
    assert.equal(orderPaymentReady('combined', order, simState({collection_status: 'failed'})), false)
    assert.equal(orderPaymentReady('combined', order, simState({canceled_at: '2026-12-24T00:00:00Z'})), false)
    assert.equal(orderPaymentReady('combined', {...order, status: 'canceled'}, simState({status: 'captured', collection_status: 'completed'})), false, 'a cancelled order stays out although C4 derives verified')
    assert.equal(orderPaymentReady('combined', {...order, status: 'completed'}, simState()), false)
    assert.equal(orderPaymentReady('combined', order, simState({status: 'canceled'})), false)
    assert.equal(orderPaymentReady('combined', order, state()), true, 'system default keeps the old rule')
    assert.equal(orderPaymentReady('combined', order, state({collection_status: 'completed'})), false)
    assert.equal(orderPaymentReady('refused', order, simState()), false)
  })

  const conflictInput = (over = {}) => ({payment: state(), collectionPaymentIds: ['pay_1'], hasCapture: false, order, ...over})

  test('paymentConflict, default: exactly today (one payment, no capture, system provider, same collection, currency and total)', () => {
    const { paymentConflict } = paymentGate()
    const table = [
      [conflictInput(), false],
      [conflictInput({hasCapture: true}), true],
      [conflictInput({payment: state({captured_at: '2026-12-24T00:00:00Z'})}), true],
      [conflictInput({payment: simState()}), true],
      [conflictInput({payment: state({payment_amount: '24'})}), true],
      [conflictInput({payment: state({payment_currency: 'php'})}), true],
      [conflictInput({payment: state({payment_collection_id: 'paycol_2'})}), true],
      [conflictInput({collectionPaymentIds: ['pay_1', 'pay_2']}), true],
      [conflictInput({collectionPaymentIds: ['pay_9']}), true],
      [conflictInput({payment: state({payment_id: null}), collectionPaymentIds: []}), false],
      [conflictInput({payment: state({payment_id: null}), collectionPaymentIds: ['pay_1']}), true],
    ]
    table.forEach(([input, expected], index) => assert.equal(paymentConflict('default', input), expected, `row ${index}`))
  })

  test('paymentConflict, combined mq-sim: captures and refunds are normal, anything inconsistent still conflicts; system default as today (D3)', () => {
    const { paymentConflict } = paymentGate()
    const sim = (over = {}) => conflictInput({payment: simState(), ...over})
    assert.equal(paymentConflict('combined', sim()), false, 'authorized')
    assert.equal(paymentConflict('combined', sim({hasCapture: true})), false, 'a capture is expected')
    assert.equal(paymentConflict('combined', sim({hasCapture: true, payment: simState({captured_at: '2026-12-24T00:00:00Z'})})), false)
    assert.equal(paymentConflict('combined', sim({payment: simState({payment_provider: SYSTEM})})), true, 'a payment from another provider on an mq-sim session')
    assert.equal(paymentConflict('combined', sim({payment: simState({payment_amount: '24'})})), true)
    assert.equal(paymentConflict('combined', sim({payment: simState({payment_currency: 'php'})})), true)
    assert.equal(paymentConflict('combined', sim({payment: simState({payment_collection_id: 'paycol_2'})})), true)
    assert.equal(paymentConflict('combined', sim({collectionPaymentIds: ['pay_1', 'pay_2']})), true)
    assert.equal(paymentConflict('combined', sim({payment: simState({payment_id: null}), collectionPaymentIds: []})), false, 'unpaid')
    assert.equal(paymentConflict('combined', sim({payment: simState({payment_id: null}), collectionPaymentIds: ['pay_1']})), true)
    assert.equal(paymentConflict('combined', conflictInput({hasCapture: true})), true, 'a system-default capture still conflicts')
    assert.equal(paymentConflict('combined', conflictInput()), false)
    assert.equal(paymentConflict('refused', sim()), true, 'refused is always a conflict')
  })

  test('preflightPaymentConflict (sequence 6): combined refuses a collection that already holds another or a cancelled payment; default never does', () => {
    const { preflightPaymentConflict } = paymentGate()
    const fresh = simState({status: 'pending', payment_id: null})
    // Observed shape: the webhook-first capture was refunded and the session recreated, so the new session is pending with no payment
    // while the old payment is still in the collection.
    assert.equal(preflightPaymentConflict('combined', fresh, ['pay_old']), true)
    assert.equal(preflightPaymentConflict('combined', fresh, []), false)
    assert.equal(preflightPaymentConflict('combined', simState(), ['pay_1']), false, 'its own payment')
    assert.equal(preflightPaymentConflict('combined', simState(), ['pay_1', 'pay_old']), true)
    assert.equal(preflightPaymentConflict('combined', simState({canceled_at: '2026-12-24T00:00:00Z'}), ['pay_1']), true, 'a cancelled payment')
    assert.equal(preflightPaymentConflict('combined', state({status: 'pending', payment_id: null}), ['pay_old']), true)
    assert.equal(preflightPaymentConflict('default', fresh, ['pay_old']), false, 'default keeps the old preflight')
    assert.equal(preflightPaymentConflict('refused', fresh, []), true)
  })

  test('proofOrderTotal (sequence 11): combined mq-sim uses the cart total, which an admin refund does not change; everything else keeps the order total', () => {
    const { proofOrderTotal } = paymentGate()
    const refunded = {status: 'pending', currency_code: 'usd', total: 0}
    assert.equal(proofOrderTotal('combined', simState(), refunded, {total: 12}), 12)
    assert.equal(proofOrderTotal('combined', state(), refunded, {total: 12}), 0, 'system default unchanged')
    assert.equal(proofOrderTotal('default', simState(), refunded, {total: 12}), 0)
    assert.equal(proofOrderTotal('default', state(), {...refunded, total: 12}, {total: 12}), 12)
    assert.equal(proofOrderTotal('refused', simState(), refunded, {total: 12}), 0)
  })

  const facts = (over = {}) => ({
    orderCanceled: false, paymentCanceled: false, collectionCanceled: false, paymentExists: true, captured: '25', refunded: '0',
    acceptedStrong: true, acceptedFailed: false, ...over,
  })

  test('evaluatePaymentGate (D2, Xyrel: keep capture): captured total at least the session amount, no succeeded refund, one mq-sim session, not cancelled', () => {
    const { evaluatePaymentGate } = paymentGate()
    const ok = {ok: true, code: null}
    const no = {ok: false, code: 'PAYMENT_NOT_VERIFIED'}
    const table = [
      ['fully captured', {sessionIds: ['s1'], sessionAmount: '25', facts: facts()}, ok],
      ['over captured', {sessionIds: ['s1'], sessionAmount: '25', facts: facts({captured: '30'})}, ok],
      ['equal decimals', {sessionIds: ['s1'], sessionAmount: '25.000000', facts: facts({captured: '25'})}, ok],
      ['pending and failed refunds are not counted', {sessionIds: ['s1'], sessionAmount: '25', facts: facts({refunded: '0'})}, ok],
      ['partial capture', {sessionIds: ['s1'], sessionAmount: '25', facts: facts({captured: '10'})}, no],
      ['authorized only', {sessionIds: ['s1'], sessionAmount: '25', facts: facts({captured: '0'})}, no],
      ['no payment yet', {sessionIds: ['s1'], sessionAmount: '25', facts: facts({paymentExists: false, captured: '0', acceptedStrong: false})}, no],
      ['failed', {sessionIds: ['s1'], sessionAmount: '25', facts: facts({paymentExists: false, captured: '0', acceptedStrong: false, acceptedFailed: true})}, no],
      ['cancelled before capture', {sessionIds: ['s1'], sessionAmount: '25', facts: facts({orderCanceled: true, paymentExists: false, captured: '0'})}, no],
      ['cancelled order with a captured payment (C4 derives verified)', {sessionIds: ['s1'], sessionAmount: '25', facts: facts({orderCanceled: true})}, no],
      ['full refund', {sessionIds: ['s1'], sessionAmount: '25', facts: facts({refunded: '25'})}, no],
      ['partial refund', {sessionIds: ['s1'], sessionAmount: '25', facts: facts({refunded: '10'})}, no],
      ['no mq-sim session (another provider)', {sessionIds: [], sessionAmount: null, facts: facts({paymentExists: false, captured: '0'})}, no],
      ['two mq-sim sessions', {sessionIds: ['s1', 's2'], sessionAmount: '25', facts: facts()}, no],
      ['unknown session amount', {sessionIds: ['s1'], sessionAmount: null, facts: facts()}, no],
      ['malformed session amount', {sessionIds: ['s1'], sessionAmount: 'abc', facts: facts()}, no],
      ['malformed captured total', {sessionIds: ['s1'], sessionAmount: '25', facts: facts({captured: 'x'})}, no],
    ]
    for (const [name, input, expected] of table) assert.deepEqual(evaluatePaymentGate(input), expected, name)
  })

  test('recheckDecision (D5): default never rechecks, refused refuses, an acknowledgement skips, a failed gate fails the request, an unreadable gate defers', () => {
    const { recheckDecision } = paymentGate()
    const table = [
      ['default', false, 'ok', 'proceed'], ['default', false, 'fail', 'proceed'], ['default', true, 'fail', 'proceed'], ['default', false, 'unreadable', 'proceed'],
      ['refused', false, 'ok', 'refuse'], ['refused', true, 'ok', 'refuse'], ['refused', false, 'fail', 'refuse'],
      ['combined', true, 'ok', 'proceed'], ['combined', true, 'fail', 'proceed'], ['combined', true, 'unreadable', 'proceed'],
      ['combined', false, 'ok', 'proceed'], ['combined', false, 'fail', 'fail-request'], ['combined', false, 'unreadable', 'defer'],
    ]
    for (const [profile, acknowledged, gate, expected] of table) {
      assert.equal(recheckDecision({profile, acknowledged, gate}), expected, `${profile} acknowledged=${acknowledged} gate=${gate}`)
    }
  })

  test('precheckOutcome (D4): default continues unchanged, refused is blocked, combined waits when the gate fails and fails closed when it cannot be read', () => {
    const { precheckOutcome } = paymentGate()
    assert.equal(precheckOutcome('default', 'ok'), 'continue')
    assert.equal(precheckOutcome('default', 'fail'), 'continue')
    assert.equal(precheckOutcome('default', 'unreadable'), 'continue')
    for (const gate of ['ok', 'fail', 'unreadable']) assert.equal(precheckOutcome('refused', gate), 'blocked', `refused ${gate}`)
    assert.equal(precheckOutcome('combined', 'ok'), 'continue')
    assert.equal(precheckOutcome('combined', 'fail'), 'waiting')
    assert.equal(precheckOutcome('combined', 'unreadable'), 'blocked')
    // Sequence 10: a request row that already exists must reach the send recheck (D5), so the precheck never short-circuits it.
    for (const gate of ['ok', 'fail', 'unreadable']) assert.equal(precheckOutcome('combined', gate, true), 'continue', `existing request, gate ${gate}`)
    assert.equal(precheckOutcome('refused', 'fail', true), 'blocked')
    assert.equal(precheckOutcome('combined', 'fail', false), 'waiting')
  })

  // A fake query that answers the C4-0 ledger reads the way Medusa's tables would, and records every statement.
  const fakeLedger = (over = {}) => {
    const seen = []
    const answers = {sessions: [{session_id: 'payses_1', collection_id: 'paycol_1'}], amount: '25', captured: '25', refunded: '0', ledger: [{type: 'payment.captured'}], ...over}
    const query = async (sql, params = []) => {
      seen.push({sql, params})
      if (/from "order" where id = \?/.test(sql)) return [{id: params[0]}]
      if (/from order_cart oc join cart_payment_collection/.test(sql)) return answers.sessions
      if (/select amount::text as amount from payment_session/.test(sql)) return [{amount: answers.amount}]
      if (/from payment where payment_session_id/.test(sql)) return [{id: 'pay_1', cancelled: false}]
      if (/from capture/.test(sql)) return [{total: answers.captured}]
      if (/from refund/.test(sql)) return [{total: answers.refunded}]
      if (/from payment_proof_event/.test(sql)) return answers.ledger
      return []
    }
    return {query, seen}
  }

  test('readOrderPaymentGate composes the C4-0 reads and the gate, with scalar bindings only (the module manager inlines arrays)', async () => {
    const { readOrderPaymentGate } = paymentGate()
    const verified = fakeLedger()
    assert.deepEqual(await readOrderPaymentGate(verified.query, 'order_1'), {ok: true, code: null})
    const partial = fakeLedger({captured: '10'})
    assert.deepEqual(await readOrderPaymentGate(partial.query, 'order_1'), {ok: false, code: 'PAYMENT_NOT_VERIFIED'})
    const refunded = fakeLedger({refunded: '25'})
    assert.deepEqual(await readOrderPaymentGate(refunded.query, 'order_1'), {ok: false, code: 'PAYMENT_NOT_VERIFIED'})
    const another = fakeLedger({sessions: []})
    assert.deepEqual(await readOrderPaymentGate(another.query, 'order_1'), {ok: false, code: 'PAYMENT_NOT_VERIFIED'})
    for (const { seen } of [verified, partial, refunded, another]) {
      assert.ok(seen.length >= 2)
      for (const { sql, params } of seen) {
        assert.ok(!params.some(Array.isArray), `an array binding in: ${sql.replace(/\s+/g, ' ').slice(0, 100)}`)
        assert.ok(!/any\s*\(\s*\?/i.test(sql), `any(?) in: ${sql.replace(/\s+/g, ' ').slice(0, 100)}`)
        assert.equal((sql.match(/(?<!\\)\?/g) ?? []).length, params.length, `one value per placeholder in: ${sql.replace(/\s+/g, ' ').slice(0, 100)}`)
      }
    }
  })

  test('gateForProfile reads the ledger only for the combined profile; default and refused touch no payment table (D1, A12)', async () => {
    const { gateForProfile } = paymentGate()
    for (const profile of ['default', 'refused']) {
      const world = fakeLedger()
      assert.equal(await gateForProfile(profile, world.query, 'order_1'), null, profile)
      assert.equal(world.seen.length, 0, `${profile} asked the database nothing`)
    }
    const world = fakeLedger()
    assert.deepEqual(await gateForProfile('combined', world.query, 'order_1'), {ok: true, code: null})
    assert.ok(world.seen.length > 0)
    const failing = async () => { throw new Error('connection lost') }
    await assert.rejects(gateForProfile('combined', failing, 'order_1'), /connection lost/, 'a read failure is the caller\'s to classify, never a silent yes')
  })

  test('orderIdForPayment resolves payment, collection and order with scalar bindings, and answers null unless exactly one order links (P-a subscriber)', async () => {
    const { orderIdForPayment } = paymentGate()
    const seen = []
    const answer = rows => async (sql, params = []) => { seen.push({sql, params}); return rows }
    assert.equal(await orderIdForPayment(answer([{order_id: 'order_1'}]), 'pay_1'), 'order_1')
    assert.equal(await orderIdForPayment(answer([]), 'pay_1'), null)
    assert.equal(await orderIdForPayment(answer([{order_id: 'order_1'}, {order_id: 'order_2'}]), 'pay_1'), null)
    assert.equal(await orderIdForPayment(answer([{order_id: 'order_1'}]), 'not a payment id'), null, 'the id is validated before any query')
    assert.equal(seen.length, 3)
    for (const { sql, params } of seen) {
      assert.match(sql, /order_payment_collection/)
      assert.match(sql, /deleted_at is null/)
      assert.ok(!params.some(Array.isArray))
    }
  })

  test('whereOrderCaptured adds a native-capture prefilter to the reconcile page, so waiting orders do not use its 24 rows (D4)', () => {
    const { whereOrderCaptured } = paymentGate()
    const { knex } = require('@medusajs/framework/mikro-orm/knex')
    const db = knex({client: 'pg'})
    const built = whereOrderCaptured(db('order as o').select('o.id'), 'o.id').toSQL()
    assert.match(built.sql, /exists/i)
    for (const table of ['order_payment_collection', 'payment', 'capture']) assert.match(built.sql, new RegExp(`"${table}"|${table}`), table)
    assert.match(built.sql, /deleted_at/)
    assert.ok(!built.bindings.some(Array.isArray))
    void db.destroy()
  })

  test('the payment subscriber listens on payment.captured and is switched off outside the combined environment (D4)', () => {
    const source = backendSource('subscribers/supplier-proof-payment-dispatch.ts')
    assert.match(source, /event:\s*'payment\.captured'/)
    assert.match(source, /defineFileConfig\(\{\s*isDisabled:/)
    assert.match(source, /combinedEnvironment/)
    assert.match(source, /orderIdForPayment/)
    assert.match(source, /dispatchSupplierProofOrder/)
  })

  test('every C5B_CASE of the api stage loads and fails only inside a named test, never at file load', () => {
    for (const name of ['combined', 'unmarked-c4', 'unmarked-c5b', 'no-c4-flag', 'no-routing-flag', 'no-dispatch-flag', 'no-disposable-flag']) {
      const run = spawnSync(process.execPath, ['--test', new URL(import.meta.url).pathname], {
        env: {PATH: process.env.PATH, C5B_STAGE: 'api', C5B_CASE: name, C5B_FIXTURE: '/nonexistent/fixture.json', MQ203A_PROOF_ORIGIN: 'http://127.0.0.1:1'},
        encoding: 'utf8', timeout: 90000,
      })
      const output = `${run.stdout}\n${run.stderr}`
      assert.ok(!/ReferenceError/.test(output), `${name}: ${(/ReferenceError[^\n]*/.exec(output) ?? [''])[0]}`)
      assert.match(output, /# Subtest: /, `${name}: at least one named test ran`)
    }
  })
}

if (stage === 'api') {
  // One boot per C5B_CASE on a freshly seeded mq_c5b, set up by scripts/c5b-runner.mjs (C5b-0-T). This stage only asserts.
  // Every `medusa exec` child keeps all flags and the key file: a child without MERQLOOM_C4_PAYMENT_PROOF would disable the provider row.
  const caseName = process.env.C5B_CASE ?? ''
  const refusals = ['unmarked-c4', 'unmarked-c5b', 'no-c4-flag', 'no-routing-flag', 'no-dispatch-flag', 'no-disposable-flag']
  const origin = process.env.MQ203A_PROOF_ORIGIN ?? ''
  const fixtureFile = process.env.C5B_FIXTURE ?? ''
  const PROVIDER = 'pp_mq-sim_mq-sim'
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  const { Client } = createRequire(new URL('../apps/storefront/package.json', import.meta.url))('pg')
  const summary = () => JSON.parse(readFileSync(fixtureFile, 'utf8'))
  const sql = async (text, values = []) => {
    const db = new Client({connectionString: process.env.DATABASE_URL})
    await db.connect()
    try { return (await db.query(text, values)).rows } finally { await db.end() }
  }
  const exists = async table => (await sql('select to_regclass($1) as t', [`public.${table}`]))[0].t !== null
  const count = async table => (await exists(table)) ? (await sql(`select count(*)::int as n from ${table}`))[0].n : 0
  const send = async (key, path, body, token) => {
    const response = await fetch(new URL(path, origin), {
      headers: {'x-publishable-api-key': key, 'content-type': 'application/json', ...(token && {authorization: `Bearer ${token}`})},
      ...(body && {method: 'POST', body: JSON.stringify(body)}), signal: AbortSignal.timeout(30000),
    })
    const text = await response.text()
    return {status: response.status, text, cache: response.headers.get('cache-control'), data: (() => { try { return JSON.parse(text) } catch { return null } })()}
  }
  const store = (key, path, body, token) => send(key, `/store/${path}`, body, token)
  const exec = (action, env = {}) => spawnSync('pnpm', ['--dir', 'apps/backend', 'exec', 'medusa', 'exec', './src/scripts/mq203a-routing-fixture.ts'], {
    env: {...process.env, ...env, MQ203A_FIXTURE_ACTION: action}, encoding: 'utf8', timeout: 150000,
  })
  const waitFor = async (check, what, limitMs = 90000) => {
    for (let waited = 0; waited < limitMs; waited += 1000) { const value = await check(); if (value) return value; await sleep(1000) }
    assert.fail(`timed out waiting for ${what}`)
  }

  const signIn = async () => {
    const { publishableKey, customerEmail, customerPassword } = summary()
    const session = await send(publishableKey, '/auth/customer/emailpass', {email: customerEmail, password: customerPassword})
    assert.equal(session.status, 200, `buyer sign-in: ${session.status} ${session.text.slice(0, 120)}`)
    return session.data.token
  }
  // A supplier-channel cart with one line, shipping and a payment session of the given provider, ready to complete.
  const readyCart = async providerId => {
    const { publishableKey, regionId, channelId, variantId, shippingOptionName } = summary()
    const token = await signIn()
    const cart = await store(publishableKey, 'carts', {region_id: regionId, sales_channel_id: channelId}, token)
    assert.equal(cart.status, 200, `cart: ${cart.status} ${cart.text.slice(0, 160)}`)
    const id = cart.data.cart.id
    assert.equal((await store(publishableKey, `carts/${id}/line-items`, {variant_id: variantId, quantity: 1}, token)).status, 200, 'line item')
    const address = {first_name: 'Proof', last_name: 'Shopper', address_1: '1 Fictional Street', city: 'Makati', postal_code: '1200', country_code: 'ph'}
    assert.equal((await store(publishableKey, `carts/${id}`, {email: 'c5b-proof@example.test', shipping_address: address, billing_address: address}, token)).status, 200, 'address')
    const options = (await send(publishableKey, `/store/shipping-options?cart_id=${id}`, undefined, token)).data.shipping_options
    const option = options.find(item => item.name === shippingOptionName)
    assert.ok(option, 'the supplier channel exposes its shipping option')
    assert.equal((await store(publishableKey, `carts/${id}/shipping-methods`, {option_id: option.id}, token)).status, 200, 'shipping method')
    const collection = await store(publishableKey, 'payment-collections', {cart_id: id}, token)
    assert.equal(collection.status, 200, 'payment collection')
    const session = await store(publishableKey, `payment-collections/${collection.data.payment_collection.id}/payment-sessions`, {provider_id: providerId}, token)
    assert.equal(session.status, 200, `payment session: ${session.status} ${session.text.slice(0, 160)}`)
    return {id, token, publishableKey}
  }
  const complete = ({id, token, publishableKey}) => store(publishableKey, `supplier-proof/carts/${id}/complete`, {}, token)
  const requestsOf = orderId => sql('select * from supplier_proof_dispatch where order_id = $1', [orderId])
  const dispatchOf = (orderId, expect) => exec('dispatch', {MQ203B_PROOF_ORDER_ID: orderId, MQ203B_EXPECT_STATE: expect})

  if (caseName === 'combined') {
    test('the profile action resolves combined only on the fully prepared mq_c5b stack (D1)', {timeout: 200000}, () => {
      summary() // the runner's inputs first, so a run without a stack fails at once
      const run = exec('profile')
      assert.equal(run.status, 0, run.stderr.slice(-400))
      const line = run.stdout.split('\n').reverse().find(text => text.startsWith('{'))
      assert.deepEqual(JSON.parse(line ?? '{}'), {profile: 'combined'})
    })

    test('an unpaid mq-sim order is created by buyer completion, leaves no fence, and dispatch answers waiting with no request row (D3, D4, P-b)', {timeout: 400000}, async () => {
      const cart = await readyCart(summary().providerId)
      const completed = await complete(cart)
      assert.equal(completed.status, 200, `buyer completion: ${completed.status} ${completed.text.slice(0, 200)}`)
      assert.equal(completed.data.type, 'order')
      const orderId = completed.data.order.id
      assert.equal(await count('supplier_proof_operation'), 0, 'an unpaid completion leaves no owner row')
      const payments = await sql('select count(*)::int as n from payment p join order_payment_collection c on c.payment_collection_id = p.payment_collection_id where c.order_id = $1', [orderId])
      assert.equal(payments[0].n, 0, 'no native payment without an event')
      const run = dispatchOf(orderId, 'waiting')
      assert.equal(run.status, 0, `${run.stdout.slice(-300)} ${run.stderr.slice(-300)}`)
      for (let tick = 0; tick < 3; tick++) assert.equal(exec('dispatch-scan').status, 0)
      assert.deepEqual(await requestsOf(orderId), [], 'no request row, however many ticks')
      assert.equal(await count('supplier_proof_dispatch_attempt'), 0)
      assert.equal(await count('supplier_proof_operation'), 0, 'waiting leaves no fence either')
    })

    test("another provider's order in the combined profile gets no request row (D2, sequence 13)", {timeout: 400000}, async () => {
      const cart = await readyCart(summary().otherProviderId)
      const completed = await complete(cart)
      assert.equal(completed.status, 200, `completion: ${completed.status} ${completed.text.slice(0, 200)}`)
      const orderId = completed.data.order.id
      const run = dispatchOf(orderId, 'waiting,blocked')
      assert.equal(run.status, 0, `${run.stdout.slice(-300)} ${run.stderr.slice(-300)}`)
      assert.deepEqual(await requestsOf(orderId), [], 'nothing stored for another provider')
      assert.equal(await count('supplier_proof_operation'), 0)
    })

    test('a captured mq-sim event after completion dispatches exactly once through the payment subscriber or the scan (D2, D4, P-a)', {timeout: 600000}, async () => {
      const { signEvent, eventBody } = await import('./payment-proof-sim.mjs')
      const cart = await readyCart(summary().providerId)
      const completed = await complete(cart)
      assert.equal(completed.status, 200, `completion: ${completed.status} ${completed.text.slice(0, 200)}`)
      const orderId = completed.data.order.id
      const [session] = await sql(`select s.id, s.amount::text as amount, s.currency_code as currency
        from order_cart oc join cart_payment_collection x on x.cart_id = oc.cart_id join payment_session s on s.payment_collection_id = x.payment_collection_id
        where oc.order_id = $1 and s.provider_id = $2`, [orderId, PROVIDER])
      assert.ok(session, 'the order has an mq-sim session')
      assert.deepEqual(await requestsOf(orderId), [], 'no request before capture')
      const key = readFileSync(process.env.MERQLOOM_C4_SIM_KEY_FILE, 'utf8').trim()
      const event = eventBody({id: `c5bmk_${Date.now().toString(36)}`, type: 'payment.captured', sessionId: session.id, amount: session.amount, currency: session.currency.toUpperCase()})
      const signed = signEvent(key, event, Math.floor(Date.now() / 1000))
      const hook = await fetch(new URL('/hooks/payment/mq-sim_mq-sim', origin), {method: 'POST', headers: signed.headers, body: signed.rawBody})
      assert.equal(hook.status, 200)
      const request = await waitFor(async () => (await requestsOf(orderId))[0], 'the dispatch request after capture')
      assert.equal(request.order_id, orderId)
      await waitFor(async () => (await requestsOf(orderId))[0]?.status === 'accepted', 'the request to be accepted')
      assert.equal((await requestsOf(orderId)).length, 1, 'exactly one request')
      assert.equal((await sql('select count(*)::int as n from supplier_proof_dispatch_attempt where request_key = $1 and receipt is not null', [request.request_key]))[0].n, 1, 'acknowledged once')
      assert.equal(await count('supplier_proof_operation'), 0)
    })
  }

  if (refusals.includes(caseName)) {
    test(`${caseName}: checkout and dispatch refuse every order and write nothing (D1 fail closed, sequence 16)`, {timeout: 400000}, async () => {
      const { publishableKey, otherProviderId } = summary()
      const before = {orders: await count('"order"'), requests: await count('supplier_proof_dispatch'), attempts: await count('supplier_proof_dispatch_attempt'), operations: await count('supplier_proof_operation')}
      // The checkout route refuses. Every case uses the system provider, which is registered in all of them.
      const cart = await readyCart(otherProviderId)
      const completed = await complete(cart)
      assert.notEqual(completed.status, 200, `${caseName}: completion must not create an order (${completed.text.slice(0, 160)})`)
      assert.ok(!/"type"\s*:\s*"order"/.test(completed.text))
      // Direct worker calls may exit non-zero where a flag is missing; they must never create a request.
      exec('dispatch', {MQ203B_PROOF_ORDER_ID: 'order_none', MQ203B_EXPECT_STATE: 'blocked'})
      exec('dispatch-scan')
      const after = {orders: await count('"order"'), requests: await count('supplier_proof_dispatch'), attempts: await count('supplier_proof_dispatch_attempt'), operations: await count('supplier_proof_operation')}
      assert.deepEqual(after, before, 'no order, request, attempt or operation row appeared')
      // The C4 owner route: an empty private 404 where the C4 gate is off, the normal 401 before authentication where it is on.
      const owner = await send(publishableKey, '/admin/payment-proof/orders/order_none')
      if (['unmarked-c4', 'no-c4-flag'].includes(caseName)) {
        assert.deepEqual([owner.status, owner.text, owner.cache], [404, '', 'private, no-store'], `${caseName}: the C4 routes are inert`)
      } else {
        assert.equal(owner.status, 401, `${caseName}: the C4 gate is on, so the route asks for authentication`)
      }
    })
  }

  test('the api stage was started with a known C5B_CASE and its inputs', () => {
    assert.ok(['combined', ...refusals].includes(caseName), `unknown C5B_CASE ${JSON.stringify(caseName)}`)
    assert.ok(origin && fixtureFile, 'MQ203A_PROOF_ORIGIN and C5B_FIXTURE are set by the runner')
  })
}
