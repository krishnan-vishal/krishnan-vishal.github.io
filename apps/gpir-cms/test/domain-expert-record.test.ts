import test from 'node:test'
import assert from 'node:assert/strict'
import { guardEditorialRecord } from '../src/lib/editorial-record'
import { domainExpertEndpoint } from '../src/release/domain-expert-endpoint'

const key='gpir-expert:'+ '1'.repeat(32)
const profile={id:key,kind:'gpir-domain-expert',name:'Synthetic Expert',state:'REVIEW',officialBio:{url:'https://example.org/bio'}}
const data={sourceRecordKey:key,sourcePayload:profile}
const req={user:{role:'admin'}}
test('Payload creation with empty originalDoc stages REVIEW, without a false immutability rejection',()=>{
  const result=guardEditorialRecord({data,originalDoc:{},operation:'create',req})
  assert.match(result.sourceHash,/^[a-f0-9]{64}$/)
  assert.equal(result.sourcePayload.state,'REVIEW')
})
test('direct creation as PUBLIC and edits to persisted identity remain refused',()=>{
  assert.throws(()=>guardEditorialRecord({data:{...data,sourcePayload:{...profile,state:'PUBLIC'}},originalDoc:{},operation:'create',req}),/require editorial review/)
  assert.throws(()=>guardEditorialRecord({data:{...data,sourceRecordKey:'gpir-expert:'+'2'.repeat(32)},originalDoc:{id:'persisted',...data},operation:'update',req}),/immutable/)
  assert.throws(()=>guardEditorialRecord({data,originalDoc:{id:'persisted',sourceRecordKey:'another',sourcePayload:{}},operation:'update',req}),/immutable/)
})
test('an authenticated editor cannot mutate a public record',()=>{
  assert.throws(()=>guardEditorialRecord({data,originalDoc:{id:'persisted',...data,sourcePayload:{...profile,state:'PUBLIC'}},operation:'update',req:{user:{role:'editor'}}}),/Only an admin/)
})
test('review records cannot be projected, and non-admin sessions never read expert records',async()=>{
  for(const role of ['editor','release-service','reviewer']) {
    const response=await domainExpertEndpoint.handler({user:{role},json:async()=>({id:key}),payload:{find:async()=>assert.fail('Unauthorized lookup')}} as any)
    assert.equal(response.status,403)
  }
  const response=await domainExpertEndpoint.handler({user:{role:'admin'},json:async()=>({id:key}),payload:{find:async()=>({docs:[{sourcePayload:profile}]})}} as any)
  assert.equal(response.status,409)
})
