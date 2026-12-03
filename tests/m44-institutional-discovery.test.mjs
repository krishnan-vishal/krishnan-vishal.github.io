import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {
  governedInstitutionalDiscovery,institutionalDocumentProvenance
} from '../supabase/functions/_shared/gpir-institutional-discovery.mjs'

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
