// Service-only binary evidence intake, never a publication or RAW entry point.
const VERSION = 'm44-binary-v1';
const MAX_BYTES = 2_000_000;
const MAX_TEXT = 12_000;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY = [0, 2*3600000, 8*3600000];
const FORMATS = {jpg:['image/jpeg'],jpeg:['image/jpeg'],png:['image/png'],webp:['image/webp'],
  pdf:['application/pdf'],mp4:['video/mp4','audio/mp4'],m4a:['audio/mp4','audio/x-m4a'],
  mp3:['audio/mpeg'],wav:['audio/wav','audio/x-wav'],webm:['video/webm','audio/webm'],
  mkv:['video/x-matroska'],ogg:['audio/ogg','video/ogg','application/ogg']};
const hash = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
const enc = x=>new TextEncoder().encode(x);
const host = x=>x.hostname.toLowerCase().replace(/^www\./,'');
function originalUrl(raw, official) {
  try {
    const u=new URL(raw), o=new URL(official);
    if ([u,o].some(v=>v.protocol!=='https:'||v.username||v.password||v.port) ||
        u.search||u.hash||host(u)!==host(o)||! /^[a-z0-9.-]+$/.test(u.hostname) ||
        !u.hostname.includes('.')||u.hostname.includes('xn--')||/^[\d.]+$/.test(u.hostname)||
        u.href.length>1000) return null;
    return u;
  } catch {return null;}
}
export async function approvedBinaryLead(run, source, raw, now=Date.now()) {
  if (!run || !source || source.source_status!=='GREEN'||run.source_id!==source.source_id||
      !raw || !['SUCCESS','PARTIAL'].includes(run.run_status)||run.metadata?.dry_run===true||
      run.metadata?.qualification_probe===true||!Array.isArray(run.metadata?.deferred_media_leads)||!run.metadata.deferred_media_leads.some(x=>x?.url===raw?.url&&x?.indexPublishedAt===raw?.indexPublishedAt)) return null;
  const url=originalUrl(raw.url,source.official_url), time=Date.parse(raw.indexPublishedAt||'');
  const format=url?.pathname.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  if (!url||!Object.hasOwn(FORMATS,format)||!Number.isFinite(time)||time>now||raw.status!=='UNVERIFIED') return null;
  const date=new Date(time).toISOString().slice(0,10);
  const key=await hash(enc([VERSION,source.source_id,url.href,date].join('|')));
  return {key,run_id:String(run.id),source_id:source.source_id,url:url.href,format,date,version:VERSION};
}
async function originalDigest(lead, fetchImpl) {
  const r=await fetchImpl(lead.url,{redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{'User-Agent':'GPIR-ResearchBot/1.0 (+https://fintechoisis.com)','Accept':FORMATS[lead.format].join(',')}});
  if(!r.ok||r.url!==lead.url||!FORMATS[lead.format].includes((r.headers.get('content-type')||'').split(';')[0].trim().toLowerCase())) {
    await r.body?.cancel(); throw Error('ORIGINAL_NOT_VERIFIED');
  }
  const length=r.headers.get('content-length');
  if(length&&(!/^\d+$/.test(length)||Number(length)>MAX_BYTES)){await r.body?.cancel();throw Error('ORIGINAL_SIZE_LIMIT');}
  const reader=r.body?.getReader(); if(!reader)throw Error('ORIGINAL_BODY_MISSING');
  const chunks=[];let size=0;
  try {
    for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>MAX_BYTES)throw Error('ORIGINAL_SIZE_LIMIT');chunks.push(value);}
  } finally {void reader.cancel().catch(()=>{});reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
  return hash(bytes);
}
const METHODS=new Set(['ocr-tesseract-eng','ocr-pdf-tesseract-eng','embedded-captions','speech-whisper-cpp-tiny-30s']);
const DEFERRED=new Set(['DOWNLOAD_DEFERRED','SANDBOX_UNAVAILABLE','EXTRACTION_DEFERRED','ASR_MODEL_UNAVAILABLE','REPLAY_MISMATCH']);
export async function verifyBinaryReceipt(lead, receipt, fetchImpl=fetch) {
  if(!lead||receipt?.key!==lead.key||receipt?.version!==VERSION)throw Error('LEAD_MISMATCH');
  if(receipt.status==='DEFERRED'&&DEFERRED.has(receipt.reason))return {lead_key:lead.key,attempt:lead.attempt||1,source_id:lead.source_id,
    ingestion_run_id:lead.run_id,source_url:lead.url,claimed_publication_date:lead.date,format:lead.format,
    worker_version:VERSION,status:'DEFERRED',reason:receipt.reason};
  const text=receipt?.text;
  const expectedMethod=lead.format==='pdf'?['ocr-pdf-tesseract-eng']:
      ['jpg','jpeg','png','webp'].includes(lead.format)?['ocr-tesseract-eng']:
      ['embedded-captions','speech-whisper-cpp-tiny-30s'];
  if(receipt?.status!=='EXTRACTED'||!METHODS.has(receipt.method)||!expectedMethod.includes(receipt.method)||typeof text!=='string'||!text.trim()||
      text.length>MAX_TEXT||!/^[a-f0-9]{64}$/.test(receipt.sha256||'')||
      receipt.replay_sha256!==receipt.sha256||receipt.replay_text_sha256!==receipt.text_sha256||
      await hash(enc(text))!==receipt.text_sha256)throw Error('RECEIPT_INVALID');
  // Independent backend fetch verifies original bytes, not OCR/ASR correctness.
  try {
    if(await originalDigest(lead,fetchImpl)!==receipt.sha256)throw Error('ORIGINAL_HASH_MISMATCH');
  } catch {
    return {lead_key:lead.key,attempt:lead.attempt||1,source_id:lead.source_id,
      ingestion_run_id:lead.run_id,source_url:lead.url,claimed_publication_date:lead.date,format:lead.format,
      worker_version:VERSION,status:'DEFERRED',reason:'BACKEND_ORIGINAL_UNVERIFIED'};
  }
  return {lead_key:lead.key,attempt:lead.attempt||1,source_id:lead.source_id,ingestion_run_id:lead.run_id,source_url:lead.url,
    claimed_publication_date:lead.date,format:lead.format,worker_version:VERSION,status:'BYTES_VERIFIED_EVIDENCE_ONLY',
    reason:'TRANSCRIPTION_NOT_PUBLICATION_VALIDATED',source_sha256:receipt.sha256,text_sha256:receipt.text_sha256,
    extraction_method:receipt.method,extraction_scope:({
      'ocr-tesseract-eng':'IMAGE_TEXT_CAPPED_12000',
      'ocr-pdf-tesseract-eng':'FIRST_3_PAGES_TEXT_CAPPED_12000',
      'embedded-captions':'FIRST_120_SECONDS_TEXT_CAPPED_12000',
      'speech-whisper-cpp-tiny-30s':'FIRST_30_SECONDS_TEXT_CAPPED_12000'
    })[receipt.method],evidence_text:text};
}
function nextAttempt(rows, now) {
  if (rows.some(r=>r.status==='BYTES_VERIFIED_EVIDENCE_ONLY'))return null;
  const latest=rows.slice().sort((a,b)=>b.attempt-a.attempt)[0];
  if(!latest)return {attempt:1,due:0};
  if(latest.attempt>=MAX_ATTEMPTS)return null;
  const received=Date.parse(latest.received_at);
  if(!Number.isFinite(received))return null;
  const due=received+RETRY_DELAY[latest.attempt];
  return due<=now?{attempt:latest.attempt+1,due}:null;
}
export async function binaryWorkerAction(payload, repository, fetchImpl=fetch, now=Date.now()) {
  if(payload.binary_evidence_action==='queue'){
    const runs=(await repository.runs()).slice(0,30);
    const sources=new Map((await repository.sources([...new Set(runs.map(run=>run.source_id))]))
       .map(source=>[source.source_id,source]));
    const leads=[];
    for(const run of runs){
      const source=sources.get(run.source_id);
      for(const raw of (Array.isArray(run.metadata?.deferred_media_leads)?run.metadata.deferred_media_leads:[]).slice(0,10)){
        if(!raw)continue;
        const lead=await approvedBinaryLead(run,source,raw,now);
        if(lead&&!leads.some(item=>item.key===lead.key))leads.push(lead);
      }
    }
    const history=await repository.history(leads.map(lead=>lead.key));
    const candidates=leads.flatMap(lead=>{
      const next=nextAttempt(history.filter(row=>row.lead_key===lead.key),now);
      return next?[{...lead,...next}]:[];
    });
    // Alternate new acquisitions with cooled-down retries: overdue retries cannot starve.
    const overdue=candidates.filter(l=>l.attempt>1&&now-l.due>=24*3600000).sort((a,b)=>a.due-b.due);
    const fresh=candidates.filter(l=>l.attempt===1);
    const retries=candidates.filter(l=>l.attempt>1).sort((a,b)=>a.due-b.due);
    const selected=overdue[0]||((Math.floor(now/(2*3600000))%2===0?fresh[0]:retries[0]))||fresh[0]||retries[0];
    if(!selected)return {lead:null};
    const {due,...lead}=selected;
    return {lead};
  }
  if(payload.binary_evidence_action!=='receipt')throw Error('ACTION_INVALID');
  const proposed=payload.lead;
  if(!proposed||typeof proposed.run_id!=='string'||!/^(?:[a-f0-9-]{36}|[0-9]{1,20})$/i.test(proposed.run_id))throw Error('LEAD_INVALID');
  const run=await repository.run(proposed.run_id);
  const source=run&&await repository.source(run.source_id);
  for(const raw of (Array.isArray(run?.metadata?.deferred_media_leads)?run.metadata.deferred_media_leads:[]).slice(0,10)){
    const lead=await approvedBinaryLead(run,source,raw,now);
    if(lead&&lead.key===proposed.key){
      const rows=await repository.history([lead.key]);
      if(rows.some(row=>row.attempt===proposed.attempt||row.status==='BYTES_VERIFIED_EVIDENCE_ONLY'))return {status:'ALREADY_RECORDED'};
      const next=nextAttempt(rows,now);
      if(!next||next.attempt!==proposed.attempt)throw Error('ATTEMPT_NOT_DUE');
      const record=await verifyBinaryReceipt({...lead,attempt:next.attempt},payload.receipt,fetchImpl);
      await repository.insert(record);
      return {status:record.status}; // no evidence data in response
    }
  }
  throw Error('LEAD_NOT_FOUND');
}
