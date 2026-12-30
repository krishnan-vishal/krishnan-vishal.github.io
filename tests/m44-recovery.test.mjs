import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pdfRecoveryLead,rankDocumentRecovery,binaryParentCandidates,corroborateBinaryParent} from '../supabase/functions/_shared/gpir-m44-recovery.mjs';
import {extractDiscoveredPdf,extractOfficialPdf} from '../supabase/functions/_shared/gpir-pdf-evidence.mjs';
import {approvedBinaryLead} from '../supabase/functions/_shared/gpir-binary-worker.mjs';
import {validateCandidateSource} from '../supabase/functions/_shared/gpir-intelligence-validation.mjs';
import {summarizeGovernedAsk} from '../assets/js/gpir-governed-ask.mjs';

const source={source_id:'payments-1',source_name:'Official Payment Authority',official_url:'https://authority.example',source_status:'GREEN',trust_tier:'T1'};
const timestamp='2026-12-20T10:00:00Z',day='2026-12-20',now=Date.parse('2026-12-21T00:00:00Z');
const pdf='https://authority.example/report.pdf',parent='https://authority.example/news/report',media='https://authority.example/report.mp4';
const sha=v=>createHash('sha256').update(v).digest('hex');
const body=[
 'The authority announced that regulated payment providers will extend cross-border settlement services to businesses and households across participating markets.',
 'Participating banks must complete settlement testing and fraud controls before the payment network allows transfers across the newly approved international corridors.',
 'The regulator published operational rules requiring each provider to reconcile merchant payouts and report payments activity throughout the phased implementation.',
 'The programme specifies independent audits and transaction monitoring requirements for all licensed institutions operating the new settlement infrastructure.'
].join(' ');
function pdfResponse(){const r=new Response('%PDF-1.7\nfixture',{headers:{'content-type':'application/pdf'}});Object.defineProperty(r,'url',{value:pdf});return r;}
function loader(text){return async()=>({getDocumentProxy:async()=>({numPages:1,getPage:async()=>({getTextContent:async()=>({items:text.split(' ').map(str=>({str}))})}),loadingTask:{destroy:async()=>{}}})});}
test('undated original PDF is recovered only from an unambiguous printed publication date and independently verified by publisher',async()=>{
  const text='Published 20 December 2026. '+body;
  const evidence=await extractDiscoveredPdf(pdfResponse(),{sourceUrl:pdf,loadPdf:loader(text),now});
  assert.equal(evidence.date.date,day);
  const candidate={id:'r',source_id:source.source_id,canonical_url:pdf,title:'Cross-border payment settlement framework',published_at:day,confidence_score:85};
  const verified=await validateCandidateSource({candidate,source,fetchImpl:async()=>pdfResponse(),loadPdf:loader(text),now:()=>now});
  assert.equal(verified.decision,'PUBLISHED');
  assert.equal(verified.validationPayload.pdf_evidence.original_url,pdf);
  await assert.rejects(extractOfficialPdf(pdfResponse(),{sourceUrl:pdf,loadPdf:loader(text)}),/DATE_UNCORROBORATED/);
  for(const bad of [body,'Published 19 December 2026. Issued 20 December 2026. '+body,'Published 22 December 2026. '+body,'November 2026. '+body])
    await assert.rejects(extractDiscoveredPdf(pdfResponse(),{sourceUrl:pdf,loadPdf:loader(bad),now}),/DATE_UNCORROBORATED/);
});
test('relevant dated PDF deferrals are actual eligible binary queue leads without guessing missing dates',async()=>{
  const item={url:pdf,title:'Payment settlement framework',indexPublishedAt:timestamp};
  const lead=pdfRecoveryLead(item,source,'PDF_DATE_UNCORROBORATED',now);
  assert.ok(lead);
  const raw={...lead,status:'UNVERIFIED'};
  const run={id:123,source_id:source.source_id,run_status:'PARTIAL',metadata:{deferred_media_leads:[raw]}};
  assert.equal((await approvedBinaryLead(run,source,raw,now)).format,'pdf');
  for(const [x,s,r] of [[{...item,indexPublishedAt:null},source,'PDF_UNREADABLE'],[item,{...source,source_status:'AMBER'},'PDF_UNREADABLE'],[item,source,'PDF_TOO_LARGE'],[{...item,url:'https://evil.example/report.pdf'},source,'PDF_UNREADABLE']])
    assert.equal(pdfRecoveryLead(x,s,r,now),null);
});
test('recent repeated deferrals cannot consume fresh portfolio slots; due retry stays bounded',()=>{
  const items=[{url:pdf},{url:'https://authority.example/second.pdf'},{url:parent},{url:'https://authority.example/new.pdf'}];
  const run={source_id:source.source_id,completed_at:new Date(now-3600000).toISOString(),metadata:{acquisition_dispositions:items.slice(0,2).map(i=>({url:i.url,type:'PDF_DEFERRED'}))}};
  assert.deepEqual(rankDocumentRecovery(items,[run],source.source_id,now).map(x=>x.url),items.slice(2).map(x=>x.url));
  assert.deepEqual(rankDocumentRecovery(items,[run],source.source_id,now+9*3600000).map(x=>x.url),[parent,items[3].url,pdf]);
  assert.deepEqual(rankDocumentRecovery(items,[{...run,metadata:{...run.metadata,dry_run:true}}],source.source_id,now),items);
});
const receipt={lead_key:'a'.repeat(64),source_id:source.source_id,status:'BYTES_VERIFIED_EVIDENCE_ONLY',source_url:media,
  ingestion_run_id:'123',source_sha256:'b'.repeat(64),text_sha256:sha(body),evidence_text:body,claimed_publication_date:day};
