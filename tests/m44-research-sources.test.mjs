import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { researchTopics, editorialLookupTerms, verifiedResearchCandidates, matchingEditorialSubject, retrieveGPIRResearch, retrieveDashboardCitedResearch, discoverM44EvidenceInventory, rpwReferenceExcerpt, retrieveRpwEditorialReference } from '../scripts/m44/research-sources.mjs'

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
test('all opaque approved country routes have approved search scope rather than generic news fallbacks',()=>{
 const opaque=[
  ['000000000063-8','Macau'],['000000000064-6','Taiwan'],
  ['000000000067-9','Qatar'],['000000000068-7','Mongolia'],
  ['000000000070-3','Hong Kong'],['000000000071-1','Japan'],
  ['000000000100-8','South Korea'],['000000000102-4','China'],
  ['000000000103-2','Timor-Leste']
 ]
 for(const [suffix,region] of opaque){
  const id='VK-GPIR-P-'+suffix
  assert.ok(researchTopics({publicationId:id,title:'VK-GPIR-'+suffix}).includes(region),id)
 }
 const generic=[{...records[0],title:'International remittance settlement policy',
  canonical_url:'https://www.pymnts.com/generic'},
  {...records[1],title:'Japan inbound remittances regulation',
   summary_narration:'Japan inbound remittance market developments and regulation require local compliance practices.',
   canonical_url:'https://www.bis.org/japan'}]
 const candidates=verifiedResearchCandidates(generic,registry,['Japan','remittance'])
 assert.equal(candidates.length,1,'unrelated generic article excluded from Japan dashboard')
 assert.equal(candidates[0].title,'Japan inbound remittances regulation')
})
test('every one of the 43 approved dashboard identities has an evidence search topic',()=>{
 const routes=JSON.parse(readFileSync(new URL('../routes.json',import.meta.url),'utf8')).routes
 const catalog=JSON.parse(readFileSync(new URL('../assets/data/approved-dashboard-catalog.json',import.meta.url),'utf8'))
 const approved=routes.filter(r=>catalog.identities.includes(r.identity))
 assert.equal(approved.length,43)
 for(const route of approved){
   const topics=researchTopics({
     publicationId:route.identity,
     title:route.title || '',
     canonicalUrl:'https://fintechoisis.com'+route.route,
   })
   assert.ok(topics.length>0,route.identity+' missing research search context')
   assert.ok(topics.length<=3,route.identity+' exceeded approved topic boundary')
 }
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
   summary_narration:'Indian remittances and stablecoin developments concern domestic Indian payment providers.',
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
  assert.ok(calls.filter(call=>call.url.includes('global_announcements?'))
    .every(call=>call.url.includes('limit=160')),
    'expand bounded discovery past one-publisher top-forty truncation')
});

test('bounded M44 evidence discovery sees multiple existing sources but never publishes RAW or REVIEW',async()=>{
 const calls=[]
 const fetchImpl=async (url)=>{
  calls.push(url)
  if(url.includes('source_registry?'))return new Response(JSON.stringify(registry),{status:200})
  if(url.includes('intelligence_raw_ingestion?'))return new Response(JSON.stringify([
    {source_id:'CB-GLOBAL-001',raw_title:'Japan settlement infrastructure',
     canonical_url:'https://www.bis.org/japan/report',metadata:{data_class:'STATISTICAL_REFERENCE',publication_eligible:false}},
    {source_id:'UNKNOWN-123',raw_title:'Japan invention',
     canonical_url:'https://example.org/invented',metadata:{editorial_reference_only:true}}
  ]),{status:200})
  if(url.includes('intelligence_candidates?'))return new Response(JSON.stringify([
    {source_id:'PYMNTS-GLOBAL-004',title:'Japan instant payments report'}
  ]),{status:200})
  throw Error('Unexpected: '+url)
 }
 const output=await discoverM44EvidenceInventory({
  publicationId:'VK-GPIR-P-000000000071-1',
  title:'Japan inward remittances'},{
  GPIR_CORE_SUPABASE_URL:'https://qlnvhfapctcpzqyuhhth.supabase.co',
  GPIR_CORE_SUPABASE_SECRET_KEY:'dummy'},fetchImpl)
 assert.equal(output.potentialSources,2)
 assert.deepEqual(output.lookupUrls,[])
 assert.deepEqual(output.sourceIds,['CB-GLOBAL-001','PYMNTS-GLOBAL-004'])
 assert.equal(output.classification,'DISCOVERY_ONLY_NOT_APPROVED_FOR_PUBLICATION')
 assert.ok(calls.some(url=>url.includes('intelligence_raw_ingestion?')))
 assert.ok(calls.some(url=>url.includes('intelligence_candidates?')))
 assert.ok(calls.every(url=>!url.includes('global_announcements?')))
})

