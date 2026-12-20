// C1-P3-A · Tests for scripts/c1-transfer-audit.mjs.
//
// Target validation tests need no database and refuse before any connection.
// Fixture tests run only with C1_TRANSFER_AUDIT_FIXTURES=yes inside the disposable runner, against the
// migrated c1_buyer_binding_fresh database. Each bucket gets its own synthetic store scope.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import test from 'node:test'
import { Refusal, audit, databases, main, markerSql, openReadOnly, reasons, validateTarget } from './c1-transfer-audit.mjs'

const good = {
  MERQLOOM_C1_BINDING_PROOF: 'yes',
  MERQLOOM_C1_CART_TRANSFER_PROOF: 'yes',
  DATABASE_URL: 'postgres://c1:pw@postgres:5432/c1_buyer_binding_fresh?sslmode=disable',
  MERQLOOM_C1_BINDING_DATABASE_URL: 'postgres://c1:pw@postgres:5432/c1_buyer_binding_fresh?sslmode=disable',
  MERQLOOM_C1_BINDING_STORE: 'store_01',
}
const url = (value) => ({ ...good, DATABASE_URL: value, MERQLOOM_C1_BINDING_DATABASE_URL: value })

test('target validation accepts only a disposable internal proof database', () => {
  assert.deepEqual(validateTarget(good, { inContainer: true }),
    { url: good.DATABASE_URL, name: 'c1_buyer_binding_fresh', store: 'store_01' })
  const refused = [
    ['outside a container', good, false],
    ['binding proof off', { ...good, MERQLOOM_C1_BINDING_PROOF: 'no' }],
    ['transfer proof off', { ...good, MERQLOOM_C1_CART_TRANSFER_PROOF: undefined }],
    ['URLs differ', { ...good, DATABASE_URL: good.DATABASE_URL.replace('fresh', 'upgrade') }],
    ['no URL', { ...good, DATABASE_URL: undefined, MERQLOOM_C1_BINDING_DATABASE_URL: undefined }],
    ['host database', url('postgres://c1:pw@postgres:5432/medusa?sslmode=disable')],
    ['admin database', url('postgres://c1:pw@postgres:5432/postgres')],
    ['similar name', url('postgres://c1:pw@postgres:5432/c1_buyer_binding_fresh_copy')],
    ['loopback name', url('postgres://c1:pw@localhost:5432/c1_buyer_binding_fresh')],
    ['loopback address', url('postgres://c1:pw@127.0.0.1:5432/c1_buyer_binding_fresh')],
    ['IPv6 loopback', url('postgres://c1:pw@[::1]:5432/c1_buyer_binding_fresh')],
    ['domain name', url('postgres://c1:pw@db.example.com:5432/c1_buyer_binding_fresh')],
    ['host override', url('postgres://c1:pw@postgres:5432/c1_buyer_binding_fresh?host=/var/run/postgresql')],
    ['extra option', url('postgres://c1:pw@postgres:5432/c1_buyer_binding_fresh?sslmode=disable&options=-c%20x%3Dy')],
    ['duplicate sslmode', url('postgres://c1:pw@postgres:5432/c1_buyer_binding_fresh?sslmode=disable&sslmode=disable')],
    ['other sslmode', url('postgres://c1:pw@postgres:5432/c1_buyer_binding_fresh?sslmode=require')],
    ['empty option', url('postgres://c1:pw@postgres:5432/c1_buyer_binding_fresh?')],
    ['fragment', url('postgres://c1:pw@postgres:5432/c1_buyer_binding_fresh#x')],
    ['no port', url('postgres://c1:pw@postgres/c1_buyer_binding_fresh')],
    ['no user', url('postgres://postgres:5432/c1_buyer_binding_fresh')],
    ['encoded name', url('postgres://c1:pw@postgres:5432/c1_buyer_binding%5Ffresh')],
    ['not postgres', url('mysql://c1:pw@postgres:3306/c1_buyer_binding_fresh')],
    ['no store', { ...good, MERQLOOM_C1_BINDING_STORE: undefined }],
    ['PGOPTIONS', { ...good, PGOPTIONS: '-c merqloom.c1_buyer_binding=enabled' }],
    ['PGHOST', { ...good, PGHOST: 'elsewhere' }],
    ['marker in URL options', url('postgres://c1:pw@postgres:5432/c1_buyer_binding_fresh?options=-c%20merqloom.c1_buyer_binding%3Denabled')],
    ['limit override', url('postgres://c1:pw@postgres:5432/c1_buyer_binding_fresh?sslmode=disable&statement_timeout=0')],
    ['odd store', { ...good, MERQLOOM_C1_BINDING_STORE: "x' or 1=1" }],
  ]
  for (const [name, env, inContainer = true] of refused) {
    assert.throws(() => validateTarget(env, { inContainer }), Refusal, name)
  }
})

