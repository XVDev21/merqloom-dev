// The publishable key for the store calls of the --prices run. The storefront gets it at launch from the c6 fixture
// (dx-a-runner.mjs fact('defaultKey')), so the step reads the same field from the same file. Nothing is read from the environment.
export const fixturePath = '/tmp/c6-fixture.json'
export const noKeyError = `no publishable key in ${fixturePath}`
const cap = 200

// fileText is the fixture's contents, or undefined when the file is missing. A missing or empty key is its own error, before any fetch.
export function publishableKeyFrom(fileText) {
  if (typeof fileText !== 'string') return { ok: false, error: noKeyError }
  let key
  try { key = JSON.parse(fileText).defaultKey } catch { return { ok: false, error: noKeyError } }
  if (typeof key !== 'string' || key.trim() === '') return { ok: false, error: noKeyError }
  return { ok: true, key }
}

// The store's own message, capped, with no headers: enough to say why a call was refused.
export function excerptOf(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, cap)
}

// Each step that needs an operator creates its own synthetic one, so no two steps share an identity. The password is never stored:
// createOperator takes it from memory in the step's process.
export const operatorSteps = ['db-1', 'tax-1', 'tax-2', 'cleanup']
export function operatorEmailFor(step) {
  if (!operatorSteps.includes(step)) throw new Error(`step ${step} has no operator`)
  return `cart-prices-${step}-operator@example.test`
}
