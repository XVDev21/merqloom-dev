// B2-Q: the cart-prices runner plan. Runs the steps in the agreed order. A failed step skips the steps that depend on it; the
// cleanup always runs and is verified. Each journey is reported from the browser steps, on its own. UNVERIFIED UNTIL THE LIVE RUN.
import { verifyCleanup } from './cart-prices-steps.mjs'

const order = ['db-0', 'browser-1', 'db-1', 'browser-2a', 'db-1b', 'browser-2b', 'db-2', 'tax-1', 'tax-2']

export function planSteps() {
  return [...order, 'cleanup']
}

export async function runPlan({ steps, cleanup, memory }) {
  const before = memory()
  const verdict = { steps: [], journeys: {}, cleanup: null, memory: null, ok: false }
  let broken = false
  for (const name of order) {
    if (broken) { verdict.steps.push({ step: name, status: 'skipped' }); continue }
    try {
      const result = await steps[name]()
      verdict.steps.push({ step: name, status: result.ok ? 'ok' : 'failed' })
      for (const [journey, value] of Object.entries(result.journeys ?? {})) verdict.journeys[journey] = value
      // A failed journey does not hide the others: browser steps never stop the run. Database and tax steps do, since later steps need them.
      if (!result.ok && !name.startsWith('browser-')) broken = true
    } catch (error) {
      verdict.steps.push({ step: name, status: 'failed', error: error.message })
      if (!name.startsWith('browser-')) broken = true
    }
  }
  // Cleanup always runs. Its result is verified against the ids the steps created, not taken on trust.
  try {
    verdict.cleanup = await cleanup()
    verdict.steps.push({ step: 'cleanup', status: verdict.cleanup.ok ? 'ok' : 'failed' })
  } catch (error) {
    verdict.cleanup = { ok: false, left: [], error: error.message }
    verdict.steps.push({ step: 'cleanup', status: 'failed', error: error.message })
  }
  verdict.memory = { before, after: memory() }
  const journeysOk = Object.values(verdict.journeys).every(journey => journey.ok)
  verdict.ok = !broken && journeysOk && verdict.cleanup.ok && verdict.steps.every(step => step.status === 'ok')
  return verdict
}

export { verifyCleanup }
