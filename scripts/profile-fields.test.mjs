// PROFILE lane Q: parseProfile (account/profile-fields.ts) validates the shopper's details. Run inside the offline dependency image,
// which strips the TypeScript natively: docker run --rm --network none -v <worktree>:/repo:ro <deps image> node --test /repo/scripts/profile-fields.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseProfile } from '../apps/storefront/src/app/store/account/profile-fields.ts'

const form = (fields = {}) => {
  const data = new FormData()
  const base = { firstName: 'Ana', lastName: 'Cruz', phone: '', work: 'none', company: '', line1: '', line2: '', city: '', province: '', postal: '' }
  for (const [key, value] of Object.entries({ ...base, ...fields })) data.set(key, value)
  return data
}

test('a valid profile with no address is returned trimmed, with no company', () => {
  assert.deepEqual(parseProfile(form({ firstName: '  Ana  ' })), { firstName: 'Ana', lastName: 'Cruz', phone: '', work: 'none', company: '', address: null })
})

test('phone accepts 09 and +63 forms and stores E.164', () => {
  assert.equal(parseProfile(form({ phone: '09171234567' })).phone, '+639171234567')
  assert.equal(parseProfile(form({ phone: '+63 917 123 4567' })).phone, '+639171234567')
  assert.deepEqual(Object.keys(parseProfile(form({ phone: 'abc' })).errors), ['phone'])
})

test('company is required for Company and cleared otherwise', () => {
  assert.deepEqual(Object.keys(parseProfile(form({ work: 'company', company: '' })).errors), ['company'])
  assert.equal(parseProfile(form({ work: 'company', company: 'Acme' })).company, 'Acme')
  assert.equal(parseProfile(form({ work: 'self-employed', company: 'Acme' })).company, '')
})

test('names are at most 80 characters and carry no control characters', () => {
  assert.deepEqual(Object.keys(parseProfile(form({ firstName: 'x'.repeat(81) })).errors), ['firstName'])
  assert.deepEqual(Object.keys(parseProfile(form({ lastName: 'Cr\u0007uz' })).errors), ['lastName'])
})

test('an empty address is null; a partial one needs line1, city, province and a 4-digit postal', () => {
  assert.equal(parseProfile(form({ line2: '' })).address, null)
  assert.deepEqual(Object.keys(parseProfile(form({ line1: '1 Rizal St', city: 'Manila', province: 'NCR', postal: '123' })).errors), ['postal'])
  assert.deepEqual(Object.keys(parseProfile(form({ line1: '1 Rizal St', city: '', province: 'NCR', postal: '1000' })).errors), ['city'])
  const ok = parseProfile(form({ line1: '1 Rizal St', line2: '', city: 'Manila', province: 'NCR', postal: '1000' }))
  assert.deepEqual(ok.address, { line1: '1 Rizal St', line2: '', city: 'Manila', province: 'NCR', postal: '1000' })
})

test('address lines are at most 120 characters each', () => {
  assert.deepEqual(Object.keys(parseProfile(form({ line1: 'x'.repeat(121), city: 'Manila', province: 'NCR', postal: '1000' })).errors), ['line1'])
})
