import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'

// C5-Q: the pure exception queue (docs/handoffs/C5-MAPPING.md, A4, A6 and the C5 START clarification 1).
// No database, no network and no clock: every case injects `now`.
process.env.TS_NODE_PROJECT = new URL('../apps/backend/tsconfig.json', import.meta.url).pathname
const require = createRequire(new URL('../apps/backend/package.json', import.meta.url))
require('ts-node/register/transpile-only')
// Loaded per call, so a missing module fails each case on its own instead of aborting the file.
const load = () => require('./src/modules/supplier/exceptions.ts')
const exceptionsFor = (snapshot, now = NOW) => load().exceptionsFor(snapshot, now)

const NOW = new Date('2026-12-24T12:00:00.000Z')
const CREATED = '2026-12-24T00:00:00.000Z'
const APPROVED = '2026-12-24T01:00:00.000Z'
const run = (over = {}) => ({status:'succeeded', createdAt:'2026-12-24T11:54:00.000Z', completedAt:'2026-12-24T11:55:00.000Z', ...over})
// A healthy approved mapping by default. `over.run` may be null.
const snap = (over = {}) => ({
  review:{id:'smrev_1', status:'approved', origin:'review', createdAt:CREATED, approvedAt:APPROVED, retiredAt:null, costUpdatedAt:null,
    costAmount:500, costCurrency:'USD', supplierCode:'fictional-north', externalSku:'POUCH-NATURAL', ...over.review},
  variant:{available:true, usdPrice:1000, sku:'VAR-1', ...over.variant},
  freshness:{mappingLinked:true, latestRefresh:'succeeded', observation:{quantity:5, observedAt:'2026-12-24T11:55:00.000Z'}, ...over.freshness},
  run:'run' in over ? over.run : run(),
})
const kinds = list => list.map(item => item.kind)
const only = (snapshot, kind) => {
  const found = exceptionsFor(snapshot).filter(item => item.kind === kind)
  assert.equal(found.length, 1, `expected exactly one ${kind}`)
  return found[0]
}
const deepFreeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); Object.values(value).forEach(deepFreeze) }
  return value
}
const rejects = (snapshot, now = NOW) => assert.throws(() => exceptionsFor(snapshot, now), error => error instanceof load().ExceptionInputError)

test('a healthy approved mapping has no exceptions', () => {
  assert.deepEqual(exceptionsFor(snap()), [])
})

test('a retired mapping has no exceptions even when everything else is wrong', () => {
  assert.deepEqual(exceptionsFor(snap({review:{status:'retired', retiredAt:'2026-12-24T05:00:00.000Z', costAmount:null, costCurrency:null},
    variant:{available:false, usdPrice:null}, freshness:{mappingLinked:false}})), [])
})

