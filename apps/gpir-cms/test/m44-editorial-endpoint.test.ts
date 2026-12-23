import assert from 'node:assert/strict'
import test from 'node:test'
import { validDashboardOnlyEvidence, m44EditorialEndpoint, m44EditorialQualityAudit, correctedEditorialTitle } from '../src/release/m44-editorial-endpoint'

const validAuth = { user: { role: 'release-service' }, json: async () => ({ action: 'candidates' }) }
test('M44 editorial never discloses records without release service', async () => {
  const req = { user: null, json: async () => ({ action: 'candidates' }) }
  const response = await m44EditorialEndpoint.handler(req as any)
  assert.equal(response.status, 403)
  assert.deepEqual(await response.json(), { error: 'RELEASE_SERVICE_REQUIRED' })
})
test('M44 editorial rejects unspecified actions even for authenticated service', async () => {
  const response = await m44EditorialEndpoint.handler({ ...validAuth,
    json: async () => ({ action: 'unsafe-update', publicationId: 'unknown' }) } as any)
  assert.equal(response.status, 400)
  assert.deepEqual(await response.json(), { error: 'INVALID_ACTION' })
})
test('M44 editorial rejects incomplete publication writes before querying CMS', async () => {
  const response = await m44EditorialEndpoint.handler({
    ...validAuth, json: async () => ({ action: 'publish', publicationId: 'VK-GPIR-P-000000000099-2' }),
  } as any)
  assert.equal(response.status, 400)
  assert.deepEqual(await response.json(), { error: 'INVALID_INPUT' })
})

test('existing governed CMS audit screens full publication quality, never upgrades source status',()=>{
 const doc={gpirPublicationId:'VK-GPIR-P-000000000086-9',
  publicationTitle:'Global Frauds & Scams',
  executiveSummary:'MAS BLOOM initiative is a cross-border settlement initiative.',
  sourceLineage:{m44Editorial:{state:'PUBLISHED_EVIDENCED',
   claimEvidence:[{evidenceIds:['SRC:PYMNTS-GLOBAL-004:1111111111']}],
   sourceReferences:[{id:'SRC:PYMNTS-GLOBAL-004:1111111111',
    url:'https://www.pymnts.com/brief',title:'',sourceSha256:'a'.repeat(64)}]}}}
 const result=m44EditorialQualityAudit(doc)
 assert.equal(result.auditStatus,'REVIEW_REQUIRED')
 for(const issue of ['TITLE_EDITORIAL_TYPO','OFF_TOPIC_DIGITAL_MONEY_NARRATIVE',
   'ARTICLE_TITLE_MISSING','INDEPENDENT_SOURCE_DIVERSITY_UNVERIFIED'])
   assert.ok(result.issues.includes(issue),issue)
 assert.equal(result.governedPublished,true)
 const clean=m44EditorialQualityAudit({
   ...doc,publicationTitle:'Global Fraud & Scam Intelligence',
   executiveSummary:'Cross-border fraud and scams create varied international risk exposure and require regional controls. This independently evidenced synthesis preserves specific distinction between observed transfer issues and forecasts.',
   sourceLineage:{m44Editorial:{state:'PUBLISHED_EVIDENCED',
      claimEvidence:[{evidenceIds:['SRC:PYMNTS-GLOBAL-004:1111111111',
       'SRC:FINTECHNEWS-SG-008:2222222222']}],
      sourceReferences:[
       {id:'SRC:PYMNTS-GLOBAL-004:1111111111',title:'Verified fraud report'},
       {id:'SRC:FINTECHNEWS-SG-008:2222222222',title:'Independent fraud study'}]}}})
 assert.equal(clean.auditStatus,'AUTOMATED_SCREEN_PASS')
})

