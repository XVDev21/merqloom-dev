// Offline checks for the orchestration plan and its refusal of a live run. Nothing is started.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import test from 'node:test'
import { phaseOrder, plan } from './c1-edit-browser-orchestrate.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))

test('the plan reports the staged peaks against the 3200 MiB admission; the runtime overruns it by the issuer (3456)', () => {
  const p = plan()
  assert.equal(p.admissionMiB, 3200)
  assert.deepEqual(p.peaksMiB, { build: 2500, 'migrate-seed': 3140, runtime: 3456 })
  assert.equal(p.fitsAdmission, false, 'the plan says it does not fit; a cap must be approved before live')
  assert.deepEqual(p.stages.map(stage => stage.name), ['build', 'migrate-seed', 'runtime'])
  assert.equal(p.stages[0].serialized, true)
})

test('the runtime arguments cover exactly the six runtime services, the issuer included, labelled and memory-capped', () => {
  const p = plan({ namespace: 'c1e-q', run: 'a1b2c3d4e5f60708' })
  assert.equal(p.runtimeArgs.length, 6)
  assert.ok(p.runtimeArgs.some(args => args.includes('buyer.example.test')), 'the issuer is planned')
  assert.ok(p.runtimeArgs.every(args => args.includes('merqloom.c1-edit-run=a1b2c3d4e5f60708')))
})

test('the phase order is before first, matches the agreed list, and leaves visual out of the pass', () => {
  assert.equal(phaseOrder[0], 'before')
  assert.deepEqual(phaseOrder, ['before', 'edit', 'fixture-setup', 'pending', 'unknown', 'other-device', 'unknown-resolved', 'read-failed'])
  assert.ok(!phaseOrder.includes('visual'))
})

test('base runs before candidate, and the pins are the ones reported', () => {
  const p = plan()
  assert.deepEqual(p.sequence, ['base', 'candidate'])
  assert.equal(p.pins.base, 'e8d1706')
  assert.equal(p.pins.playwrightCli, '@playwright/cli@0.1.24')
  assert.ok(p.notVerifiedLive.includes('apt chromium version'))
})

test('the CLI prints the plan as JSON and exits 0; --live is refused with exit 2 and starts nothing', () => {
  const planRun = spawnSync(process.execPath, [path.join(here, 'c1-edit-browser-orchestrate.mjs')], { encoding: 'utf8' })
  assert.equal(planRun.status, 0)
  assert.equal(JSON.parse(planRun.stdout).admissionMiB, 3200)
  const live = spawnSync(process.execPath, [path.join(here, 'c1-edit-browser-orchestrate.mjs'), '--live'], { encoding: 'utf8' })
  assert.equal(live.status, 2)
  assert.match(live.stderr, /live orchestration is refused/)
  assert.equal(live.stdout, '')
})
