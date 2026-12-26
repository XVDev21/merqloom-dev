// CI-T: which test files the Foundation offline step runs. Pure; spawns only throwaway files in a temporary folder.
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { excluded, only, plan, runFile, stages } from './ci-offline-tests.mjs'

const here = new URL('./', import.meta.url)
const files = readdirSync(here).filter(name => name.endsWith('.test.mjs')).sort()
const scripts = JSON.parse(readFileSync(new URL('../package.json', here), 'utf8')).scripts

test('every test file is accounted for exactly once', () => {
  const { run, elsewhere, left } = plan(files, scripts)
  assert.deepEqual([...run.map(item => item.file), ...elsewhere, ...left.map(item => item.file)].sort(), files)
})

test('a new test file runs without being listed anywhere', () => {
  const added = plan([...files, 'brand-new.test.mjs'], scripts).run.find(item => item.file === 'brand-new.test.mjs')
  assert.deepEqual(added, { file:'brand-new.test.mjs', args:[], extra:{} })
})

test('files the root scripts already run are not run twice', () => {
  const { run, elsewhere } = plan(files, scripts)
  assert.ok(elsewhere.includes('baseline.test.mjs') && elsewhere.includes('supplier-routing.test.mjs'))
  assert.ok(!run.some(item => elsewhere.includes(item.file)))
})

test('every exclusion has a reason, and a stale or doubled entry is refused', () => {
  for (const reason of Object.values(excluded)) assert.ok(reason.length > 20, reason)
  for (const name of [...Object.keys(excluded), ...Object.keys(only), ...Object.keys(stages)]) {
    assert.throws(() => plan(files.filter(file => file !== name), scripts), new RegExp(name.replaceAll('.', '\\.')))
    assert.throws(() => plan(files, { test:`node --test scripts/${name}` }), new RegExp(name.replaceAll('.', '\\.')))
  }
})

test('a failing test fails its file, and skips are counted', () => {
  const folder = mkdtempSync(join(tmpdir(), 'merqloom-cit-'))
  try {
    const write = (name, body) => { const path = join(folder, name); writeFileSync(path, `import test from 'node:test'\n${body}\n`); return path }
    const bad = runFile(write('bad.test.mjs', "test('x', () => { throw new Error('planted') })"))
    assert.equal(bad.ok, false)
    assert.equal(bad.fail, 1)
    const skipped = runFile(write('skip.test.mjs', "test('a', () => {}); test('b', { skip:'no database' }, () => {})"))
    assert.deepEqual([skipped.ok, skipped.pass, skipped.skipped], [true, 1, 1])
  } finally { rmSync(folder, { recursive:true, force:true }) }
})

test('a file that ran nothing fails, as does a named test that was renamed away', () => {
  const folder = mkdtempSync(join(tmpdir(), 'merqloom-cit-'))
  try {
    const write = (name, body) => { const path = join(folder, name); writeFileSync(path, `import test from 'node:test'\n${body}\n`); return path }
    assert.equal(runFile(write('none.test.mjs', '')).ok, false)
    const named = write('named.test.mjs', "test('renamed since', () => {}); test('another', { skip:'no stack' }, () => {})")
    assert.equal(runFile(named, ['--test-name-pattern=^the old name$']).ok, false)
    assert.equal(runFile(named, ['--test-name-pattern=^renamed since$']).ok, true)
    assert.equal(runFile(named, ['--test-name-pattern=^another$']).ok, false, 'a skipped named test checked nothing')
  } finally { rmSync(folder, { recursive:true, force:true }) }
})

test('a file with an offline stage runs in that stage', () => {
  const item = plan(files, scripts).run.find(entry => entry.file === 'merchant-google-api.test.mjs')
  assert.deepEqual(item.extra, { MG_API_STAGE:'pure' })
})

test('the child gets no database address or proof switch', () => {
  const folder = mkdtempSync(join(tmpdir(), 'merqloom-cit-'))
  const saved = process.env.DATABASE_URL
  process.env.DATABASE_URL = 'postgres://synthetic/never'
  try {
    const path = join(folder, 'env.test.mjs')
    writeFileSync(path, "import test from 'node:test'\nimport assert from 'node:assert/strict'\ntest('clean', () => assert.equal(process.env.DATABASE_URL, undefined))\n")
    assert.equal(runFile(path).ok, true)
  } finally {
    saved === undefined ? delete process.env.DATABASE_URL : process.env.DATABASE_URL = saved
    rmSync(folder, { recursive:true, force:true })
  }
})
