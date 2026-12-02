import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { verifyM44PublishedResearch, recoverM44CitationMetadata } from '../src/release/m44-research-evidence'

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

test('Payload independently checks processed official RPW sample and separate publisher',async()=>{
 const id='3e8c8b8e-3e4c-4d2f-9c52-cb77ad183d19'
 const catalog='https://datacatalog.worldbank.org/search/dataset/0037898/remittance-prices-worldwide'
 const row:any={id,source_id:'WORLD-BANK-RPW-001',ingestion_status:'PROCESSED',
  canonical_url:catalog,metadata:{data_class:'STATISTICAL_REFERENCE',provider:'WORLD_BANK_RPW',
   record_type:'RPW_CORRIDOR_QUARTER',publication_eligible:false,alert_eligible:false,
   metric:'cc1_total_cost_percent',observation_period:'2025-Q3',receiving_country_code:'KHM',
   sending_country_code:'SGP',value:5.2,quote_count:8},
  raw_content:JSON.stringify({metric:'cc1_total_cost_percent',denomination_usd:200,
   aggregation:'unweighted_mean_of_surveyed_service_quotes',
   observation_date_basis:'quarter_end_not_survey_date',period:'2025-Q3',
   sending_country:{code:'SGP',name:'Singapore'},
   receiving_country:{code:'KHM',name:'Cambodia'},average_total_cost_percent:5.2,
   quote_count:8})}
 const excerpt=[
  'World Bank Remittance Prices Worldwide (RPW) — survey-based statistical reference',
  'Period: 2025-Q3 (quarter end is not the individual survey date)',
  'Sending: Singapore (SGP)','Receiving: Cambodia (KHM)',
  'Mean quoted total cost for USD 200 transfer: 5.2%',
  'Observed service quotes: 8; aggregation: unweighted mean',
  'This is a historical surveyed cost, NOT remittance transaction volume or live settlement telemetry.',
  'Catalog: '+catalog].join('\n')
 const official={id:'STAT:WORLD-BANK-RPW-001:'+id,url:catalog,sourceSha256:hash(excerpt),
   verified:true,redistributionCleared:true,excerpt,evidenceKind:'OFFICIAL' as const}
 const fetchMock=async (url:any)=>{
  const u=new URL(String(url))
  const source=u.searchParams.get('source_id')
  if(u.pathname.includes('/source_registry'))return new Response(JSON.stringify([{
   source_id:source?.slice(3),source_status:'GREEN',trust_tier:source?.includes('WORLD-BANK')?'T1':'T3'
  }]))
  if(u.pathname.includes('/intelligence_raw_ingestion'))
   return new Response(JSON.stringify([row]))
  if(u.pathname.includes('/global_announcements'))
   return new Response(JSON.stringify([a.article]))
  return new Response('[]')
 }
 assert.equal(await verifyM44PublishedResearch(
  [dashboard,a.evidence,official],env,fetchMock as any),true)
 assert.equal(await verifyM44PublishedResearch(
  [dashboard,official,official],env,fetchMock as any),false,
  'two observations from the same official institution are not independent')
 assert.equal(await verifyM44PublishedResearch(
  [dashboard,a.evidence,{...official,excerpt:excerpt.replace('5.2%','9.9%')}],
  env,fetchMock as any),false)
 const tampered=async (url:any)=>{
  if(String(url).includes('intelligence_raw_ingestion'))
   return new Response(JSON.stringify([{...row,metadata:{...row.metadata,publication_eligible:true}}]))
  return fetchMock(url)
 }
 assert.equal(await verifyM44PublishedResearch(
  [dashboard,a.evidence,official],env,tampered as any),false)
})

test('independent provenance recheck recovers two missing source titles without changing citation identity',async()=>{
 const refs=[a,b].map(x=>({id:x.evidence.id,url:x.evidence.url,
   sourceSha256:x.evidence.sourceSha256,title:'',publisher:'unknown'}))
 const calls:string[]=[]
 const fetchMock=async (url:any)=>{
   const u=new URL(String(url));calls.push(u.href)
   const source=u.searchParams.get('source_id')?.replace(/^eq\./,'')
   if(u.pathname.endsWith('source_registry'))
     return new Response(JSON.stringify([{source_id:source,source_name:'Verified '+source,
        source_status:'GREEN',trust_tier:'T1'}]))
   if(u.pathname.endsWith('global_announcements')){
     const item=source===a.article.source_id?a:b
     return new Response(JSON.stringify([item.article]))
   }
   throw Error('Unexpected GPIR evidence lookup')
 }
 const repaired=await recoverM44CitationMetadata(refs,refs.map(r=>r.id),env,fetchMock as any)
 assert.equal(repaired?.length,2)
 assert.equal(repaired?.[0].title,a.article.title)
 assert.equal(repaired?.[1].title,b.article.title)
 assert.equal(repaired?.[0].sourceSha256,refs[0].sourceSha256)
 assert.equal(repaired?.[1].id,refs[1].id)
 assert.ok(calls.every(url=>url.includes('source_registry')||url.includes('global_announcements')))
 assert.equal(await recoverM44CitationMetadata(refs,[refs[0].id],env,fetchMock as any),null)
 const altered=[{...refs[0],sourceSha256:'f'.repeat(64)},refs[1]]
 assert.equal(await recoverM44CitationMetadata(altered,refs.map(r=>r.id),env,fetchMock as any),null)
 const revoked=async (url:any)=>{
   if(String(url).includes('source_registry'))
     return new Response(JSON.stringify([{source_id:'revoked',source_status:'AMBER',trust_tier:'T1'}]))
   return fetchMock(url)
 }
 assert.equal(await recoverM44CitationMetadata(refs,refs.map(r=>r.id),env,revoked as any),null)
})
