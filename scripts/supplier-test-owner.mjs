import assert from 'node:assert/strict'
import { lstatSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'

export function disposableOwnerFile(name, env = process.env) {
  const path = env.MERQLOOM_SUPPLIER_OWNER_FILE
  const dir = env.MQ204_TEST_BINDING_DIR
  assert.ok(dir && isAbsolute(dir) && path === join(dir, name) && dirname(path) === dir,
    'use the dedicated disposable owner file')
  assert.throws(() => lstatSync(path), {code:'ENOENT'}, 'the disposable owner file must start absent')
  let written = false
  return {
    set(binding) {
      const next = `${path}.next`
      writeFileSync(next, JSON.stringify(binding), {mode:0o600, flag:'wx'})
      renameSync(next, path)
      written = true
    },
    remove() {
      if (written) rmSync(path, {force:true})
    },
  }
}