test('every kind carries one action and a blocking flag, and the table is exact', () => {
  const reachable = [
    snap({review:{status:'legacy', approvedAt:null, costAmount:null, costCurrency:null}}),
    snap({review:{status:'draft', approvedAt:null, costAmount:null, costCurrency:null}}),
    snap({variant:{available:false}}),
    snap({variant:{usdPrice:null}, review:{costCurrency:'PHP'}}),
    snap({variant:{usdPrice:'invalid'}}),
    snap({review:{costAmount:1000}}),
    snap({freshness:{mappingLinked:false}}),
    snap({freshness:{observation:{quantity:5, observedAt:'2026-12-24T11:45:00.000Z'}}}),
    snap({freshness:{observation:{quantity:0, observedAt:'2026-12-24T11:56:00.000Z'}}}),
    snap({freshness:{observation:undefined}}),
    snap({freshness:{observation:{quantity:5, observedAt:'2026-12-24T12:00:00.000001Z'}}}),
    snap({freshness:{latestRefresh:'failed'}, run:run({status:'failed'})}),
    snap({freshness:{latestRefresh:'running'}, run:run({status:'running', completedAt:null})}),
    snap({freshness:{latestRefresh:'reconciliation'}, run:run({status:'reconciliation', completedAt:null})}),
  ]
  const table = {}
  for (const snapshot of reachable) for (const item of exceptionsFor(snapshot)) {
    assert.equal(item.owner, 'operator')
    table[item.kind] = {action:item.action, blocking:item.blocking}
  }
  assert.deepEqual(table, {
    LEGACY_UNREVIEWED:{action:'adopt-legacy', blocking:true},
    DRAFT_WAITING:{action:'review-draft', blocking:true},
    COST_MISSING:{action:'add-cost', blocking:true},
    VARIANT_UNAVAILABLE:{action:'retire-or-republish', blocking:true},
    PRICE_MISSING_USD:{action:'ask-for-usd-price', blocking:true},
    PRICE_INVALID_USD:{action:'ask-for-usd-price', blocking:true},
    PRICE_AT_OR_BELOW_COST:{action:'review-price-or-cost', blocking:false},
    COST_CURRENCY_DIFFERS:{action:'confirm-margin-manually', blocking:false},
    MAPPING_UNAVAILABLE:{action:'check-variant-stock-setup', blocking:true},
    STOCK_STALE:{action:'import-fresh-stock', blocking:true},
    OUT_OF_STOCK:{action:'check-supplier-stock', blocking:true},
    STOCK_UNKNOWN:{action:'import-fresh-stock', blocking:true},
    STOCK_FUTURE:{action:'check-supplier-stock', blocking:true},
    REFRESH_FAILED:{action:'import-fresh-stock', blocking:true},
    REFRESH_PENDING:{action:'wait-for-import', blocking:true},
    RECONCILIATION:{action:'escalate-import', blocking:true},
  })
})

test('a legacy row with no review is one blocking exception that ages from the base row', () => {
  const [item, ...rest] = exceptionsFor(snap({review:{id:'smap_9', status:'legacy', origin:'legacy-import', approvedAt:null, costAmount:null, costCurrency:null}}))
  assert.equal(rest.length, 0)
  assert.deepEqual(item, {kind:'LEGACY_UNREVIEWED', owner:'operator', blocking:true, action:'adopt-legacy', ageFrom:CREATED, mappingRef:'smap_9',
    reference:{supplierCode:'fictional-north', externalSku:'POUCH-NATURAL', variantSku:'VAR-1'}})
})

test('a draft waits for review, and a draft without cost or currency also needs a cost', () => {
  const draft = {status:'draft', approvedAt:null}
  assert.deepEqual(kinds(exceptionsFor(snap({review:draft}))), ['DRAFT_WAITING'])
  assert.equal(only(snap({review:draft}), 'DRAFT_WAITING').ageFrom, CREATED)
  const bare = snap({review:{...draft, costAmount:null, costCurrency:null}})
  assert.deepEqual(kinds(exceptionsFor(bare)), ['DRAFT_WAITING', 'COST_MISSING'])
  assert.equal(only(bare, 'COST_MISSING').ageFrom, CREATED)
})

test('a draft ignores variant, price and stock problems', () => {
  assert.deepEqual(kinds(exceptionsFor(snap({review:{status:'draft', approvedAt:null}, variant:{available:false, usdPrice:null},
    freshness:{mappingLinked:false}}))), ['DRAFT_WAITING'])
})

test('an approved mapping without cost still needs one', () => {
  const item = only(snap({review:{costAmount:null, costCurrency:null}}), 'COST_MISSING')
  assert.equal(item.ageFrom, CREATED)
  assert.equal(item.action, 'add-cost')
})

