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

test('expert Core release connection is pinned to existing GPIR Core and rejects a CMS-only project',async()=>{
  const {expertCoreConnection}=await import('../src/release/domain-expert-endpoint')
  const core='https://qlnvhfapctcpzqyuhhth.supabase.co'
  assert.deepEqual(expertCoreConnection({GPIR_CORE_SUPABASE_URL:core+'/',GPIR_CORE_SUPABASE_SECRET_KEY:'fixture',SUPABASE_URL:'https://cms.invalid'}),{base:core,key:'fixture'})
  assert.equal(expertCoreConnection({SUPABASE_URL:'https://cms.invalid',GPIR_SUPABASE_SECRET_KEY:'fixture'}),null)
  assert.equal(expertCoreConnection({GPIR_CORE_SUPABASE_URL:core}),null)
})
test('signed expert recovery packages retain only the entitled projection and reject review drafts and private claims',async()=>{
 const {validExpertPackage}=await import('../src/release/secondary-relay')
 const {relayExpertSecondary}=await import('../src/release/payload-secondary-client')
 const {signArtifact}=await import('../src/release/signing')
 const source={url:'https://example.org/bio',publisher:'Example',checkedAt:'2026-12-21'}
 const claim={text:'Example',source}
 const projection={name:'Synthetic Expert',sortKey:'synthetic expert',title:'Director',employer:'Example',jurisdiction:'Example',checkedAt:'2026-12-21',verifiedYears:16,
  summary:claim,contribution:claim,tenureEvidence:claim,officialBio:source,regions:['Global'],industries:['Finance'],topics:['Payments'],career:[claim],qualifications:[],recognition:[],corrections:[]}
 const p={kind:'gpir-domain-expert' as const,id:key,state:'PUBLIC' as const,revision:new Date().toISOString(),releaseThrough:'2027-03-21',accessClass:'ENTITLED' as const,profile:projection}
 assert.ok(validExpertPackage(p))
 assert.equal(validExpertPackage({...p,profile:{...projection,verifiedYears:15}}),false)
 assert.equal(validExpertPackage({...p,profile:{...projection,review:{ownerApproved:true}}}),false)
 assert.equal(validExpertPackage({...p,profile:{...projection,tenureEvidence:{...claim,privateNotes:'no'}}}),false)
 assert.equal(validExpertPackage({...p,accessClass:'PUBLIC'}),false)
 assert.equal(validExpertPackage({...p,state:'REVIEW'}),false)
 assert.ok(validExpertPackage({...p,state:'ARCHIVED',profile:null,releaseThrough:null}))
 const secret='x'.repeat(40)
 const {expertMaster,masterMembers}=await import('../src/release/expert-master.mjs')
 const members=masterMembers([{id:key,state:p.state,revision:p.revision,releaseThrough:p.releaseThrough,digest:signArtifact(p,secret).sha256}])
 const publication=expertMaster('1',members,signArtifact(members,secret).sha256)
 const master={publication,integrity:signArtifact(publication,secret)}
 const result=await relayExpertSecondary(p,{GPIR_BCP_RELAY_SECRET:secret,GPIR_BCP_RELAY_URL:'https://example.com/api/bcp/relay'},async(request)=>{
   const data=await request.json() as any
   assert.deepEqual(data.publication,p)
   assert.deepEqual(data.integrity,signArtifact(p,secret))
   assert.equal(request.headers.get('authorization'),'Bearer '+secret)
   return Response.json({status:'BCP_SECONDARY_EXPERT_VERIFIED',id:key,revision:p.revision,digest:data.integrity.sha256,master})
 })
 assert.equal(result.outcome,'BCP_SECONDARY_EXPERT_VERIFIED')
 assert.deepEqual(result.master,{publication,digest:master.integrity.sha256})
 await assert.rejects(()=>relayExpertSecondary(p,{GPIR_BCP_RELAY_SECRET:secret,GPIR_BCP_RELAY_URL:'https://example.com/api/bcp/relay'},async()=>Response.json({status:'BCP_SECONDARY_EXPERT_VERIFIED',id:key,revision:p.revision,digest:signArtifact(p,secret).sha256})),/MASTER_MISSING/)
 await assert.rejects(()=>relayExpertSecondary(p,{GPIR_BCP_RELAY_SECRET:secret,GPIR_BCP_RELAY_URL:'https://example.com/api/bcp/relay'},async()=>Response.json({status:'BCP_SECONDARY_EXPERT_VERIFIED',id:key,revision:p.revision,digest:signArtifact(p,secret).sha256,master:{publication,integrity:{...master.integrity,signature:'0'.repeat(64)}}})),/MASTER_INTEGRITY/)
 await assert.rejects(()=>relayExpertSecondary(p,{GPIR_BCP_RELAY_SECRET:secret,GPIR_BCP_RELAY_URL:'https://example.com/api/bcp/relay'},async()=>Response.json({status:'BCP_SECONDARY_EXPERT_VERIFIED',id:key,revision:p.revision,digest:'incorrect'})),/READBACK_MISMATCH/)
})

