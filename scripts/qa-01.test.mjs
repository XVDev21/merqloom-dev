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

// QA-03: the F4 rules are steps of the walkthrough. A database fixture sits between the setup and the rules.
test('the walkthrough has the F4 rules as steps in a setup phase and a rules phase', () => {
  const rules = browserSpec('saved-cart')
  new Function('return ' + rules)
  const titles = [...rules.matchAll(/'F4 · ([^']+)'/g)].map(match => match[1])
  assert.ok(titles.length >= 6, `${titles.length} F4 steps`)
  for (const rule of ['Foreign pointer', 'fenced', 'Try again', 'Add is blocked', 'Add is allowed', 'Retrieved']) assert.ok(titles.some(title => title.includes(rule)), rule)
  assert.ok(browserSpec('saved-cart-setup').includes('storageState'))
})

test('the runner orders setup, the fixture and the rules, and takes a digest of the foreign cart around the rules', () => {
  const runner = readFileSync(new URL('qa-01-runner.mjs', import.meta.url), 'utf8')
  assert.ok(runner.includes("['account', 'ownership', 'saved-cart-setup', 'saved-cart']"))
  assert.ok(runner.includes("step('qa-sql', foreignFixtureSql)") && runner.includes('guest_transfer_intent') && runner.includes('returning id'))
  assert.ok(runner.includes('md5(coalesce((select string_agg'))
})

test('the walkthrough phases are one list, and a run may name a subset of it', () => {
  const runner = readFileSync(new URL('qa-01-runner.mjs', import.meta.url), 'utf8')
  assert.ok(runner.includes("const walkthrough = ['account', 'ownership', 'saved-cart-setup', 'saved-cart']"))
  assert.ok(runner.includes('process.env.QA_MODES'))
})

// QA-03 fixes after the 7d8c20e attempt (Opus ruling). Database checks count; the digest covers the cart row and every line.
import { databaseChecks, foreignDigestSql } from './qa-01-runner.mjs'

test('the foreign-cart digest covers the cart row and every line, including deleted lines', () => {
  const sql = foreignDigestSql('cart_01X')
  for (const field of ['customer_id', 'completed_at', 'deleted_at', 'sales_channel_id', 'currency_code', 'unit_price']) assert.ok(sql.includes(field), field)
  assert.ok(!sql.includes('li.deleted_at is null'), 'deleted lines are counted')
  assert.ok(sql.includes("where c.id = 'cart_01X'") && sql.includes("where li.cart_id = 'cart_01X'"))
})

test('a database check that is missing or uncomputed fails the run, and a failing one is a finding', () => {
  const good = databaseChecks({ before:'abc123def456', after:'abc123def456', noneLookups:1 })
  assert.deepEqual(good.map(check => check.pass), [true, true])
  assert.deepEqual(databaseChecks({ before:'none', after:'none', noneLookups:1 }).map(check => check.pass), [false, true])
  assert.deepEqual(databaseChecks({ before:'abc123def456', after:'fff000111222', noneLookups:1 }).map(check => check.pass), [false, true])
  assert.deepEqual(databaseChecks({ before:'abc123def456', after:'abc123def456', noneLookups:0 }).map(check => check.pass), [true, false])
  assert.deepEqual(databaseChecks({ before:'abc123def456', after:'abc123def456', noneLookups:2 }).map(check => check.pass), [true, false])
  assert.throws(() => databaseChecks({ before:'abc', after:undefined, noneLookups:1 }), /not computed/)
  assert.throws(() => databaseChecks({ before:'abc', after:'abc' }), /not computed/)
})

test('the database checks reach the gallery manifest, and the decision names them', () => {
  const checks = databaseChecks({ before:'abc123def456', after:'fff000111222', noneLookups:1 })
  const made = manifest({ id:'abc123', tested:'1234567', base:'1e3735b', passed:2, counts:{ before:'0,0,0,0,0', after:'0,0,0,0,0' }, problems:[],
    steps:[{ shot:'01-a', mode:'saved-cart', title:'Rule', input:'i', expected:'e', actual:'a', pass:true }, { shot:'02-b', mode:'saved-cart', title:'Rule two', input:'i', expected:'e', actual:'a', pass:true }], dbChecks:checks })
  assert.ok(made.measures.some(measure => measure.source === 'qa-sql' && measure.label.includes('read-only') && measure.before === 'abc123def456'))
  assert.ok(made.decision.includes('Database checks 1/2 pass'), made.decision)
})

test('the premise of the retry-then-Add step is asserted on the page before the Add', () => {
  const rules = browserSpec('saved-cart')
  assert.ok(rules.includes('data-saved-cart="none"') && rules.includes('Your account has no saved cart.'))
  assert.ok(browserSpec('saved-cart-setup').includes('Retrieved on a second browser'), 'the retrieved check runs before the fixture')
})
