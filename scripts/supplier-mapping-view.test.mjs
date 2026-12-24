// C5-U pure view logic (docs/handoffs/C5-MAPPING.md, A4 and A7). No server, database or browser.
//   node --test scripts/supplier-mapping-view.test.mjs
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'

process.env.TS_NODE_PROJECT = new URL('../apps/backend/tsconfig.json', import.meta.url).pathname
const require = createRequire(new URL('../apps/backend/package.json', import.meta.url))
require('ts-node/register/transpile-only')
const view = () => require('./src/admin/routes/suppliers/mapping-view.ts')

const mapping = (over = {}) => ({
  id:'smrev_1', status:'draft', origin:'review', revision:2, supplierId:'sup_1', supplierCode:'fictional-north', externalSku:'SKU-A',
  variant:{id:'variant_1', productId:'prod_1', sku:'MQ-A', title:'Natural'}, linked:null, cost:{amount:650, currency:'USD'},
  createdAt:'2026-12-24T00:00:00.000Z', approvedAt:null, retiredAt:null, retireReason:null, ...over,
})
const sequence = () => { let n = 0; return () => `key-${++n}` }

test('an operator amount becomes minor units without floating point or rounding', () => {
  const { parseAmount } = view()
  const accepted = [['12.34', 1234], ['12', 1200], ['12.5', 1250], ['0', 0], ['0.07', 7], ['19.99', 1999], ['  8.00 ', 800],
    ['007', 700], ['90071992547409.91', 9007199254740991]]
  for (const [input, minor] of accepted) assert.equal(parseAmount(input), minor, input)
})

test('an amount that would need a guess is refused', () => {
  const { parseAmount } = view()
  for (const input of ['', ' ', '.5', '12.', '12.345', '-1', '+1', '1,000', '1e3', '0x10', 'abc', '1 000', '90071992547409.92'])
    assert.equal(parseAmount(input), null, JSON.stringify(input))
})

test('saved costs show their currency code and always two decimals', () => {
  const { formatMoney, inputAmount } = view()
  assert.equal(formatMoney({amount:1234, currency:'USD'}), 'USD 12.34')
  assert.equal(formatMoney({amount:5, currency:'PHP'}), 'PHP 0.05')
  assert.equal(formatMoney({amount:123456789, currency:'USD'}), 'USD 1,234,567.89')
  assert.equal(formatMoney({amount:100000, currency:'PHP'}), 'PHP 1,000.00')
  assert.equal(inputAmount(1250), '12.50')
  assert.equal(inputAmount(123456789), '1234567.89')
})

test('age comes from the server seconds, in whole units', () => {
  const { formatAge } = view()
  const cases = [[0, 'under 1 min'], [59, 'under 1 min'], [60, '1 min'], [3599, '59 min'], [3600, '1 h'], [86399, '23 h'],
    [86400, '1 day'], [172800, '2 days']]
  for (const [seconds, text] of cases) assert.equal(formatAge(seconds), text, String(seconds))
})

test('one idempotency key per distinct body: reused on retry, replaced when any field changes', () => {
  const { keyedAction } = view()
  const next = sequence()
  const body = {supplierId:'sup_1', externalSku:'SKU-A', variantId:'variant_1', cost:{amount:650, currency:'USD'}}
  const first = keyedAction(null, body, next)
  assert.equal(first.key, 'key-1')
  assert.equal(keyedAction(first, {...body}, next).key, 'key-1')
  assert.equal(keyedAction(first, {cost:{currency:'USD', amount:650}, variantId:'variant_1', externalSku:'SKU-A', supplierId:'sup_1'}, next).key, 'key-1')
  for (const changed of [{externalSku:'SKU-B'}, {variantId:'variant_2'}, {supplierId:'sup_2'}, {cost:{amount:651, currency:'USD'}},
    {cost:{amount:650, currency:'PHP'}}, {cost:undefined}])
    assert.notEqual(keyedAction(first, {...body, ...changed}, next).key, 'key-1', JSON.stringify(changed))
})

test('a draft body trims the SKU, omits an empty cost and names the field that is wrong', () => {
  const { draftBody } = view()
  const form = {supplierId:'sup_1', externalSku:'  SKU-A ', variantId:'variant_1', amount:'', currency:'USD'}
  assert.deepEqual(draftBody(form), {body:{supplierId:'sup_1', externalSku:'SKU-A', variantId:'variant_1'}})
  assert.deepEqual(draftBody({...form, amount:'6.50', currency:'PHP'}),
    {body:{supplierId:'sup_1', externalSku:'SKU-A', variantId:'variant_1', cost:{amount:650, currency:'PHP'}}})
  assert.deepEqual(draftBody({...form, supplierId:''}), {invalid:'supplier'})
  assert.deepEqual(draftBody({...form, externalSku:'   '}), {invalid:'sku'})
  assert.deepEqual(draftBody({...form, variantId:''}), {invalid:'variant'})
  assert.deepEqual(draftBody({...form, amount:'6.505'}), {invalid:'amount'})
})

