import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import cases from '../docs/handoffs/C2-PUBLICATION.json' with { type:'json' }

const root = new URL('../apps/storefront/', import.meta.url)
const ts = createRequire(new URL('package.json', root))('typescript')
function load(name) {
  const source = readFileSync(new URL('src/app/(merchant)/onboarding/' + name + '/view.ts', root), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  new Function('exports','require',compiled.outputText)(exports, path => {
    assert.equal(path,'../presentation/view')
    return presentation
  })
  return exports
}
const presentation = load('presentation')
const publication = load('publish')
const { decodeOverview, decodeDetail, decodePublic } = publication

test('all twelve merchant responses are accepted only on the private surface', () => {
  const views = Object.values(cases).filter(value => typeof value.status === 'string')
  assert.equal(views.length, 12)
  for (const view of views) {
    assert.deepEqual(decodeOverview(view), view)
    assert.throws(() => decodeOverview({...view, internalId:'private'}))
    assert.throws(() => decodePublic(view))
  }
  assert.deepEqual(decodePublic(cases.public), cases.public)
  assert.throws(() => decodeOverview(cases.public))
  assert.throws(() => decodePublic({...cases.public, history:[]}))
})

test('private version detail matches the requested number and can never be a public payload', () => {
  assert.deepEqual(decodeDetail(cases.detail,1),cases.detail.snapshot)
  assert.throws(() => decodeDetail(cases.detail,2))
  assert.throws(() => decodePublic(cases.detail))
  assert.throws(() => decodeDetail({...cases.detail, owner:'x'},1))
  for (const change of [{source:'restore', restoredFrom:1},{restoredFrom:0},{source:'other'},
    {publishedAt:'2026-02-31T09:00:00.000Z'}, {number:2147483648}, {token:'x'}]) {
    assert.throws(() => decodeDetail({version:1,snapshot:{...cases.detail.snapshot,...change}},1))
  }
})

test('pointer, summary sequence and draft comparison must agree', () => {
  const { history, live, draft } = cases.history12
  for (const change of [{history:history.slice(1)}, {history:[...history,history[9]]},
    {history:[...history].reverse()}, {history:[{...history[0],name:'private'}, ...history.slice(1)]},
    {liveRevision:11}, {live:null}, {live:{...live,publishedAt:history[1].publishedAt}},
    {draft:{...draft, revision:0}}, {differs:['name']}, {differs:['unknown']}]) {
    assert.throws(() => decodeOverview({...cases.history12,...change}))
  }
  assert.throws(() => decodeOverview({...cases.edited,differs:[...cases.edited.differs].reverse()}))
})

test('readiness cannot be inferred from unknown, contradictory or duplicated blockers', () => {
  for (const reason of cases.blockerCodes) {
    const body = {...cases.published,canPublish:false,canRestore:reason!=='POLICY_UNVERIFIED',blockers:[reason]}
    assert.deepEqual(decodeOverview(body),body)
  }
  for (const blockers of [['OTHER'], ['STOCK_NONE','STOCK_NONE'], ['SHIPPING_NONE_PH','SHIPPING_UNVERIFIED'],
    ['POLICY_UNVERIFIED','SHIPPING_UNVERIFIED'], ['PRICE_MISSING_USD','STOCK_NONE']]) {
    assert.throws(() => decodeOverview({...cases.blocked,blockers}))
  }
  assert.throws(() => decodeOverview({...cases.policyLapsed,canRestore:true}))
  assert.throws(() => decodeOverview({...cases.stockLapsed,canPublish:true}))
})

test('public text uses saved presentation limits and rejects hidden formatting', () => {
  const valid = {...cases.public,tagline:'🟢'.repeat(120),introduction:'"'.repeat(600)}
  assert.deepEqual(decodePublic(valid),valid)
  for (const change of [{name:''},{name:' A'}, {preset:'ink'}, {tagline:valid.tagline+'x'},
    {name:'A\u202eB'}, {introduction:'a\u2028b'}, {introduction:'a\u0000b'}, {version:2}]) {
    assert.throws(() => decodePublic({...valid,...change}))
  }
})

test('the byte limit applies to the actual response stream even without a length header', async () => {
  const { readPublicationJson } = publication
  const body = JSON.stringify({...cases.public,introduction:'🟢'.repeat(600)})
  const exact = body + ' '.repeat(16384 - Buffer.byteLength(body))
  const bytes = new TextEncoder().encode(exact)
  const boundary = bytes.indexOf(0xf0) + 1
  const stream = new ReadableStream({ start(controller) {
    controller.enqueue(bytes.slice(0,boundary))
    controller.enqueue(bytes.slice(boundary))
    controller.close()
  }})
  const response = data => new Response(data,{headers:{'content-type':'application/json; charset=utf-8'}})
  assert.deepEqual(await readPublicationJson(response(stream)), JSON.parse(body))
  await assert.rejects(readPublicationJson(response(exact+' ')))
  const understated = response(exact+' ')
  understated.headers.set('content-length','5')
  await assert.rejects(readPublicationJson(understated))
  await assert.rejects(readPublicationJson(response(Uint8Array.of(34,255,34))))
  await assert.rejects(readPublicationJson(response('{')))
  await assert.rejects(readPublicationJson(new Response(body)))
})

const proof = {
  MERQLOOM_BOOTSTRAP_PROFILE:'commercial', MERQLOOM_C2_SETUP_PROOF:'yes',
  MERQLOOM_C2_PRESENTATION_PROOF:'yes', MERQLOOM_C2_PUBLICATION_PROOF:'yes',
  MEDUSA_BACKEND_URL:'http://store.invalid', MEDUSA_PUBLISHABLE_KEY:'synthetic',
}
function shop(env, fetch) {
  const source = readFileSync(new URL('src/app/store/shop-identity.ts', root), 'utf8')
  const { outputText } = ts.transpileModule(source, {compilerOptions:{
    module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022,
  }})
  const exports = {}
  new Function('exports','require','process','fetch',outputText)(exports, path => {
    assert.equal(path,'../(merchant)/onboarding/publish/view')
    return publication
  }, {env}, fetch)
  return exports.readShopIdentity
}

test('retail skips the identity read when any proof prerequisite is missing', async () => {
  let calls = 0
  for (const key of Object.keys(proof)) {
    const read = shop({...proof,[key]:undefined},()=>{ calls++; return Response.json(cases.public) })
    assert.equal(await read(),null)
  }
  assert.equal(calls,0)
})

test('fresh reads use only the Store key, never applicant or buyer credentials', async () => {
  const calls = []
  const read = shop(proof,(url,init)=>{
    calls.push([url,init])
    return calls.length === 1 ? Response.json(cases.public) : new Response(null,{status:404})
  })
  assert.deepEqual(await read(),cases.public)
  assert.equal(await read(),null)
  assert.equal(calls.length,2)
  for (const [url,init] of calls) {
    assert.equal(String(url),'http://store.invalid/store/shop-presentation')
    assert.deepEqual(Object.fromEntries(new Headers(init.headers)),{'x-publishable-api-key':'synthetic'})
    assert.equal(init.cache,'no-store')
    assert.equal(init.redirect,'error')
    assert.equal(init.credentials,'omit')
    assert.ok(init.signal instanceof AbortSignal)
  }
})

test('outage, malformed JSON, private responses and wrong status all fall back to neutral retail', async () => {
  for (const result of [
    () => Response.json(cases.published), () => Response.json({...cases.public,owner:'x'}),
    () => Response.json(cases.public,{status:503}), () => new Response('{'),
    () => {throw new Error('transport')},
  ]) {
    let calls = 0
    assert.equal(await shop(proof,()=>{calls++;return result()})(),null)
    assert.equal(calls,1)
  }
})

test('Store renders one introduction before the catalog and retains the catalog on a neutral read', async () => {
  const load = createRequire(new URL('package.json',root))
  const jsx = load('react/jsx-runtime')
  const source = readFileSync(new URL('src/app/store/page.tsx',root),'utf8')
  const {outputText} = ts.transpileModule(source,{compilerOptions:{
    module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,esModuleInterop:true,
  }})
  for (const identity of [cases.public,null]) {
    let calls = 0
    const stubs = {
      'react/jsx-runtime':jsx, 'next/image':'img','next/link':'a','next/form':'form',
      './catalog':{catalogHref:()=>'/store',readFilters:()=>({page:1}),getCatalog:async()=>({products:[],collections:[],count:0,pageSize:12})},
      './store.module.css':{}, './checkout-mode':{isSimulationCheckout:()=>false},
      './test-mode-notice':{__esModule:true,default:()=>null},
      './shop-identity':{readShopIdentity:async()=>{calls++;return identity}},
      './shop-introduction':({presentation})=>jsx.jsx('section',{children:presentation.name}),
    }
    const exports = {}
    new Function('exports','require',outputText)(exports,id=>id.endsWith('/action-icon')?{__esModule:true,default:()=>null}:stubs[id]??{}) // DX-LIGHT: icons are dx-light-icons' subject
    const page = await exports.default({searchParams:Promise.resolve({})})
    const results = page.props.children
    const html = load('react-dom/server').renderToStaticMarkup(await results.type(results.props))
    assert.equal(calls,1)
    assert.ok(html.includes('The catalog is empty'))
    assert.equal(html.split(cases.public.name).length,identity?2:1)
    if (identity) assert.ok(html.indexOf(identity.name)<html.indexOf('The catalog is empty'))
  }
})

function submission(intent) {
  const form = new FormData()
  for(const [k,v] of Object.entries(intent)) form.set(k,String(v))
  form.set('$ACTION_KEY','framework')
  return form
}

test('confirmation accepts only canonical business fields, including scriptless actions',()=>{
  for(const request of Object.values(cases.requests)){
    const form=submission(request)
    assert.deepEqual(publication.parseIntent(form),request)
    form.append('requestId',request.requestId)
    assert.throws(()=>publication.parseIntent(form))
  }
  for(const extra of [{number:'01'},{liveRevision:'1.2'},{number:0},{name:'test'},{requestId:'bad'},{liveRevision:2147483648}]){
    assert.throws(()=>publication.parseIntent(submission({...cases.requests.restore,...extra})))
  }
})
test('receipts match the reviewed operation and next number, not just an HTTP success',()=>{
  for(const key of ['first','second','restore']){
    const intent=cases.requests[key], result=cases.results[key]
    assert.equal(publication.outcome(intent,200,result),key==='restore'?'restored':'published')
    for(const change of [{number:0},{action:'other'},{number:42},{private:true}]){
      assert.throws(()=>publication.outcome(intent,200,{...result,...change}))
    }
  }
  for(const {status,body} of cases.errors.filter(e=>[409,422].includes(e.status))){
    assert.ok(['conflict','already-live','reused','not-ready'].includes(publication.outcome(cases.requests.first,status,body)))
  }
})

function sessionHarness(t) {
  const saved=new Map(), posts=[]
  let session='a'.repeat(64), overview=cases.edited
  const redis={
    get:async k=>k.includes(':session:')?'fixture':saved.get(k),
    eval:async (script,n,key,k,data)=>{ assert.equal(n,2); saved.set(k,data); return 1 },
    set:async(k,data)=>{ saved.set(k,data); return 'OK' }
  }
  const imports={'server-only':{},'node:crypto':createRequire(import.meta.url)('node:crypto'),
    'next/headers':{cookies:async()=>({get:()=>({value:session})})},'../store/session':{sessionRedis:()=>redis},
    './onboarding/setup-view':{},'./onboarding/publish/view':publication}
  const source=readFileSync(new URL('src/app/(merchant)/session.ts',root),'utf8')
  const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  const api={}
  new Function('require','exports',code)(path=>imports[path],api)
  const prior=process.env
  process.env={...prior,MEDUSA_BACKEND_URL:'http://fixture.invalid',MERQLOOM_BOOTSTRAP_PROFILE:'commercial',
    MERQLOOM_C2_SETUP_PROOF:'yes',MERQLOOM_C2_PRESENTATION_PROOF:'yes',MERQLOOM_C2_PUBLICATION_PROOF:'yes'}
  t.after(()=>{process.env=prior})
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if(init.method==='GET')return Response.json(overview)
    posts.push(JSON.parse(init.body))
    if(posts.length===1)throw Error('lost response')
    return Response.json(cases.results.second)
  })
  return {api,posts,saved,redis,switchUser:()=>{session='b'.repeat(64)},show:v=>{overview=v}}
}

