import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const root = new URL('../apps/storefront/', import.meta.url)
const ts = createRequire(new URL('package.json', root))('typescript')
const { empty, waiting, revoked } = JSON.parse(readFileSync(new URL('../docs/handoffs/C2-SETUP.json', import.meta.url)))
function load(file, imports = {}) {
  const source = readFileSync(new URL('src/app/(merchant)/' + file + '.ts', root), 'utf8')
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports = {}
  new Function('require', 'exports', js)(id => { assert.ok(Object.hasOwn(imports,id),id); return imports[id] }, exports)
  return exports
}
const shop = {status:'assigned', email:'fixture@example.invalid', name:null, revision:0, storeName:'Private'}
function harness(t, setup, activation = shop, enabled = true) {
  const calls = []
  const { readActivation } = load('session', {
    'server-only': {}, 'node:crypto': {}, 'next/headers': {cookies:async()=>({get:()=>({value:'a'.repeat(64)})})},
    '../store/session': {sessionRedis:()=>({get:async()=>'synthetic'})},
    './onboarding/setup-view':load('onboarding/setup-view'),
  })
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    calls.push(url.pathname)
    assert.equal(options.cache,'no-store')
    assert.equal(options.redirect,'error')
    assert.equal(options.headers.authorization,'Bearer synthetic')
    if (url.pathname.endsWith('/setup') && setup === null) throw new TypeError('offline')
    return url.pathname.endsWith('/activation') ? Response.json(activation) : setup
  })
  const prior = process.env
  process.env = {...prior, MEDUSA_BACKEND_URL:'http://mock.invalid', MERQLOOM_BOOTSTRAP_PROFILE:'commercial', MERQLOOM_C2_SETUP_PROOF:enabled?'yes':'no'}
  t.after(()=>{process.env=prior})
  return {readActivation,calls}
}
test('only an assigned commercial applicant in proof mode reads setup',async t=>{
  const {readActivation,calls}=harness(t,Response.json(empty),shop,false)
  assert.deepEqual(await readActivation(),shop)
  process.env.MERQLOOM_C2_SETUP_PROOF='yes'
  process.env.MERQLOOM_BOOTSTRAP_PROFILE='demo'
  assert.deepEqual(await readActivation(),shop)
  process.env.MERQLOOM_BOOTSTRAP_PROFILE='commercial'
  assert.deepEqual(await readActivation(),{...shop,setup:empty})
  assert.deepEqual(calls,['/merchant/applicant/activation','/merchant/applicant/activation','/merchant/applicant/activation','/merchant/applicant/setup'])
})
test('unassigned applicant does not read setup',async t=>{
  const actor={status:'waiting',email:shop.email}
  const {readActivation,calls}=harness(t,null,actor)
  assert.deepEqual(await readActivation(),actor)
  assert.equal(calls.length,1)
})
for(const body of [waiting,revoked]) test('assignment becomes '+body.status,async t=>{
  const {readActivation}=harness(t,Response.json(body))
  assert.deepEqual(await readActivation(),{status:body.status,email:shop.email})
})
test('expired bearer discards the assignment',async t=>{
  assert.deepEqual(await harness(t,new Response(null,{status:401})).readActivation(),{status:'expired'})
})
for(const [label,response] of Object.entries({
  mismatch:Response.json({...empty,revision:1}), malformed:Response.json({...empty,extra:true}),
  missing:new Response(null,{status:404}), transient:new Response(null,{status:503}),
  contradictory:Response.json({...empty,steps:empty.steps.map(s=>s.id==='identity'?{...s,state:'done',reason:null}:s)}),
})) test('retry without a checklist on '+label,async t=>{
  assert.deepEqual(await harness(t,response).readActivation(),{status:'setup-failed'})
})

test('activation cannot supply its own checklist when disabled',async t=>{
  const {readActivation,calls}=harness(t,null,{...shop,setup:empty},false)
  await assert.rejects(readActivation(),/Unexpected activation/)
  assert.equal(calls.length,1)
})

for (const name of [null,'Saved shop']) test('editing during setup outage uses live activation only: '+name,async t=>{
  const actor={...shop,name}
  const {readActivation,calls}=harness(t,new Response(null,{status:503}),actor)
  assert.deepEqual(await readActivation('edit'),actor)
  assert.deepEqual(calls,['/merchant/applicant/activation'])
})
test('editing still honors revoked activation',async t=>{
  const actor={status:'unavailable',email:shop.email}
  const {readActivation,calls}=harness(t,Response.json(empty),actor)
  assert.deepEqual(await readActivation('edit'),actor)
  assert.deepEqual(calls,['/merchant/applicant/activation'])
})

test('unreadable setup body discards saved name and assignment details',async t=>{
  const {readActivation}=harness(t,new Response('invalid JSON'),{...shop,name:'Private shop'})
  assert.deepEqual(await readActivation(),{status:'setup-failed'})
})
test('transport failure after assignment preserves only the recovery state',async t=>{
  const {readActivation}=harness(t,null)
  assert.deepEqual(await readActivation(),{status:'setup-failed'})
})
