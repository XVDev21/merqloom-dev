// B2-Q: the step order, the browser-2 journey order, the state file shape and the open-cart rule for the cart-prices phase.
// Pure. The live run calls these checks on its own record of the steps and the state file it writes to the worker.
const steps = ['db-0', 'browser-1', 'db-1', 'browser-2a', 'db-1b', 'browser-2b', 'db-2', 'tax-1', 'tax-2', 'cleanup']
// The buyer's cart is found by its line, not its customer: a direct product's cart is not always bound to the customer (cart/action/route.ts),
// so customerId is optional and only kept when db-1 finds it. since is the database time db-0 records; the cart must be created after it.
const keys = ['currency', 'handle', 'title', 'productId', 'variantId', 'since', 'priceId', 'from', 'to']
const optionalKeys = ['customerId']
// db-0 writes the first five; db-1 adds priceId, from and to (and customerId when found). The whole file is checked once db-1 has written it.

// Null when the record is the agreed order; otherwise the first problem found.
export function checkStepOrder(record) {
  for (const step of steps) {
    if (record.filter(item => item === step).length > 1) return `${step} runs more than once`
    if (!record.includes(step)) return `missing ${step}`
  }
  for (let index = 1; index < steps.length; index++) {
    if (record.indexOf(steps[index - 1]) > record.indexOf(steps[index])) return `${steps[index - 1]} must come before ${steps[index]}`
  }
  return null
}

// Browser 2 is split: 2a runs A, B and D (D is a tampered confirm, which must change nothing); 2b runs C, the real confirm.
// Between them, db-1b records the line after D, so the no-write check can compare the line before and after C.
export function checkBrowserTwo(twoA, twoB) {
  if (twoA.includes('C')) return 'C must not run in 2a'
  for (const journey of ['A', 'B', 'D']) if (!twoA.includes(journey)) return `missing ${journey}`
  if (!twoB.includes('C')) return 'missing C'
  if (twoB.some(journey => journey !== 'C')) return 'only C runs in 2b'
  if (twoA.indexOf('A') > twoA.indexOf('B')) return 'A must come before B'
  if (twoA.indexOf('B') > twoA.indexOf('D')) return 'B must come before D'
  return null
}

// The state file the DB steps write in the worker: exactly these keys, and a real price change from one number to another.
export function stateFileError(state) {
  for (const key of keys) if (state[key] === undefined) return `missing ${key}`
  for (const key of Object.keys(state)) if (!keys.includes(key) && !optionalKeys.includes(key)) return `unexpected key ${key}`
  if (state.customerId !== undefined && (typeof state.customerId !== 'string' || !state.customerId)) return 'customerId must be a non-empty string when present'
  for (const key of ['handle', 'title', 'productId', 'variantId', 'priceId', 'since']) if (typeof state[key] !== 'string' || !state[key]) return `${key} must be a non-empty string`
  if (typeof state.currency !== 'string' || !/^[a-z]{3}$/.test(state.currency)) return 'currency must be a three-letter code'
  if (typeof state.from !== 'number' || typeof state.to !== 'number') return 'from must be a number, and to must be a number'
  if (state.from === state.to) return 'from and to must differ'
  return null
}

// The marks the reprice and the confirmation are checked against: the value before the reprice and the value after the no-write action.
// A missing one is a clear answer, never a read of undefined.
export function marksError(marks) {
  if (!marks || marks.before === undefined) return 'missing mark before (db-1 did not record the line)'
  if (marks.afterD === undefined) return 'missing mark afterD (db-1b did not record the line after D)'
  return null
}

// The bound customer's open cart: exactly one row with no completed_at, or the step stops.
export function findOpenCart(rows) {
  const open = rows.filter(row => row.completed_at === null)
  if (open.length === 0) throw new Error('no open cart for the bound customer')
  if (open.length > 1) throw new Error('more than one open cart for the bound customer')
  return { id: open[0].id }
}
