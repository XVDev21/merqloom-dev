// QA-02: the decisions of the cart privacy runner that need no stack.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { adapt, review, verdict } from './qa-02-runner.mjs'

const step = (title, pass) => ({ title, pass, shot:'account-01', mode:'account', input:'i', expected:'e', actual:'a' })

test('any failed privacy or preserved-behaviour step fails the run', () => {
  assert.deepEqual(verdict([step('F1 · Back', true), step('Keep · fresh Add', true)]), [])
  assert.deepEqual(verdict([step('F1 · Back', false), step('Keep · fresh Add', false)]), ['F1 · Back', 'Keep · fresh Add'])
})

test('F2, F3 and F4 are reported and do not decide the run', () => {
  assert.deepEqual(verdict([step('F1 · Back', true), step('F2 · zoom', false), step('F3 · remove', false), step('F4 · device', false)]), [])
})

test('a run without privacy steps does not pass', () => {
  assert.throws(() => verdict([step('Keep · fresh Add', true)]), /no F1 step/)
  assert.throws(() => verdict([]), /no F1 step/)
})

test('the harness adapter edits exactly the two wiring anchors and refuses anything else', () => {
  const old = "between('dx-a-browser.js', '  const wire = async context => {', '  const open = async (')"
  assert.equal(adapt(old), "between('dx-a-browser.js', '  const wire = async (context, configured) => {', '  const open = async (')")
  assert.throws(() => adapt('nothing to edit'), /expected once/)
  assert.throws(() => adapt(old + old), /expected once/)
})

// QA-03: QA-02 takes the QA-01 harness from this checkout. No pinned commit and no wiring adapter.
test('the runner takes the QA-01 harness from this checkout: no pinned commit, and no call to the adapter', () => {
  const runner = readFileSync(new URL('qa-02-runner.mjs', import.meta.url), 'utf8')
  assert.ok(!runner.includes('6af6aea'), 'no pinned harness commit')
  assert.equal(runner.match(/adapt\(/g)?.length, 1, 'adapt is defined for f3-runner and never called here')
  assert.ok(runner.includes("copyFileSync(join(cwd, 'scripts/qa-01-runner.mjs')"), 'the in-tree QA-01 runner is copied into the overlay')
})

test('the spec calls the current wiring with the configured address', () => {
  const spec = readFileSync(new URL('qa-02-browser.js', import.meta.url), 'utf8')
  assert.deepEqual(spec.match(/await wire\([^)]*\)/g), ['await wire(context, store)'])
})

test('the gallery names the product commit under test, not the throwaway one', () => {
  const made = review({ id:'qa-01', title:'x', tested:'overlay', base:'b', limits:[], states:[], measures:[] },
    { candidate:'1234567', failed:['F1 · Back'] })
  assert.deepEqual([made.id, made.tested], ['qa-02', '1234567'])
  assert.ok(made.title.includes('privacy') && made.decision.includes('1 step'))
})

test('the spec never talks to a real host and marks every step', () => {
  const spec = readFileSync(new URL('qa-02-browser.js', import.meta.url), 'utf8')
  for (const [, host] of spec.matchAll(/https?:\/\/([^/'"`\s)]+)/g)) assert.match(host, /^127\.0\.0\.1:8000$/)
  const titles = [...spec.matchAll(/await step\(\w+(?:\.\w+)?, (['`])(.+?)\1/g)].map(match => match[2])
  assert.ok(titles.length > 20)
  for (const title of titles) assert.match(title, /^(F[1-4]|Keep|\$\{\w+\}) · /, title)
})

test('signing out with an unreadable sign-in cookie is a mandatory privacy step, whole and in chunks', () => {
  const spec = readFileSync(new URL('qa-02-browser.js', import.meta.url), 'utf8')
  assert.match(spec, /`F1 · Sign out with an unreadable \$\{shape\} sign-in cookie`/)
  assert.match(spec, /\['whole', 'chunked'\]/)
  assert.match(spec, /Your cart is empty/)
  assert.match(spec, /F1 · Next shopper after an unreadable/)
  assert.match(spec, /Keep · Sign out after the sign-in cookie is gone/)
})

// QA-03: QA-02 runs the same two phases it always ran; the F4 rule phases are QA-01's alone.
test('QA-02 runs the QA-01 harness with its account and ownership phases only', () => {
  const runner = readFileSync(new URL('qa-02-runner.mjs', import.meta.url), 'utf8')
  assert.ok(runner.includes("QA_MODES: 'account,ownership'"))
})
