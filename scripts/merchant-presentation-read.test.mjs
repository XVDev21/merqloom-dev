import test from 'node:test'
import assert from 'node:assert/strict'
import cases from '../docs/handoffs/C2-PRESENTATION.json' with {type:'json'}
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
const source = readFileSync(new URL('../apps/storefront/src/app/(merchant)/onboarding/presentation/view.ts',import.meta.url),'utf8')
const ts=createRequire(new URL('../apps/storefront/package.json',import.meta.url))('typescript')
const view = await import('data:text/javascript,'+encodeURIComponent(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText))
const {decode,normalizeText} = view
const returnPath = {}
new Function('exports',ts.transpileModule(readFileSync(new URL('../apps/storefront/src/app/(access)/sign-in/return-path.ts',import.meta.url),'utf8'),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(returnPath)
test('canonical reads and wrong surface',()=>{
  for(const preview of [true,false]){
    for(const body of [cases.waiting,cases.unavailable,cases.nameRequired,...(preview?[cases.populatedPreview,cases.emptyPreview]:[cases.saved,cases.emptyDraft])]){
      assert.deepEqual(decode(body,preview),body)
      assert.throws(()=>decode({...body,id:'private'},preview))
    }
    assert.throws(()=>decode(preview?cases.saved:cases.populatedPreview,preview))
  }
})
test('reject inconsistent counts, visibility, reasons and currency',()=>{
  for(const patch of [{eligibleVariants:3},{shown:2},{firstStep:'stock',reason:'STOCK_NONE'}]){
    assert.throws(()=>decode({...cases.populatedPreview,catalog:{...cases.populatedPreview.catalog,...patch}},true))
  }
  for(const patch of [{currency:'php'},{available:false},{amount:-1},{sku:'x'}]){
    const body=structuredClone(cases.populatedPreview)
    Object.assign(body.catalog.products[0].variants[0],patch)
    assert.throws(()=>decode(body,true))
  }
  assert.throws(()=>decode({...cases.emptyPreview,catalog:{...cases.emptyPreview.catalog,reason:'DRAFT_ONLY'}},true))
})
test('normalize before counting, reject controls before trim',()=>{
  const line='🌿'.repeat(119)+'e\u0301'
  assert.equal(normalizeText(line,false),'🌿'.repeat(119)+'é')
  assert.equal(normalizeText(line+'x',false),null)
  assert.equal(normalizeText('a\r\nb',true),'a\nb')
  for(const s of ['\na','a\u200d','\ud800','a\t']) assert.equal(normalizeText(s,false),null)
})

test('assignment loss during overview keeps sign-out without claiming expiry or leaking earlier data',async()=>{
  const load = createRequire(new URL('../apps/storefront/package.json',import.meta.url))
  const {renderToStaticMarkup} = load('react-dom/server')
  const page = readFileSync(new URL('../apps/storefront/src/app/(merchant)/onboarding/page.tsx',import.meta.url),'utf8')
  const js = ts.transpileModule(page,{compilerOptions:{esModuleInterop:false,jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  for(const status of ['unavailable','expired']){
    const imports = {
      'react/jsx-runtime':load('react/jsx-runtime'),
      '../session':{
        readActivation:async()=>({status:'assigned',name:'EarlierName',storeName:'EarlierStore',email:'EarlierEmail'}),
        presentationEnabled:()=>true, readPresentation:async()=>({status}),
      },
      '../actions':{signOutApplicant:async()=>{}}, '../../(access)/sign-in/return-path':returnPath,
      '../merchant.module.css':{default:{}},
      'next/link':{default:'a'}, '../../store/pending-button':{default:'button'},
      '../../components/action-icon':{default:()=>null}, // DX-LIGHT: icons are dx-light-icons' subject
    }
    const exports = {}
    new Function('require','exports',js)(id=>imports[id]??{},exports)
    const html = renderToStaticMarkup(await exports.default({searchParams:Promise.resolve({})}))
    assert.doesNotMatch(html,/Earlier/)
    if(status==='expired') assert.match(html,/Your session expired/)
    else {
      assert.match(html,/Shop access is unavailable/)
      assert.match(html,/Sign out/)
      assert.doesNotMatch(html,/session expired/)
    }
  }
})

test('hydrated action metadata stays out of the native save payload',async()=>{
  const actions = readFileSync(new URL('../apps/storefront/src/app/(merchant)/actions.ts',import.meta.url),'utf8')
  const js = ts.transpileModule(actions,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  const posts = []
  const imports = {
    'next/navigation':{redirect:path=>{throw new Error(path)}},
    './session':{
      presentationEnabled:()=>true,readPresentation:async()=>cases.emptyDraft,
      postPresentation:async body=>{posts.push(body); return Response.json(cases.saved)},
    },
    './onboarding/presentation/view':view, '../(access)/sign-in/return-path':returnPath,
  }
  const exports = {}
  new Function('require','exports',js)(id=>imports[id],exports)
  const submit = async (intent,extra=[])=>{
    const form = new FormData()
    for(const [key,value] of [...Object.entries(cases.save),['intent',intent],...extra]) form.append(key,String(value))
    return exports.submitPresentation({},form)
  }
  const metadata = ['$ACTION_REF_1','$ACTION_1:0','$ACTION_1:1','$ACTION_KEY'].map(key=>[key,'synthetic'])
  for(const key of ['tagline','intent','revision','storeId','applicant_id','extra']){
    assert.deepEqual(await submit('save',[...metadata,[key,'other']]),{error:'invalid',field:'form'})
  }
  assert.equal(posts.length,0)
  await assert.rejects(submit('save',metadata),/presentation\?saved=1/)
  await assert.rejects(submit('preview',metadata),/onboarding\/preview/)
  await assert.rejects(submit('save'),/presentation\?saved=1/)
  assert.deepEqual(posts,[cases.save,cases.save,cases.save])
})

test('both save actions invalidate prior workspace navigation before redirecting on access loss',async()=>{
  const actions = readFileSync(new URL('../apps/storefront/src/app/(merchant)/actions.ts',import.meta.url),'utf8')
  const js = ts.transpileModule(actions,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  for(const status of ['expired','signed-out','unavailable']){
    const events = []
    const imports = {
      'next/navigation':{redirect:()=>{events.push('redirect'); throw new Error('redirect')}},
      'next/cache':{revalidatePath:(path,type)=>events.push([path,type])}, '../(access)/sign-in/return-path':returnPath,
      './session':{presentationEnabled:()=>true,readPresentation:async()=>({status}),saveActivation:async()=>({status})},
    }
    const exports = {}
    new Function('require','exports',js)(id=>imports[id],exports)
    const form = new FormData()
    form.set('name','Private')
    form.set('revision','1')
    for(const submit of [exports.submitPresentation,exports.submitShopName]){
      events.length=0
      await assert.rejects(submit({},form),/redirect/)
      assert.deepEqual(events,[['/onboarding','layout'],'redirect'])
    }
  }
})

test('privacy disclosure distinguishes empty and populated previews and is absent on failure', async () => {
  const load = createRequire(new URL('../apps/storefront/package.json',import.meta.url))
  const src = readFileSync(new URL('../apps/storefront/src/app/(preview)/onboarding/preview/page.tsx',import.meta.url),'utf8')
  const js = ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText
  for (const body of [cases.populatedPreview,cases.emptyPreview,cases.unavailable,null]) {
    const exports = {}
    const imports = {
      'react/jsx-runtime': load('react/jsx-runtime'), 'next/navigation': {},
      '../../../(merchant)/session': {readPresentation:async()=>body}, '../../../(access)/sign-in/return-path': returnPath,
      './preview-catalog': {__esModule:true,default:()=>null}, '../../preview-shell.module.css': {__esModule:true,default:{}},
    }
    new Function('exports','require',js)(exports,id=>imports[id])
    const html = load('react-dom/server').renderToStaticMarkup(await exports.default())
    assert.equal(html.split('Your shop introduction is private.').length,body?.catalog ? 2 : 1)
    assert.equal(html.includes('Products shown here are already published and may be visible to buyers.'),body===cases.populatedPreview)
  }
})
