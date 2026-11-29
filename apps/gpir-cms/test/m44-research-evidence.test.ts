import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { verifyM44PublishedResearch } from '../src/release/m44-research-evidence'

const hash = (value:string) => createHash('sha256').update(value).digest('hex')
function item(sourceId:string,url:string, title:string) {
 const article = {source_id:sourceId,title,
   summary_narration:'Published topic research about international settlement and payment activity.',
   canonical_url:url,published_at:'2026-11-23T08:34:03+00:00'}
 const excerpt=[article.title,article.summary_narration,article.published_at].join('\n')
 return {article,evidence:{id:'SRC:'+sourceId+':'+hash(url).slice(0,10),url,
   sourceSha256:hash(excerpt),verified:true,redistributionCleared:true,
   excerpt,evidenceKind:'VERIFIED_RESEARCH' as const}}
}
const a=item('PYMNTS-GLOBAL-004','https://www.pymnts.com/2026/approved','Stablecoin topic report')
const b=item('CB-GLOBAL-001','https://www.bis.org/press/stablecoin','Central bank stablecoin paper')
const dashboard={id:'DASHBOARD',url:'https://fintechoisis.com/vk-gpir-stbl-c2c-2026-001/',
 sourceSha256:'a'.repeat(64),verified:true,redistributionCleared:true,
 excerpt:'approved dashboard',evidenceKind:'APPROVED_DASHBOARD' as const}
const env={GPIR_CORE_SUPABASE_URL:'https://qlnvhfapctcpzqyuhhth.supabase.co',
 GPIR_CORE_SUPABASE_SECRET_KEY:'test-key'}
test('release rechecks original approved archive and GREEN source registry records',async()=>{
 const calls:string[]=[]
 const fetchMock=async (url:any, options:any)=>{
   assert.equal(options.method, 'GET')
   assert.ok(options.headers instanceof Headers)
   assert.equal(options.headers.get('apikey'), 'test-key')
   assert.equal(options.headers.get('authorization'), 'Bearer test-key')
   const v=String(url);calls.push(v)
   const params=new URL(v).searchParams
   if(v.includes('source_registry?'))return new Response(JSON.stringify([{
     source_id:params.get('source_id')?.slice(3),source_status:'GREEN',trust_tier:'T3'
   }]))
   const target=params.get('canonical_url')?.slice(3)
   const record=[a.article,b.article].find(x=>x.canonical_url===target)
   return new Response(JSON.stringify(record?[record]:[]))
 }
 assert.equal(await verifyM44PublishedResearch(
   [dashboard,a.evidence,b.evidence],env,fetchMock as any),true)
 assert.equal(calls.length,4)
 assert.ok(calls.every(v=>v.startsWith('https://qlnvhfapctcpzqyuhhth.supabase.co/rest/v1/')))
})
test('release rejects a source with injected changes, duplicates or a single publisher',async()=>{
 assert.equal(await verifyM44PublishedResearch([dashboard,a.evidence],env),false)
 assert.equal(await verifyM44PublishedResearch([dashboard,a.evidence,a.evidence],env,
   async()=>new Response('[]')),false)
 assert.equal(await verifyM44PublishedResearch([dashboard,a.evidence,
   {...b.evidence,sourceSha256:'b'.repeat(64)}],env,
   async()=>new Response('[]')),false)
})

test('modern Supabase secret keys use apikey only within the existing Worker release client',async()=>{
  const modernEnv={...env,GPIR_CORE_SUPABASE_SECRET_KEY:'sb_secret_example'}
  let seen=0
  const fetchMock=async (_url:any, options:any)=>{
    assert.ok(options.headers instanceof Headers)
    assert.equal(options.headers.get('apikey'),'sb_secret_example')
    assert.equal(options.headers.has('authorization'),false)
    seen++
    return new Response('[]',{status:200})
  }
  assert.equal(await verifyM44PublishedResearch(
    [dashboard,a.evidence,b.evidence],modernEnv,fetchMock as any),false)
  assert.equal(seen,1)
})