test('authorized M44 candidate audit pages through 320 approved country and domain dashboards, then stops',async()=>{
 const pages:number[]=[]
 const doc=(n:number)=>({
  id:'payload-'+n,gpirPublicationId:'VK-GPIR-P-'+String(n).padStart(12,'0')+'-1',
  _status:'published',validationStatus:'PASS',publicationStatus:'CURRENT',
  accessClass:'ENTITLED',sourceHash:'a'.repeat(64),
  sourceLineage:{source:'google-drive',sourceFileId:'abcdefghijklmnopqrstuvwxyz012345',
   reconciliationHash:'b'.repeat(64),sourceFileName:'approved.jpg'},
  updatedAt:'2026-12-02T10:00:00Z'
 })
 const req:any={...validAuth,payload:{find:async (q:any)=>{
  pages.push(q.page)
  assert.equal(q.sort,'id')
  assert.equal(q.limit,100)
  assert.equal(q.overrideAccess,false)
  const start=(q.page-1)*100
  return {docs:Array.from({length:Math.max(0,Math.min(100,320-start))},(_,i)=>doc(start+i+1)),
    hasNextPage:q.page<4}
 }}}
 const response=await m44EditorialEndpoint.handler(req)
 assert.equal(response.status,200)
 const result=await response.json()
 assert.equal(result.count,320)
 assert.equal(result.publications.length,320)
 assert.deepEqual(pages,[1,2,3,4])
})
test('authorized M44 catalog fails closed above six bounded pages rather than silently truncating',async()=>{
 const req:any={...validAuth,payload:{find:async (q:any)=>({
  docs:Array.from({length:100},(_,i)=>({
   id:'p'+q.page+'-'+i,gpirPublicationId:'VK-GPIR-P-'+String((q.page-1)*100+i+1).padStart(12,'0')+'-1',
   _status:'published',validationStatus:'PASS',publicationStatus:'CURRENT',
   accessClass:'ENTITLED',sourceHash:'a'.repeat(64),
   sourceLineage:{source:'google-drive',sourceFileId:'abcdefghijklmnopqrstuvwxyz012345',
     reconciliationHash:'b'.repeat(64)}})),
  hasNextPage:true
 })}}
 const response=await m44EditorialEndpoint.handler(req)
 assert.equal(response.status,409)
 assert.equal((await response.json()).error,'CANDIDATES_EXCEED_GOVERNED_LIMIT')
})

test('M44 CMS audit flags internal generation-stamp leakage but preserves sector-specific AI narrative',()=>{
 const base={gpirPublicationId:'VK-GPIR-P-000000000099-2',publicationTitle:'Digital Payments Research',
 sourceLineage:{m44Editorial:{state:'PUBLISHED_EVIDENCED',claimEvidence:[],sourceReferences:[]}}}
 const stamped=m44EditorialQualityAudit({...base,
  executiveSummary:'This analysis was prepared with ChatGPT and published as an AI-generated report.'})
 assert.ok(stamped.issues.includes('READER_GENERATION_PROVENANCE_STAMP'))
 const ordinary=m44EditorialQualityAudit({...base,
  executiveSummary:'Institutional research explores AI adoption in payments compliance and financial services without asserting any unverified market volume.'})
 assert.ok(!ordinary.issues.includes('READER_GENERATION_PROVENANCE_STAMP'))
})

test('C2A corporate-chain dominance wording receives scoped editorial re-review without changing other dashboards',()=> {
 const summary='Major retail players dominate corporate chain remittance volume, led by Walmart with a significant market share supported by thousands of locations.'
 const make=(id:string)=>({gpirPublicationId:id,publicationTitle:'Corporate chains',
   executiveSummary:summary,sourceLineage:{m44Editorial:{state:'PUBLISHED_EVIDENCED',
     claimEvidence:[],sourceReferences:[]}}})
 assert.ok(m44EditorialQualityAudit(make('VK-GPIR-P-000000000093-5')).issues.includes('CORPORATE_RETAIL_MARKET_CLAIM_REVIEW'))
 assert.ok(!m44EditorialQualityAudit(make('VK-GPIR-P-000000000086-9')).issues.includes('CORPORATE_RETAIL_MARKET_CLAIM_REVIEW'))
 assert.ok(!m44EditorialQualityAudit({...make('VK-GPIR-P-000000000093-5'),
   executiveSummary:'The dashboard illustrates retailer-originated transfers. Its rankings are estimates, not independent verification of actual corridor settlement totals.'}).issues.includes('CORPORATE_RETAIL_MARKET_CLAIM_REVIEW'))
})

