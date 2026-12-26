#!/usr/bin/env node
// MC-02: the plan that scripts/dx-3b-runner.mjs runs to photograph and measure the merchant workspace's "nothing due" card and quote card (the MC-01 harness, no second
// stack). Run it with
//   node scripts/mc02-runner.mjs                  the app at HEAD (after)
//   node scripts/mc02-runner.mjs --before <ref>   the app at <ref>; findings are recorded, never failed
// Screenshots land in <primary>/.git/merqloom-handoffs/mc02-shots-{before|after}-<id>. Synthetic identities and catalog only; it takes c5-heavy.lock itself.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export default {
  name: 'mc02',
  spec: 'scripts/mc02-browser.js',
  storefront: 'all-retail',
  base: ['operator', 'applicant', 'other', 'assign'],
  phases: [
    // The first state has a name but no product: an operator task is open.
    { name: 'mc2-blocked', steps: [['prep', 'name']], signIn: true },
    { name: 'mc2-ready', steps: [['prep', 'kit-clear'], ['prep', 'kit-pub-ready'], ['prep', 'kit-pub-policy-on']] },
    { name: 'mc2-live' },
    { name: 'mc2-quote' },
    { name: 'mc2-retry' },
    // The publication proof off: the setup proof stays on, so the card says publishing is not available from here.
    { name: 'mc2-unavailable', steps: [['start-storefront', 'setup-only']] },
    { name: 'mc2-actions', steps: [['start-storefront', 'all-retail']] },
    { name: 'mc2-signin-a', signIn: true },
    { name: 'mc2-expired', steps: [['prep', 'expire']] },
    { name: 'mc2-signin-b', signIn: true },
    { name: 'mc2-revoked', steps: [['prep', 'revoke']] },
  ],
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./dx-3b-runner.mjs', import.meta.url)), '--plan', 'scripts/mc02-runner.mjs', ...process.argv.slice(2)], { stdio: 'inherit' })
  process.exit(run.status ?? 1)
}