test('an unavailable variant suppresses price, margin, mapping and stock kinds but not a missing cost', () => {
  const unavailable = snap({review:{costAmount:null, costCurrency:null}, variant:{available:false, usdPrice:null},
    freshness:{mappingLinked:false}})
  assert.deepEqual(kinds(exceptionsFor(unavailable)), ['COST_MISSING', 'VARIANT_UNAVAILABLE'])
  assert.equal(only(unavailable, 'VARIANT_UNAVAILABLE').ageFrom, APPROVED)
  const phpStale = snap({review:{costCurrency:'PHP'}, variant:{available:false, usdPrice:'invalid'},
    freshness:{observation:{quantity:5, observedAt:'2026-12-23T00:00:00.000Z'}}})
  assert.deepEqual(kinds(exceptionsFor(phpStale)), ['VARIANT_UNAVAILABLE'])
})

test('a missing or unrepresentable USD price is blocking and ages from approval', () => {
  assert.equal(only(snap({variant:{usdPrice:null}}), 'PRICE_MISSING_USD').ageFrom, APPROVED)
  assert.equal(only(snap({variant:{usdPrice:'invalid'}}), 'PRICE_INVALID_USD').ageFrom, APPROVED)
  assert.deepEqual(kinds(exceptionsFor(snap({variant:{usdPrice:null}}))), ['PRICE_MISSING_USD'])
})

test('a USD price at or below a USD cost is advisory, with exact equality and one minor unit either side', () => {
  const at = only(snap({review:{costAmount:1000}}), 'PRICE_AT_OR_BELOW_COST')
  assert.deepEqual([at.blocking, at.action, at.ageFrom], [false, 'review-price-or-cost', APPROVED])
  assert.deepEqual(kinds(exceptionsFor(snap({review:{costAmount:1001}}))), ['PRICE_AT_OR_BELOW_COST'])
  assert.deepEqual(exceptionsFor(snap({review:{costAmount:999}})), [])
  assert.deepEqual(kinds(exceptionsFor(snap({review:{costAmount:0}, variant:{usdPrice:0}}))), ['PRICE_AT_OR_BELOW_COST'])
})

test('the margin kinds age from the later of approval and the latest cost change', () => {
  const later = '2026-12-24T03:00:00.000Z', earlier = '2026-12-24T00:30:00.000Z'
  assert.equal(only(snap({review:{costAmount:1000, costUpdatedAt:later}}), 'PRICE_AT_OR_BELOW_COST').ageFrom, later)
  assert.equal(only(snap({review:{costAmount:1000, costUpdatedAt:earlier}}), 'PRICE_AT_OR_BELOW_COST').ageFrom, APPROVED)
  assert.equal(only(snap({review:{costCurrency:'PHP', costUpdatedAt:later}}), 'COST_CURRENCY_DIFFERS').ageFrom, later)
  assert.equal(only(snap({review:{costCurrency:'PHP', costUpdatedAt:earlier}}), 'COST_CURRENCY_DIFFERS').ageFrom, APPROVED)
  // Fractional seconds decide the later timestamp.
  assert.equal(only(snap({review:{costAmount:1000, costUpdatedAt:'2026-12-24T01:00:00.000001Z'}}), 'PRICE_AT_OR_BELOW_COST').ageFrom,
    '2026-12-24T01:00:00.000001Z')
})

test('a cost in another currency is never compared with the USD price', () => {
  for (const currency of ['PHP', 'EUR', 'JPY']) {
    const found = exceptionsFor(snap({review:{costCurrency:currency, costAmount:1}}))
    assert.deepEqual(kinds(found), ['COST_CURRENCY_DIFFERS'], currency)
    assert.equal(found[0].blocking, false)
    assert.equal(found[0].action, 'confirm-margin-manually')
  }
  // A cost above the price in another currency raises no price kind: the amounts are not comparable.
  assert.deepEqual(kinds(exceptionsFor(snap({review:{costCurrency:'PHP', costAmount:99999}, variant:{usdPrice:1}}))), ['COST_CURRENCY_DIFFERS'])
})

test('a missing price and a foreign-currency cost are both reported, in table order', () => {
  assert.deepEqual(kinds(exceptionsFor(snap({review:{costCurrency:'PHP'}, variant:{usdPrice:null}}))), ['PRICE_MISSING_USD', 'COST_CURRENCY_DIFFERS'])
})