test('M44 safe title repair normalizes only proven editorial typos',()=>{
 assert.equal(correctedEditorialTitle('Global Frauds & Scams'),'Global Fraud & Scam')
 assert.equal(correctedEditorialTitle('Global Cross-Border RTP Corrdiors Dashboard'),'Global Cross-Border RTP Corridors Dashboard')
 assert.equal(correctedEditorialTitle('European Payments Banking Standards'),'European Payments Banking Standards')
 assert.equal(correctedEditorialTitle('Mastercard Technology'), 'Mastercard Technology')
})
test('M44 title repair refuses stale or unapproved editions and leaves CMS untouched',async()=>{
 let writes=0
 const req:any={...validAuth,json:async()=>({action:'repair-title',
 publicationId:'VK-GPIR-P-000000000091-9',payloadId:'payload-91',
 updatedAt:'2026-12-03T00:00:00Z'}),
 payload:{findByID:async()=>({id:'payload-91',
 gpirPublicationId:'VK-GPIR-P-000000000091-9',updatedAt:'different',
 publicationTitle:'Global RTP Corrdiors',
 _status:'published',validationStatus:'PASS',publicationStatus:'CURRENT',
 accessClass:'ENTITLED',sourceHash:'a'.repeat(64),
 sourceLineage:{source:'google-drive',sourceFileId:'abcdefghijklmnop',
 reconciliationHash:'b'.repeat(64)}}),update:async()=>{writes++;throw Error('MUST_NOT_WRITE')}}}
 const result=await m44EditorialEndpoint.handler(req)
 assert.equal(result.status,409)
 assert.equal((await result.json()).reason,'STALE_OR_UNAPPROVED_PUBLICATION')
 assert.equal(writes,0)
})

test('43-dashboard CMS audit identifies pre-existing country profile summary contamination without editorial promotion',()=>{
 const base={gpirPublicationId:'VK-GPIR-P-000000000070-3',
   publicationTitle:'Hong Kong C2C inward remittances',
   executiveSummary:'Japan provides the primary market and shows Japan remittance corridors, payment infrastructure and inbound settlement trends.',
   sourceLineage:{m44Editorial:{state:'PUBLISHED_EVIDENCED',
    sourceReferences:[],claimEvidence:[]}}}
 const a=m44EditorialQualityAudit(base)
 assert.ok(a.issues.includes('COUNTRY_DASHBOARD_SUBJECT_MISSING'))
 const b=m44EditorialQualityAudit({...base,
   executiveSummary:'Hong Kong inward remittances are independently assessed with source-specific sending corridors and local delivery networks.'})
 assert.ok(!b.issues.includes('COUNTRY_DASHBOARD_SUBJECT_MISSING'))
 assert.equal(a.governedPublished,true)
})

