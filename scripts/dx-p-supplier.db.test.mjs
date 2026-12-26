// DX-P · the migration and the storage rules on a real, empty PostgreSQL. DXP_DATABASE_SERVER must point at a throwaway
// server: the test creates its own databases and never drops one. Needs installed dependencies.
import test from 'node:test'
import assert from 'node:assert/strict'
import * as crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'

const storefront = createRequire(new URL('../apps/storefront/package.json', import.meta.url))
const backend = createRequire(new URL('../apps/backend/package.json', import.meta.url))
const ts = storefront('typescript')
const utils = backend('@medusajs/framework/utils')
const server = process.env.DXP_DATABASE_SERVER
const options = { skip:!server && 'DXP_DATABASE_SERVER is not set' }

function load(path, modules) {
  const file = new URL('../apps/backend/src/modules/supplier-application/' + path, import.meta.url)
  assert.ok(existsSync(file), file.pathname + ' does not exist')
  const compiled = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions:{ module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  new Function('exports', 'require', compiled.outputText)(exports, name => {
    assert.ok(Object.hasOwn(modules, name), 'unexpected import ' + name)
    return modules[name]
  })
  return exports
}
// A fresh instance each time, because the database verification is cached for the life of a process.
const application = () => load('application.ts', { 'node:crypto':crypto, '@medusajs/framework/utils':utils })

function migrationSql() {
  class Migration { statements = []; addSql(statement) { this.statements.push(statement) } }
  const { Migration20261226000100 } = load('migrations/Migration20261226000100.ts',
    { '@medusajs/framework/mikro-orm/migrations':{ Migration }, '@medusajs/framework/utils':utils })
  return new Migration20261226000100()
}

const url = name => { const target = new URL(server); target.pathname = '/' + name; return target.href }
const connections = []
const connect = name => {
  const db = utils.createPgConnection({ clientUrl:url(name), pool:{ min:0, max:12 } })
  connections.push(db)
  return db
}
const container = db => ({ resolve:() => db })
const migrate = async db => {
  const migration = migrationSql()
  await migration.up()
  await db.transaction(async trx => { for (const statement of migration.statements) await trx.raw(statement.replaceAll('?', '\\?')) })
}
const hasTable = async db => (await db.raw("select to_regclass('public.supplier_application') as name")).rows[0].name !== null

const submission = changes => ({ requestKey:crypto.randomUUID(), businessName:'Synthetic Supply Co', contactName:'Test Person',
  contactEmail:'supply@example.test', country:'Philippines', categories:'Desk accessories',
  fulfilment:'We hold stock and ship in two days.', message:'', ...changes })

let db
test.before(async () => {
  if (!server) return
  const admin = connect('postgres')
  for (const name of ['mq_dxp', 'mq_dxp_other']) await admin.raw(`create database ${name}`)
  db = connect('mq_dxp')
})
test.after(async () => { for (const connection of connections) await connection.destroy() })

test('the migration refuses an unmarked database and another name, creating nothing', options, async () => {
  const other = connect('mq_dxp_other')
  await other.raw("alter database mq_dxp_other set merqloom.dxp_supplier = 'enabled'")
  for (const target of [db, connect('mq_dxp_other')]) {
    await assert.rejects(migrate(target), /requires the verified disposable proof database/)
    assert.equal(await hasTable(target), false)
  }
  // A session setting is not the database marker.
  await assert.rejects(db.transaction(async trx => {
    await trx.raw("set local merqloom.dxp_supplier = 'enabled'")
    const migration = migrationSql()
    await migration.up()
    for (const statement of migration.statements) await trx.raw(statement.replaceAll('?', '\\?'))
  }), /requires the verified disposable proof database/)
  assert.equal(await application().supplierApplicationDatabaseVerified(container(db)), false)
})

test('the marked database is verified and migrated, and the migration cannot be reversed', options, async () => {
  await db.raw("alter database mq_dxp set merqloom.dxp_supplier = 'enabled'")
  const marked = connect('mq_dxp')
  await migrate(marked)
  assert.equal(await hasTable(marked), true)
  assert.equal(await application().supplierApplicationDatabaseVerified(container(marked)), true)
  db = marked
  await assert.rejects(migrationSql().down(), /Preserve supplier applications/)
})

test('the table itself refuses what the route would refuse', options, async () => {
  const row = { id:'sap_' + 'A'.repeat(26), request_key:crypto.randomUUID(), body_digest:'a'.repeat(64), status:'received',
    business_name:'Co', contact_name:'Me', contact_email:'a@b.co', country:'PH', categories:'Ab', fulfilment:'x'.repeat(10), message:'', revision:1 }
  const refused = async changes => assert.rejects(db('supplier_application').insert({ ...row, ...changes }), undefined, JSON.stringify(changes))
  for (const changes of [{ status:'open' }, { business_name:'x' }, { business_name:'x'.repeat(81) }, { contact_name:'x' },
    { contact_email:'x'.repeat(255) }, { country:'x'.repeat(57) }, { categories:'x'.repeat(201) }, { fulfilment:'short' },
    { message:'x'.repeat(1001) }, { body_digest:'abc' }, { revision:0 }]) await refused(changes)
})

test('a submission is stored once, however often and however concurrently it is sent', options, async () => {
  const { submitApplication } = application()
  const first = submission()
  const sends = await Promise.all(Array.from({ length:8 }, () => submitApplication(container(db), first)))
  assert.deepEqual([...new Set(sends)], ['received'])
  assert.equal(await submitApplication(container(db), { ...first, message:'changed' }), 'reused')
  const rows = await db('supplier_application').select('*')
  assert.equal(rows.length, 1)
  assert.match(rows[0].id, /^sap_[0-9A-Z]{20,40}$/)
  assert.equal(rows[0].status, 'received')
  assert.equal(rows[0].contact_email, 'supply@example.test')
})

test('the same application is stored once in 24 hours, whatever its key and however concurrently', options, async () => {
  const { submitApplication } = application()
  await db('supplier_application').del()
  const sends = await Promise.all(Array.from({ length:8 }, () => submitApplication(container(db), submission())))
  assert.deepEqual([...new Set(sends)], ['received'])
  assert.equal((await db('supplier_application').select('id')).length, 1)
  await submitApplication(container(db), submission({ message:'one word more' }))
  assert.equal((await db('supplier_application').select('id')).length, 2, 'any changed field is a new application')
  await db('supplier_application').update({ created_at:db.raw("now() - interval '25 hours'") })
  assert.equal(await submitApplication(container(db), submission()), 'received')
  assert.equal((await db('supplier_application').select('id')).length, 3, 'after a day it is new again')
})

test('no more than 50 new applications in 24 hours, under any concurrency', options, async () => {
  const { submitApplication } = application()
  await db('supplier_application').del()
  const kept = submission()
  const fresh = () => submission({ message:crypto.randomUUID() })
  assert.equal(await submitApplication(container(db), kept), 'received')
  const results = await Promise.all(Array.from({ length:60 }, () => submitApplication(container(db), fresh())))
  assert.equal(results.filter(result => result === 'received').length, 49)
  assert.equal(results.filter(result => result === 'full').length, 11)
  assert.equal(await submitApplication(container(db), kept), 'received', 'a resend still answers once the day is full')
  assert.equal(await submitApplication(container(db), { ...kept, requestKey:crypto.randomUUID() }), 'full', 'a copy under a new key does not')
  await db('supplier_application').where({ request_key:kept.requestKey }).update({ created_at:db.raw("now() - interval '25 hours'") })
  assert.equal(await submitApplication(container(db), fresh()), 'received')
  assert.equal(await submitApplication(container(db), fresh()), 'full')
})

test('the operator lists, reads and moves an application with its exact revision', options, async () => {
  const { submitApplication, operatorList, operatorShow, operatorTransition } = application()
  await db('supplier_application').del()
  await submitApplication(container(db), submission({ message:'Hello' }))
  const [listed] = await operatorList(container(db))
  assert.deepEqual(Object.keys(listed).sort(), ['businessName', 'country', 'createdAt', 'id', 'revision', 'status'])
  const shown = await operatorShow(container(db), listed.id)
  assert.equal(shown.contactEmail, 'supply@example.test')
  assert.equal(shown.fulfilment, 'We hold stock and ship in two days.')
  assert.equal(shown.message, 'Hello')
  assert.ok(!('requestKey' in shown) && !('bodyDigest' in shown))
  const move = (action, revision) => operatorTransition(container(db), listed.id, revision, action)
  assert.equal(await operatorTransition(container(db), 'sap_' + 'Z'.repeat(26), 1, 'accept'), 'not-found')
  assert.equal(await move('accept', 1), 'invalid', 'accept needs contact first')
  assert.equal(await move('contacted', 2), 'stale')
  assert.equal(await move('contacted', 1), 'applied')
  assert.equal(await move('contacted', 1), 'repeated')
  assert.equal(await move('accept', 1), 'stale')
  assert.equal(await move('accept', 2), 'applied')
  assert.equal(await move('decline', 3), 'invalid')
  assert.deepEqual(await operatorList(container(db)), [], 'a decided application leaves the list')
  assert.equal((await operatorShow(container(db), listed.id)).status, 'accepted')
  assert.equal(await operatorShow(container(db), 'sap_' + 'Z'.repeat(26)), null)
})