// The fixture writer proves its own live target before any domain query or setup.
async function verifyFreshWriter(query) {
  const [actual] = await query(markerSql)
  assert.equal(actual?.name, 'c1_buyer_binding_fresh', 'the fixture writer is not on the fresh proof database')
  assert.equal(actual?.marker, true, 'the fixture writer database lacks the disposable marker')
}

test('the fixture writer guard is inert on a wrong or unmarked target', async () => {
  for (const row of [{ name: 'medusa', marker: true }, { name: 'c1_buyer_binding_upgrade', marker: true },
    { name: 'c1_buyer_binding_fresh', marker: false }, { name: 'c1_buyer_binding_fresh', marker: 'enabled' }, undefined]) {
    const issued = []
    const query = async sql => { issued.push(sql); return row ? [row] : [] }
    await assert.rejects(verifyFreshWriter(query), assert.AssertionError)
    assert.equal(issued.length, 1, 'no query may follow a refused target check')
    assert.doesNotMatch(issued[0], /insert|update|delete|create|drop|alter/i)
  }
  await verifyFreshWriter(async () => [{ name: 'c1_buyer_binding_fresh', marker: true }])
})

test('the command refuses a wrong target before loading the driver or connecting', async () => {
  // A wrong database name is refused even with an unreachable host, so no connection was attempted.
  await assert.rejects(main([], url('postgres://c1:pw@nowhere:1/medusa')), Refusal)
  await assert.rejects(main(['--store'], good), Refusal)
})

const fixtures = process.env.C1_TRANSFER_AUDIT_FIXTURES === 'yes'

