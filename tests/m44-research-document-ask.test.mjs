import test from 'node:test';
import assert from 'node:assert/strict';
import { createPublicIntelligenceHandler } from '../supabase/functions/gpir-public-intelligence/handler.mjs';
import { retrieveGovernedEvidence, summarizeGovernedAsk } from '../assets/js/gpir-governed-ask.mjs';

const source = {source_id:'bank', source_name:'Bank', source_status:'GREEN', official_url:'https://bank.example'};
const ids = Array.from({length:10}, (_,i) => '00000000-0000-4000-8000-'+String(i).padStart(12,'0'));
const rows = ids.map((id,i)=>({id,source_id:'bank',publication_status:'approved',
  title:'Verified payment research report '+i,summary_narration:'Official research about payment settlement and transaction monitoring.',
  canonical_url:'https://bank.example/'+i+'.pdf', publication_date:i===9?'2026-09-10':'2026-11-10',
  ticker_eligible:false,topic_headers:i===9?['PAYMENT_INFRASTRUCTURE']:['REGULATORY']}));
const url='https://example.test/?view=ask&match=ranked&limit=10';
const request=(q='',allowed=true)=>new Request(url+q,{headers:allowed?{authorization:'Bearer allowed'}:{}});
function handler(fetchImpl=async()=>{throw Error('Unexpected audit lookup')}) {
  return createPublicIntelligenceHandler({env:{SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'fixture-only'},
    entitlement:async({accessToken})=>({decision:accessToken==='allowed'?'ALLOW':'DENY'}),
    now:()=>Date.parse('2026-12-20'),loadRows:async()=>({sources:[source],announcements:rows}),fetchImpl});
}
function audit(id=ids[9], date='2026-09-10') {
  return {announcement_id:id,canonical_url:rows[9].canonical_url,decision:'PUBLISHED',
    source_verified:true,canonical_verified:true,timestamp_verified:true,content_verified:true,summary_grounded:true,
    pdf_evidence:{retrieved_url:rows[9].canonical_url,publication_date:date,sha256:'a'.repeat(64),
      date_page:2,pages:[{page:2,excerpt:'private raw excerpt'}]}};
}
test('strict quarter and topic filters operate after the fixed guest preview',async()=>{
  const h=handler();
  const q='&period=2026-Q3&researchTopic=PAYMENT_INFRASTRUCTURE';
  const full=await (await h(request(q))).json();
  assert.deepEqual(full.records.map(r=>r.id),[ids[9]]);
  assert.deepEqual(full.researchFilters,{periods:['2026-Q3'],topics:['PAYMENT_INFRASTRUCTURE']});
  const guest=await (await h(request(q,false))).json();
  assert.equal(guest.total,0);
  assert.equal((await h(request('&period=2026-Q5'))).status,400);
});
test('only returned entitled IDs are read from published audits; raw excerpts never leave gateway',async()=>{
  let calls=0;
  const h=handler(async u=>{
    calls++;
    const requestUrl=new URL(u);
    assert.match(requestUrl.pathname,/intelligence_publication_audits$/);
    assert.equal(requestUrl.searchParams.get('announcement_id'),'in.('+ids[9]+')');
    assert.equal(requestUrl.searchParams.get('decision'),'eq.PUBLISHED');
    return Response.json([audit()]);
  });
  const q='&period=2026-Q3&documentEvidence=1';
  const full=await h(request(q));const body=await full.json();
  assert.match(full.headers.get('cache-control'),/no-store/);
  assert.equal(body.records[0].documentEvidence.publicationDateCitation,rows[9].canonical_url+'#page=2');
  assert.doesNotMatch(JSON.stringify(body),/private raw excerpt/);
  const guest=await (await h(request(q,false))).json();
  assert.equal(guest.documentEvidenceStatus,'SUBSCRIPTION_REQUIRED');
  assert.equal(calls,1);
});
test('mismatched audit and unavailable service never manufacture citations or remove approved summaries',async()=>{
  for(const fetcher of [async()=>Response.json([audit(ids[9],'2026-09-11')]),async()=>{throw Error('offline')}]) {
    const result=await (await handler(fetcher)(request('&period=2026-Q3&documentEvidence=1'))).json();
    assert.equal(result.records.length,1);
    assert.equal(result.records[0].documentEvidence,undefined);
  }
});
test('ASK client requests exact research scope and refuses older Edge downgrade',async()=>{
  const fetchImpl=async u=>{
    const p=new URL(u).searchParams;
    assert.equal(p.get('q'),'payments');
    assert.equal(p.get('period'),'2026-Q3');
    assert.equal(p.get('researchTopic'),'Payments');
    return Response.json({status:'OK',access:'full',match:'ranked',records:[]});
  };
  await assert.rejects(retrieveGovernedEvidence('https://example.supabase.co','payments 2026-Q3',{topics:['Payments'],fetchImpl}),/GOVERNED_RESEARCH_FILTER_UNAVAILABLE/);
});
test('citation framing labels date page without replacing canonical source link',()=>{
  const record={id:ids[9],title:'Research report',canonicalUrl:rows[9].canonical_url,
    documentEvidence:{format:'PDF',publicationDatePage:2,publicationDateCitation:rows[9].canonical_url+'#page=2'}};
  assert.equal(summarizeGovernedAsk('research',[record]).citations[0].publicationDatePage,2);
  record.documentEvidence.publicationDateCitation='https://other.example/#page=2';
  assert.equal(summarizeGovernedAsk('research',[record]).citations[0].publicationDatePage,undefined);
});

