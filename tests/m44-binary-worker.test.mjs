import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { approvedBinaryLead, verifyBinaryReceipt, binaryWorkerAction } from '../supabase/functions/_shared/gpir-binary-worker.mjs';
const now=Date.parse('2026-12-21T00:00:00Z');
const raw={url:'https://authority.example/report.png',indexPublishedAt:'2026-12-19',status:'UNVERIFIED'};
const run={id:123,source_id:'T1',run_status:'SUCCESS',metadata:{dry_run:false,deferred_media_leads:[raw]}};
const source={source_id:'T1',source_status:'GREEN',official_url:'https://authority.example'};
const sha=x=>createHash('sha256').update(x).digest('hex');
const body='synthetic original bytes';
function response(value=body,type='image/png',url=raw.url){
  const r=new Response(value,{headers:{'content-type':type}});Object.defineProperty(r,'url',{value:url});return r;
}
const lead=()=>approvedBinaryLead(run,source,raw,now);
function receipt(l){const text='Payment evidence only.';return {key:l.key,version:l.version,status:'EXTRACTED',method:'ocr-tesseract-eng',
  text,sha256:sha(body),replay_sha256:sha(body),text_sha256:sha(text),replay_text_sha256:sha(text)};}
test('private lead must be dated, registered GREEN, recorded and same-origin',async()=>{
  assert.equal((await lead()).run_id,'123');
  for(const x of [{...raw,url:'https://evil.example/report.png'},{...raw,url:raw.url+'?token=x'},
    {...raw,indexPublishedAt:'2026-12-22'},{...raw,status:'PUBLISHED'}]){
    const candidateRun={...run,metadata:{...run.metadata,deferred_media_leads:[x]}};
    assert.equal(await approvedBinaryLead(candidateRun,source,x,now),null);
  }
  assert.equal(await approvedBinaryLead(run,{...source,source_status:'AMBER'},raw,now),null);
  assert.equal(await approvedBinaryLead({...run,metadata:{...run.metadata,dry_run:true}},source,raw,now),null);
  assert.equal(await approvedBinaryLead(run,source,{...raw,url:'https://authority.example/other.png'},now),null);
});
test('backend refetch matches both replays and returns evidence-only receipt, not publication',async()=>{
  const l=await lead();let requests=0;
  const r=await verifyBinaryReceipt(l,receipt(l),async(url,opts)=>{requests++;assert.equal(url,l.url);assert.equal(opts.redirect,'error');return response()});
  assert.equal(requests,1);assert.equal(r.status,'BYTES_VERIFIED_EVIDENCE_ONLY');assert.equal(r.claimed_publication_date,'2026-12-19');
  assert.equal(r.evidence_text,'Payment evidence only.');assert.ok(!Object.hasOwn(r,'publicationEligible'));
});
test('different bytes, MIME, method, replay hash, oversized body and invented text fail closed',async()=>{
  const l=await lead(),r=receipt(l);
  assert.equal((await verifyBinaryReceipt(l,r,async()=>response('changed'))).reason,'BACKEND_ORIGINAL_UNVERIFIED');
  assert.equal((await verifyBinaryReceipt(l,r,async()=>response(body,'text/html'))).status,'DEFERRED');
  assert.equal((await verifyBinaryReceipt(l,r,async()=>response(new Uint8Array(2_000_001)))).status,'DEFERRED');
  for(const input of [{...r,method:'speech-whisper-cpp-tiny-30s'},{...r,text:'invented'},{...r,replay_sha256:'a'.repeat(64)}]){
    await assert.rejects(verifyBinaryReceipt(l,input,async()=>{throw Error('UNEXPECTED_FETCH')}),/RECEIPT_INVALID/);
  }
});
test('queue and append-only private receipt are idempotent; bad run cannot insert',async()=>{
  const entries=new Map(),repo={runs:async()=>[run],run:async id=>id==='123'?run:null,
    source:async()=>source,sources:async()=>[source],history:async keys=>[...entries.values()].filter(row=>keys.includes(row.lead_key)),insert:async row=>entries.set(row.lead_key,{...row,received_at:new Date(now).toISOString()})};
  const {lead:l}=await binaryWorkerAction({binary_evidence_action:'queue'},repo);
  assert.ok(l);assert.equal(await binaryWorkerAction({binary_evidence_action:'receipt',lead:l,receipt:receipt(l)},repo,async()=>response()).then(r=>r.status),'BYTES_VERIFIED_EVIDENCE_ONLY');
  assert.equal((await binaryWorkerAction({binary_evidence_action:'queue'},repo)).lead,null);
  assert.equal((await binaryWorkerAction({binary_evidence_action:'receipt',lead:l,receipt:receipt(l)},repo)).status,'ALREADY_RECORDED');
  await assert.rejects(binaryWorkerAction({binary_evidence_action:'receipt',lead:{...l,run_id:'124'},receipt:receipt(l)},repo),/LEAD_NOT_FOUND/);
  assert.equal(entries.size,1);
});
test('deferred media creates no text or byte validation and requires allowed reason',async()=>{
  const l=await lead(),r=await verifyBinaryReceipt(l,{key:l.key,version:l.version,status:'DEFERRED',reason:'ASR_MODEL_UNAVAILABLE'});
  assert.equal(r.status,'DEFERRED');assert.equal(r.evidence_text,undefined);assert.equal(r.source_sha256,undefined);
  await assert.rejects(verifyBinaryReceipt(l,{key:l.key,version:l.version,status:'DEFERRED',reason:'PUBLISH'}),/RECEIPT_INVALID/);
});
test('release and workflow keep worker receipts private and parser credentials absent',async()=>{
  const {readFile}=await import('node:fs/promises');
  const load=p=>readFile(new URL('../'+p,import.meta.url),'utf8');
  const sql=await load('supabase/release/m44-binary-evidence.sql');
  assert.match(sql,/enable row level security/i);
  assert.match(sql,/revoke all on table public\.gpir_m44_binary_evidence from public, anon, authenticated, service_role/i);
  assert.match(sql,/grant select, insert on table public\.gpir_m44_binary_evidence to service_role/i);
  assert.doesNotMatch(sql,/security definer/i);
  const workflow=await load('.github/workflows/continuous-intelligence.yml');
  const job=workflow.split('  m44-binary-evidence:')[1];
  assert.match(job,/permissions:\s+contents: read/);
  assert.doesNotMatch(job,/SUPABASE_SERVICE_ROLE_KEY|upload-artifact/);
  const parser=job.split('name: Extract and replay without backend credentials')[1].split('name: Submit evidence-only receipt')[0];
  assert.doesNotMatch(parser,/secrets\.|GPIR_EDGE_FUNCTION_SECRET|SUPABASE_URL/);
  assert.match(parser,/env -i/);
  const fetcher=await load('supabase/functions/gpir-intelligence-fetch/index.ts');
  assert.match(fetcher,/auth: \["secret"\]/);
});

