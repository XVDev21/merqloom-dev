import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'

const root = new URL('../apps/storefront/', import.meta.url)
const require = createRequire(new URL('package.json', root))
const ts = require('typescript')
const { NextRequest } = require('next/server')
const origin = 'https://shop.example.test'
const url = origin + '/store/cart/action'
function load(file, deps = {}) {
  const source = readFileSync(new URL('src/app/store/' + file, root), 'utf8')
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const out = {}
  new Function('require','exports',js)(id => deps[id] ?? require(id), out)
  return out
}
const security = load('form-security.ts')
const limit = load('body-limit.ts')
async function post({ enhanced = true, fields = {}, from = origin, busy = false, failure = false, protectedCart = false } = {}) {
  const session = { cartId:'cart_1', phase:'open', account:protectedCart ? { adopted:true } : undefined }
  const writes = []
  const { POST } = load('cart/action/route.ts', {
    '../../form-security':security, '../../body-limit':limit,
    '../../catalog':{ getProduct:async handle => ({ handle, metadata:{source:'direct'}, variants:[{id:'variant_1',manage_inventory:true,inventory_quantity:3,calculated_price:{}}] }), isSupplierProofProduct:()=>false },
    '../../buyer-session':{ buyerForCart:async()=>null, getSessionCart:async()=>({ items:[{id:'line',variant_id:'variant_1',quantity:1,product_handle:'tray'}] }) },
    '../../session':{ readSession:async()=>({token:'t',session}), withSessionLock:async(_,fn)=>busy?{busy}:{busy,value:await fn()}, saveSession:async()=>{},browserSessionActive:async()=>true },
    '../price-change':{addedPrice:()=>undefined},
    '../../cart-native':{StoreFailure:class extends Error {},native:async(path,body)=>{writes.push({path,body});if(failure) throw new Error('private detail')}},
  })
  const response = await POST(new NextRequest(url, {method:'POST',headers:{origin:from,host:'shop.example.test',...(enhanced?{'X-Merqloom-Add':'1'}:{})},
    body:new URLSearchParams({action:'add',handle:'tray',variant_id:'variant_1',quantity:'2',...fields})}))
  assert.equal(response.headers.get('cache-control'),'private, no-store')
  return {response,writes}
}
test('enhanced add returns JSON only after a confirmed write and never navigates', async()=>{
  const {response,writes}=await post()
  assert.equal(response.status,200)
  assert.equal(response.headers.get('location'),null)
  assert.match(response.headers.get('content-type'),/^application\/json/)
  assert.deepEqual(await response.json(),{added:true})
  assert.deepEqual(writes,[{path:'carts/cart_1/line-items',body:{variant_id:'variant_1',quantity:2}}])
})
test('no false toast, duplicate or private error when an add is refused or uncertain', async()=>{
  for(const [options,error,count] of [[{busy:true},'busy',0],[{protectedCart:true},'account',0],[{fields:{quantity:'3'}},'unavailable',0],[{fields:{quantity:'0'}},'quantity',0],[{failure:true},'service',1]]){
    const {response,writes}=await post(options)
    assert.equal(response.status,error === "service" ? 503 : 409)
    assert.deepEqual(await response.json(),error === "service" ? {added:null} : {added:false,next:'/store/cart?error='+error})
    assert.equal(writes.length,count)
  }
})
test('native adds and updates keep the existing 303 cart flow',async()=>{
  for(const options of [{enhanced:false},{fields:{action:'update',line_id:'line'}}]){
    const {response}=await post(options)
    assert.equal(response.status,303)
    assert.equal(response.headers.get('location'),origin+'/store/cart?notice=updated')
  }
})
test('enhancement cannot bypass origin or body size checks',async()=>{
  for(const [options,status] of [[{from:'https://other.example.test'},403],[{fields:{handle:'x'.repeat(17000)}},413]]){
    const {response,writes}=await post(options)
    assert.equal(response.status,status)
    assert.deepEqual(writes,[])
  }
})