test('concept lookup expands approved payment taxonomy without weakening period/topic filters or preview',async()=>{
  const h=handler();
  const query='&q=payment%20rail&period=2026-Q3&researchTopic=PAYMENT_INFRASTRUCTURE';
  const narrow=await (await h(request(query+'&searchMode=keyword'))).json();
  assert.equal(narrow.total,0);
  const broad=await (await h(request(query+'&searchMode=concept'))).json();
  assert.deepEqual(broad.records.map(r=>r.id),[ids[9]]);
  assert.equal(broad.searchMode,'concept');
  const guest=await (await h(request(query+'&searchMode=concept',false))).json();
  assert.equal(guest.total,0);
  assert.equal((await h(request('&searchMode=vector'))).status,400);
});
test('concept request is explicit and cannot silently use an older service',async()=>{
  const fetchImpl=async u=>{
    assert.equal(new URL(u).searchParams.get('searchMode'),'concept');
    return Response.json({status:'OK',access:'full',match:'ranked',records:[]});
  };
  await assert.rejects(retrieveGovernedEvidence('https://example.supabase.co','payment rail',{searchMode:'concept',fetchImpl}),/GOVERNED_SEARCH_MODE_UNAVAILABLE/);
});

test('paid ASK loads only citation-complete draft rows with source attribution',async()=>{
  const eligible='a'.repeat(64),incomplete='b'.repeat(64);
  let retrieved;
  const h=createPublicIntelligenceHandler({
    env:{SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY:'fixture-only',GPIR_RESEARCH_DRAFT_READ_ENABLED:'true'},
    entitlement:async()=>({decision:'ALLOW'}),
    loadRows:async()=>({sources:[source],announcements:rows}),
    retrieveEvidence:async input=>{retrieved=input.records;return []},
    fetchImpl:async url=>{
      assert.match(String(url),/gpir_research_drafts/);
      return Response.json([
        {content_hash:eligible,source_title:'Official settlement report',
          source_url:'https://bank.example/research',publication_date:'2026-11-10',
          format:'pdf',content:'Source-backed settlement evidence.',citation_complete:true},
        {content_hash:incomplete,source_title:null,source_url:'https://bank.example/incomplete',
          publication_date:'2026-11-10',format:'pdf',content:'Incomplete citation.',citation_complete:false}
      ]);
    }
  });
  await h(request('&q=cross-border%20settlement'));
  const draft=retrieved.find(record=>record.id===eligible);
  assert.equal(draft.title,'Official settlement report');
  assert.equal(draft.canonicalUrl,'https://bank.example/research');
  assert.equal(draft.publishedAt,'2026-11-10T00:00:00Z');
  assert.equal(draft.citationComplete,true);
  assert.equal(retrieved.some(record=>record.id===incomplete),false);
});

