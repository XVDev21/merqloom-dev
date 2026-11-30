import { execFileSync } from 'node:child_process'
import { test } from 'node:test'

test('opt-in demo catalog preserves ownership, replay and inventory', {timeout:180000}, () => {
  execFileSync('pnpm', ['--dir','apps/backend','exec','medusa','exec','./src/scripts/ux003-catalog-test.ts'], {
    env:process.env, stdio:'pipe', timeout:170000,
  })
})
