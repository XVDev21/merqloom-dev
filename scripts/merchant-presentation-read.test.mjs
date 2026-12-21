import test from 'node:test'
import assert from 'node:assert/strict'
import cases from '../docs/handoffs/C2-PRESENTATION.json' with {type:'json'}
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
const source = readFileSync(new URL('../apps/storefront/src/app/(merchant)/onboarding/presentation/view.ts',import.meta.url),'utf8')
const ts=createRequire(new URL('../apps/storefront/package.json',import.meta.url))('typescript')
const {decode,normalizeText} = await import('data:text/javascript,'+encodeURIComponent(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText))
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
