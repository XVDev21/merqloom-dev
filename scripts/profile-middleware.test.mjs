// PROFILE lane Q: the profile route has the same 1kb body limit and the same uniform internal answer as orders.
// Text checks on apps/backend/src/api/middlewares.ts, offline.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const source = readFileSync(new URL('../apps/backend/src/api/middlewares.ts', import.meta.url), 'utf8')

test('the profile route has a 1kb body limit row, like orders', () => {
  assert.ok(source.includes("{ matcher: '/internal/buyer/profile', method:['POST'], bodyParser:{sizeLimit:'1kb'} }"), 'the profile body limit row is declared')
})

test('the profile route is in the internal buyer allowlist, so refusals and errors answer 404 BUYER_BINDING_UNAVAILABLE', () => {
  assert.ok(/buyerBindingPath = \/\^\\\/internal\\\/buyer\\\/\(\?:session\|orders\|profile\|saved\|addresses\)\\\/\?\$\/i/.test(source), 'buyerBindingPath includes profile')
  assert.ok(source.includes("res.status(statusCode >= 500 ? 503 : 404).json({code:'BUYER_BINDING_UNAVAILABLE'})"), 'the uniform answer is unchanged')
})
