// Offline checks for the browser stack plan. No container is created here.
import assert from 'node:assert/strict'
import test from 'node:test'
import { budget, cleanupOrder, labels, services, startOrder } from './c1-edit-stack.mjs'

test('dependencies start before their dependants, with the browser last', () => {
  const order = startOrder()
  assert.ok(order.indexOf('postgres') < order.indexOf('backend'))
  assert.ok(order.indexOf('redis') < order.indexOf('backend'))
  assert.ok(order.indexOf('backend') < order.indexOf('storefront'))
  assert.equal(order.at(-1), 'browser')
})

test('cleanup removes dependants first, the reverse of the start order', () => {
  assert.deepEqual(cleanupOrder(), [...startOrder()].reverse())
})

test('a cycle or an unknown dependency is refused', () => {
  assert.throws(() => startOrder([{ name: 'a', memory: 1, needs: ['b'] }, { name: 'b', memory: 1, needs: ['a'] }]), /cycle/)
  assert.throws(() => startOrder([{ name: 'a', memory: 1, needs: ['ghost'] }]), /unknown service ghost/)
})

test('the caps total is reported, and a plan over its admission is refused rather than trimmed', () => {
  const total = services.reduce((sum, service) => sum + service.memory, 0)
  assert.deepEqual(budget(services, 8192), { totalMiB: total, admissionMiB: 8192, headroomMiB: 8192 - total })
  assert.throws(() => budget(services, 4096), /over the admission of 4096 MiB/)
})

test('the plan as written does not fit the 4 GiB admission, so Astra must widen it before a browser run', () => {
  assert.throws(() => budget(services, 4096), /over the admission/)
})

test('labels carry the namespace and the run id, and malformed values are refused', () => {
  assert.deepEqual(labels('c1e-q', 'a1b2c3d4e5f60708'), ['merqloom.c1-edit=c1e-q', 'merqloom.c1-edit-run=a1b2c3d4e5f60708'])
  assert.throws(() => labels('c1e-q', 'not-hex'), /16 hex/)
  assert.throws(() => labels('bad', 'a1b2c3d4e5f60708'), /namespace/)
})

test('every service has a positive memory cap and a service alias', () => {
  for (const service of services) {
    assert.ok(service.memory > 0, service.name)
    assert.ok(service.alias, service.name)
  }
})
