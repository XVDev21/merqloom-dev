// C2-S1 · SetupView v1 producer tests (docs/handoffs/C2-SETUP.md, docs/verification/C2-SETUP-API.md).
//
//   node --test scripts/merchant-setup-view.test.mjs
//     Runs only the target refusal checks. Nothing is contacted.
//   Inside scripts/c2-setup-runner.mjs (disposable containers only):
//     C2_SETUP_PROBE=closed  the route must be an empty private 404 (proof off, or marker absent or spoofed)
//     C2_SETUP_TEST=yes      the full suite against real native fixtures and the 22 canonical responses
import assert from 'node:assert/strict'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { promisify } from 'node:util'

const contract = JSON.parse(readFileSync(new URL('../docs/handoffs/C2-SETUP.json', import.meta.url), 'utf8'))
const setupPath = '/merchant/applicant/setup'
const applicantLogin = '/auth/merchant_applicant/merchant-emailpass'
const run = promisify(execFile)

// Refuses before any connection unless every selector names this task's disposable proof.
export function setupTarget(env) {
  assert.equal(env.C2_SETUP_TEST, 'yes', 'select the disposable C2 setup proof explicitly')
  assert.equal(env.MERQLOOM_C2_SETUP_PROOF, 'yes', 'the backend proof flag must be set')
  assert.equal(env.MERQLOOM_BOOTSTRAP_PROFILE, 'commercial', 'the proof runs only on the commercial profile')
  for (const name of Object.keys(env)) assert.ok(!/^PG[A-Z]+$/.test(name), `refusing ambient ${name}`)
  const url = URL.parse(env.DATABASE_URL ?? '')
  assert.ok(url && ['postgres:', 'postgresql:'].includes(url.protocol) && url.pathname === '/mq_c2_setup' &&
    url.search === '?sslmode=disable' && /^[a-z][a-z0-9-]{0,62}$/.test(url.hostname),
  'the database must be exactly the internal mq_c2_setup service')
  const origin = URL.parse(env.C2_SETUP_ORIGIN ?? '')
  assert.ok(origin && origin.href === 'http://127.0.0.1:9000/', 'the backend must be the loopback proof backend')
  return { databaseUrl:url.href, origin:origin.origin }
}

export const markerSql = `select current_database() = 'mq_c2_setup' as named, exists (
  select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
  where d.datname = current_database() and s.setrole = 0 and 'merqloom.c2_setup=enabled' = any(s.setconfig)) as marked`

test('the suite refuses unsafe targets before any connection', () => {
  const env = { C2_SETUP_TEST:'yes', MERQLOOM_C2_SETUP_PROOF:'yes', MERQLOOM_BOOTSTRAP_PROFILE:'commercial',
    DATABASE_URL:'postgres://c2:secret@postgres:5432/mq_c2_setup?sslmode=disable', C2_SETUP_ORIGIN:'http://127.0.0.1:9000' }
  assert.equal(setupTarget(env).origin, 'http://127.0.0.1:9000')
  for (const change of [
    { C2_SETUP_TEST:undefined }, { MERQLOOM_C2_SETUP_PROOF:'true' }, { MERQLOOM_BOOTSTRAP_PROFILE:undefined },
    { PGOPTIONS:'-c merqloom.c2_setup=enabled' }, { PGDATABASE:'mq_c2_setup' },
    { DATABASE_URL:'postgres://c2:secret@postgres:5432/merqloom?sslmode=disable' },
    { DATABASE_URL:'postgres://c2:secret@postgres:5432/mq_c2_setup' },
    { DATABASE_URL:'postgres://c2:secret@postgres:5432/mq_c2_setup?sslmode=disable&options=-c%20merqloom.c2_setup%3Denabled' },
    { DATABASE_URL:'postgres://c2:secret@db.example.test:5432/mq_c2_setup?sslmode=disable' },
    { DATABASE_URL:'mysql://c2:secret@postgres:5432/mq_c2_setup?sslmode=disable' },
    { C2_SETUP_ORIGIN:'http://127.0.0.1:19000' }, { C2_SETUP_ORIGIN:'https://merchant.example.test' }, { C2_SETUP_ORIGIN:undefined },
  ]) assert.throws(() => setupTarget(Object.fromEntries(Object.entries({ ...env, ...change }).filter(([, value]) => value !== undefined))))
  assert.match(markerSql, /setrole = 0/)
  assert.doesNotMatch(markerSql, /current_setting/)
})