test('official World Bank RPW inward cost evidence remains a separate survey reference',async()=>{
 const row={id:'3e8c8b8e-3e4c-4d2f-9c52-cb77ad183d19',
  source_id:'WORLD-BANK-RPW-001',ingestion_status:'PROCESSED',
  canonical_url:'https://datacatalog.worldbank.org/search/dataset/0037898/remittance-prices-worldwide',
  metadata:{data_class:'STATISTICAL_REFERENCE',provider:'WORLD_BANK_RPW',
    record_type:'RPW_CORRIDOR_QUARTER',publication_eligible:false,alert_eligible:false,
    metric:'cc1_total_cost_percent',observation_period:'2025-Q3',receiving_country_code:'KHM',
    sending_country_code:'SGP',value:5.2,quote_count:8},
  raw_content:JSON.stringify({metric:'cc1_total_cost_percent',denomination_usd:200,
    aggregation:'unweighted_mean_of_surveyed_service_quotes',
    observation_date_basis:'quarter_end_not_survey_date',period:'2025-Q3',
    sending_country:{code:'SGP',name:'Singapore'},
    receiving_country:{code:'KHM',name:'Cambodia'},
    average_total_cost_percent:5.2,quote_count:8})}
 const excerpt=rpwReferenceExcerpt(row)
 assert.match(excerpt,/historical surveyed cost, NOT remittance transaction volume/)
 assert.equal(rpwReferenceExcerpt({...row,metadata:{...row.metadata,publication_eligible:true}}),null)
 assert.equal(rpwReferenceExcerpt({...row,raw_content:'not json'}),null)
 const registry=[{source_id:'WORLD-BANK-RPW-001',source_name:'World Bank',source_status:'GREEN',trust_tier:'T1'}]
 const calls=[]
 const fetchImpl=async url=>{calls.push(url);return new Response(JSON.stringify([row]))}
 const data=await retrieveRpwEditorialReference(
  {publicationId:'VK-GPIR-P-000000000094-3'},'https://qlnvhfapctcpzqyuhhth.supabase.co',
  'test-key',registry,fetchImpl)
 assert.equal(data.length,1)
 assert.equal(data[0].evidenceKind,'OFFICIAL')
 assert.equal(data[0].sourceSha256,hash(excerpt))
 assert.match(data[0].id,/^STAT:WORLD-BANK-RPW-001:/)
 assert.ok(calls[0].includes('receiving_country_code'))
 assert.deepEqual(await retrieveRpwEditorialReference(
  {publicationId:'VK-GPIR-P-000000000071-1'},'https://qlnvhfapctcpzqyuhhth.supabase.co',
  'test-key',registry,fetchImpl),[])
 assert.deepEqual(await retrieveRpwEditorialReference(
  {publicationId:'VK-GPIR-P-000000000094-3'},'https://qlnvhfapctcpzqyuhhth.supabase.co',
  'test-key',[{...registry[0],source_status:'AMBER'}],fetchImpl),[])
})

test('fraud and government payment research cannot be satisfied by unrelated BLOOM coverage',()=>{
 const fraud=researchTopics({publicationId:'VK-GPIR-P-000000000086-9',title:'Global Fraud Intelligence'})
 const g2g=researchTopics({publicationId:'VK-GPIR-P-000000000083-6',title:'Global Government to Government Payments'})
 assert.deepEqual(fraud,['fraud'])
 assert.deepEqual(g2g,['government payment'])
 const unrelated={...records[0],title:'MAS BLOOM payments launched',
  summary_narration:'The Monetary Authority of Singapore launched a stablecoin settlement project with Visa and Nium under a digital currency research initiative.',
  canonical_url:'https://www.pymnts.com/mas-bloom'}
 assert.equal(verifiedResearchCandidates([unrelated],registry,fraud).length,0)
 assert.equal(verifiedResearchCandidates([unrelated],registry,g2g).length,0)
 assert.equal(matchingEditorialSubject('Cross-border remittance scam and payment fraud prevention',fraud),true)
 assert.equal(matchingEditorialSubject('G2G sovereign government treasury payments and settlement',g2g),true)
})

