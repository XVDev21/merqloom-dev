// QA-01: the parts of the buyer journey runner that need no stack.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { browserSpec, manifest, stackScript } from './qa-01-runner.mjs'

test('the stack script is the account runner own script with two cases added', () => {
  const script = stackScript()
  for (const part of ['case "$1" in', '  build)', '  stack)', 'launch backend', '  qa-storefront)', '  qa-backend)', '  qa-counts)']) assert.ok(script.includes(part), part)
  assert.ok(script.trimEnd().endsWith('esac'))
  assert.equal(script.match(/^esac$/gm).length, 1)
})

test('the browser spec gets the account spec synthetic issuer, unchanged', () => {
  const spec = browserSpec('account')
  assert.ok(spec.includes('const wire = async (context, configured)') && spec.includes('wire(context, store)') && spec.includes('buyer.example.test') && spec.includes('"phase":"account"'))
  assert.ok(!spec.includes('@wire'))
  new Function('return ' + spec)
})

test('results become a gallery manifest with inputs, outcomes and no address', () => {
  const made = manifest({ id:'abc123', tested:'1234567', base:'2d87202', passed:1,
    steps:[{ shot:'01-a', mode:'account', title:'Sign in', input:'click Sign in', expected:'named', actual:'Signed in as dxa-one@example.test', pass:true },
      { shot:'02-b', mode:'account', title:'Second shopper', input:'sign in', expected:'no cart', actual:'x'.repeat(900), pass:false }],
    counts:{ before:'0,0,0,0,0', after:'0,0,0,0,0' }, problems:[] })
  assert.match(made.states[0].label, /^01 · account · PASS · Sign in\. Input: click Sign in/)
  assert.ok(made.states[1].label.includes('FINDING') && made.states.every(state => state.label.length <= 600))
  assert.ok(!JSON.stringify(made).includes('@example.test'))
  assert.equal(made.states[0].after, 'qa-01-shots-abc123/01-a.png')
  assert.equal(made.measures.length, 5)
  assert.ok(made.decision.includes('1 finding'))
})

test('the spec never talks to a real host', () => {
  const hosts = new Set([...readFileSync(new URL('qa-01-browser.js', import.meta.url), 'utf8').matchAll(/https?:\/\/([^/'"`\s)]+)/g)].map(match => match[1]))
  for (const host of hosts) assert.match(host, /^(127\.0\.0\.1:(8000|19001)|evil\.example)$/)
})

// QA-03: every one of the 51 original steps is mapped; a changed step names its fix (PR and commit); none is dropped.
test('the QA-01 document maps all 51 original steps, and each changed step names its fix', () => {
  const doc = readFileSync(new URL('../docs/verification/QA-01-BUYER.md', import.meta.url), 'utf8')
  const rows = doc.split('\n').filter(line => /^\|\s*\d+\s*\|/.test(line)).map(line => line.split('|').slice(1, -1).map(cell => cell.trim()))
  const numbers = rows.map(cells => Number(cells[0]))
  assert.deepEqual([...new Set(numbers)].sort((a, b) => a - b), Array.from({ length: 51 }, (_, index) => index + 1))
  for (const [number, , status, fix] of rows) {
    assert.ok(['unchanged', 'changed', 'replaced'].includes(status), `step ${number}: ${status}`)
    if (status !== 'unchanged') assert.match(fix, /#\d+.*\b[0-9a-f]{7,40}\b/, `step ${number} must name its fix PR and commit`)
  }
})