test('outside the verified proof the route is an empty private 404 before authentication', {
  skip:process.env.C2_SETUP_PROBE !== 'closed',
}, async () => {
  const origin = URL.parse(process.env.C2_SETUP_ORIGIN ?? '')
  assert.equal(origin?.href, 'http://127.0.0.1:9000/')
  const health = await fetch(origin.origin + '/health')
  assert.equal(health.status, 200, 'the probe needs a running backend')
  for (const method of ['GET', 'HEAD']) {
    for (const headers of [{}, { authorization:'Bearer ' + randomBytes(24).toString('hex') }]) {
      const response = await fetch(origin.origin + setupPath, { method, headers })
      assert.equal(response.status, 404)
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
      assert.equal(await response.text(), '')
    }
  }
  // The activation draft is unaffected by the setup proof switch.
  const activation = await fetch(origin.origin + '/merchant/applicant/activation')
  assert.equal(activation.status, 401)
})

test('SetupView v1 against real native fixtures and every canonical response', {
  skip:process.env.C2_SETUP_TEST !== 'yes', timeout:1_500_000,
}, async t => {
  const { databaseUrl, origin } = setupTarget(process.env)
  const { Client } = createRequire(new URL('../apps/storefront/package.json', import.meta.url))('pg')
  const db = new Client({ connectionString:databaseUrl })
  await db.connect()
  const query = async (text, values) => (await db.query(text, values)).rows
  try {
    // Guards before any write: the marked database, a fresh commercial install, and a backend serving it.
    assert.deepEqual((await query(markerSql))[0], { named:true, marked:true })
    const [store] = await query('select id, default_sales_channel_id as channel, default_region_id as region from store where deleted_at is null')
    assert.ok(store?.channel && store.region)
    assert.deepEqual(await query(`select (select count(*)::int from product) products, (select count(*)::int from merchant_applicant) applicants,
      (select count(*)::int from merchant_activation) activations, (select count(*)::int from stock_location) locations`),
    [{ products:0, applicants:0, activations:0, locations:0 }], 'the suite needs a fresh commercial install')
    const [key] = await query("select token from api_key where type='publishable' and deleted_at is null and revoked_at is null")
    const regions = await fetch(origin + '/store/regions', { headers:{ 'x-publishable-api-key':key.token } })
    assert.equal(regions.status, 200)
    assert.deepEqual((await regions.json()).regions.map(region => region.id), [store.region], 'the backend serves this database')

    const request = async (path, { token, body, method = body === undefined ? 'GET' : 'POST' } = {}) => {
      const response = await fetch(origin + path, { method,
        headers:{ ...(token && { authorization:'Bearer ' + token }), ...(body !== undefined && { 'content-type':'application/json' }) },
        ...(body !== undefined && { body:JSON.stringify(body) }) })
      const text = await response.text()
      return { status:response.status, headers:response.headers, text, json:text ? JSON.parse(text) : undefined }
    }
    const setup = async (token, method = 'GET') => {
      const response = await request(setupPath, { method, token })
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
      return response
    }
    const expectBody = async (token, name, { revision, status = 200 } = {}) => {
      const expected = structuredClone(contract[name])
      if (expected.status === 'assigned') expected.revision = revision
      const first = await setup(token)
      assert.equal(first.status, status, `${name}: ${first.text}`)
      assert.deepStrictEqual(first.json, expected, name)
      const again = await setup(token)
      assert.deepStrictEqual(again.json, first.json, `${name} is deterministic`)
      const head = await setup(token, 'HEAD')
      assert.equal(head.status, status)
      assert.equal(head.text, '')
      return first.json
    }
    const admin = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
      const response = await request(path, { method, token:operator, body })
      assert.ok(response.status >= 200 && response.status < 300, `${method} ${path} -> ${response.status} ${response.text.slice(0, 300)}`)
      return response.json
    }
    const email = prefix => `${prefix}-${randomBytes(6).toString('hex')}@example.test`

    // Native identities: one owner operator, applicant A (assigned) and applicant B (never assigned).
    const { createOperator } = await import('./native-admin-test-helper.mjs')
    const ownerEmail = email('c2-owner')
    const operator = await createOperator(db, origin, ownerEmail, randomBytes(20).toString('hex'))
    const [owner] = await query('select id from "user" where email=$1 and deleted_at is null', [ownerEmail])
    const applicant = async prefix => {
      const credentials = { email:email(prefix), password:randomBytes(20).toString('hex') }
      const registered = await request(applicantLogin + '/register', { body:credentials })
      assert.equal(registered.status, 200)
      const created = await request('/merchant/applicant', { body:{}, token:registered.json.token })
      assert.equal(created.status, 200)
      const login = await request(applicantLogin, { body:credentials })
      return { id:created.json.applicant.id, token:login.json.token }
    }
    const a = await applicant('c2-applicant-a')
    const b = await applicant('c2-applicant-b')
    const operate = (action, id = a.id) => run('pnpm', ['--dir', 'apps/backend', 'exec', 'medusa', 'exec', './src/scripts/merchant-activation.ts'], {
      env:{ ...process.env, MERQLOOM_ACTIVATION_ACTION:action, MERQLOOM_ACTIVATION_APPLICANT_ID:id,
        MERQLOOM_ACTIVATION_STORE_ID:store.id, MERQLOOM_ACTIVATION_OWNER_ID:owner.id }, timeout:120_000,
    }).then(() => true, () => false)
    const revision = async () => (await request('/merchant/applicant/activation', { token:a.token })).json.revision

    await t.test('credentials: missing, malformed, expired, other actors', async () => {
      const jwt = claims => {
        const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
        const unsigned = encode({ alg:'HS256', typ:'JWT' }) + '.' + encode(claims)
        return unsigned + '.' + createHmac('sha256', process.env.JWT_SECRET).update(unsigned).digest('base64url')
      }
      const [identity] = await query("select app_metadata->>'merchant_applicant_id' as actor, id from auth_identity where app_metadata->>'merchant_applicant_id' = $1", [a.id])
      const now = Math.floor(Date.now() / 1000)
      const expired = jwt({ actor_id:identity.actor, actor_type:'merchant_applicant', auth_identity_id:identity.id,
        app_metadata:{ merchant_applicant_id:identity.actor }, iat:now - 7200, exp:now - 3600 })
      const customer = await request('/auth/customer/emailpass/register', { body:{ email:email('c2-customer'), password:randomBytes(20).toString('hex') } })
      for (const token of [undefined, 'not-a-token', expired, operator, customer.json.token]) {
        const response = await setup(token)
        assert.equal(response.status, 401)
        assert.deepStrictEqual(response.json, contract.unauthorized)
        const head = await setup(token, 'HEAD')
        assert.equal(head.status, 401)
        assert.equal(head.text, '')
      }
    })

    await t.test('waiting applicants see only version and status', async () => {
      await expectBody(a.token, 'waiting')
      await expectBody(b.token, 'waiting')
    })

    assert.equal(await operate('assign'), true)
    assert.equal(await operate('assign', b.id), false, 'B cannot claim the assigned Store')

    await t.test('empty commercial install', async () => {
      await expectBody(a.token, 'empty', { revision:0 })
      await expectBody(b.token, 'waiting')
    })

    const saved = await request('/merchant/applicant/activation', { token:a.token, body:{ name:'Hearth & Grain', revision:0 } })
    assert.equal(saved.status, 200)

    // Native catalog and fulfillment fixtures through the authenticated Admin API.
    const [profile] = await query("select id from shipping_profile where type='default' and deleted_at is null")
    const location = async (name, linked) => {
      const { stock_location } = await admin('/admin/stock-locations', { name })
      if (linked) await admin(`/admin/stock-locations/${stock_location.id}/sales-channels`, { add:[store.channel] })
      await admin(`/admin/stock-locations/${stock_location.id}/fulfillment-providers`, { add:['manual_manual'] })
      const { stock_location:withSet } = await admin(`/admin/stock-locations/${stock_location.id}/fulfillment-sets?fields=id,*fulfillment_sets`,
        { name:name + ' delivery', type:'shipping' })
      return { id:stock_location.id, set:withSet.fulfillment_sets[0].id }
    }
    const zone = async (set, name, geo_zones) => {
      const { fulfillment_set } = await admin(`/admin/fulfillment-sets/${set}/service-zones?fields=id,*service_zones`, { name, geo_zones })
      return fulfillment_set.service_zones.find(item => item.name === name).id
    }
    const link = (id, add) => admin(`/admin/stock-locations/${id}/sales-channels`, add ? { add:[store.channel] } : { remove:[store.channel] })
    const main = await location('Main warehouse', true)
    const mainZone = await zone(main.set, 'Philippines', [{ type:'country', country_code:'ph' }])

    const products = []
    const product = async ({ status = 'published', metadata = { source:'direct' }, prices = [{ currency_code:'usd', amount:12 }],
      manage = true, backorder = false, channel = store.channel, variants, shipping = profile.id }) => {
      const handle = 'c2-' + randomUUID()
      const list = variants ?? [{ title:'Standard', prices, manage_inventory:manage, allow_backorder:backorder }]
      const { product:created } = await admin('/admin/products', { title:'Fixture ' + handle.slice(3, 11), handle, status, metadata,
        shipping_profile_id:shipping, sales_channels:[{ id:channel }],
        options:[{ title:'Style', values:list.map((_, index) => 'S' + index) }],
        variants:list.map((variant, index) => ({ ...variant, options:{ Style:'S' + index } })) })
      products.push(created.id)
      const items = await query(`select v.id as variant, l.inventory_item_id as item from product_variant v
        left join product_variant_inventory_item l on l.variant_id = v.id and l.deleted_at is null
        where v.product_id=$1 and v.deleted_at is null order by v.variant_rank, v.id`, [created.id])
      return { id:created.id, variants:items }
    }
    const stock = (item, locationId, stocked_quantity) =>
      admin(`/admin/inventory-items/${item}/location-levels`, { location_id:locationId, stocked_quantity })
    const clear = async () => {
      while (products.length) await admin(`/admin/products/${products.pop()}`, undefined, 'DELETE')
    }
    const options = []
    const removeOptions = async () => { while (options.length) await admin(`/admin/shipping-options/${options.pop()}`, undefined, 'DELETE') }
    const scenario = async (name, build, fixture = name) => {
      await t.test(name, async () => {
        let restore
        try {
          restore = await build()
          if (fixture === 'serviceFailure') {
            const response = await setup(a.token)
            assert.equal(response.status, 503, response.text)
            assert.deepStrictEqual(response.json, contract.serviceFailure)
            assert.equal((await setup(a.token, 'HEAD')).status, 503)
          } else await expectBody(a.token, fixture, { revision:await revision() })
        } finally { await restore?.(); await removeOptions(); await clear() }
      })
    }

    await scenario('draft', async () => { await product({ status:'draft' }) })
    await scenario('phpOnly', async () => { await product({ prices:[{ currency_code:'php', amount:600 }] }) })
    await scenario('groupOnlyPrice', async () => {
      // Neither a group-only price list nor a quantity break makes an anonymous USD unit price.
      const created = await product({ variants:[
        { title:'Group', prices:[{ currency_code:'php', amount:600 }], manage_inventory:true, allow_backorder:false },
        { title:'Bulk', prices:[{ currency_code:'php', amount:600 }, { currency_code:'usd', amount:9, min_quantity:2 }],
          manage_inventory:true, allow_backorder:false },
      ] })
      const { customer_group } = await admin('/admin/customer-groups', { name:'Fixture group ' + randomUUID().slice(0, 8) })
      const { price_list } = await admin('/admin/price-lists', { title:'Group only', description:'Fixture', type:'override', status:'active',
        rules:{ 'customer.groups.id':[customer_group.id] },
        prices:[{ variant_id:created.variants[0].variant, currency_code:'usd', amount:10 }] })
      return async () => {
        await admin(`/admin/price-lists/${price_list.id}`, undefined, 'DELETE')
        await admin(`/admin/customer-groups/${customer_group.id}`, undefined, 'DELETE')
      }
    })
    await scenario('operatorRegion', async () => {
      await product({})
      await product({})
      await admin(`/admin/stores/${store.id}`, { supported_currencies:[{ currency_code:'usd' }, { currency_code:'php', is_default:true }] })
      return () => admin(`/admin/stores/${store.id}`, { supported_currencies:[{ currency_code:'usd', is_default:true }] })
    })
    await scenario('splitPriceStock', async () => {
      // The priced variant has no stock and the stocked variant has no USD price: never combined.
      await product({})
      const stocked = await product({ prices:[{ currency_code:'php', amount:600 }] })
      await stock(stocked.variants[0].item, main.id, 10)
      // A configured product in another channel and a deleted configured product are not counted.
      const { sales_channel } = await admin('/admin/sales-channels', { name:'Fixture other channel' })
      await admin(`/admin/stock-locations/${main.id}/sales-channels`, { add:[sales_channel.id] })
      const foreign = await product({ channel:sales_channel.id })
      await stock(foreign.variants[0].item, main.id, 10)
      const deleted = await product({})
      await stock(deleted.variants[0].item, main.id, 10)
      await admin(`/admin/products/${products.pop()}`, undefined, 'DELETE')
      return async () => {
        await admin(`/admin/stock-locations/${main.id}/sales-channels`, { remove:[sales_channel.id] })
        await admin(`/admin/products/${foreign.id}`, undefined, 'DELETE')
        products.splice(products.indexOf(foreign.id), 1)
        await admin(`/admin/sales-channels/${sales_channel.id}`, undefined, 'DELETE')
      }
    })
    await scenario('sourceUnknown', async () => {
      for (const metadata of [{}, { source:'supplier' }]) {
        const created = await product({ metadata })
        await stock(created.variants[0].item, main.id, 10)
      }
    })
    await scenario('supplierMappingConflict', async () => {
      // The only fixture written with SQL: there is no native Admin route for supplier mapping links.
      const [supplier] = await query("insert into supplier (id, code, name) values ($1, $2, 'Fixture supplier') returning id",
        ['sup_' + randomBytes(8).toString('hex'), 'c2-' + randomBytes(4).toString('hex')])
      for (let index = 0; index < 2; index++) {
        const created = await product({})
        await stock(created.variants[0].item, main.id, 10)
        const [mapping] = await query("insert into supplier_mapping (id, supplier_id, external_sku) values ($1, $2, $3) returning id",
          ['supmap_' + randomBytes(8).toString('hex'), supplier.id, 'C2-' + index])
        await query('insert into product_product_variant_supplier_supplier_mapping (id, product_variant_id, supplier_mapping_id) values ($1, $2, $3)',
          ['link_' + randomBytes(8).toString('hex'), created.variants[0].variant, mapping.id])
      }
      return async () => {
        await query('update product_product_variant_supplier_supplier_mapping set deleted_at=now() where supplier_mapping_id in (select id from supplier_mapping where supplier_id=$1)', [supplier.id])
        await query('update supplier_mapping set deleted_at=now() where supplier_id=$1', [supplier.id])
        await query('update supplier set deleted_at=now() where id=$1', [supplier.id])
      }
    })
    await scenario('unmanaged', async () => { await product({ manage:false }); await product({ manage:false }) })
    await scenario('backorder', async () => {
      for (let index = 0; index < 2; index++) await stock((await product({ backorder:true })).variants[0].item, main.id, 10)
    })
    await scenario('noLocation', async () => {
      for (let index = 0; index < 2; index++) await stock((await product({})).variants[0].item, main.id, 10)
      await link(main.id, false)
      return () => link(main.id, true)
    })
    await scenario('missingLevel', async () => {
      // A new variant without any level, and a kit whose components sit at two linked locations (never pooled).
      await product({})
      const second = await location('Second warehouse', true)
      const kit = []
      for (const sku of ['frame', 'glass']) {
        const { inventory_item } = await admin('/admin/inventory-items', { sku:'c2-' + sku + '-' + randomUUID().slice(0, 8), title:sku })
        kit.push(inventory_item.id)
      }
      await stock(kit[0], main.id, 10)
      await stock(kit[1], second.id, 10)
      await product({ variants:[{ title:'Kit', prices:[{ currency_code:'usd', amount:30 }], manage_inventory:true, allow_backorder:false,
        inventory_items:kit.map(inventory_item_id => ({ inventory_item_id, required_quantity:1 })) }] })
      return () => link(second.id, false)
    })
    const spare = await location('Unlinked warehouse', false)
    await zone(spare.set, 'Philippines spare', [{ type:'country', country_code:'ph' }])
    await scenario('unlinkedStock', async () => {
      for (let index = 0; index < 2; index++) await stock((await product({})).variants[0].item, spare.id, 10)
    })

    // Delivery scenarios share one eligible published variant at the main location.
    const option = (serviceZone, { price_type = 'flat', prices = [{ currency_code:'usd', amount:5 }], rules, shipping = profile.id } = {}) =>
      admin('/admin/shipping-options', { name:'Fixture delivery ' + randomUUID().slice(0, 8), service_zone_id:serviceZone,
        shipping_profile_id:shipping, provider_id:'manual_manual', price_type,
        type:{ label:'Standard', description:'Fixture', code:'standard' }, prices,
        rules:rules ?? [{ attribute:'enabled_in_store', value:'true', operator:'eq' }, { attribute:'is_return', value:'false', operator:'eq' }] })
        .then(({ shipping_option }) => shipping_option.id)
    const eligible = async () => {
      const created = await product({})
      await stock(created.variants[0].item, main.id, 5)
    }
    const { shipping_profile:otherProfile } = await admin('/admin/shipping-profiles', { name:'Fixture oversized', type:'oversized' })
    const usZone = await zone(main.set, 'United States', [{ type:'country', country_code:'us' }])
    const spareZone = await zone(spare.set, 'Philippines spare B', [{ type:'country', country_code:'ph' }])
    const negatives = async () => {
      // None of these can deliver the variant to the Philippines.
      options.push(await option(usZone))
      options.push(await option(mainZone, { shipping:otherProfile.id }))
      options.push(await option(spareZone))
      options.push(await option(mainZone, { rules:[{ attribute:'enabled_in_store', value:'true', operator:'eq' }, { attribute:'is_return', value:'true', operator:'eq' }] }))
      options.push(await option(mainZone, { rules:[{ attribute:'enabled_in_store', value:'false', operator:'eq' }, { attribute:'is_return', value:'false', operator:'eq' }] }))
    }
    await scenario('noDelivery', async () => { await product({ status:'draft' }); await eligible(); await negatives() })
    await scenario('deliveryCurrency', async () => {
      await product({ status:'draft' }); await eligible(); await negatives()
      options.push(await option(mainZone, { prices:[{ currency_code:'php', amount:250 }] }))
    })
    const metro = await zone(main.set, 'Metro Manila', [{ type:'province', country_code:'ph', province_code:'ph-00' }])
    await scenario('unverifiedShipping', async () => {
      // A subnational zone cannot establish coverage without a cart, and outranks a missing USD price.
      await eligible()
      options.push(await option(mainZone, { prices:[{ currency_code:'php', amount:250 }] }))
      options.push(await option(metro))
    })
    await scenario('conditionalDelivery', async () => {
      await eligible()
      options.push(await option(mainZone, { prices:[{ currency_code:'usd', amount:5,
        rules:[{ attribute:'item_total', operator:'gte', value:100 }] }] }))
    })

    // Classifier regressions: currency is judged only for an otherwise qualifying option, and flag operators count.
    await scenario('a PH province flat option without USD is unverified, not missing USD', async () => {
      await eligible()
      options.push(await option(metro, { prices:[{ currency_code:'php', amount:250 }] }))
    }, 'unverifiedShipping')
    await scenario('a subnational option outranks a qualifying option without USD', async () => {
      await eligible()
      options.push(await option(mainZone, { prices:[{ currency_code:'php', amount:250 }] }))
      options.push(await option(metro, { prices:[{ currency_code:'php', amount:250 }] }))
    }, 'unverifiedShipping')
    await scenario('disabled and return options are excluded whatever the operator', async () => {
      await product({ status:'draft' }); await eligible()
      for (const rules of [
        [{ attribute:'enabled_in_store', value:'true', operator:'ne' }, { attribute:'is_return', value:'false', operator:'eq' }],
        [{ attribute:'enabled_in_store', value:'true', operator:'eq' }, { attribute:'is_return', value:'false', operator:'ne' }],
        [{ attribute:'enabled_in_store', value:['false'], operator:'in' }, { attribute:'is_return', value:'false', operator:'eq' }],
        [{ attribute:'enabled_in_store', value:'true', operator:'eq' }, { attribute:'is_return', value:['false'], operator:'nin' }],
      ]) options.push(await option(mainZone, { rules }))
    }, 'noDelivery')
    await scenario('extra or non-explicit option conditions cannot be verified', async () => {
      await eligible()
      options.push(await option(mainZone, { rules:[{ attribute:'enabled_in_store', value:'true', operator:'eq' },
        { attribute:'is_return', value:'false', operator:'eq' }, { attribute:'item_total', value:'100', operator:'gte' }] }))
      options.push(await option(mainZone, { rules:[{ attribute:'enabled_in_store', value:['true'], operator:'in' },
        { attribute:'is_return', value:'false', operator:'eq' }], prices:[{ currency_code:'php', amount:250 }] }))
      options.push(await option(mainZone, { rules:[{ attribute:'is_return', value:'false', operator:'eq' }] }))
    }, 'unverifiedShipping')
    await scenario('a positive option outranks unverifiable and non-USD options', async () => {
      await product({ status:'draft' }); await eligible()
      options.push(await option(metro))
      options.push(await option(mainZone, { prices:[{ currency_code:'php', amount:250 }] }))
      options.push(await option(mainZone))
    }, 'catalogConfigured')
    await scenario('an active kit link to a deleted inventory item is unavailable, never a pass', async () => {
      const kit = []
      for (const sku of ['frame', 'glass']) {
        const { inventory_item } = await admin('/admin/inventory-items', { sku:'c2-' + sku + '-' + randomUUID().slice(0, 8), title:sku })
        kit.push(inventory_item.id)
        await stock(inventory_item.id, main.id, 10)
      }
      await product({ variants:[{ title:'Kit', prices:[{ currency_code:'usd', amount:30 }], manage_inventory:true, allow_backorder:false,
        inventory_items:kit.map(inventory_item_id => ({ inventory_item_id, required_quantity:1 })) }] })
      options.push(await option(mainZone))
      // Simulates an incomplete relation on the disposable database: the link stays active, the item does not.
      await query('update inventory_item set deleted_at=now() where id=$1', [kit[1]])
      return () => query('update inventory_item set deleted_at=null where id=$1', [kit[1]])
    }, 'serviceFailure')

    // The configured catalog stays for the remaining checks.
    await product({ status:'draft' })
    await eligible()
    await negatives()
    options.push(await option(mainZone))
    await t.test('catalogConfigured', () => expectBody(a.token, 'catalogConfigured', { revision:1 }))

    await t.test('reads write nothing', async () => {
      const tables = (await query("select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1"))
        .map(row => row.table_name)
      const fingerprint = async () => {
        const result = {}
        for (const table of tables) {
          result[table] = (await query(`select count(*)::int as n, md5(coalesce(string_agg(md5(t::text), '' order by md5(t::text)), '')) as h from "${table}" t`))[0]
        }
        return result
      }
      const writes = async () => {
        await wait(12_000)
        await query('select pg_stat_clear_snapshot()')
        return (await query("select coalesce(sum(n_tup_ins + n_tup_upd + n_tup_del), 0)::bigint::text as n from pg_stat_user_tables"))[0].n
      }
      const before = await fingerprint()
      const counted = await writes()
      for (let index = 0; index < 10; index++) {
        assert.equal((await setup(a.token)).status, 200)
        assert.equal((await setup(a.token, 'HEAD')).status, 200)
        assert.equal((await setup(b.token)).status, 200)
      }
      assert.equal(await writes(), counted, 'no rows inserted, updated or deleted while reading')
      assert.deepStrictEqual(await fingerprint(), before)
    })

    await t.test('no stale cross-user response', async () => {
      for (let index = 0; index < 3; index++) {
        assert.equal((await setup(a.token)).json.status, 'assigned')
        assert.deepStrictEqual((await setup(b.token)).json, contract.waiting)
      }
    })

    await t.test('read bounds: 200 products and 1,000 variants, one more is unavailable', async () => {
      const batch = async count => {
        for (let start = 0; start < count; start += 50) {
          const create = Array.from({ length:Math.min(50, count - start) }, () => {
            const handle = 'c2-bound-' + randomUUID()
            return { title:handle, handle, status:'draft', sales_channels:[{ id:store.channel }], shipping_profile_id:profile.id,
              options:[{ title:'Style', values:['S0'] }],
              variants:[{ title:'S0', options:{ Style:'S0' }, manage_inventory:false, prices:[{ currency_code:'usd', amount:1 }] }] }
          })
          const { created } = await admin('/admin/products/batch', { create })
          products.push(...created.map(item => item.id))
        }
      }
      const current = (await query(`select count(distinct p.id)::int as n from product p join product_sales_channel l on l.product_id = p.id
        where l.sales_channel_id=$1 and l.deleted_at is null and p.deleted_at is null and p.status in ('draft','published')`, [store.channel]))[0].n
      await batch(200 - current)
      assert.equal((await setup(a.token)).status, 200)
      await batch(1)
      const over = await setup(a.token)
      assert.equal(over.status, 503)
      assert.deepStrictEqual(over.json, contract.serviceFailure)
      assert.equal((await setup(a.token, 'HEAD')).status, 503)
      while (products.length > 2) {
        await admin('/admin/products/batch', { delete:products.splice(2, 100) })
      }
      const variants = async () => (await query(`select count(*)::int as n from product_variant v join product p on p.id = v.product_id
        join product_sales_channel l on l.product_id = p.id where l.sales_channel_id=$1 and l.deleted_at is null and p.deleted_at is null
        and v.deleted_at is null and p.status in ('draft','published')`, [store.channel]))[0].n
      const wide = async count => {
        const values = Array.from({ length:count }, (_, index) => 'V' + index)
        const handle = 'c2-wide-' + randomUUID()
        const { product:created } = await admin('/admin/products', { title:handle, handle, status:'draft', sales_channels:[{ id:store.channel }],
          shipping_profile_id:profile.id, options:[{ title:'Size', values }],
          variants:values.map(value => ({ title:value, options:{ Size:value }, manage_inventory:false, prices:[{ currency_code:'usd', amount:1 }] })) })
        products.push(created.id)
      }
      let missing = 1000 - await variants()
      while (missing > 0) { await wide(Math.min(100, missing)); missing = 1000 - await variants() }
      assert.equal(await variants(), 1000)
      assert.equal((await setup(a.token)).status, 200)
      await wide(1)
      const wider = await setup(a.token)
      assert.equal(wider.status, 503)
      assert.deepStrictEqual(wider.json, contract.serviceFailure)
      while (products.length > 2) await admin(`/admin/products/${products.pop()}`, undefined, 'DELETE')
      await expectBody(a.token, 'catalogConfigured', { revision:1 })
    })

    // Hold the catalog read inside the producer behind an exclusive lock, then change access underneath it.
    const held = async change => {
      const blocker = new Client({ connectionString:databaseUrl })
      await blocker.connect()
      try {
        await blocker.query('begin')
        await blocker.query('lock table region_country in access exclusive mode')
        const reading = setup(a.token)
        for (let check = 0; ; check++) {
          const [{ waiting }] = await query(`select count(*)::int as waiting from pg_stat_activity
            where datname=current_database() and wait_event_type='Lock' and query ilike '%region_country%'`)
          if (waiting > 0) break
          assert.ok(check < 300, 'the setup read never reached the held table')
          await wait(100)
        }
        await change()
        await blocker.query('commit')
        return await reading
      } finally { await blocker.end() }
    }

    await t.test('owner removal makes the assignment unavailable', async () => {
      await query('update "user" set deleted_at=now() where id=$1', [owner.id])
      try { await expectBody(a.token, 'revoked') }
      finally { await query('update "user" set deleted_at=null where id=$1', [owner.id]) }
      await expectBody(a.token, 'catalogConfigured', { revision:1 })
    })

    await t.test('a draft revision change during a read is unavailable, never mixed', async () => {
      const response = await held(async () => {
        const renamed = await request('/merchant/applicant/activation', { token:a.token, body:{ name:'Paper & Pine', revision:1 } })
        assert.equal(renamed.status, 200)
      })
      assert.equal(response.status, 503)
      assert.deepStrictEqual(response.json, contract.serviceFailure)
      await expectBody(a.token, 'catalogConfigured', { revision:2 })
    })

    await t.test('revocation during a read returns unavailable without details', async () => {
      // The native CLI boots its own container, which waits on the held table, so revoke the row as it would.
      const response = await held(() => query('update merchant_activation set revoked_at=now() where applicant_id=$1 and revoked_at is null', [a.id]))
      assert.equal(response.status, 200)
      assert.deepStrictEqual(response.json, contract.revoked)
      await expectBody(a.token, 'revoked')
      await expectBody(b.token, 'waiting')
    })

    await t.test('the native operator revokes access and a repeat stays revoked', async () => {
      // Reset only the SQL race fixture so the real operator exercises its write without the artificial lock.
      await query('update merchant_activation set revoked_at=null where applicant_id=$1', [a.id])
      await expectBody(a.token, 'catalogConfigured', { revision:2 })
      assert.equal(await operate('revoke'), true)
      await expectBody(a.token, 'revoked')
      assert.equal(await operate('revoke'), true)
      await expectBody(a.token, 'revoked')
      await expectBody(b.token, 'waiting')
    })
  } finally {
    await db.end()
  }
})
