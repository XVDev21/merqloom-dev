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
      './shop-identity':{readShopIdentity:async()=>{calls++;return identity}},
      './shop-introduction':({presentation})=>jsx.jsx('section',{children:presentation.name}),
    }
    const exports = {}
    new Function('exports','require',outputText)(exports,id=>stubs[id]??{})
    const page = await exports.default({searchParams:Promise.resolve({})})
    const results = page.props.children
    const html = load('react-dom/server').renderToStaticMarkup(await results.type(results.props))
    assert.equal(calls,1)
    assert.ok(html.includes('The catalog is empty'))
    assert.equal(html.split(cases.public.name).length,identity?2:1)
    if (identity) assert.ok(html.indexOf(identity.name)<html.indexOf('The catalog is empty'))
  }
})
