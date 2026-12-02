import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { researchTopics, verifiedResearchCandidates, retrieveGPIRResearch } from '../scripts/m44/research-sources.mjs'

const hash = text => createHash('sha256').update(text).digest('hex')
const registry = [
 {source_id:'PYMNTS-GLOBAL-004',source_name:'PYMNTS',source_status:'GREEN',trust_tier:'T3'},
 {source_id:'CB-GLOBAL-001',source_name:'Official institution',source_status:'GREEN',trust_tier:'T1'},
 {source_id:'UNKNOWN-123',source_name:'Unknown',source_status:'AMBER',trust_tier:'T1'},
]
const published_at='2026-11-23T08:34:03+00:00'
const records=[
 {source_id:'PYMNTS-GLOBAL-004',title:'Stablecoin settlement use cases',
  summary_narration:'A report on cross-border stablecoin settlement and operational considerations with payments intermediaries.',
  canonical_url:'https://www.pymnts.com/example/report',published_at},
 {source_id:'CB-GLOBAL-001',title:'Stablecoin policy conditions',
  summary_narration:'The relevant policy assessment discusses monetary settlement, stablecoins, banking and risk.',
  canonical_url:'https://www.bis.org/reports/example',published_at},
 {source_id:'UNKNOWN-123',title:'Stablecoin claims',summary_narration:'Unverified stablecoin story'.repeat(10),
  canonical_url:'https://example.org/unknown',published_at},
]
test('derive topic from approved GPIR dashboard identity, not generic corpus scan', () => {
  const topics=researchTopics({title:'VK-GPIR-STBL-C2C-2026-001',sourceFileName:'stablecoin.jpg'})
  assert.ok(topics.includes('stablecoin'))
  assert.ok(topics.includes('remittance'))
  assert.deepEqual(researchTopics({title:'Stable Coin Global Chain 09 07 2026'}),['stablecoin'])
  assert.deepEqual(researchTopics({title:'Other',sourceFileName:'VK-GPIR-Stable_Coin-Dashboard.jpg'}),['stablecoin'])
  assert.deepEqual(researchTopics({title:'Stable-Coin liquidity and cross-border transfers'}),['stablecoin','cross-border'])
  assert.equal(researchTopics({title:'unrelated'}).length,0)
  assert.deepEqual(researchTopics({
    publicationId:'VK-GPIR-P-000000000073-7', title:'VK-GPI-APAC-IND-2026-005-v1'
  }),['India','remittance'])
  assert.deepEqual(researchTopics({
    publicationId:'VK-GPIR-P-000000000074-5', title:'UAE P2P Remittances',
    canonicalUrl:'https://fintechoisis.com/uae-p2p-remittances-overview-with-digital-asset-in-out-08-07-2026/'
  }),['UAE','stablecoin','remittance'])
})
test('approved and registry GREEN research retained with exact content hash and diverse publishers', () => {
  const result=verifiedResearchCandidates(records,registry,['stablecoin'])
  assert.equal(result.length,2)
  assert.equal(result[0].trustTier,'T1')
  for (const e of result){
    assert.equal(e.evidenceKind,'VERIFIED_RESEARCH')
    assert.equal(hash(e.excerpt),e.sourceSha256)
    assert.ok(e.id.startsWith('SRC:'))
  }
})
test('country dashboard sources must match its geography and retain article-specific headline', () => {
 const sources=[
  {...records[0],title:'Generic stablecoin settlement worldwide',
   canonical_url:'https://www.pymnts.com/generic'},
  {...records[1],title:'UAE digital asset settlement policies',
   summary_narration:'The UAE digital asset settlement framework describes remittance constraints and banking oversight.',
   canonical_url:'https://www.bis.org/uae/example'},
  {...records[0],title:'Indian remittances and stablecoins',
   summary_narration:'Indian remittances and stablecoin developments are distinct from the United Arab Emirates.',
   canonical_url:'https://www.pymnts.com/india'},
 ]
 const selected=verifiedResearchCandidates(sources,registry,['UAE','stablecoin','remittance'])
 assert.equal(selected.length,1)
 assert.equal(selected[0].title,'UAE digital asset settlement policies')
 assert.ok(selected[0].excerpt.startsWith(selected[0].title))
})
test('read-only GPIR registry and approved archive only; no unverified source injection',async()=>{
  const calls=[]
  const fetchImpl=async (url,opts)=>{
    calls.push({url,opts})
    if(url.includes('source_registry?'))return new Response(JSON.stringify(registry),{status:200})
    return new Response(JSON.stringify(records),{status:200})
  }
  const response=await retrieveGPIRResearch({title:'VK-GPIR-STBL-C2C-2026-001'},
    {GPIR_CORE_SUPABASE_URL:'https://qlnvhfapctcpzqyuhhth.supabase.co',
     GPIR_CORE_SUPABASE_SECRET_KEY:'dummy'},fetchImpl)
  assert.equal(response.length,2)
  assert.ok(calls.every(call=>Object.values(call.opts.headers).includes('dummy')))
  assert.ok(calls.every(call=>call.opts.redirect==='error'))
  assert.ok(calls.filter(call=>call.url.includes('global_announcements?'))
    .every(call=>call.url.includes('publication_status=eq.approved')))
});
