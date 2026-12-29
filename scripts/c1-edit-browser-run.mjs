// C1-EDIT-1 · the browser step's offline wiring. It builds the source the runner hands to playwright-cli run-code, and it checks
// the result the body returns before anything is saved. No browser, no network: the live run is a separate, supervised step.
import { injectWire } from './c1-edit-wire.mjs'

// The phase names scripts/c1-edit-browser.js declares (its header). A phase outside this list is refused before any run.
export const phases = ['edit', 'fixture-setup', 'pending', 'unknown', 'other-device', 'unknown-resolved', 'read-failed', 'visual']

// Source for run-code: sets globalThis.QA = { phase, run } first (the body reads phase; the login stand-in reads run), then
// the body with its /* @wire */ marker replaced. The body is a single async page => { ... } function.
export function browserSource(body, { phase, run }) {
  if (!phases.includes(phase)) throw new Error(`unknown phase ${phase}; the body declares: ${phases.join(', ')}`)
  if (typeof run !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(run)) throw new Error('the run id must be a short plain token')
  return `globalThis.QA = ${JSON.stringify({ phase, run })};\n` + injectWire(body)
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
