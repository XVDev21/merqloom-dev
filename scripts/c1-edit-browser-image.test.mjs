// C1-EDIT-1: the browser image helper. Base and candidate screens must come from one known browser, so the image is built once,
// recorded by its immutable ID and Chromium version, and only verified afterwards. Offline: docker is a fake; nothing is built.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

const helper = () => import('./c1-edit-browser-image.mjs')
const deps = 'merqloom-c1-matrix-deps:35f12660730a3139'
const depsId = 'sha256:' + 'd'.repeat(64)
const builtId = 'sha256:' + 'b'.repeat(64)
const recipe = `FROM ${deps}\nRUN apt-get update && apt-get install -y chromium\nRUN npm install --global @playwright/cli@0.1.24\nWORKDIR /work`

// A docker that knows the deps image, builds one image and answers the two version questions.
function docker(changes = {}) {
  const world = { calls:[], images:new Map([[deps, depsId]]), chromium:'Chromium 141.0.7390.54 built on Debian', cli:'0.1.24',
    buildExit:0, ...changes }
  world.exec = async (argv, options = {}) => {
    world.calls.push({ argv, options })
    const answer = (status, stdout = '') => ({ status, stdout, stderr:'' })
    assert.equal(argv[0], 'docker')
    if (argv[1] === 'image' && argv[2] === 'inspect') {
      const id = world.images.get(argv.at(-1))
      return id ? answer(0, id + '\n') : answer(1)
    }
    if (argv[1] === 'build') {
      if (world.buildExit) return answer(world.buildExit)
      world.images.set(builtId, builtId)
      return answer(0, builtId + '\n')
    }
    if (argv[1] === 'run') {
      const entry = argv[argv.indexOf('--entrypoint') + 1]
      if (entry === 'chromium') return answer(0, world.chromium + '\n')
      if (entry === 'npm') return answer(0, JSON.stringify({ dependencies:{ '@playwright/cli':{ version:world.cli } } }))
    }
    assert.fail('unexpected docker call: ' + argv.join(' '))
  }
  world.built = () => world.calls.filter(call => call.argv[1] === 'build')
  return world
}
async function scratch(run) {
  const dir = mkdtempSync(path.join(tmpdir(), 'c1e-image-'))
  try { await run(path.join(dir, 'browser-image.json')) } finally { rmSync(dir, { recursive:true, force:true }) }
}
const input = (world, recordFile, changes) => ({ depsImage:deps, recipe, recordFile, exec:world.exec, labels:['merqloom.c1-edit=c1e-q'], ...changes })

test('first call: builds exactly the given recipe without pulling, and records the ID and versions', () => scratch(async file => {
  const { ensureBrowserImage } = await helper()
  const world = docker()
  const record = await ensureBrowserImage(input(world, file))
  assert.equal(record.id, builtId)
  assert.equal(record.chromium, '141.0.7390.54')
  assert.equal(record.playwrightCli, '0.1.24')
  assert.equal(record.depsImageId, depsId)
  assert.match(record.recipeSha256, /^[a-f0-9]{64}$/)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), record)
  const [build, ...more] = world.built()
  assert.equal(more.length, 0)
  assert.ok(build.argv.includes('--pull=false'))
  assert.equal(build.argv.at(-1), '-', 'the recipe goes in on stdin, with no build context')
  assert.equal(build.options.input, recipe)
  // The version questions run the built ID itself, with no network and the run's label.
  for (const { argv } of world.calls.filter(call => call.argv[1] === 'run')) {
    for (const part of ['--rm', builtId, 'merqloom.c1-edit=c1e-q']) assert.ok(argv.includes(part), part)
    assert.equal(argv[argv.indexOf('--network') + 1], 'none')
  }
}))

test('later calls reuse the recorded image and build nothing', () => scratch(async file => {
  const { ensureBrowserImage } = await helper()
  const world = docker()
  const first = await ensureBrowserImage(input(world, file))
  assert.deepEqual(await ensureBrowserImage(input(world, file)), first)
  assert.equal(world.built().length, 1)
}))

test('a record that no longer matches is refused, never rebuilt', () => scratch(async file => {
  const { ensureBrowserImage } = await helper()
  const world = docker()
  await ensureBrowserImage(input(world, file))
  const recorded = readFileSync(file, 'utf8')
  const refused = async (name, pattern, prepare, changes) => {
    const later = docker()
    later.images.set(builtId, builtId)
    prepare?.(later)
    await assert.rejects(ensureBrowserImage(input(later, file, changes)), pattern, name)
    assert.equal(later.built().length, 0, name)
    assert.equal(readFileSync(file, 'utf8'), recorded, name)
  }
  await refused('image gone', /recorded image/, later => later.images.delete(builtId))
  await refused('chromium changed', /Chromium/, later => { later.chromium = 'Chromium 142.0.0.0' })
  await refused('cli changed', /playwright/, later => { later.cli = '0.1.25' })
  await refused('recipe changed', /recipe/, undefined, { recipe:recipe + '\nRUN true' })
  await refused('deps image retagged', /deps image/, later => later.images.set(deps, 'sha256:' + 'e'.repeat(64)))
}))

test('nothing is recorded when the build or a version check fails', () => scratch(async file => {
  const { ensureBrowserImage } = await helper()
  for (const [world, pattern] of [[docker({ buildExit:1 }), /build/], [docker({ cli:'0.2.0' }), /playwright/],
    [docker({ chromium:'not found' }), /Chromium/]]) {
    await assert.rejects(ensureBrowserImage(input(world, file)), pattern)
    assert.equal(existsSync(file), false)
  }
}))

test('refused before any build: no local deps image, a recipe on another base or without the pinned CLI', () => scratch(async file => {
  const { ensureBrowserImage } = await helper()
  const missing = docker()
  missing.images.delete(deps)
  await assert.rejects(ensureBrowserImage(input(missing, file)), /deps image/)
  assert.equal(missing.built().length, 0)
  for (const changed of [recipe.replace(deps, 'node:22'), recipe.replace('@playwright/cli@0.1.24', '@playwright/cli@latest')]) {
    const world = docker()
    await assert.rejects(ensureBrowserImage(input(world, file, { recipe:changed })), /recipe/)
    assert.equal(world.calls.length, 0)
  }
}))

test('refused before any docker call when no record file is named: the image must be reusable', async () => {
  const { ensureBrowserImage } = await helper()
  for (const recordFile of [undefined, '']) {
    const world = docker()
    await assert.rejects(ensureBrowserImage(input(world, recordFile)), /record file/)
    assert.equal(world.calls.length, 0)
  }
})
