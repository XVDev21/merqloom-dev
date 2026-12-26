#!/usr/bin/env node
// MC-01: the plan that scripts/dx-3b-runner.mjs runs to photograph and measure the merchant workspace overview. The runner holds the disposable stack
// (no published ports, c5-heavy.lock, commits only, label-based cleanup); this file holds the preparation of each phase. Run it with
//   node scripts/mc01-runner.mjs                  the app at HEAD (after)
//   node scripts/mc01-runner.mjs --before <ref>   the app at <ref>; findings are recorded, never failed
// Screenshots land in <primary>/.git/merqloom-handoffs/mc01-shots-{before|after}-<id>. Synthetic identities and catalog only.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export default {
  name: 'mc01',
  spec: 'scripts/mc01-browser.js',
  storefront: 'all-retail',
  // Assigned, but the shop is not named yet: the first state is the name form.
  base: ['operator', 'applicant', 'other', 'assign'],
  phases: [
    { name: 'mc-name-required' },
    { name: 'mc-empty', steps: [['prep', 'name']] },
    { name: 'mc-draft', steps: [['prep', 'kit-clear'], ['prep', 'kit-p1-draft']] },
    { name: 'mc-nostock', steps: [['prep', 'kit-clear'], ['prep', 'kit-p1-nostock']] },
    { name: 'mc-ready', steps: [['prep', 'kit-clear'], ['prep', 'kit-pub-ready'], ['prep', 'kit-pub-policy-on']] },
    { name: 'mc-setup-down', steps: [['prep', 'kit']] },
    { name: 'mc-setup-malformed', steps: [['prep', 'restore']] },
    { name: 'mc-region', steps: [['prep', 'kit-clear'], ['prep', 'kit-p1-region']] },
    { name: 'mc-actions' },
    { name: 'mc-scope', signIn: true },
    { name: 'mc-expired', steps: [['prep', 'expire']] },
    { name: 'mc-signin-b', signIn: true },
    { name: 'mc-revoked', steps: [['prep', 'revoke']] },
    { name: 'mc-off', steps: [['start-storefront', 'both-off']] },
  ],
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./dx-3b-runner.mjs', import.meta.url)), '--plan', 'scripts/mc01-runner.mjs', ...process.argv.slice(2)], { stdio: 'inherit' })
  process.exit(run.status ?? 1)
}
