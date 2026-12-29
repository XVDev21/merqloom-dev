#!/usr/bin/env node
// C1-EDIT-1 · the browser run's orchestration entry. Two modes:
//   --plan (default): prints the staged plan as JSON: stages, peaks against the 3200 MiB admission, the Docker argument lists
//                     for each runtime service, the browser recipe, the phase order and the pins. Starts nothing.
//   --live:           refused. Live orchestration needs the admitted supervised slot and is not built or verified here.
// The plan reads only the repository; it takes no lock, starts no container and reads no secret.
import { browserRecipe, RUNTIME_ADMISSION_MIB, serviceArgs, stagePeak, stages } from './c1-edit-stack.mjs'
import { phases } from './c1-edit-browser-run.mjs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

// The phase order the browser body runs, base first then candidate. 'visual' is optional and outside the pass.
export const phaseOrder = phases.filter(phase => phase !== 'visual')

// Placeholder image references for the plan. The live run replaces them with pinned digests after the build.
export const plannedImages = {
  postgres: 'postgres:16-alpine',
  redis: 'redis:7-alpine',
  medusa: 'merqloom-c1e:deps',
  storefront: 'merqloom-c1e:deps',
  browser: 'merqloom-c1e:browser',
  issuer: 'merqloom-c1e:built',
}

export function plan({ namespace = 'c1e-q', run = '0000000000000000' } = {}) {
  // A plan reports the peaks and whether they fit; it does not refuse. The live path refuses an overrun (assertStages).
  const peaks = Object.fromEntries(stages.map(stage => [stage.name, stagePeak(stage)]))
  const fitsAdmission = Object.values(peaks).every(peak => peak <= RUNTIME_ADMISSION_MIB)
  const runtime = stages.find(stage => stage.name === 'runtime')
  return {
    mode: 'plan',
    admissionMiB: RUNTIME_ADMISSION_MIB,
    peaksMiB: peaks,
    fitsAdmission,
    stages: stages.map(stage => ({ name: stage.name, serialized: Boolean(stage.serialized), services: stage.services })),
    runtimeArgs: serviceArgs(runtime, { namespace, run, network: `${namespace}-net`, images: plannedImages }),
    browserRecipe: browserRecipe(plannedImages.medusa),
    phases: phaseOrder,
    sequence: ['base', 'candidate'],
    pins: { base: 'e8d1706', playwrightCli: '@playwright/cli@0.1.24', browser: 'Debian chromium (apt, version not pinned)' },
    notVerifiedLive: ['compiled Medusa start', 'compiled storefront start', 'peak RSS per service', 'OOM behaviour', 'apt chromium version'],
  }
}

function main(argv) {
  if (argv.includes('--live')) {
    console.error('live orchestration is refused: it needs the admitted supervised slot and is not built or verified here')
    return 2
  }
  const namespaceIndex = argv.indexOf('--namespace')
  const namespace = namespaceIndex >= 0 ? argv[namespaceIndex + 1] : 'c1e-q'
  console.log(JSON.stringify(plan({ namespace }), null, 2))
  return 0
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