test('stock age is exactly fifteen minutes, and a stale observation ages from its own time', () => {
  assert.deepEqual(exceptionsFor(snap({freshness:{observation:{quantity:5, observedAt:'2026-12-24T11:45:00.001Z'}}})), [])
  const stale = only(snap({freshness:{observation:{quantity:5, observedAt:'2026-12-24T11:45:00.000Z'}}}), 'STOCK_STALE')
  assert.deepEqual([stale.ageFrom, stale.action, stale.blocking], ['2026-12-24T11:45:00.000Z', 'import-fresh-stock', true])
})

test('a configured threshold applies to the freshness decision', () => {
  const observed = {quantity:5, observedAt:'2026-12-24T11:55:00.000Z'}
  assert.deepEqual(exceptionsFor(snap({freshness:{observation:observed}})), [])
  assert.deepEqual(kinds(exceptionsFor(snap({freshness:{observation:observed, thresholdMs:60000}}))), ['STOCK_STALE'])
})

test('zero stock ages from the observation', () => {
  const item = only(snap({freshness:{observation:{quantity:0, observedAt:'2026-12-24T11:56:00.000Z'}}}), 'OUT_OF_STOCK')
  assert.deepEqual([item.ageFrom, item.action], ['2026-12-24T11:56:00.000Z', 'check-supplier-stock'])
})

test('unknown stock ages from the run completion, then run creation, then approval', () => {
  const noObservation = {observation:undefined}
  assert.equal(only(snap({freshness:noObservation}), 'STOCK_UNKNOWN').ageFrom, '2026-12-24T11:55:00.000Z')
  assert.equal(only(snap({freshness:noObservation, run:run({completedAt:null})}), 'STOCK_UNKNOWN').ageFrom, '2026-12-24T11:54:00.000Z')
  assert.equal(only(snap({freshness:{latestRefresh:undefined, observation:undefined}, run:null}), 'STOCK_UNKNOWN').ageFrom, APPROVED)
})

test('a future observation ages from the run, never from the future time', () => {
  const future = '2026-12-24T12:00:00.000001Z'
  const item = only(snap({freshness:{observation:{quantity:5, observedAt:future}}}), 'STOCK_FUTURE')
  assert.equal(item.ageFrom, '2026-12-24T11:55:00.000Z')
  assert.notEqual(item.ageFrom, future)
  assert.equal(item.action, 'check-supplier-stock')
})

test('a failed or rejected refresh ages from the run, not from the old observation', () => {
  const old = {quantity:5, observedAt:'2026-12-24T11:00:00.000Z'}
  for (const status of ['failed', 'rejected']) {
    const item = only(snap({freshness:{latestRefresh:status, observation:old}, run:run({status, completedAt:'2026-12-24T11:58:00.000Z'})}), 'REFRESH_FAILED')
    assert.deepEqual([item.ageFrom, item.action], ['2026-12-24T11:58:00.000Z', 'import-fresh-stock'], status)
  }
  assert.equal(only(snap({freshness:{latestRefresh:'failed', observation:old}, run:run({status:'failed', completedAt:null})}), 'REFRESH_FAILED').ageFrom,
    '2026-12-24T11:54:00.000Z')
})

test('a pending refresh waits, and ages from the run start', () => {
  const item = only(snap({freshness:{latestRefresh:'running', observation:{quantity:5, observedAt:'2026-12-24T11:00:00.000Z'}},
    run:run({status:'running', createdAt:'2026-12-24T11:59:00.000Z', completedAt:null})}), 'REFRESH_PENDING')
  assert.deepEqual([item.ageFrom, item.action, item.blocking], ['2026-12-24T11:59:00.000Z', 'wait-for-import', true])
})

test('reconciliation escalates, never clears, and ages from the run start', () => {
  const item = only(snap({freshness:{latestRefresh:'reconciliation'}, run:run({status:'reconciliation', createdAt:'2026-12-24T11:30:00.000Z', completedAt:null})}),
    'RECONCILIATION')
  assert.deepEqual([item.ageFrom, item.action], ['2026-12-24T11:30:00.000Z', 'escalate-import'])
})

