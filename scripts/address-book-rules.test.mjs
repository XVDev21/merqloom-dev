// MILESTONE B1 (Q): the address book's pure rules. Offline, no database, no Medusa.
//   node --test scripts/address-book-rules.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerHooks } from 'node:module'

registerHooks({ resolve(specifier, context, next) { try { return next(specifier, context) } catch (error) { if (!specifier.startsWith('.')) throw error; return next(specifier + '.ts', context) } } })
const rules = await import('../apps/backend/src/api/internal/buyer/addresses/rules.ts')
const { MAX_ADDRESSES, validateDraft, planAdd, planDelete, planSetDefault, invariantsHold } = rules

const draft = { line1: '1 Sample Street', line2: 'Unit 2', city: 'Sample City', province: 'Sample Province', postal: '1000', phone: '+639170000001' }
const book = (...rows) => rows.map((row, index) => ({ id: 'addr_' + index, ...draft, isDefault: row, }))

test('the cap is 10 addresses', () => {
  assert.equal(MAX_ADDRESSES, 10)
})

test('validateDraft accepts a PH address and refuses bad fields', () => {
  assert.deepEqual(validateDraft(draft), draft)
  assert.equal(validateDraft({ ...draft, postal: '100' }), null, 'postal must be 4 digits')
  assert.equal(validateDraft({ ...draft, phone: '09171234567' }), null, 'stored phone must be +639 form')
  assert.equal(validateDraft({ ...draft, line1: '' }), null, 'line1 is required')
  assert.equal(validateDraft({ ...draft, city: 'x'.repeat(121) }), null, 'Text120 limit')
  assert.equal(validateDraft({ ...draft, extra: 'no' }), null, 'unknown fields are refused (strict)')
  assert.equal(validateDraft({ ...draft, line2: '' }).line2, '', 'line2 may be empty')
  assert.equal(validateDraft({ ...draft, phone: '' }).phone, '', 'phone may be empty')
})

test('the 11th address is refused; the 10th is allowed', () => {
  const nine = Array.from({ length: 9 }, (_, index) => ({ id: 'a' + index, ...draft, isDefault: index === 0 }))
  assert.equal(planAdd(nine, false).ok, true, 'the 10th is allowed')
  const ten = [...nine, { id: 'a9', ...draft, isDefault: false }]
  assert.equal(planAdd(ten, false).ok, false, 'the 11th is refused')
  assert.equal(planAdd(ten, true).ok, false, 'the 11th is refused even as default')
})

test('the first address is always the default', () => {
  const first = planAdd([], false)
  assert.equal(first.ok, true)
  assert.equal(first.makeDefault, true)
})

test('adding as default unsets the previous default and keeps exactly one', () => {
  const current = book(true, false)
  const plan = planAdd(current, true)
  assert.equal(plan.ok, true)
  assert.deepEqual(plan.unsetIds, ['addr_0'])
  assert.equal(plan.makeDefault, true)
})

test('the default cannot be deleted while another address exists', () => {
  const current = book(true, false)
  assert.equal(planDelete(current, 'addr_0').ok, false, 'the default is refused while another exists')
  assert.equal(planDelete(current, 'addr_1').ok, true, 'a non-default can be deleted')
})

test('the default is never deleted, even as the only address (it is the profile address)', () => {
  assert.equal(planDelete(book(true), 'addr_0').ok, false)
})

test('an add into a book with no default becomes the default', () => {
  const plan = planAdd(book(false, false), false)
  assert.equal(plan.ok, true)
  assert.equal(plan.makeDefault, true)
})

test('set default changes exactly one default', () => {
  const plan = planSetDefault(book(true, false), 'addr_1')
  assert.equal(plan.ok, true)
  assert.deepEqual(plan.unsetIds, ['addr_0'])
  assert.equal(plan.setId, 'addr_1')
})

test('an unknown id is refused for delete and set default', () => {
  assert.equal(planDelete(book(true), 'addr_9').ok, false)
  assert.equal(planSetDefault(book(true), 'addr_9').ok, false)
})

test('invariants: at most 10, and exactly one default when any address exists', () => {
  assert.equal(invariantsHold([]), true)
  assert.equal(invariantsHold(book(true, false)), true)
  assert.equal(invariantsHold(book(false, false)), false, 'no default is invalid')
  assert.equal(invariantsHold(book(true, true)), false, 'two defaults is invalid')
  assert.equal(invariantsHold(Array.from({ length: 11 }, () => ({ id: 'x', ...draft, isDefault: false }))), false, 'eleven is invalid')
})
