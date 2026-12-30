// PROFILE (Q): structure of the profile browser spec. Offline: read as text and parsed, never run against a stack.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'profile-browser.js')
const source = readFileSync(file, 'utf8')
const body = source.split('\n').filter(line => !line.trimStart().startsWith('//')).join('\n').trim()

test('the profile spec is one async page expression that parses', () => {
  assert.ok(body.startsWith('async page =>'), 'one async page function')
  assert.doesNotThrow(() => new vm.Script('(' + body + ')'), 'parses as one expression')
})

test('the journeys: save, reload, clear, invalid and unavailable', () => {
  for (const journey of ['saveJourney', 'invalidJourney', 'clearJourney', 'unavailableJourney']) assert.ok(body.includes(journey + ' = async'), `the ${journey} journey`)
  assert.ok(body.includes("surface.goto(store + '/store/account')") && body.includes('reload'), 'save is checked again after a reload')
})

test('the invalid journey keeps only field names in the URL and re-shows the saved values', () => {
  assert.ok(body.includes("=== 'invalid'") && body.includes("searchParams.get('fields')"), 'the URL carries the outcome and field names')
  assert.ok(body.includes("toString().includes('Ana')"), 'no typed value is in the URL')
  assert.ok(body.includes("noValidate = true"), 'the native pattern is bypassed so the server refusal is what is tested')
})

test('the email is shown read-only and is never an input', () => {
  assert.ok(body.includes("locator('input[name=\"email\"]').count() === 0"), 'no email input')
})

test('the unique profile subject is used, no journey identity is reused', () => {
  assert.ok(body.includes("'auth0|profile-p'"), 'the profile subject')
  assert.ok(!/crq\|/.test(body), 'no crq journey identity')
})

test('the spec never submits a password', () => {
  assert.ok(!/\.fill\(['"][^'"]*password/i.test(body), 'no password field is filled')
})
