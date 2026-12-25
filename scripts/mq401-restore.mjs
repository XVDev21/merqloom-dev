#!/usr/bin/env node
// MQ-401-0 W5: measure a database before a dump and after its restore, and compare. Runs inside the worker that
// scripts/mq401-runner.mjs starts.
//   snapshot <database url> <out.json>          every table's row count and checksum, sequences and database settings
//   compare <restore ms> <age ms> <dump bytes>  the files the runner wrote under /tmp
import assert from 'node:assert/strict'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

// The D1 order states, read through `medusa exec`: no server, job or subscriber of its own is started.
export const d1Script = `import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys } from '@medusajs/framework/utils'
import { writeFileSync } from 'node:fs'
import { readOrderViews } from '../modules/order-state/read'

export default async function d1({ container }: { container: MedusaContainer }) {
  const db = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as any
  const ids = (await db('order').whereNull('deleted_at').select('id').orderBy('id')).map((row: { id: string }) => row.id)
  const views = await readOrderViews(container, ids)
  writeFileSync(process.env.MQ401_D1_OUT!, JSON.stringify(ids.map((id: string) => [id, views.get(id) ?? null])))
}
`

const fixtureTables = ['supplier_proof_operation', 'supplier_proof_dispatch', 'supplier_proof_dispatch_attempt',
  'supplier_proof_dispatch_cursor', 'supplier_proof_merchant_retry']

async function snapshot(url, out) {
  const { Client } = createRequire(new URL('../apps/storefront/package.json', import.meta.url))('pg')
  const db = new Client({ connectionString:url })
  await db.connect()
  try {
    const rows = async sql => (await db.query(sql)).rows
    const tables = {}
    // Listed from the catalogue, so a table no migration knows about is still compared.
    for (const { s, t } of await rows(`select schemaname as s, tablename as t from pg_tables
      where schemaname not in ('pg_catalog', 'information_schema') order by 1, 2`)) {
      const [{ n, h }] = await rows(`select count(*)::int as n,
        md5(coalesce(string_agg(md5(r::text), '' order by md5(r::text)), '')) as h from "${s}"."${t}" r`)
      tables[`${s}.${t}`] = { rows:n, checksum:h }
    }
    const sequences = Object.fromEntries((await rows('select schemaname, sequencename, last_value::text from pg_sequences order by 1, 2'))
      .map(row => [`${row.schemaname}.${row.sequencename}`, row.last_value]))
    const settings = (await rows(`select unnest(setconfig) as setting from pg_db_role_setting
      where setdatabase = (select oid from pg_database where datname = current_database()) order by 1`)).map(row => row.setting)
    writeFileSync(out, JSON.stringify({ tables, sequences, settings }))
  } finally { await db.end() }
}

function compare(restoreMs, ageMs, bytes) {
  const read = name => JSON.parse(readFileSync(`/tmp/${name}.json`, 'utf8'))
  const source = read('source'), restored = read('restored'), plain = read('plain'), after = read('after-read')
  const names = Object.keys(source.tables)
  for (const table of fixtureTables) assert.ok(names.includes('public.' + table), `${table} is not among the source tables`)
  assert.ok(source.tables['public.supplier_proof_dispatch'].rows > 0, 'the source has no dispatch request')
  assert.ok(source.settings.some(setting => setting.startsWith('merqloom.c4_payment=')), 'the source has no proof marker')
  assert.deepEqual(restored.settings, source.settings, 'database settings differ')
  assert.deepEqual(restored.tables, source.tables, 'tables, row counts or checksums differ')
  assert.deepEqual(restored.sequences, source.sequences, 'sequence values differ')
  // The control: without --create the rows come back and the proof markers do not.
  assert.deepEqual(plain.settings, [], 'the control restore unexpectedly carried database settings')
  assert.deepEqual(plain.tables, source.tables, 'the control restore differs in its rows')

  // A view carries the clock of the read that built it, which is not stored state; every other field must be equal.
  const views = name => JSON.parse(readFileSync(`/tmp/${name}.json`, 'utf8'), (key, value) => key === 'now' ? undefined : value)
  const states = views('d1-source'), again = views('d1-restored')
  assert.ok(states.length > 0 && states.every(([, view]) => view), 'the source has an order without a state')
  assert.deepEqual(again, states, 'D1 order states differ')
  const changed = names.filter(name => JSON.stringify(after.tables[name]) !== JSON.stringify(restored.tables[name]))
  assert.deepEqual(changed.filter(name => name.includes('supplier_proof_dispatch')), [], 'the D1 read changed a dispatch table')

  const counted = {}
  for (const [, view] of states) counted[view.key] = (counted[view.key] ?? 0) + 1
  const summary = { tables:names.length, rows:names.reduce((sum, name) => sum + source.tables[name].rows, 0),
    sequences:Object.keys(source.sequences).length, settings:source.settings, orders:states.length, states:counted,
    tables_changed_by_d1_read:changed, restore_ms:Number(restoreMs), backup_age_at_restore_ms:Number(ageMs), dump_bytes:Number(bytes) }
  writeFileSync('/tmp/results/restore.json', JSON.stringify(summary, null, 1))
  console.log(`restore verified: ${JSON.stringify(summary)}`)
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'snapshot') await snapshot(...args)
  else if (command === 'compare') compare(...args)
  else { console.error('Usage: node scripts/mq401-restore.mjs snapshot <url> <out> | compare <ms> <ms> <bytes>'); process.exit(1) }
}