test('country remittance research requires BOTH jurisdiction and remittance subject, not country-name alone',()=>{
 const pool=[{
  source_id:'PYMNTS-GLOBAL-004',title:'India retail delivery update',
  summary_narration:'A large domestic grocery retailer has expanded home delivery in India with mobile shopping and new store locations.',
  canonical_url:'https://www.pymnts.com/india-grocery-expansion',
  published_at:'2026-12-01T10:00:00Z'
 },{
  source_id:'PYMNTS-GLOBAL-004',title:'India remittance pricing update',
  summary_narration:'Cross-border person-to-person remittance providers operating in India report changes to cash payout costs and disclosures for migrant transfers.',
  canonical_url:'https://www.pymnts.com/india-remittance-pricing',
  published_at:'2026-12-01T10:00:00Z'
 }]
 const relevant=verifiedResearchCandidates(pool,registry,['India','remittance'])
 assert.deepEqual(relevant.map(x=>x.url),['https://www.pymnts.com/india-remittance-pricing'])
 assert.equal(verifiedResearchCandidates(pool,registry,['Japan','remittance']).length,0)
})

test('India master country dashboard can reuse strictly verified incoming World Bank survey cost reference',async()=>{
 const original={id:'3e8c8b8e-3e4c-4d2f-9c52-cb77ad183d19',
  source_id:'WORLD-BANK-RPW-001',ingestion_status:'PROCESSED',
  canonical_url:'https://datacatalog.worldbank.org/search/dataset/0037898/remittance-prices-worldwide',
  metadata:{data_class:'STATISTICAL_REFERENCE',provider:'WORLD_BANK_RPW',record_type:'RPW_CORRIDOR_QUARTER',
   publication_eligible:false,alert_eligible:false,metric:'cc1_total_cost_percent',
   observation_period:'2025-Q3',receiving_country_code:'IND',sending_country_code:'SGP',value:4.1,quote_count:8},
  raw_content:JSON.stringify({metric:'cc1_total_cost_percent',denomination_usd:200,
    aggregation:'unweighted_mean_of_surveyed_service_quotes',
    observation_date_basis:'quarter_end_not_survey_date',period:'2025-Q3',
    sending_country:{code:'SGP',name:'Singapore'},receiving_country:{code:'IND',name:'India'},
    average_total_cost_percent:4.1,quote_count:8})}
 const calls=[]
 const fetchImpl=async url=>{calls.push(url);return new Response(JSON.stringify([original]))}
 const data=await retrieveRpwEditorialReference({publicationId:'VK-GPIR-P-000000000001-8'},
   'https://qlnvhfapctcpzqyuhhth.supabase.co','dummy',
   [{source_id:'WORLD-BANK-RPW-001',source_status:'GREEN',trust_tier:'T1'}],fetchImpl)
 assert.equal(data.length,1)
 assert.equal(data[0].evidenceKind,'OFFICIAL')
 assert.match(data[0].excerpt,/NOT remittance transaction volume/)
 assert.ok(calls[0].includes('receiving_country_code'))
})

test('future approved country dashboards acquire jurisdiction-scoped research automatically without per-ID mapping',()=>{
 const scope=[
  ['Vietnam C2C inward remittances','Vietnam'],
  ['Bangladesh inward remittances dashboard','Bangladesh'],
  ['Sri Lanka inward C2C remittance overview','Sri Lanka'],
  ['Malaysia wallet remittance intelligence','Malaysia'],
  ['Myanmar inward P2P transfers','Myanmar'],
  ['Brunei C2C cross-border remittances','Brunei'],
  ['Laos inbound remittance corridors','Laos'],
  ['United Arab Emirates C2C remittance markets','United Arab Emirates']
 ]
 for(const [title,country] of scope){
  const topics=researchTopics({publicationId:'VK-GPIR-P-000000009999-1',title})
  assert.equal(topics[0],country,title)
  assert.ok(topics.includes('remittance'),title)
  assert.ok(topics.length<=3,title)
 }
 const generic={...records[0],title:'International remittance settlement',
   canonical_url:'https://www.pymnts.com/generic-remittance',
   summary_narration:'Global migrant remittances cross jurisdictions and institutions without identifying a specific receiving country.'}
 const country={...records[1],title:'Vietnam inbound remittances',
   canonical_url:'https://www.bis.org/vietnam-inward',
   summary_narration:'Vietnam inbound remittances cover local payment intermediaries and regulated cross-border financial transfers.'}
 const matches=verifiedResearchCandidates([generic,country],registry,
   researchTopics({publicationId:'VK-GPIR-P-000000009999-1',title:'Vietnam inward C2C remittances'}))
 assert.equal(matches.length,1)
 assert.equal(matches[0].url,country.canonical_url)
})
test('future thematic dashboard with no unique approved geography retains topic-only selection',()=>{
 assert.deepEqual(researchTopics({title:'Global B2B Cross Border Payments'}),['cross-border','business payment'])
 const ambiguous=researchTopics({title:'India and Nepal Remittances'})
 assert.equal(ambiguous[0],'remittance')
})