test('Edge ASK returns validated three-layer synthesis without changing the records contract',async()=>{
  const { createPublicIntelligenceHandler } = await import('../supabase/functions/gpir-public-intelligence/handler.mjs');
  const evidence = {
    query: 'USD INR settlement', corridor: 'GCC to South Asia',
    retrievedAt: '2026-12-20T12:00:00.000Z', status: 'partial', latencyMs: 8,
    layers: {
      real_time: { status: 'available', count: 1, latencyMs: 2, error: null, records: [
        { id: 'live', layer: 'real_time', citationId: 'RT-001', title: 'Current settlement update',
          summary: 'The source reports settlement changes.', publishedAt: '2026-12-20T11:00:00Z' }
      ] },
      practicable: { status: 'empty', count: 0, latencyMs: 1, error: null, records: [] },
      theoretical_evolving: { status: 'timeout', count: 0, latencyMs: 8, error: 'LAYER_TIMEOUT', records: [] }
    },
    records: [{ id: 'live', layer: 'real_time', citationId: 'RT-001', title: 'Current settlement update',
      summary: 'The source reports settlement changes.', publishedAt: '2026-12-20T11:00:00Z' }],
    citations: [{ citationId: 'RT-001', recordId: 'live', layer: 'real_time',
      title: 'Current settlement update', sourceUrl: 'https://bank.example/live',
      publishedAt: '2026-12-20T11:00:00Z', updatedAt: null, citationComplete: true }],
    coverage: { realTime: 1, practicable: 0, theoreticalEvolving: 0 },
    vectorStatus: 'unavailable', synthesisConstraints: []
  };
  const handler = createPublicIntelligenceHandler({
    env: {},
    now: () => Date.parse('2026-12-20T12:00:00Z'),
    entitlement: async () => ({ decision: 'ALLOW' }),
    loadRows: async () => ({ sources: [source], announcements: [rows[0]] }),
    retrieveEvidence: async () => evidence
  });
  const response = await handler(new Request('https://example.test/?view=ask&match=ranked&q=USD%20INR%20settlement', {
    headers: { authorization: 'Bearer allowed' }
  }));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.records[0].id, 'live');
  assert.equal(body.askResponse.status, 'partial');
  assert.deepEqual(body.askResponse.sections.map(section => section.title), [
    'Live Pulse (0-12h)', 'Practicable Execution',
    'Theoretical & Historical Basis', 'Source Citations'
  ]);
  assert.equal(body.askResponse.sections[2].status, 'unavailable');
  assert.equal(body.askResponse.citations[0].citationId, 'RT-001');
});
test('structured brief carries only approved source-attributed summary text',()=>{
  const result=summarizeGovernedAsk('settlement',[
    {id:'a',title:'Published',summary:'Verified settlement research.',canonicalUrl:'https://bank.example/report',publication_status:'approved',publicationDate:'2026-09-10',category:'Payments'},
    {id:'b',title:'Pending',summary:'private',canonicalUrl:'https://bank.example/private',publication_status:'pending'}
  ]);
  assert.deepEqual(result.findings,[{id:'a',title:'Published',url:'https://bank.example/report',publishedDate:'2026-09-10',topic:'Payments',summary:'Verified settlement research.'}]);
});

test('offline intake candidate contract passes real Office XML file and security tests',async()=>{
  const {spawnSync}=await import('node:child_process');
  const {fileURLToPath}=await import('node:url');
  const result=spawnSync('python3',[fileURLToPath(new URL('./m44-research-intake.test.py',import.meta.url))],{encoding:'utf8',timeout:15000,env:{PATH:process.env.PATH,PYTHONDONTWRITEBYTECODE:'1'}});
  assert.equal(result.status,0,result.stderr||String(result.error||''));
});

