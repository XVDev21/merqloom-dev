// C1-EDIT-1 · the browser step's offline wiring. It builds the source the runner hands to playwright-cli run-code, and it checks
// the result the body returns before anything is saved. No browser, no network: the live run is a separate, supervised step.
import { injectWire } from './c1-edit-wire.mjs'

// The phase names scripts/c1-edit-browser.js declares (its header). A phase outside this list is refused before any run.
export const phases = ['before', 'edit', 'fixture-setup', 'pending', 'unknown', 'other-device', 'unknown-resolved', 'read-failed', 'visual']

// Source for run-code: one async page => { ... } expression that sets globalThis.QA = { phase, run } and then calls the body (its
// /* @wire */ marker replaced). It must compile as "(" + source + ")", which is how run-code evaluates it.
export function browserSource(body, { phase, run }) {
  if (!phases.includes(phase)) throw new Error(`unknown phase ${phase}; the body declares: ${phases.join(', ')}`)
  if (typeof run !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(run)) throw new Error('the run id must be a short plain token')
  // One expression, as playwright-cli run-code compiles it: "(" + source + ")". A leading statement would make that a SyntaxError.
  return `async page => {\n  globalThis.QA = ${JSON.stringify({ phase, run })}\n  return await (${injectWire(body)})(page)\n}\n`
}

// The result the body returns must carry steps and problems. A run with no steps reports nothing and is refused.
export function checkResult(result) {
  if (!result || !Array.isArray(result.steps) || !Array.isArray(result.problems)) throw new Error('the result must carry steps and problems')
  if (result.steps.length === 0) throw new Error('no steps ran: a run with no steps reports nothing')
  for (const step of result.steps) {
    if (typeof step.pass !== 'boolean' || typeof step.title !== 'string') throw new Error('each step needs a title and a boolean pass')
  }
  return {
    steps: result.steps.length,
    failed: result.steps.filter(step => !step.pass).map(step => step.title),
    problems: result.problems.length,
  }
}

// Stock the browser phases need, read from the disposable fixture at run time (never trusted from the seed alone). Each
// required SKU must have at least `minimum` units available (5: the phases request up to 5 of a line) and fewer than 999, or the
// run stops before any phase. The seed's Natural tray is 12 and the Walnut tray is 6 (initial-data-seed.ts, mq102-catalog.ts).
export function assertStock(rows, required, { minimum = 5, ceiling = 999 } = {}) {
  const found = new Map(rows.map(row => [row.sku, row.available]))
  const short = []
  for (const sku of required) {
    const available = found.get(sku)
    if (typeof available !== 'number') short.push(`${sku} has no inventory level`)
    else if (available < minimum) short.push(`${sku} has ${available} available, needs at least ${minimum}`)
    else if (available >= ceiling) short.push(`${sku} has ${available} available, must be under ${ceiling}`)
  }
  if (short.length) throw new Error('stock is not ready for the browser phases: ' + short.join('; '))
  return Object.fromEntries(required.map(sku => [sku, found.get(sku)]))
}