test('previously printed dashboard source URLs must match the exact existing GREEN approved articles',async()=>{
 const first={source_id:'PYMNTS-GLOBAL-004',title:'Qatar remittance payout conditions',
  summary_narration:'Qatar inbound remittances and money transfers depend upon documented payout partners and banking regulations.',
  canonical_url:'https://www.pymnts.com/qatar-remittance-payout',published_at}
 const second={source_id:'CB-GLOBAL-001',title:'Qatar inbound transfer settlement',
  summary_narration:'The Qatar remittance settlement network uses licensed banks and regulated recipient payment institutions.',
  canonical_url:'https://www.bis.org/qatar-inbound-settlement',published_at}
 const links=[first.canonical_url,second.canonical_url]
 let lookups=0
 const result=await retrieveDashboardCitedResearch({
  publicationId:'VK-GPIR-P-000000000067-9',title:'Qatar inward C2C remittances'},
  links,{GPIR_CORE_SUPABASE_URL:'https://qlnvhfapctcpzqyuhhth.supabase.co',
    GPIR_CORE_SUPABASE_SECRET_KEY:'dummy'},async url=>{
    if(url.includes('source_registry?'))return new Response(JSON.stringify(registry))
    if(url.includes('global_announcements?')){
      lookups++
      const qs=new URL(url).searchParams
      const match=qs.get('canonical_url').slice(3)
      return new Response(JSON.stringify([first,second].filter(x=>x.canonical_url===match)))
    }
    throw Error('unexpected '+url)
  })
 assert.equal(lookups,2)
 assert.equal(result.length,2)
 assert.notEqual(result[0].id.split(':')[1],result[1].id.split(':')[1])
 assert.ok(result.every(x=>x.evidenceKind==='VERIFIED_RESEARCH'))
})

test('pending dashboard evidence lookup uses governed country aliases without loosening approved source checks',async()=>{
  assert.deepEqual(editorialLookupTerms(['Qatar','remittance']),['Qatar','qatari','remittance'])
  assert.deepEqual(editorialLookupTerms(['Saudi Arabia','remittance']),['Saudi Arabia','saudi','ksa','remittance'])
  assert.deepEqual(editorialLookupTerms(['Macau','remittance']),['Macau','macao','remittance'])
  const qatarOfficial={source_id:'CB-GLOBAL-001',
    title:'Qatari inbound remittance payout oversight',
    summary_narration:'Qatari licensed payment institutions process receiving-side remittances and beneficiary payouts under local bank oversight.',
    canonical_url:'https://www.bis.org/qatari-inward',published_at}
  const qatarIndependent={source_id:'PYMNTS-GLOBAL-004',
    title:'Qatari remittance beneficiary payouts',
    summary_narration:'Qatari remittance receiving arrangements describe inbound beneficiary accounts and transfers at licensed payout institutions.',
    canonical_url:'https://www.pymnts.com/qatari-inward',published_at}
  const unrelated={source_id:'UNKNOWN-123',title:'Qatari remittance claim',
    summary_narration:'Qatari remittance banking payout evidence from an unapproved provider is not validated for editorial publication.',
    canonical_url:'https://example.org/unapproved',published_at}
  const urls=[]
  const found=await retrieveGPIRResearch({publicationId:'VK-GPIR-P-000000000067-9',
    title:'Qatar C2C inward remittances'},{
    GPIR_CORE_SUPABASE_URL:'https://qlnvhfapctcpzqyuhhth.supabase.co',GPIR_CORE_SUPABASE_SECRET_KEY:'dummy'
  },async url=>{
    urls.push(url)
    if(url.includes('source_registry?')) return new Response(JSON.stringify(registry))
    if(url.includes('global_announcements?')){
      const search=new URL(url).searchParams.get('or')||''
      return new Response(JSON.stringify(search.toLowerCase().includes('qatari')?
        [qatarOfficial,qatarIndependent,unrelated]:[]))
    }
    throw Error('Unexpected query: '+url)
  })
  assert.equal(found.length,2)
  assert.deepEqual(new Set(found.map(item=>item.id.split(':')[1])),
    new Set(['CB-GLOBAL-001','PYMNTS-GLOBAL-004']))
  assert.ok(urls.some(url=>decodeURIComponent(url).toLowerCase().includes('qatari')))
  assert.ok(urls.filter(url=>url.includes('global_announcements?')).every(url=>
    url.includes('publication_status=eq.approved')))
  assert.deepEqual(verifiedResearchCandidates([qatarOfficial],registry,['Qatar','remittance']).length,1)
  assert.equal(verifiedResearchCandidates([unrelated],registry,['Qatar','remittance']).length,0)
})