test('at most one freshness kind applies, in decideFreshness order', () => {
  const stale = {quantity:0, observedAt:'2026-12-20T00:00:00.000Z'}
  assert.deepEqual(kinds(exceptionsFor(snap({freshness:{latestRefresh:'reconciliation', observation:stale}, run:run({status:'reconciliation', completedAt:null})}))),
    ['RECONCILIATION'])
  assert.deepEqual(kinds(exceptionsFor(snap({freshness:{mappingLinked:false, latestRefresh:'reconciliation', observation:stale},
    run:run({status:'reconciliation', completedAt:null})}))), ['MAPPING_UNAVAILABLE'])
})

test('an unlinked mapping asks for a stock setup check and ages from approval', () => {
  const item = only(snap({freshness:{mappingLinked:false}}), 'MAPPING_UNAVAILABLE')
  assert.deepEqual([item.ageFrom, item.action, item.blocking], [APPROVED, 'check-variant-stock-setup', true])
})

test('an approved legacy-import row without an approval time ages from its creation', () => {
  const legacyApproved = {origin:'legacy-import', approvedAt:null}
  assert.equal(only(snap({review:legacyApproved, variant:{available:false}}), 'VARIANT_UNAVAILABLE').ageFrom, CREATED)
  assert.equal(only(snap({review:{...legacyApproved, costCurrency:'PHP'}}), 'COST_CURRENCY_DIFFERS').ageFrom, CREATED)
  rejects(snap({review:{origin:'review', approvedAt:null}}))
})

test('a null variant SKU never throws and is reported as null', () => {
  const found = exceptionsFor(snap({variant:{sku:null, usdPrice:null}}))
  assert.deepEqual(found.map(item => item.reference), [{supplierCode:'fictional-north', externalSku:'POUCH-NATURAL', variantSku:null}])
  assert.equal(exceptionsFor(snap({variant:{sku:null}})).length, 0)
  assert.equal(exceptionsFor(snap({variant:{sku:null}, review:{status:'draft', approvedAt:null}}))[0].reference.variantSku, null)
})

test('each exception references its mapping and its supplier SKU', () => {
  const item = only(snap({variant:{usdPrice:null}}), 'PRICE_MISSING_USD')
  assert.equal(item.mappingRef, 'smrev_1')
  assert.deepEqual(item.reference, {supplierCode:'fictional-north', externalSku:'POUCH-NATURAL', variantSku:'VAR-1'})
})

test('a currency is checked by shape only', () => {
  for (const currency of ['usd', 'US', 'USDD', 'U1D', '']) rejects(snap({review:{costCurrency:currency}}))
  assert.deepEqual(kinds(exceptionsFor(snap({review:{costCurrency:'XYZ'}}))), ['COST_CURRENCY_DIFFERS'])
})

