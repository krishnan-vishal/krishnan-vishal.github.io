import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { stableJson } from '../src/release/signing'
import { releaseVacancyCatalogue } from '../src/release/vacancy-release'
const p={kind:'gpir-vacancy-catalogue',editionId:'11111111-1111-4111-8111-111111111111',generation:'2',accessClass:'ENTITLED',records:[]}
const digest=createHash('sha256').update(stableJson(p)).digest('hex')
const request={action:'vacancy-activate',editionId:p.editionId,generation:p.generation,digest}
function fixture({unchanged=false,failRead=false,missing=false}={}){
  let current:any=missing?null:{package:p,digest}
  const calls:string[]=[]
  const store={read:async()=>{calls.push('read');return current},
    compact:async()=>{calls.push('compact-primary')},
    commit:async(pkg:any,hash:string)=>{calls.push('commit');current={package:pkg,digest:hash};return current}}
  const deps={
    prepare:async()=>({status:unchanged?'UNCHANGED':'APPROVED',package:p,digest}),
    activate:async(pkg:any,primary:string,secondary:string)=>{calls.push('activate');assert.deepEqual(pkg,p);assert.equal(primary,secondary);return {status:'VERIFIED',editionId:p.editionId,digest}},
    withStore:async<T>(run:(s:typeof store)=>Promise<T>)=>run(store),
    compactSecondary:async()=>{calls.push('compact-secondary');return digest},
    secondary:async(pkg:any,op:'relay'|'verify')=>{calls.push(op);assert.deepEqual(pkg,p);if(failRead)throw Error('FAILED');return digest}
  }
  return {deps,calls}
}
test('current approved catalogue is committed and relayed but not activated by preparation',async()=>{
  const {deps,calls}=fixture()
  const response=await releaseVacancyCatalogue({action:'vacancy-prepare'},deps)
  assert.equal((await response.json()).status,'MIRRORED_PENDING_ACTIVATION')
  assert.deepEqual(calls,['commit','relay'])
})
test('activation rereads Primary and Secondary and refuses mismatch',async()=>{
  const f=fixture();assert.equal((await (await releaseVacancyCatalogue(request,f.deps)).json()).status,'VERIFIED')
  assert.deepEqual(f.calls,['read','verify','activate'])
  const bad=fixture({failRead:true});assert.equal((await releaseVacancyCatalogue(request,bad.deps)).status,503)
  assert.deepEqual(bad.calls,['read','verify'])
  const stale=fixture();assert.equal((await releaseVacancyCatalogue({...request,generation:'1'},stale.deps)).status,409)
  assert.deepEqual(stale.calls,[])
})
test('unchanged release reads Primary without writing; missing Primary is explicit',async()=>{
  for(const missing of [false,true]){
    const f=fixture({unchanged:true,missing})
    assert.equal((await (await releaseVacancyCatalogue({action:'vacancy-prepare'},f.deps)).json()).status,missing?'PRIMARY_MISSING':'UNCHANGED')
    assert.deepEqual(f.calls,['read'])
  }
})

test('legacy bodies compact only behind matching master readback and Core activation',async()=>{
  const f=fixture()
  const response=await releaseVacancyCatalogue({...request,compact:true},f.deps)
  assert.equal((await response.json()).storage.legacyBodies,0)
  assert.deepEqual(f.calls,['read','verify','activate','compact-secondary','compact-primary'])
  const failed=fixture({failRead:true})
  assert.equal((await releaseVacancyCatalogue({...request,compact:true},failed.deps)).status,503)
  assert.deepEqual(failed.calls,['read','verify'])
})
