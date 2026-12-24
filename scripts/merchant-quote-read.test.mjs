// C3-I · the storefront's strict reading of the quote service, the form it accepts, and the offer module.
// Pure: no network, no database. Needs C3-U's view.ts beside read.ts (the combined C3 tree).
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import contract from '../docs/handoffs/C3-PLATFORM.json' with { type:'json' }

const root = new URL('../apps/storefront/', import.meta.url)
const ts = createRequire(new URL('package.json', root))('typescript')
function load(path, modules = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL('src/app/' + path, root), 'utf8'), {
    compilerOptions:{ module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  new Function('exports', 'require', compiled.outputText)(exports, name => {
    assert.ok(Object.hasOwn(modules, name), 'unexpected import ' + name)
    return modules[name]
  })
  return exports
}
const view = load('(merchant)/onboarding/quote/view.ts')
const read = load('(merchant)/onboarding/quote/read.ts', { './view':view })
const clone = value => structuredClone(value)
const form = (entries) => {
  const data = new FormData()
  for (const [name, value] of entries) data.append(name, value)
  return data
}
const good = contract.post.request
const goodEntries = () => [['requestKey', good.requestKey], ['businessName', good.businessName], ['productSummary', good.productSummary],
  ['catalogSize', good.catalogSize], ['stockSource', good.stockSource], ['launchWindow', good.launchWindow], ['note', good.note], ['consent', 'true']]

test('every contract view is accepted exactly; nothing outside the contract is', () => {
  const views = Object.values(contract.get)
  assert.ok(views.length >= 5)
  for (const value of views) assert.deepEqual(read.decodeQuoteView(clone(value)), value)
  const open = contract.get.open
  const closed = Object.values(contract.get).find(value => value.state === 'closed')
  const none = contract.get.none
  const broken = [
    { ...open, extra:1 }, { ...open, state:'pending' }, { ...none, request:open.request }, { ...open, contactEmail:'' },
    { ...open, contactEmail:'a b@c' }, { ...none, requestKey:none.requestKey.toUpperCase() }, { ...none, canRequest:false },
    { ...none, nextAt:'2026-12-24T00:00:00.000Z' }, { ...none, nextAt:'2026-02-31T00:00:00.000Z', canRequest:false },
    { ...open, request:{ ...open.request, status:'contacted' } }, { ...open, request:{ ...open.request, id:'mqr_short' } },
    { ...open, request:{ ...open.request, revision:0 } }, { ...open, request:{ ...open.request, revision:1.5 } },
    { ...open, request:{ ...open.request, createdAt:'2026-12-24T00:00:00Z' } }, { ...open, request:{ ...open.request, closeReason:'quoted' } },
    { ...open, request:{ ...open.request, businessName:' Padded' } }, { ...open, request:{ ...open.request, businessName:'Two\nlines' } },
    { ...open, request:{ ...open.request, note:'Zero\u200Bwidth' } }, { ...open, request:{ ...open.request, catalogSize:'200+' } },
    { ...open, request:{ ...open.request, internal:'x' } }, { ...open, request:{ ...open.request, businessName:'Cafe\u0301' } },
    { ...closed, request:{ ...closed.request, closeReason:null } }, { ...closed, request:{ ...closed.request, closeReason:'lost' } },
    { ...closed, request:{ ...closed.request, closedAt:null } }, null, [], 'none',
  ]
  for (const value of broken) assert.throws(() => read.decodeQuoteView(value), JSON.stringify(value)?.slice(0, 120))
  const contacted = contract.get.contacted
  if (contacted) assert.throws(() => read.decodeQuoteView({ ...contacted, request:{ ...contacted.request, contactedAt:null } }))
})

test('the submitted form: exact names, consent as "true" or absent, React action entries ignored, tampering refused', () => {
  assert.deepEqual(read.readQuoteForm(form(goodEntries())), { ok:true, input:{ ...good } })
  assert.deepEqual(read.readQuoteForm(form([...goodEntries(), ['$ACTION_ID_abc', '']])).ok, true)
  const unticked = read.readQuoteForm(form(goodEntries().filter(([name]) => name !== 'consent')))
  assert.deepEqual([unticked.ok, unticked.input.consent], [true, false])
  const unchosen = read.readQuoteForm(form(goodEntries().filter(([name]) => name !== 'catalogSize')))
  assert.deepEqual([unchosen.ok, unchosen.input.catalogSize], [true, ''], 'a missing choice reaches the server as an empty value')
  for (const entries of [[...goodEntries(), ['extra', 'x']], [...goodEntries(), ['note', 'again']], goodEntries().map(([n, v]) => [n, n === 'consent' ? 'on' : v])]) {
    const result = read.readQuoteForm(form(entries))
    assert.equal(result.ok, false)
    assert.equal(result.input.requestKey, good.requestKey, 'the key survives a refused form')
  }
  const tampered = read.readQuoteForm(form(goodEntries().map(([n, v]) => [n, n === 'requestKey' ? 'nope' : v])))
  assert.equal(tampered.ok, false)
  assert.match(tampered.input.requestKey, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  const file = new FormData()
  for (const [name, value] of goodEntries()) name === 'note' ? file.append(name, new Blob(['x']), 'x.txt') : file.append(name, value)
  assert.equal(read.readQuoteForm(file).ok, false)
})

test('the body always carries every key, and its size is measured in bytes before sending', () => {
  assert.deepEqual(read.quoteBody({ ...good }), good)
  assert.deepEqual(read.quoteBody({ ...good, consent:false, note:'' }), { ...good, consent:false, note:'' })
  assert.equal(read.quoteBodyTooLarge({ ...good }), false)
  const room = read.quoteBodyLimit - new TextEncoder().encode(JSON.stringify({ ...good, note:'' })).length
  assert.equal(read.quoteBodyTooLarge({ ...good, note:'n'.repeat(room) }), false)
  assert.equal(read.quoteBodyTooLarge({ ...good, note:'n'.repeat(room + 1) }), true)
  assert.equal(read.quoteBodyTooLarge({ ...good, note:'\u00e9'.repeat(Math.ceil(room / 2) + 1) }), true, 'UTF-8 bytes, not characters')
})

test('every service answer maps to one outcome; only definitive answers clear the retry', () => {
  const input = { ...good }
  const outcome = (status, body) => read.submitOutcome(status, body, input)
  assert.deepEqual(outcome(200, contract.post.success.body), { kind:'done' })
  for (const body of [{ id:'x', status:'open' }, { ...contract.post.success.body, extra:1 }, { ...contract.post.success.body, status:'closed' }, undefined]) {
    assert.deepEqual(outcome(200, body), { kind:'uncertain' }, 'a malformed success may still have written')
  }
  assert.deepEqual(outcome(400, { code:'INVALID', fields:['businessName', 'consent'] }),
    { kind:'feedback', feedback:{ error:'invalid', fields:['businessName', 'consent'], input } })
  for (const body of [{ code:'INVALID', fields:['secret'] }, { code:'INVALID', fields:[] }, { code:'OTHER', fields:['note'] }, undefined]) {
    assert.deepEqual(outcome(400, body).feedback.fields, ['form'])
  }
  const rekeyed = outcome(400, { code:'INVALID', fields:['requestKey'] }).feedback.input
  assert.notEqual(rekeyed.requestKey, good.requestKey, 'a refused key is replaced')
  assert.deepEqual(outcome(413, { code:'TOO_LARGE' }), { kind:'feedback', feedback:{ error:'large', input } })
  assert.deepEqual(outcome(429, { code:'TOO_MANY' }), { kind:'feedback', feedback:{ error:'limit', input, nextAt:null } })
  for (const code of ['REQUEST_REUSED', 'ALREADY_OPEN']) assert.deepEqual(outcome(409, { code }), { kind:'conflict' })
  assert.deepEqual(outcome(401, { code:'EXPIRED' }), { kind:'expired' })
  assert.deepEqual(outcome(403, { code:'FORBIDDEN' }), { kind:'unavailable' })
  assert.deepEqual(outcome(404, undefined), { kind:'service' })
  for (const status of [500, 502, 503, 504, 302, 0]) assert.deepEqual(outcome(status, { code:'UNAVAILABLE' }), { kind:'uncertain' })
})

test('a stored retry is read back only in the exact reviewed shape', () => {
  assert.deepEqual(read.readStoredInput(JSON.stringify(good)), good)
  for (const raw of [null, '', '{', JSON.stringify({ ...good, consent:false }), JSON.stringify({ ...good, extra:1 }),
    JSON.stringify({ ...good, requestKey:'x' }), JSON.stringify({ ...good, note:7 }), JSON.stringify([good])]) {
    assert.equal(read.readStoredInput(raw), undefined, String(raw).slice(0, 60))
  }
})

test('withdraw form: one id and one revision, nothing else', () => {
  const { id, revision } = contract.post.withdraw.request
  assert.deepEqual(read.readWithdrawForm(form([['id', id], ['revision', String(revision)], ['$ACTION_ID_x', '']])), { id, revision })
  for (const entries of [[['id', id]], [['id', id], ['revision', '0']], [['id', id], ['revision', '01']], [['id', id], ['revision', '2147483648']],
    [['id', 'mqr_x'], ['revision', '1']], [['id', id], ['revision', '1'], ['extra', '1']], [['id', id], ['id', id], ['revision', '1']]]) {
    assert.equal(read.readWithdrawForm(form(entries)), null, JSON.stringify(entries))
  }
})

test('offer: production has no approved offer; the proof shows exactly the labelled example', () => {
  const offer = load('offer.ts', { 'server-only':{} })
  const env = { ...process.env }
  try {
    assert.equal(offer.approvedOffer, null)
    for (const [profile, flag, shown] of [['commercial', 'yes', true], ['commercial', undefined, false], ['demo', 'yes', false], [undefined, 'yes', false], ['commercial', 'true', false]]) {
      for (const [name, value] of [['MERQLOOM_BOOTSTRAP_PROFILE', profile], ['MERQLOOM_C3_QUOTE_PROOF', flag]]) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
      assert.deepEqual(offer.platformOffer(), shown ? contract.offer : null, `${profile} ${flag}`)
      assert.equal(offer.quoteActionEnabled(), shown)
    }
  } finally {
    for (const name of ['MERQLOOM_BOOTSTRAP_PROFILE', 'MERQLOOM_C3_QUOTE_PROOF']) {
      if (env[name] === undefined) delete process.env[name]
      else process.env[name] = env[name]
    }
  }
})

test('the uncertain record uses the shared five-minute reservation and the page never trusts a query parameter for access', () => {
  const session = readFileSync(new URL('src/app/(merchant)/session.ts', root), 'utf8')
  assert.match(session, /math\.min\(ttl,300000\)/)
  assert.match(session, /redis\.eval\(reserve,2,key\(id\),quoteSlot\(id,handle\),JSON\.stringify\(input\)\)/)
  const page = readFileSync(new URL('src/app/(merchant)/onboarding/quote/page.tsx', root), 'utf8')
  assert.match(page, /notice === 'conflict' \|\| notice === 'withdraw-conflict'/)
  const proxy = readFileSync(new URL('src/proxy.ts', root), 'utf8')
  assert.match(proxy, /path !== "\/onboarding\/quote"/)
  assert.match(proxy, /MERQLOOM_C3_QUOTE_PROOF !== "yes"/)
})