test('fixtures: buckets, controls, refusals and unchanged state', { skip: !fixtures, timeout: 120_000 }, async t => {
  const target = validateTarget(process.env)
  const { Client } = createRequire(new URL('../apps/storefront/package.json', import.meta.url))('pg')
  const writer = new Client({ connectionString: target.url })
  await writer.connect()
  const sql = async (text, fields) => (await writer.query(text, fields)).rows
  // Not a subtest: a refusal here fails the whole parent before any domain read or fixture write.
  try { await verifyFreshWriter(sql) } catch (error) { await writer.end(); throw error }
  const id = prefix => `${prefix}_${randomBytes(6).toString('hex')}`
  const [store] = await sql('select id, default_sales_channel_id as channel from store limit 1')
  const [region] = await sql('select id from region limit 1')
  const regionId = region?.id ?? 'reg_c1_audit'

  const customer = async (account, deleted = false) => {
    const key = id('cus')
    await sql('insert into customer (id, has_account, deleted_at) values ($1, $2, $3)', [key, account, deleted ? new Date() : null])
    return key
  }
  const cart = async (owner, deleted = false) => {
    const key = id('cart')
    await sql('insert into cart (id, currency_code, region_id, sales_channel_id, customer_id, deleted_at) values ($1, $2, $3, $4, $5, $6)',
      [key, 'usd', regionId, store.channel, owner, deleted ? new Date() : null])
    return key
  }
  const binding = async (scope, owner, { revoked = false, deleted = false } = {}) => {
    const key = id('bind')
    await sql(`insert into buyer_binding (id, store_id, issuer, subject, contact_digest, customer_id, revoked_at, deleted_at)
      values ($1, $2, 'https://buyer.example.test/', $3, $4, $5, $6, $7)`,
    [key, scope, id('sub'), randomBytes(32).toString('hex'), owner, revoked ? new Date() : null, deleted ? new Date() : null])
    return key
  }
  // A synthetic intent with its own binding, bound customer and native cart. Overrides shape each bucket.
  const intent = async (scope, shape = {}) => {
    const bound = await customer(true)
    const bindingOwner = shape.bindingOwner === 'other' ? await customer(true) : bound
    const bindingId = await binding(shape.bindingStore === 'foreign' ? id('sto_c1foreign') : scope, bindingOwner, shape)
    const owner = shape.owner === undefined ? bound : shape.owner === 'guest' ? await customer(false)
      : shape.owner === 'registered' ? await customer(true) : shape.owner === 'deleted' ? await customer(true, true) : shape.owner
    const cartId = await cart(owner, shape.cartDeleted)
    const now = Date.now()
    await sql(`insert into guest_transfer_intent (id, binding_id, store_id, cart_id, channel_id, region_id, currency, customer_id,
        session_ref, line_digest, execution_digest, expires_at, admitted_at, completed_at, refreshed_at, unresolved_at, unresolved_reason)
      values ($1, $2, $3, $4, $5, $6, 'usd', $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`, [
      id('gti'), bindingId, scope, cartId, store.channel, regionId, bound, randomBytes(16).toString('hex'),
      randomBytes(32).toString('hex'), randomBytes(32).toString('hex'), new Date(now + (shape.expired ? -60_000 : 600_000)),
      shape.admitted || shape.completed ? new Date(now) : null, shape.completed ? new Date(now) : null,
      shape.completed ? new Date(now) : null, shape.reason ? new Date(now) : null, shape.reason ?? null,
    ])
  }

  const zero = () => ({
    intents: { total: 0, unresolved: 0, completed: 0, admitted_open: 0, claimed_open: 0, open_expired: 0, completed_and_unresolved: 0 },
    unresolvedByReason: Object.fromEntries([...reasons, 'other'].map(reason => [reason, 0])),
    completedNativeOwner: { matches_bound_customer: 0, cart_missing: 0, owner_none: 0, owner_guest_account_original_unknown: 0,
      owner_other_registered: 0, owner_customer_unknown: 0 },
    binding: { completed: { live_matching: 0, missing: 0, revoked: 0, owner_changed: 0, store_mismatch: 0 },
      open: { live_matching: 0, missing: 0, revoked: 0, owner_changed: 0, store_mismatch: 0 } },
  })
  const expect = (changes, attention) => {
    const expected = zero()
    for (const [path, value] of Object.entries(changes)) {
      const keys = path.split('.')
      const parent = keys.slice(0, -1).reduce((node, key) => node[key], expected)
      assert.ok(keys.at(-1) in parent, `unknown bucket ${path}`)
      parent[keys.at(-1)] = value
    }
    return { expected, attention }
  }
  const digest = async () => (await sql(`select
    (select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) from guest_transfer_intent t) as intents,
    (select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) from buyer_binding t) as bindings,
    (select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) from cart t) as carts,
    (select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) from customer t) as customers`))[0]
  const run = async scope => {
    const client = await openReadOnly({ ...target, store: scope })
    try { return await audit(client, { ...target, store: scope }) }
    finally { await client.query('rollback'); await client.end() }
  }
  const check = async (name, build, { expected, attention }) => {
    const scope = id('sto_c1audit')
    await build(scope)
    const before = await digest()
    const report = await run(scope)
    assert.deepEqual(await digest(), before, `${name}: the audit changed state`)
    const { intents, unresolvedByReason, completedNativeOwner, binding: bindings } = report
    assert.deepEqual({ intents, unresolvedByReason, completedNativeOwner, binding: bindings }, expected, name)
    assert.equal(report.attentionSignals, attention, `${name}: attentionSignals`)
    assert.equal(report.readOnly, true)
    const text = JSON.stringify(report)
    assert.doesNotMatch(text, /(cus|cart|bind|gti|sto)_[0-9a-f]{12}|@|example\.test|password|c1:/, `${name}: report leaks an identifier`)
  }

  try {
    await t.test('the audit transaction cannot write', async () => {
      const client = await openReadOnly(target)
      await assert.rejects(client.query("insert into buyer_binding_nonce (nonce, expires_at) values ('x', now())"), { code: '25006' })
      await client.query('rollback')
      await client.end()
    })

    // The unmarked database is created only if absent and never dropped or reused: the runner's container
    // disposal removes it. A collision or failed creation leaves the existing database untouched.
    const admin = new Client({ connectionString: target.url.replace(/\/c1_buyer_binding_fresh\?/, '/postgres?') })
    await admin.connect()
    const unmarkedName = 'c1_buyer_binding_upgrade'
    const unmarked = target.url.replace('/c1_buyer_binding_fresh?', `/${unmarkedName}?`)
    assert.ok(unmarked !== target.url && admin.connectionParameters.database === 'postgres', 'fixture URLs did not derive')
    const oid = async () => (await admin.query('select oid::text as oid from pg_database where datname = $1', [unmarkedName])).rows[0]?.oid
    const createUnmarked = async () => {
      if (await oid()) throw new Refusal('the unmarked fixture database already exists; refusing to adopt it')
      await admin.query(`create database ${unmarkedName}`)
    }
    try {
      await t.test('a proof-named database without the marker is refused before domain reads', async () => {
        await createUnmarked()
        await assert.rejects(openReadOnly({ ...target, url: unmarked, name: unmarkedName }),
          error => error instanceof Refusal && /marker/.test(error.message))
        // A session-level marker supplied by the client is not the database's own marker.
        const spoof = new Client({ connectionString: unmarked, options: '-c merqloom.c1_buyer_binding=enabled' })
        await spoof.connect()
        try {
          const [session] = (await spoof.query("select current_setting('merqloom.c1_buyer_binding', true) as value")).rows
          assert.equal(session.value, 'enabled', 'the spoofed session marker was not applied')
          const [actual] = (await spoof.query(markerSql)).rows
          assert.equal(actual.marker, false, 'a session marker was accepted as the database marker')
        } finally { await spoof.end() }
        // A URL that names one allowed database is never accepted for another.
        await assert.rejects(openReadOnly({ ...target, url: unmarked, name: 'c1_buyer_binding_fresh' }),
          error => error instanceof Refusal && /validated/.test(error.message))
      })
      await t.test('a colliding database is refused and preserved, never dropped or adopted', async () => {
        const before = await oid()
        assert.ok(before, 'the previous subtest created the database')
        await assert.rejects(createUnmarked(), Refusal)
        await assert.rejects(admin.query(`create database ${unmarkedName}`), { code: '42P04' })
        assert.equal(await oid(), before, 'the existing database was replaced')
      })
    } finally {
      await admin.end()
    }

    await t.test('an empty scope is clean', () => check('empty', async () => {}, expect({}, 0)))
    await t.test('control: completed intent owned by the bound customer', () => check('completed control', scope => intent(scope, { completed: true }),
      expect({ 'intents.total': 1, 'intents.completed': 1, 'completedNativeOwner.matches_bound_customer': 1, 'binding.completed.live_matching': 1 }, 0)))
    await t.test('control: open claim within its time', () => check('open control', scope => intent(scope, {}),
      expect({ 'intents.total': 1, 'intents.claimed_open': 1, 'binding.open.live_matching': 1 }, 0)))
    await t.test('control: admitted claim within its time', () => check('admitted control', scope => intent(scope, { admitted: true }),
      expect({ 'intents.total': 1, 'intents.admitted_open': 1, 'binding.open.live_matching': 1 }, 0)))

    await t.test('unresolved by every allowlisted reason, and an unknown one as other', () => check('unresolved', async scope => {
      for (const reason of [...reasons, 'an-unlisted-reason']) await intent(scope, { reason, admitted: true })
    }, expect({
      'intents.total': reasons.length + 1, 'intents.unresolved': reasons.length + 1,
      ...Object.fromEntries([...reasons, 'other'].map(reason => [`unresolvedByReason.${reason}`, 1])),
    }, reasons.length + 1)))

    const owner = [
      ['owner is a guest account; original guest unknown', { owner: 'guest' }, 'owner_guest_account_original_unknown'],
      ['owner is another registered customer', { owner: 'registered' }, 'owner_other_registered'],
      ['cart has no owner', { owner: null }, 'owner_none'],
      ['owner customer is deleted', { owner: 'deleted' }, 'owner_customer_unknown'],
      ['native cart is deleted', { cartDeleted: true }, 'cart_missing'],
    ]
    for (const [name, shape, bucket] of owner) {
      await t.test(`completed with unexpected native owner: ${name}`, () => check(name, scope => intent(scope, { completed: true, ...shape }),
        expect({ 'intents.total': 1, 'intents.completed': 1, [`completedNativeOwner.${bucket}`]: 1, 'binding.completed.live_matching': 1 }, 1)))
    }

    const bindings = [
      ['store_mismatch', { bindingStore: 'foreign' }],
      ['revoked', { revoked: true }],
      ['missing', { deleted: true }],
      ['owner_changed', { bindingOwner: 'other' }],
    ]
    for (const [bucket, shape] of bindings) {
      await t.test(`completed with binding ${bucket}`, () => check(`completed binding ${bucket}`, scope => intent(scope, { completed: true, ...shape }),
        expect({ 'intents.total': 1, 'intents.completed': 1, 'completedNativeOwner.matches_bound_customer': 1, [`binding.completed.${bucket}`]: 1 }, 1)))
      // A binding from another store is never expected, so it needs attention even on an open claim.
      const openAttention = bucket === 'store_mismatch' ? 1 : 0
      await t.test(`open claim with binding ${bucket}`, () => check(`open binding ${bucket}`,
        scope => intent(scope, shape), expect({ 'intents.total': 1, 'intents.claimed_open': 1, [`binding.open.${bucket}`]: 1 }, openAttention)))
    }

    await t.test('expired open claim', () => check('expired', scope => intent(scope, { expired: true }),
      expect({ 'intents.total': 1, 'intents.claimed_open': 1, 'intents.open_expired': 1, 'binding.open.live_matching': 1 }, 1)))
    await t.test('completed and unresolved together (invariant breach)', () => check('both', scope => intent(scope, { completed: true, reason: 'revoked' }),
      expect({ 'intents.total': 1, 'intents.unresolved': 1, 'intents.completed_and_unresolved': 1, 'unresolvedByReason.revoked': 1 }, 2)))

    await t.test('other scopes are only counted, never classified', async () => {
      const report = await run(id('sto_c1audit'))
      assert.ok(report.outOfScopeIntents > 0)
      assert.equal(report.intents.total, 0)
    })
  } finally {
    await writer.end()
  }
})
