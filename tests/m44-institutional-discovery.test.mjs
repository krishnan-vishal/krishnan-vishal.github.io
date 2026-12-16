import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {
  governedInstitutionalDiscovery,institutionalDocumentProvenance
} from '../supabase/functions/_shared/gpir-institutional-discovery.mjs'
import { qualifyAmberDocument, verifiedAmberInstitution }
  from '../supabase/functions/_shared/gpir-source-qualification.mjs'

const records=[
  ['CB-APAC-010','rbi-rss-profile','https://rbi.org.in','https://rbi.org.in',
    'https://rbi.org.in/pressreleases_rss.xml','IN'],
  ['CB-APAC-002','mas-rss','https://www.mas.gov.sg/news',
    'https://mas.gov.sg/rss/news-and-publications',
    'https://www.mas.gov.sg/news?content_type=Media%20Releases&page=1','SG'],
  ['CB-EUR-001','ecb-rss','https://www.ecb.europa.eu',
    'https://www.ecb.europa.eu/rss/press.html',
    'https://www.ecb.europa.eu/rss/press.html','EU']
]
test('three existing GREEN official registry identities select bounded official discovery indexes',()=>{
  for(const [source_id,parser_profile,official_url,feed_or_index_url,url,jurisdiction] of records){
    const item=governedInstitutionalDiscovery({
      source_id,parser_profile,official_url,feed_or_index_url,source_status:'GREEN'
    })
    assert.deepEqual(item,{url,jurisdiction,sourceId:source_id,parserProfile:parser_profile})
    assert.equal(governedInstitutionalDiscovery({
      source_id,parser_profile,official_url,feed_or_index_url,source_status:'AMBER'
    }),null)
    assert.equal(governedInstitutionalDiscovery({
      source_id,parser_profile:'unsupported',official_url,feed_or_index_url,source_status:'GREEN'
    }),null)
    assert.equal(governedInstitutionalDiscovery({
      source_id,parser_profile,official_url:'https://rbi.org.in.evil.example/',
      feed_or_index_url,source_status:'GREEN'
    }),null)
  }
  assert.equal(governedInstitutionalDiscovery({source_id:'UNREGISTERED',
    parser_profile:'mas-rss',source_status:'GREEN',official_url:'https://www.mas.gov.sg'}),null)
})
test('institutional RAW provenance retains document URL, jurisdiction, date and source hash without promoting claims',()=>{
  const record=institutionalDocumentProvenance({
    sourceId:'CB-APAC-002',
    sourceUrl:'https://www.mas.gov.sg/news/media-releases/2026/payments-update',
    indexUrl:'https://www.mas.gov.sg/news?content_type=Media%20Releases&page=1',
    publishedAt:'2026-11-06T00:00:00Z',
    contentHash:'a'.repeat(64),
    rawEvidence:'Official payment infrastructure release reporting test transactions with clearly described jurisdiction and context.'
  })
  assert.equal(record.institution_source_id,'CB-APAC-002')
  assert.equal(record.jurisdiction,'SG')
  assert.equal(record.source_publication_date,'2026-11-06T00:00:00.000Z')
  assert.equal(record.acquisition_evidence_sha256,'a'.repeat(64))
  assert.equal(record.flow_classification,'REQUIRES_DOCUMENT_LEVEL_REVIEW')
  assert.equal(record.claim_verification_status,'NOT_CLAIM_VALIDATED')
  assert.equal(record.publication_eligible,false)
  assert.equal(record.editorial_reference_only,true)
  const approvedAlias=institutionalDocumentProvenance({
    sourceId:'CB-APAC-002',
    sourceUrl:'https://mas.gov.sg/news/media-releases/2026/official-update',
    indexUrl:'https://www.mas.gov.sg/news',
    publishedAt:'2026-11-06T00:00:00Z',
    contentHash:'b'.repeat(64),
    rawEvidence:'Institutional payment news containing enough content to be retained as a non-publishable source record.'
  })
  assert.equal(approvedAlias?.jurisdiction,'SG')
  assert.equal(approvedAlias?.publication_eligible,false)
  assert.equal(governedInstitutionalDiscovery({
    source_id:'CB-APAC-002',source_status:'GREEN',parser_profile:'mas-rss',
    official_url:'https://mas.gov.sg/news',
    feed_or_index_url:'https://www.mas.gov.sg/news'
  })?.sourceId,'CB-APAC-002')
  assert.equal(institutionalDocumentProvenance({
    sourceId:'CB-APAC-002',sourceUrl:'https://mas.gov.sg.evil.example/news/fake',
    indexUrl:'https://www.mas.gov.sg/news',contentHash:'a'.repeat(64),rawEvidence:'x'.repeat(90)
  }),null)
  assert.equal(institutionalDocumentProvenance({
    sourceId:'CB-APAC-002',sourceUrl:'https://www.mas.gov.sg/news/media-releases/2026/test',
    indexUrl:'https://www.mas.gov.sg/news',contentHash:'a'.repeat(64),rawEvidence:'short'
  }),null)
})
test('existing acquisition pipeline attaches provenance to RAW only, not to publication decision',()=>{
 const src=readFileSync(new URL('../supabase/functions/gpir-intelligence-fetch/index.ts',import.meta.url),'utf8')
 assert.match(src,/const institutionalIndex=governedInstitutionalDiscovery\(source\)/)
 assert.match(src,/institutionalDocumentProvenance\(\{/)
 assert.match(src,/raw_content: institutionalRawText/)
 assert.match(src,/ingestion_status:\s*"RAW"/)
 assert.match(src,/\.\.\.\(institutionalProvenance \|\| \{\}\)/)
})

test('AMBER T1.5 and T2 publishers use the same independent identity gates', () => {
  const registry = [
    {id:'epc',organization:'European Payments Council (EPC)',country:'European Union',
      sourceTrustStatus:'VERIFIED_OFFICIAL',sourceType:'Payment Infrastructure / Operator',
      tier:2,officialDomains:['europeanpaymentscouncil.eu']},
    {id:'swift',organization:'Swift',country:'Belgium',
      sourceTrustStatus:'VERIFIED_OFFICIAL',sourceType:'Payment Network',
      tier:2,officialDomains:['swift.com']}
  ];
  assert.ok(verifiedAmberInstitution({source_id:'T15-EPC',source_name:'European Payments Council',
    country:'European Union',official_url:'https://europeanpaymentscouncil.eu',
    source_status:'AMBER',trust_tier:'T1.5'},registry));
  assert.ok(verifiedAmberInstitution({source_id:'T2-SWIFT',source_name:'Swift',
    country:'Belgium',official_url:'https://swift.com',
    source_status:'AMBER',trust_tier:'T2'},registry));
  assert.equal(verifiedAmberInstitution({source_id:'FAKE',source_name:'European Payments Council',
    country:'European Union',official_url:'https://europeanpaymentscouncil.eu.evil.example',
    source_status:'AMBER',trust_tier:'T1.5'},registry),null);
  assert.equal(verifiedAmberInstitution({source_id:'WRONG-TIER',source_name:'Swift',
    country:'Belgium',official_url:'https://swift.com',
    source_status:'AMBER',trust_tier:'T1'},registry),null);
});

test('AMBER institution requires independent identity and original article evidence before governed review', async () => {
  const source = {source_id:'CB-TEST',source_name:'Central Bank of Testland',country:'Testland',
    official_url:'https://bank.gov',source_status:'AMBER',trust_tier:'T1'}
  const registry = [{id:'verified-bank',organization:'Central Bank of Testland',country:'Testland',
    sourceTrustStatus:'VERIFIED_OFFICIAL',sourceType:'Central Bank',tier:1,officialDomains:['bank.gov']}]
  const url = 'https://bank.gov/news/payments'
  const publishedAt = '2025-01-02T10:00:00Z'
  const body = [
    'The central bank announced that regulated payment providers will extend cross-border settlement services to businesses and households across the participating markets.',
    'Participating banks must complete settlement testing and fraud controls before the payment network allows transfers across the newly approved international corridors.',
    'The regulator published operational rules requiring each provider to reconcile merchant payouts and report payments activity throughout the phased implementation.',
    'The programme specifies independent audits and transaction monitoring requirements for all licensed institutions operating the new settlement infrastructure.'
  ].join(' ')
  const page = (canonical = url, stamp = publishedAt) => `<link rel="canonical" href="${canonical}">
    ${stamp ? `<meta property="article:published_time" content="${stamp}">` : ''}
    <article>${body}</article>`
  const fetchPage = async () => new Response(page(), {headers:{'content-type':'text/html'}})
  const args = {source,registry,url,title:'New payment settlement framework',publishedAt,
    assessment:{decision:'CANDIDATE',score:85},gate1Reason:null,fetchImpl:fetchPage,
    now:()=>Date.parse('2026-12-15T00:00:00Z')}
  assert.equal(verifiedAmberInstitution(source,registry).registryIds[0], 'verified-bank')
  assert.ok(verifiedAmberInstitution({source_id:'CB-RBI',source_name:'Reserve Bank of India',
    country:'India',official_url:'https://rbi.org.in',source_status:'AMBER',trust_tier:'T1'}))
  const result = await qualifyAmberDocument(args)
  assert.equal(result.status, 'EVIDENCE_READY_FOR_GOVERNED_REVIEW')
  assert.equal(result.publicationEligible, false)
  assert.equal(result.canonicalUrl, url)
  assert.equal(result.publishedAt, '2025-01-02T10:00:00.000Z')
  assert.match(result.contentFingerprint, /^[a-f0-9]{64}$/)
  assert.equal(source.source_status, 'AMBER')
  assert.equal((await qualifyAmberDocument({...args,source:{...source,official_url:'https://bank.gov.evil.example'}})).reason,
    'INSTITUTION_NOT_INDEPENDENTLY_VERIFIED')
  assert.equal((await qualifyAmberDocument({...args,url:'https://bank.gov.evil.example/news'})).reason,
    'PRIMARY_ORIGIN_MISMATCH')
  assert.equal((await qualifyAmberDocument({...args,fetchImpl:async()=>new Response('',{status:403})})).reason,
    'SOURCE_HTTP_403')
  const restricted = await qualifyAmberDocument({...args, fetchImpl:async()=>new Response('', {
    status:429, headers:{'retry-after':'86400'}
  })})
  assert.deepEqual(restricted.restriction, {status:429,retryAfter:'2026-12-16T00:00:00.000Z'})
  let offDomainRequests = 0
  const redirected = await qualifyAmberDocument({...args, fetchImpl:async input=>{
    if (String(input) !== url) offDomainRequests++
    return new Response('', {status:302, headers:{location:'https://bank.gov.evil.example/news'}})
  }})
  assert.equal(redirected.reason, 'SOURCE_REDIRECT_DOMAIN_MISMATCH')
  assert.equal(offDomainRequests, 0)
  assert.equal((await qualifyAmberDocument({...args,fetchImpl:async()=>new Response(page(url,null),
    {headers:{'content-type':'text/html'}})})).reason, 'SOURCE_TIMESTAMP_MISSING')
  assert.equal((await qualifyAmberDocument({...args,assessment:{decision:'CANDIDATE',score:69}})).reason,
    'AUTO_PUBLICATION_THRESHOLD_NOT_MET')
})

test('AMBER official PDFs are independently re-fetched and qualified as review-only page evidence', async () => {
  const pdfUrl = 'https://bank.gov/news/payments.pdf'
  const pdfPublishedAt = '2025-01-02T10:00:00Z'
  const body = [
    'Published 2 January 2025.',
    'The central bank announced that licensed payment providers will extend cross-border settlement services to businesses and households across participating markets.',
    'Participating banks must complete settlement testing and fraud controls before the payment network allows transfers across the newly approved international corridors.',
    'The regulator published operational rules requiring each provider to reconcile merchant payouts and report payments activity throughout the phased implementation.',
    'The programme specifies independent audits and transaction monitoring requirements for all licensed institutions operating the new settlement infrastructure.'
  ].join(' ')
  const bytes = new TextEncoder().encode('%PDF-1.7 fixture')
  const fetchImpl = async () => {
    const result = new Response(bytes, {headers:{'content-type':'application/pdf'}})
    Object.defineProperty(result, 'url', {value:pdfUrl})
    return result
  }
  const loadPdf = async () => ({
    getDocumentProxy: async () => ({
      numPages: 1,
      getPage: async () => ({getTextContent: async () => ({
        items: body.split(' ').map(str => ({str}))
      })}),
      loadingTask: { destroy: async () => {} }
    })
  })
  const result = await qualifyAmberDocument({
    source:{source_id:'CB-TEST',source_name:'Central Bank of Testland',country:'Testland',
      official_url:'https://bank.gov',source_status:'AMBER',trust_tier:'T1'},
    registry:[{id:'verified-bank',organization:'Central Bank of Testland',country:'Testland',
      sourceTrustStatus:'VERIFIED_OFFICIAL',sourceType:'Central Bank',tier:1,officialDomains:['bank.gov']}],
    url:pdfUrl, title:'New payment settlement framework', publishedAt:pdfPublishedAt,
    assessment:{decision:'CANDIDATE',score:85}, gate1Reason:null,
    now:()=>Date.parse('2026-12-15T00:00:00Z'), fetchImpl, loadPdf
  })
  assert.equal(result.status, 'EVIDENCE_READY_FOR_GOVERNED_REVIEW', result.reason)
  assert.equal(result.publicationEligible, false)
  assert.equal(result.pdfEvidence.originalUrl, pdfUrl)
  assert.match(result.pdfEvidence.sha256, /^[a-f0-9]{64}$/)
  assert.equal(result.pdfEvidence.date.page, 1)
  assert.match(result.pdfEvidence.pages[0].excerpt, /cross-border settlement/)
})