test('approved non-PDF document provenance is returned only after entitled audit lookup',async()=>{
  const original=rows[9].canonical_url;
  const docUrl='https://bank.example/report.docx';
  rows[9].canonical_url=docUrl;
  try {
    const verified=audit();
    delete verified.pdf_evidence;
    verified.document_evidence={format:'DOCX',retrieved_url:docUrl,publication_date:'2026-09-10',
      sha256:'b'.repeat(64),date_locator:'word/document.xml',date_excerpt:'private extracted content'};
    const h=handler(async()=>new Response(JSON.stringify([verified]),{headers:{'content-type':'application/json'}}));
    const result=await (await h(request('&period=2026-Q3&documentEvidence=1'))).json();
    assert.equal(result.records[0].documentEvidence.publicationDateLocator,'word/document.xml');
    assert.equal(result.records[0].documentEvidence.publicationDateCitation,docUrl);
    assert.equal(summarizeGovernedAsk('white paper',result.records).citations[0].publicationDateLocator,'word/document.xml');
    assert.ok(!JSON.stringify(result).includes('private extracted content'));
    verified.content_verified=false;
    const withheld=await (await h(request('&period=2026-Q3&documentEvidence=1'))).json();
    assert.equal(withheld.records[0].documentEvidence,undefined);
  } finally { rows[9].canonical_url=original; }
});


test('XLSX provenance crosses the entitled ASK boundary with a validated sheet locator only',async()=>{
  const original=rows[9].canonical_url;
  const docUrl='https://bank.example/report.xlsx';
  rows[9].canonical_url=docUrl;
  try {
    const verified=audit();
    delete verified.pdf_evidence;
    verified.document_evidence={format:'XLSX',retrieved_url:docUrl,publication_date:'2026-09-10',
      sha256:'b'.repeat(64),date_locator:'xl/worksheets/sheet1.xml',date_excerpt:'private extracted text'};
    const h=handler(async()=>new Response(JSON.stringify([verified]),{headers:{'content-type':'application/json'}}));
    const result=await (await h(request('&period=2026-Q3&documentEvidence=1'))).json();
    assert.equal(result.records[0].documentEvidence.publicationDateLocator,'xl/worksheets/sheet1.xml');
    assert.equal(summarizeGovernedAsk('spreadsheet',result.records).citations[0].publicationDateCitation,docUrl);
    assert.ok(!JSON.stringify(result).includes('private extracted text'));
    verified.document_evidence.date_locator='../arbitrary.xml';
    const withheld=await (await h(request('&period=2026-Q3&documentEvidence=1'))).json();
    assert.equal(withheld.records[0].documentEvidence,undefined);
  } finally { rows[9].canonical_url=original; }
});

test('verified original-media citation reaches only entitled approved ASK records',async()=>{
  const original=rows[9].canonical_url;
  const parent='https://bank.example/research/report',media='https://bank.example/research/report.mp4';
  rows[9].canonical_url=parent;
  try {
    const verified=audit();
    delete verified.pdf_evidence;
    verified.binary_evidence={original_url:media,verified_parent_url:parent,publication_date:'2026-09-10',
      sha256:'b'.repeat(64),method:'INDEPENDENT_LINK_DATE_AND_TEXT_MATCH',evidence_text:'never disclose raw transcript'};
    const h=handler(async()=>Response.json([verified]));
    const result=await (await h(request('&period=2026-Q3&documentEvidence=1'))).json();
    assert.equal(result.records[0].documentEvidence.originalMediaCitation,media);
    assert.equal(summarizeGovernedAsk('video',result.records).citations[0].originalMediaCitation,media);
    assert.ok(!JSON.stringify(result).includes('never disclose raw transcript'));
    verified.binary_evidence.original_url='https://evil.example/report.mp4';
    assert.equal((await (await h(request('&period=2026-Q3&documentEvidence=1'))).json()).records[0].documentEvidence,undefined);
    assert.equal((await (await h(request('&period=2026-Q3&documentEvidence=1',false))).json()).documentEvidenceStatus,'SUBSCRIPTION_REQUIRED');
  } finally { rows[9].canonical_url=original; }
});
