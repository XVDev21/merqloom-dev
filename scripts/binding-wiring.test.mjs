// PREVIEW-BINDING (Q): every binding fence site reads the one target module. Text checks, offline.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const sites = {
  'medusa-config.ts': ['apps/backend/medusa-config.ts', 'bindingTargetFromEnv'],
  'service.ts resolve': ['apps/backend/src/modules/buyer-ownership/service.ts', 'bindingTarget(process.env'],
  'orders binding': ['apps/backend/src/api/internal/buyer/orders/binding.ts', 'bindingTarget(process.env'],
  'migration 0100': ['apps/backend/src/modules/buyer-ownership/migrations/Migration20261218000100.ts', 'expectedDatabase(process.env)'],
  'migration 0200': ['apps/backend/src/modules/buyer-ownership/migrations/Migration20261218000200.ts', 'expectedDatabase(process.env)'],
  'owner-edit migration': ['apps/backend/src/modules/buyer-owner-edit/migrations/Migration20261229000100.ts', 'expectedDatabase(process.env)'],
}

for (const [name, [path, marker]] of Object.entries(sites)) {
  test(`${name} reads the one binding target`, () => {
    assert.ok(read(path).includes(marker), `${name} uses ${marker}`)
  })
}

test('the disposable names live only in the target module, unchanged', () => {
  const target = read('apps/backend/src/modules/buyer-ownership/target.ts')
  assert.ok(target.includes("const disposableNames = ['c1_buyer_binding_fresh', 'c1_buyer_binding_upgrade']"), 'the two names are unchanged')
  for (const [, [path]] of Object.entries(sites)) {
    assert.ok(!/c1_buyer_binding_(fresh|upgrade)/.test(read(path)), `${path} holds no disposable name`)
  }
})

test('the preview target name, host and marker are set only in the target module', () => {
  const target = read('apps/backend/src/modules/buyer-ownership/target.ts')
  assert.ok(target.includes("const previewName = 'merqloom'") && target.includes("const previewHost = 'postgres'") && target.includes("const previewMarker = 'local-preview'"))
})
