#!/usr/bin/env node
// DX-3c: the plan that scripts/dx-3b-runner.mjs runs to photograph and measure the private merchant preview. The runner already does the hard part
// (a disposable stack with no published ports, c5-heavy.lock, commits only, label-based cleanup), so this file holds only what is specific to the preview:
// the fresh install and the preparation of each phase. Run it with
//   node scripts/dx-3c-runner.mjs                  the app at HEAD (after)
//   node scripts/dx-3c-runner.mjs --before <ref>   the app at <ref>; findings are recorded, never failed
// Screenshots land in <primary>/.git/merqloom-handoffs/dx-3c-shots-{before|after}-<id>. Synthetic identities and catalog only.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// The worker steps are those of the C2 preparation (merchant-setup-integration.test.mjs): kit-pub-* is the published Desk Tray (Natural 12.34 and Walnut 18.50, stock 5),
// kit-big is 24 of 25 eligible products with one five-option product, and a proxy mode changes one read of the preview only.
const ready = [['prep', 'kit-pub-ready'], ['prep', 'kit-pub-policy-on']]
export default {
  name: 'dx-3c',
  spec: 'scripts/dx-3c-browser.js',
  storefront: 'all-retail',
  // Assigned, but the shop is not named yet: the first state is "Save your shop name first."
  base: ['operator', 'applicant', 'other', 'assign'],
  phases: [
    { name: 'preview-name-required' },
    { name: 'preview-name-only', steps: [['prep', 'name']] },
    { name: 'preview-intro-empty', steps: [['prep', 'present']] },
    { name: 'preview-ready', steps: ready },
    { name: 'preview-stock', steps: [['prep', 'kit-pub-walnut-zero']] },
    { name: 'preview-nostock', steps: [['prep', 'kit-pub-stock-zero']] },
    { name: 'preview-failures', steps: ready },
    { name: 'preview-caps', steps: [['prep', 'kit-clear'], ['prep', 'kit-big']] },
    { name: 'preview-long', steps: ready },
    { name: 'preview-actions' },
    { name: 'preview-signin-a', signIn: true },
    { name: 'preview-expired', steps: [['prep', 'expire']] },
    { name: 'preview-signin-b', signIn: true },
    { name: 'preview-revoked', steps: [['prep', 'revoke']] },
    { name: 'preview-off', steps: [['start-storefront', 'both-off']] },
  ],
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./dx-3b-runner.mjs', import.meta.url)), '--plan', 'scripts/dx-3c-runner.mjs', ...process.argv.slice(2)],
    { stdio: 'inherit' })
  process.exit(run.status ?? 1)
}