test('expert RPC uses compatible manual redirect refusal and never follows another origin', async () => {
  const {requestExpertCoreRelease}=await import('../src/release/domain-expert-endpoint')
  const core='https://qlnvhfapctcpzqyuhhth.supabase.co'
  const body={p_id:key,p_revision:'2026-12-22T00:00:00Z',p_profile:null,p_release_through:null}
  let calls=0
  const response=await requestExpertCoreRelease({base:core,key:'fixture'},body,async(input,init)=>{
    calls++
    assert.equal(input,core+'/rest/v1/rpc/gpir_sync_domain_expert')
    assert.equal(init?.method,'POST')
    assert.equal(init?.redirect,'manual')
    assert.equal(new Headers(init?.headers).get('apikey'),'fixture')
    assert.deepEqual(JSON.parse(String(init?.body)),body)
    return new Response(null,{status:302,headers:{location:'https://elsewhere.invalid/'}})
  })
  assert.equal(response.ok,false)
  assert.equal(response.status,302)
  assert.equal(calls,1)
  await assert.rejects(()=>requestExpertCoreRelease({base:'https://elsewhere.invalid',key:'fixture'},body,async()=>assert.fail('unapproved origin')),/EXPERT_CORE_CONFIGURATION_UNAVAILABLE/)
})

test('owner admission rule requires more than fifteen whole evidenced years', async () => {
  const {expertError}=await import('../src/lib/domain-expert.mjs')
  const source={url:'https://example.org/bio',publisher:'Example',checkedAt:'2026-12-21'}
  const claim={text:'Dated career evidence',source,period:'2008–2026'}
  const valid={...profile,state:'PUBLIC',sortKey:'synthetic expert',title:'Head of Payments',employer:'Example',
    jurisdiction:'Example',regions:['Global'],industries:['Payments'],topics:['Cross-border payments','Remittance','Settlement','Treasury'],
    checkedAt:'2026-12-21',officialBio:source,
    summary:{text:Array(50).fill('evidence').join(' '),source},verifiedYears:16,tenureEvidence:claim,
    career:[claim,claim],qualifications:[],recognition:[],corrections:[],
    contribution:{text:'Independent evidence',source:{url:'https://independent.example/contribution',publisher:'Independent publisher',checkedAt:'2026-12-21'}},
    review:{identity:true,tenure:true,contribution:true,independentEvidence:true,publicationClearance:true,ownerApproved:true,
      ownerApprovalReference:'Fixture',sanctionsScreeningScope:'Fixture',releaseThrough:'2027-03-21'}}
  const now=new Date('2026-12-22T00:00:00Z')
  assert.equal(expertError(key,valid,'admin',now),null)
  assert.notEqual(expertError(key,{...valid,verifiedYears:15},'admin',now),null)
})


test('the master publication identity is protected from generic editorial mutation',()=>{
  for(const key of ['gpir-expert-master:whos-who','bcp:expert-master:whos-who']){
    assert.throws(()=>guardEditorialRecord({data:{sourceRecordKey:key,sourcePayload:{}},originalDoc:{},operation:'create',req}),/managed by the signed release service/)
    assert.throws(()=>guardEditorialRecord({data:{sourceRecordKey:'other'},originalDoc:{sourceRecordKey:key},operation:'update',req}),/managed by the signed release service/)
  }
})