test('only an empty 404 means the gate is off', () => {
  const { isGateOff } = view()
  assert.equal(isGateOff({status:404}), true)
  assert.equal(isGateOff({status:404, code:'SUPPLIER_MAPPING_NOT_FOUND'}), false)
  for (const status of [0, 401, 403, 500]) assert.equal(isGateOff({status}), false, String(status))
})

test('a 409 whose mapping already shows the intended result counts as landed', () => {
  const { writeOutcome } = view()
  const conflict = (current, code = 'REVISION_CONFLICT') => ({status:409, code, mapping:current})
  const approved = mapping({status:'approved', linked:true})
  const retired = mapping({status:'retired'})
  assert.equal(writeOutcome(conflict(approved), {type:'approve'}).kind, 'landed')
  assert.equal(writeOutcome(conflict(mapping()), {type:'cost', cost:{amount:650, currency:'USD'}}).kind, 'landed')
  assert.equal(writeOutcome(conflict(retired), {type:'retire'}).kind, 'landed')
  assert.equal(writeOutcome(conflict(mapping(), 'INVALID_STATE'), {type:'adopt'}).kind, 'landed')
})

test('a 409 whose mapping does not show the intended result is a conflict', () => {
  const { writeOutcome } = view()
  const conflict = (current, code = 'REVISION_CONFLICT') => ({status:409, code, mapping:current})
  assert.equal(writeOutcome(conflict(mapping()), {type:'approve'}).kind, 'conflict')
  // A retirement that stopped half way is not an approval that landed.
  assert.equal(writeOutcome(conflict(mapping({status:'approved', linked:false})), {type:'approve'}).kind, 'conflict')
  assert.equal(writeOutcome(conflict(mapping()), {type:'cost', cost:{amount:651, currency:'USD'}}).kind, 'conflict')
  assert.equal(writeOutcome(conflict(mapping()), {type:'cost', cost:{amount:650, currency:'PHP'}}).kind, 'conflict')
  assert.equal(writeOutcome(conflict(mapping({status:'retired'})), {type:'cost', cost:{amount:650, currency:'USD'}}).kind, 'conflict')
  assert.equal(writeOutcome(conflict(mapping({status:'approved', linked:true})), {type:'retire'}).kind, 'conflict')
  assert.equal(writeOutcome(conflict(mapping({status:'legacy', revision:null}), 'INVALID_STATE'), {type:'adopt'}).kind, 'conflict')
  assert.equal(writeOutcome({status:409, code:'REVISION_CONFLICT'}, {type:'approve'}).kind, 'conflict')
})

test('a collision on draft or adopt is never read as landed, and each refusal says something different', () => {
  const { writeOutcome } = view()
  const codes = ['VARIANT_ALREADY_MAPPED', 'SUPPLIER_SKU_RESERVED', 'COST_REQUIRED', 'VARIANT_UNAVAILABLE', 'IDEMPOTENCY_CONFLICT']
  const messages = codes.map(code => {
    const outcome = writeOutcome({status:409, code, mapping:mapping()}, {type:'draft'})
    assert.equal(outcome.kind, 'rejected', code)
    return outcome.message
  })
  for (const code of ['UNSUPPORTED_CURRENCY', 'INVALID_REQUEST']) {
    const outcome = writeOutcome({status:400, code}, {type:'draft'})
    assert.equal(outcome.kind, 'rejected', code)
    messages.push(outcome.message)
  }
  assert.equal(new Set(messages.filter(Boolean)).size, 7)
})

test('denied, missing and unconfirmed writes are told apart', () => {
  const { writeOutcome } = view()
  for (const status of [401, 403]) assert.equal(writeOutcome({status, code:'SUPPLIER_FORBIDDEN'}, {type:'approve'}).kind, 'denied')
  assert.equal(writeOutcome({status:404, code:'SUPPLIER_MAPPING_NOT_FOUND'}, {type:'approve'}).kind, 'missing')
  for (const status of [0, 500, 502, 503]) assert.equal(writeOutcome({status}, {type:'approve'}).kind, 'unconfirmed', String(status))
})