const original={id:123,source_id:source.source_id,metadata:{deferred_media_leads:[{status:'UNVERIFIED',url:media,title:'Payment report',indexPublishedAt:timestamp,discovery:{parent_url:parent}}]}};
const html='<html><head><title>Cross-border payment settlement framework</title><link rel="canonical" href="'+parent+'"><meta property="article:published_time" content="'+timestamp+'"></head><body><article><p>'+body+'</p><a href="'+media+'">Official video</a></article></body></html>';
test('verified private binary evidence rejoins the ordinary independent source validation, never publishes transcription',async()=>{
  const candidates=binaryParentCandidates([receipt],[original],source);
  assert.deepEqual(candidates.map(c=>c.url),[parent]);
  assert.equal(candidates[0].discovery.lead_key,receipt.lead_key);
  const candidate={id:'r',source_id:source.source_id,canonical_url:parent,title:'Cross-border payment settlement framework',published_at:timestamp,confidence_score:85};
  const fetchImpl=async()=>{const r=new Response(html,{headers:{'content-type':'text/html'}});Object.defineProperty(r,'url',{value:parent});return r;};
  const result=await validateCandidateSource({candidate,source,fetchImpl,binaryReceipt:receipt,now:()=>now});
  assert.equal(result.decision,'PUBLISHED');
  assert.equal(result.validationPayload.binary_evidence.original_url,media);
  assert.ok(!JSON.stringify(result.validationPayload.binary_evidence).includes(body));
  assert.equal((await validateCandidateSource({candidate:{...candidate,confidence_score:1},source,fetchImpl,binaryReceipt:receipt,now:()=>now})).decision,'REVIEW');
});
test('forged evidence, mismatched date or unlinked original never earns a binary citation',async()=>{
  const args={receipt,source,canonical:parent,publicationDate:timestamp,html,content:body};
  assert.ok(await corroborateBinaryParent(args));
  for(const changes of [{receipt:{...receipt,text_sha256:'d'.repeat(64)}},{receipt:{...receipt,source_url:'https://evil.example/report.mp4'}},{html:html.replace(media,'https://authority.example/other.mp4')},{content:'unrelated content'},{publicationDate:'2026-12-19'}])
    assert.equal(await corroborateBinaryParent({...args,...changes}),null);
  const record={id:'r',title:'Payment report',canonicalUrl:parent,documentEvidence:{format:'MEDIA_PARENT',sha256:receipt.source_sha256,publicationDateCitation:parent,originalMediaCitation:media}};
  assert.equal(summarizeGovernedAsk('video', [record]).citations[0].originalMediaCitation,media);
});
