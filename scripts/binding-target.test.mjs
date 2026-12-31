// PREVIEW-BINDING (Q): one place decides which database may hold buyer bindings. Offline, inside the dependency image:
//   docker run --rm --network none -v <worktree>/apps/backend/src:/workspace/apps/backend/src:ro -v <worktree>/scripts:/workspace/scripts:ro <deps image> node --test /workspace/scripts/binding-target.test.mjs
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

registerHooks({ resolve(specifier, context, next) { try { return next(specifier, context) } catch (error) { if (!specifier.startsWith('.')) throw error; return next(specifier + '.ts', context) } } })
const { bindingTarget, bindingTargetFromEnv } = await import('../apps/backend/src/modules/buyer-ownership/target.ts')

const preview = { MERQLOOM_C1_BINDING_TARGET: 'local-preview', NODE_ENV: 'development', DATABASE_URL: 'postgres://merqloom:x@postgres:5432/merqloom', MERQLOOM_C1_BINDING_DATABASE_URL: 'postgres://merqloom:x@postgres:5432/merqloom' }
const previewDb = { name: 'merqloom', marker: 'local-preview' }
const disposable = { DATABASE_URL: 'postgres://u:x@postgres:5432/c1_buyer_binding_fresh', MERQLOOM_C1_BINDING_DATABASE_URL: 'postgres://u:x@postgres:5432/c1_buyer_binding_fresh' }
const disposableDb = { name: 'c1_buyer_binding_fresh', marker: 'enabled' }

test('the local preview is allowed only with every condition', () => {
  assert.equal(bindingTarget(preview, previewDb), 'local-preview')
})

test('refuses other database names on the preview target', () => {
  const env = { ...preview, DATABASE_URL: 'postgres://merqloom:x@postgres:5432/other', MERQLOOM_C1_BINDING_DATABASE_URL: 'postgres://merqloom:x@postgres:5432/other' }
  assert.equal(bindingTarget(env, { name: 'other', marker: 'local-preview' }), null)
})

test('refuses a loopback host for the preview target', () => {
  const env = { ...preview, DATABASE_URL: 'postgres://merqloom:x@127.0.0.1:15432/merqloom', MERQLOOM_C1_BINDING_DATABASE_URL: 'postgres://merqloom:x@127.0.0.1:15432/merqloom' }
  assert.equal(bindingTarget(env, previewDb), null)
})

test('refuses a remote host for the preview target', () => {
  const env = { ...preview, DATABASE_URL: 'postgres://merqloom:x@db.example.test:5432/merqloom', MERQLOOM_C1_BINDING_DATABASE_URL: 'postgres://merqloom:x@db.example.test:5432/merqloom' }
  assert.equal(bindingTarget(env, previewDb), null)
})

test('refuses a missing preview marker', () => {
  assert.equal(bindingTarget(preview, { name: 'merqloom', marker: null }), null)
})

test('refuses a wrong preview marker, including the disposable one', () => {
  assert.equal(bindingTarget(preview, { name: 'merqloom', marker: 'enabled' }), null)
})

test('refuses the preview target in production', () => {
  assert.equal(bindingTarget({ ...preview, NODE_ENV: 'production' }, previewDb), null)
})

test('refuses the preview target without the explicit target switch', () => {
  const { MERQLOOM_C1_BINDING_TARGET: _drop, ...env } = preview
  assert.equal(bindingTarget(env, previewDb), null)
})

test('refuses a binding URL that differs from DATABASE_URL', () => {
  assert.equal(bindingTarget({ ...preview, MERQLOOM_C1_BINDING_DATABASE_URL: 'postgres://merqloom:x@postgres:5432/merqloom2' }, previewDb), null)
})

test('refuses when the database reports a different name than the URL names', () => {
  assert.equal(bindingTarget(preview, { name: 'merqloom_copy', marker: 'local-preview' }), null)
})

test('the disposable databases are unchanged: marker enabled, exact name, matching URL', () => {
  assert.equal(bindingTarget(disposable, disposableDb), 'disposable')
  assert.equal(bindingTarget(disposable, { name: 'c1_buyer_binding_upgrade', marker: 'enabled' }), null)
  assert.equal(bindingTarget(disposable, { name: 'c1_buyer_binding_fresh', marker: 'local-preview' }), null)
})

test('a disposable name with a mismatched binding URL is refused', () => {
  assert.equal(bindingTarget({ ...disposable, MERQLOOM_C1_BINDING_DATABASE_URL: 'postgres://u:x@postgres:5432/c1_buyer_binding_upgrade' }, disposableDb), null)
})

test('the env-only check accepts the preview pair and refuses the rest, without a database', () => {
  assert.equal(bindingTargetFromEnv(preview), 'local-preview')
  assert.equal(bindingTargetFromEnv({ ...preview, DATABASE_URL: 'postgres://merqloom:x@127.0.0.1:15432/merqloom' }), null)
  assert.equal(bindingTargetFromEnv(disposable), 'disposable')
  assert.equal(bindingTargetFromEnv({ DATABASE_URL: 'postgres://u@postgres/prod', MERQLOOM_C1_BINDING_DATABASE_URL: 'postgres://u@postgres/prod' }), null)
})