test('failed lead cools down; another progresses; retry subsequently succeeds, keeping evidence history',async()=>{
  const rows=[]; let clock=now; const other={...raw,url:'https://authority.example/second.png'};
  const both={...run,metadata:{...run.metadata,deferred_media_leads:[raw,other]}};
  const repo={runs:async()=>[both],run:async()=>both,source:async()=>source,sources:async()=>[source],
    history:async keys=>rows.filter(row=>keys.includes(row.lead_key)),
    insert:async row=>rows.push({...row,received_at:new Date(clock).toISOString()})};
  const queue=()=>binaryWorkerAction({binary_evidence_action:'queue'},repo,fetch,clock);
  const submit=(l,r,fetcher)=>binaryWorkerAction({binary_evidence_action:'receipt',lead:l,receipt:r},repo,fetcher,clock);
  const one=(await queue()).lead;
  assert.equal(one.attempt,1);
  await submit(one,{key:one.key,version:one.version,status:'DEFERRED',reason:'DOWNLOAD_DEFERRED'});
  const two=(await queue()).lead;assert.notEqual(two.key,one.key);
  assert.equal((await submit(two,receipt(two),async()=>response(body,'image/png',other.url))).status,'BYTES_VERIFIED_EVIDENCE_ONLY');
  assert.equal((await queue()).lead,null);
  clock+=2*3600000;
  const retry=(await queue()).lead;assert.equal(retry.key,one.key);assert.equal(retry.attempt,2);
  assert.equal((await submit(retry,receipt(retry),async()=>response())).status,'BYTES_VERIFIED_EVIDENCE_ONLY');
  assert.equal((await queue()).lead,null);assert.equal(rows.length,3);
});
test('bounded retry cap and backoff preserve all failures without blocking fresh opportunities',async()=>{
  const rows=[];let clock=now;
  const repo={runs:async()=>[run],run:async()=>run,source:async()=>source,sources:async()=>[source],
    history:async keys=>rows.filter(row=>keys.includes(row.lead_key)),
    insert:async row=>rows.push({...row,received_at:new Date(clock).toISOString()})};
  for(const [i,delay] of [0,2,8].entries()){
    clock+=delay*3600000;
    const l=(await binaryWorkerAction({binary_evidence_action:'queue'},repo,fetch,clock)).lead;assert.equal(l.attempt,i+1);
    await binaryWorkerAction({binary_evidence_action:'receipt',lead:l,receipt:{key:l.key,version:l.version,status:'DEFERRED',reason:'DOWNLOAD_DEFERRED'}},repo,fetch,clock);
    assert.equal((await binaryWorkerAction({binary_evidence_action:'queue'},repo,fetch,clock)).lead,null);
  }
  clock+=48*3600000;
  assert.equal((await binaryWorkerAction({binary_evidence_action:'queue'},repo,fetch,clock)).lead,null);
  assert.equal(rows.length,3);
});