test('country lookup recovers approved institutions displaced by commercial coverage', async () => {
  const source = {source_id:'CB-JPN-TEST',source_name:'Bank of Japan',source_status:'GREEN',trust_tier:'T1'}
  const candidate = {
    source_id:source.source_id, title:'Japan household remittance oversight',
    summary_narration:'Japanese payment institutions documented domestic beneficiary payouts on qualifying inward remittance transactions.',
    canonical_url:'https://www.boj.or.jp/research/example.htm',published_at
  }
  const scoped = []
  const found = await retrieveGPIRResearch({title:'Japan inward remittances'},{
    SUPABASE_URL:'https://example.supabase.co',GPIR_SUPABASE_SECRET_KEY:'test-only'
  },async url => {
    const route = new URL(url)
    if(route.pathname.endsWith('/source_registry'))return Response.json([source])
    if(!route.searchParams.has('source_id'))return Response.json([])
    scoped.push(route.searchParams)
    return Response.json([candidate,{...candidate,source_id:'AMBER-SOURCE',canonical_url:'https://example.org/other'}])
  })
  assert.equal(scoped.length,1)
  assert.equal(scoped[0].get('publication_status'),'eq.approved')
  assert.equal(scoped[0].get('source_id'),'in.(CB-JPN-TEST)')
  assert.deepEqual(found.map(item=>item.publisher),['Bank of Japan'])
})

test('approved AI money movement dashboard retrieves synonymous governed evidence without expanding the topic', async()=>{
 const p={publicationId:'VK-GPIR-P-000000000088-5',title:'AI& regulation Poweing the future of Global Money Movement',
   canonicalUrl:'https://fintechoisis.com/ai-regulation-poweing-the-future-of-global-money-movement-v1-14-07-2026/'}
 assert.deepEqual(researchTopics(p),['AI regulation'])
 const pool=[
  {...records[0],title:'AI Governance for payments',summary_narration:'Independently reported standards govern artificial intelligence in payment routing, authentication and monitoring.',
   canonical_url:'https://www.pymnts.com/ai-governance'},
  {...records[1],title:'Standards for agentic AI payments',summary_narration:'A central bank describes regulatory oversight, consent and authorization standards for the use of AI in payment networks.',
   canonical_url:'https://www.bis.org/agentic-payments'},
  {...records[0],title:'AI and payments growth',summary_narration:'Artificial intelligence may speed retail payments as shoppers increasingly choose connected mobile devices and digital checkout.',
   canonical_url:'https://www.pymnts.com/ai-shopping'},
  {...records[1],title:'AI governance in healthcare',summary_narration:'A framework for artificial intelligence supervision in hospitals and clinical decision support sets standards for patient privacy.',
   canonical_url:'https://www.bis.org/health-ai'},
  {...records[2],title:'AI regulation of payments',summary_narration:'Claimed AI payments governance guidance from an unapproved publisher must remain outside governed editorial evidence.',
   canonical_url:'https://example.org/ai-payments'}
 ];
 assert.equal(verifiedResearchCandidates(pool,registry,researchTopics(p)).length,2)
 const calls=[]
 const rows=await retrieveGPIRResearch(p,{GPIR_CORE_SUPABASE_URL:'https://fixture.supabase.co',
   GPIR_CORE_SUPABASE_SECRET_KEY:'test-key'},async url=>{
    calls.push(String(url))
    return Response.json(String(url).includes('source_registry?')?registry:pool)
 });
 assert.equal(rows.length,2)
 assert.ok(rows.every(row=>row.evidenceKind==='VERIFIED_RESEARCH'&&hash(row.excerpt)===row.sourceSha256))
 assert.ok(calls.some(url=>decodeURIComponent(url).includes('AI+governance')))
 assert.ok(calls.some(url=>decodeURIComponent(url).includes('agentic+AI')))
 assert.ok(calls.filter(url=>url.includes('global_announcements?')).every(url=>url.includes('publication_status=eq.approved')))
});