test('dashboard-only evidence is not an exception to publication identity or external research validation',()=>{
 const doc={gpirPublicationId:'VK-GPIR-P-000000000070-3',publicationTitle:'Hong Kong inward C2C'}
 const claims=Array.from({length:5},()=>({evidenceIds:['DASHBOARD']}))
 const evidence=[{id:'DASHBOARD'}] as any
 const draft={claims} as any
 assert.equal(validDashboardOnlyEvidence(doc,evidence,draft),true)
 assert.equal(validDashboardOnlyEvidence({...doc,gpirPublicationId:'VK-GPIR-P-000000000069-5'},evidence,draft),false)
 assert.equal(validDashboardOnlyEvidence({...doc,sourceLineage:{m44Editorial:{state:'PUBLISHED_EVIDENCED'}}},evidence,draft),false)
 assert.equal(validDashboardOnlyEvidence(doc,evidence,{claims:[...claims.slice(1),{evidenceIds:['SRC:FAKE']}]} as any),false)
 const published={...doc,executiveSummary:'Hong Kong inward remittance patterns are described in the approved dashboard.',
   sourceLineage:{m44Editorial:{state:'PUBLISHED_EVIDENCED',evidenceBasis:'APPROVED_DASHBOARD_ONLY',claimEvidence:claims,sourceReferences:[]}}}
 const audit=m44EditorialQualityAudit(published)
 assert.equal(audit.issues.includes('RESEARCH_CITATIONS_MISSING'),false)
 assert.equal(audit.issues.includes('INDEPENDENT_SOURCE_DIVERSITY_UNVERIFIED'),false)
 const unscoped=m44EditorialQualityAudit({...published,gpirPublicationId:'VK-GPIR-P-000000000099-2'})
 assert.equal(unscoped.issues.includes('RESEARCH_CITATIONS_MISSING'),true)
})


test('BCP delta catalogue supplies only exact eligible projection digest and current authority metadata', async t => {
  const doc = {
    id:'fixture',gpirPublicationId:'VK-GPIR-P-000000000099-2',
    supabaseRecordId:'11111111-1111-4111-8111-111111111111',_status:'published',
    validationStatus:'PASS',publicationStatus:'CURRENT',migrationStatus:'RECONCILED',
    accessClass:'ENTITLED',sourceHash:'a'.repeat(64),canonicalUrlCandidate:'/fixture/',
    publicationTitle:'Synthetic fixture',executiveSummary:'Synthetic content',
    updatedAt:'2026-12-23T00:00:00Z',sourceLineage:{
      source:'google-drive',sourceFileId:'abcdefghijklmnopqrstuvwxyz012345',
      reconciliationHash:'b'.repeat(64),m44Editorial:{state:'PUBLISHED_EVIDENCED',sourceFingerprint:'c'.repeat(64)},
    },
  }
  const envKeys=['GPIR_CORE_SUPABASE_URL','GPIR_CORE_SUPABASE_SECRET_KEY'] as const
  const previous=envKeys.map(k=>process.env[k])
  process.env.GPIR_CORE_SUPABASE_URL='https://fixture.example'
  process.env.GPIR_CORE_SUPABASE_SECRET_KEY='fixture-only'
  t.after(()=>envKeys.forEach((k,i)=>{
    if(previous[i]===undefined)delete process.env[k]
    else process.env[k]=previous[i]
  }))
  let allowed=true
  t.mock.method(globalThis,'fetch',async ()=>Response.json([{
    access_class:'ENTITLED',release_eligible:allowed,review_state:'EVIDENCED',policy_status:'ACTIVE',
  }]))
  const req:any={...validAuth,json:async()=>({action:'candidates',projection:'bcp-delta-v1'}),
    payload:{find:async(q:any)=>{
      assert.equal(q.depth,1)
      assert.equal(q.overrideAccess,false)
      return {docs:[doc],hasNextPage:false}
    },create:async()=>{throw Error('MUST_NOT_WRITE')},update:async()=>{throw Error('MUST_NOT_WRITE')}}}
  const first=await m44EditorialEndpoint.handler(req)
  assert.equal(first.status,200)
  const manifest=await first.json()
  assert.equal(manifest.projection,'bcp-delta-v1')
  assert.equal(manifest.publications[0].releasePolicy,'ACTIVE_EVIDENCED')
  assert.match(manifest.publications[0].expectedDigest,/^[a-f0-9]{64}$/)
  assert.equal(manifest.publications[0].qualityAudit,undefined)
  assert.equal(manifest.publications[0].executiveSummary,undefined)
  doc.executiveSummary='Changed synthetic content'
  allowed=false
  const second=await m44EditorialEndpoint.handler(req)
  const changed=await second.json()
  assert.notEqual(changed.publications[0].expectedDigest,manifest.publications[0].expectedDigest)
  assert.equal(changed.publications[0].releasePolicy,'REFUSED')
})