const exception = (action, over = {}) => ({kind:'DRAFT_WAITING', owner:'operator', blocking:true, action, ageFrom:'2026-12-24T00:00:00.000Z',
  ageSeconds:90, mappingRef:'smrev_1', reference:{supplierCode:'fictional-north', externalSku:'SKU-A', variantSku:'MQ-A'}, ...over})

test('every action code leads to the mapping, the stock import or the import history', () => {
  const { nextStep } = view()
  const targets = {
    'adopt-legacy':'mapping', 'review-draft':'mapping', 'add-cost':'mapping', 'retire-or-republish':'mapping', 'ask-for-usd-price':'mapping',
    'review-price-or-cost':'mapping', 'confirm-margin-manually':'mapping', 'check-variant-stock-setup':'mapping',
    'import-fresh-stock':'stock', 'check-supplier-stock':'stock', 'wait-for-import':'history', 'escalate-import':'history',
  }
  const labels = Object.entries(targets).map(([action, target]) => {
    const step = nextStep(exception(action))
    assert.equal(step.target, target, action)
    return step.label
  })
  assert.equal(new Set(labels.filter(Boolean)).size, Object.keys(targets).length)
})

test('an unfinished retirement replaces the stock-setup action', () => {
  const { nextStep } = view()
  const item = exception('check-variant-stock-setup', {kind:'MAPPING_UNAVAILABLE'})
  assert.equal(nextStep(item, false).label, 'Retirement not finished')
  assert.equal(nextStep(item, false).target, 'mapping')
  assert.notEqual(nextStep(item, true).label, 'Retirement not finished')
  assert.notEqual(nextStep(item, null).label, 'Retirement not finished')
})

test('an escalation is worded as an escalation and never offers to clear the import', () => {
  const { nextStep } = view()
  const step = nextStep(exception('escalate-import', {kind:'RECONCILIATION'}))
  assert.match(step.label, /escalate/i)
  assert.doesNotMatch(step.label, /\b(clear|resolve|retry|dismiss)\b/i)
})

test('skipped import rows are listed by row and reason', () => {
  const { skippedSummary } = view()
  assert.equal(skippedSummary(undefined), '')
  assert.equal(skippedSummary([]), '')
  const text = skippedSummary([{row:3, code:'UNMAPPED'}, {row:4, code:'NOT_APPROVED'}, {row:6, code:'UNMAPPED'}])
  assert.match(text, /rows 3, 6[^.]*no mapping/i)
  assert.match(text, /row 4[^.]*not approved/i)
})

test('an unconfirmed write stops asking for a retry once a fresh read shows it saved', () => {
  const { writeOutcome, settledOutcome } = view()
  const intent = {type:'approve'}
  const unconfirmed = writeOutcome({status:0}, intent)
  assert.equal(settledOutcome(unconfirmed, intent, mapping({status:'approved', linked:true})).kind, 'landed')
  assert.equal(settledOutcome(unconfirmed, intent, mapping()).kind, 'unconfirmed')
  assert.equal(settledOutcome(unconfirmed, intent, undefined).kind, 'unconfirmed')
  // Only an unconfirmed result is re-read: a refusal stays a refusal whatever the mapping shows.
  const refused = writeOutcome({status:409, code:'COST_REQUIRED'}, intent)
  assert.equal(settledOutcome(refused, intent, mapping({status:'approved', linked:true})).kind, 'rejected')
})

test('retiring asks first whenever it removes a stock link or reserves the supplier SKU', () => {
  const { retireWarning } = view()
  const approved = retireWarning(mapping({status:'approved', linked:true}))
  assert.match(approved, /stops the mapping from supplying its variant/)
  assert.match(approved, /SKU-A cannot be used again/)
  // An adopted draft still has the link the import made, and retiring it dismisses that link.
  const adopted = retireWarning(mapping({status:'draft', origin:'legacy-import'}))
  assert.match(adopted, /variant stops receiving stock through the imported mapping/)
  assert.match(adopted, /SKU-A cannot be used again/)
  assert.equal(retireWarning(mapping()), null)
})

test('the cost stays editable except while a retirement is unfinished', () => {
  const { costEditable } = view()
  assert.equal(costEditable(mapping()), true)
  assert.equal(costEditable(mapping({status:'approved', linked:true})), true)
  assert.equal(costEditable(mapping({status:'approved', linked:false})), false)
  assert.equal(costEditable(mapping({status:'legacy', revision:null})), false)
  assert.equal(costEditable(mapping({status:'retired'})), false)
})
