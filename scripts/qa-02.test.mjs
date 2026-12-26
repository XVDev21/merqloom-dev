// QA-02: the decisions of the cart privacy runner that need no stack.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { review, verdict } from './qa-02-runner.mjs'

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