test('malformed input throws ExceptionInputError and never returns an empty queue', () => {
  const bad = [
    ['null snapshot', null],
    ['missing review', {...snap(), review:undefined}],
    ['unknown status', snap({review:{status:'pending'}})],
    ['unknown origin', snap({review:{origin:'import'}})],
    ['local timestamp', snap({review:{approvedAt:'2026-12-24 01:00:00'}})],
    ['offset timestamp', snap({review:{createdAt:'2026-12-24T00:00:00+08:00'}})],
    ['impossible date', snap({review:{createdAt:'2026-02-30T00:00:00.000Z'}})],
    ['bad cost update time', snap({review:{costUpdatedAt:'yesterday'}})],
    ['negative cost', snap({review:{costAmount:-1}})],
    ['fractional cost', snap({review:{costAmount:1.5}})],
    ['unsafe cost', snap({review:{costAmount:Number.MAX_SAFE_INTEGER + 1}})],
    ['string cost', snap({review:{costAmount:'500'}})],
    ['cost without currency', snap({review:{costCurrency:null}})],
    ['currency without cost', snap({review:{costAmount:null}})],
    ['float price', snap({variant:{usdPrice:10.5}})],
    ['negative price', snap({variant:{usdPrice:-1}})],
    ['string price', snap({variant:{usdPrice:'10'}})],
    ['undefined price', snap({variant:{usdPrice:undefined}})],
    ['non-boolean availability', snap({variant:{available:'yes'}})],
    ['numeric variant sku', snap({variant:{sku:12}})],
    ['missing variant', {...snap(), variant:undefined}],
    ['missing freshness', {...snap(), freshness:undefined}],
    ['missing run key', (() => { const value = snap(); delete value.run; return value })()],
    ['unknown refresh status', snap({freshness:{latestRefresh:'queued'}})],
    ['refresh without a run', snap({run:null})],
    ['run contradicts refresh', snap({run:run({status:'failed'})})],
    ['run without a refresh', snap({freshness:{latestRefresh:undefined}})],
    ['bad run time', snap({run:run({completedAt:'later'})})],
    ['bad observation time', snap({freshness:{observation:{quantity:5, observedAt:'2026-12-24T11:55:00'}}})],
    ['zero threshold', snap({freshness:{thresholdMs:0}})],
    ['bad threshold type', snap({freshness:{thresholdMs:'900000'}})],
    ['threshold hidden by an unavailable variant', snap({variant:{available:false}, freshness:{thresholdMs:-5}})],
  ]
  for (const [name, snapshot] of bad) assert.throws(() => exceptionsFor(snapshot), error => error instanceof load().ExceptionInputError, name)
})

test('an invalid clock throws', () => {
  // Called directly: the `rejects` helper would replace an undefined clock with its default.
  for (const now of [undefined, null, '2026-12-24T12:00:00.000Z', Date.now(), new Date('nope')])
    assert.throws(() => load().exceptionsFor(snap(), now), error => error instanceof load().ExceptionInputError)
})

test('ExceptionInputError is an Error with a stable name and no echoed input', () => {
  const { ExceptionInputError } = load()
  let caught
  try { exceptionsFor(snap({review:{costAmount:-7, supplierCode:'SECRET-SUPPLIER'}})) } catch (error) { caught = error }
  assert.ok(caught instanceof ExceptionInputError && caught instanceof Error)
  assert.equal(caught.name, 'ExceptionInputError')
  assert.doesNotMatch(String(caught.message), /SECRET-SUPPLIER|-7/)
})

test('the snapshot is never mutated and results are fresh objects', () => {
  const frozen = deepFreeze(snap({variant:{usdPrice:null}, review:{costCurrency:'PHP'}}))
  const first = exceptionsFor(frozen)
  assert.equal(first.length, 2)
  first[0].kind = 'CHANGED'
  assert.deepEqual(kinds(exceptionsFor(frozen)), ['PRICE_MISSING_USD', 'COST_CURRENCY_DIFFERS'])
})

test('one snapshot returns its exceptions oldest first, then in table order', () => {
  const found = exceptionsFor(snap({review:{costCurrency:'PHP', costUpdatedAt:'2026-12-24T02:00:00.000Z'}, variant:{usdPrice:null}}))
  assert.deepEqual(found.map(item => [item.kind, item.ageFrom]), [['PRICE_MISSING_USD', APPROVED], ['COST_CURRENCY_DIFFERS', '2026-12-24T02:00:00.000Z']])
})

const item = (kind, ageFrom, mappingRef) => ({kind, owner:'operator', blocking:true, action:'x', ageFrom, mappingRef,
  reference:{supplierCode:'s', externalSku:'k', variantSku:null}})