test('two tabs, response loss, explicit replay, historical receipt and cross-session rejection',async t=>{
  const {api,posts,switchUser,show}=sessionHarness(t)
  const a=await api.publicationPage(), b=await api.publicationPage()
  assert.notEqual(a.intent.requestId,b.intent.requestId)
  const handle=await api.sendPublication(a.seal,undefined,submission(a.intent))
  assert.match(handle,/^[a-f0-9]{64}$/)
  show(cases.second)
  const retry=await api.publicationPage(undefined,handle)
  assert.deepEqual(retry.retry,a.intent)
  assert.equal(retry.notice,'service')
  const receipt=await api.sendPublication(retry.seal,handle,submission(retry.retry))
  assert.deepEqual(posts,[a.intent,a.intent])
  show(cases.restored)
  assert.equal((await api.publicationPage(undefined,receipt)).notice,'historical')
  switchUser()
  assert.equal((await api.publicationPage(undefined,handle)).retry,undefined)
  assert.equal(await api.sendPublication(b.seal,undefined,submission(b.intent)),'invalid')
  assert.equal(posts.length,2)
})
test('tampered revisions and persistence failure make no native request',async t=>{
  const {api,posts,redis}=sessionHarness(t)
  const a=await api.publicationPage()
  assert.equal(await api.sendPublication(a.seal,undefined,submission({...a.intent,nameRevision:99})),'invalid')
  redis.eval=async()=>0
  assert.equal(await api.sendPublication(a.seal,undefined,submission(a.intent)),'expired')
  assert.equal(posts.length,0)
})