test('orderExceptions sorts by age, then table order of kind, then mapping reference', () => {
  const { orderExceptions } = load()
  const list = [
    item('STOCK_STALE', '2026-12-24T03:00:00.000Z', 'smrev_a'),
    item('COST_MISSING', '2026-12-24T01:00:00.000Z', 'smrev_b'),
    item('DRAFT_WAITING', '2026-12-24T01:00:00.000Z', 'smrev_z'),
    item('DRAFT_WAITING', '2026-12-24T01:00:00.000Z', 'smrev_c'),
    item('RECONCILIATION', '2026-12-24T01:00:00.000Z', 'smap_a'),
    item('LEGACY_UNREVIEWED', '2026-12-24T01:00:00.000Z', 'smap_b'),
    item('STOCK_STALE', '2026-12-24T00:59:59.999999Z', 'smrev_q'),
  ]
  assert.deepEqual(orderExceptions(list).map(entry => `${entry.kind}:${entry.mappingRef}`), [
    'STOCK_STALE:smrev_q', 'LEGACY_UNREVIEWED:smap_b', 'DRAFT_WAITING:smrev_c', 'DRAFT_WAITING:smrev_z', 'COST_MISSING:smrev_b',
    'RECONCILIATION:smap_a', 'STOCK_STALE:smrev_a',
  ])
})

test('orderExceptions compares fractional seconds in full and treats a missing fraction as zero', () => {
  const { orderExceptions } = load()
  const list = [item('STOCK_STALE', '2026-12-24T01:00:00.000001Z', 'b'), item('STOCK_STALE', '2026-12-24T01:00:00Z', 'c'), item('STOCK_STALE', '2026-12-24T01:00:00.000Z', 'a')]
  assert.deepEqual(orderExceptions(list).map(entry => entry.mappingRef), ['a', 'c', 'b'])
})

test('orderExceptions returns a new array, leaves its input alone, and is stable for an empty list', () => {
  const { orderExceptions } = load()
  const list = deepFreeze([item('STOCK_STALE', '2026-12-24T03:00:00.000Z', 'b'), item('DRAFT_WAITING', '2026-12-24T01:00:00.000Z', 'a')])
  const ordered = orderExceptions(list)
  assert.notEqual(ordered, list)
  assert.deepEqual(list.map(entry => entry.mappingRef), ['b', 'a'])
  assert.deepEqual(orderExceptions([]), [])
})

test('orderExceptions rejects malformed entries instead of dropping them', () => {
  const { orderExceptions, ExceptionInputError } = load()
  const good = item('STOCK_STALE', '2026-12-24T03:00:00.000Z', 'a')
  for (const list of [null, [null], [{...good, kind:'MADE_UP'}], [{...good, ageFrom:'tomorrow'}], [{...good, mappingRef:''}], [{...good, mappingRef:7}]]) {
    assert.throws(() => orderExceptions(list), error => error instanceof ExceptionInputError)
  }
})

test('combined mappings order across the queue', () => {
  const { orderExceptions } = load()
  const older = exceptionsFor(snap({review:{id:'smrev_old', approvedAt:'2026-12-23T00:00:00.000Z'}, variant:{usdPrice:null}}))
  const newer = exceptionsFor(snap({review:{id:'smrev_new'}, variant:{usdPrice:null}}))
  assert.deepEqual(orderExceptions([...newer, ...older]).map(entry => entry.mappingRef), ['smrev_old', 'smrev_new'])
})

test('the module stays pure: no database, network, clock or environment access', () => {
  const source = readFileSync(new URL('../apps/backend/src/modules/supplier/exceptions.ts', import.meta.url), 'utf8')
  const imports = [...source.matchAll(/^\s*(?:import|export)\b[^'"\n]*\bfrom\s+['"]([^'"]+)['"]/gm)].map(match => match[1]).sort()
  assert.deepEqual(imports, ['./freshness', './time'])
  for (const forbidden of [/Date\.now\(/, /new Date\(\)/, /process\.env/, /\bfetch\(/, /\bawait\b/, /\basync\b/, /Math\.random/, /\brequire\(/])
    assert.doesNotMatch(source, forbidden)
})
