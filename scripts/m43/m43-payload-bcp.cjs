'use strict';
const {createHash}=require('node:crypto');
const SHA=/^[a-f0-9]{64}$/;
const ID=/^VK-GPIR-P-[0-9]{12}-[0-9]$/;
const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
const digest=v=>createHash('sha256').update(JSON.stringify(stable(v))).digest('hex');
function validateReceipt(r,now=Date.now()){
 if(!r||!Number.isSafeInteger(r.eligible)||r.eligible<1||r.eligible>600||r.attempted!==r.eligible||r.verified!==r.eligible||r.deferred!==0||r.canary!=='VERIFIED'||
 !Number.isFinite(Date.parse(r.checked_at))||now-Date.parse(r.checked_at)>8*3600000||Date.parse(r.checked_at)>now+300000||
 !Array.isArray(r.receipts)||r.receipts.length!==r.eligible||new Set(r.receipts.map(p=>p.publicationId)).size!==r.eligible||
 r.receipts.some(p=>!ID.test(p.publicationId)||p.status!=='VERIFIED'||p.independentReadback!==true||!SHA.test(p.fingerprint)||!SHA.test(p.digest)))throw Error('Invalid or stale Payload BCP receipt');
 return r;
}
async function recoverPayloadSecondary(receipt,env,fetchImpl=fetch,now=Date.now()){
 validateReceipt(receipt,now);
 const origin=new URL(env.PAYLOAD_PUBLIC_SERVER_URL||'https://invalid.invalid');
 if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash||
 !/^gpir-payload-cms\.[a-z0-9-]+\.workers\.dev$/.test(origin.hostname)||!env.PAYLOAD_RELEASE_API_KEY||(env.GPIR_BCP_READ_SECRET||'').length<32)throw Error('Payload BCP configuration unavailable');
 const res=await fetchImpl(origin.origin+'/api/release/m44-editorial',{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),headers:{authorization:'users API-Key '+env.PAYLOAD_RELEASE_API_KEY,'content-type':'application/json'},body:JSON.stringify({action:'candidates'})});
 if(!res.ok)throw Error('Payload BCP catalogue unavailable');
 const catalogue=await res.json();
 if(catalogue.status!=='CANDIDATES'||!Array.isArray(catalogue.publications)||catalogue.count!==catalogue.publications.length||catalogue.count>600)throw Error('Payload BCP catalogue invalid');
 const eligible=catalogue.publications.filter(p=>p.editorialState==='PUBLISHED_EVIDENCED'&&ID.test(p.publicationId)&&SHA.test(p.sourceFingerprint||''));
 const byId=new Map(eligible.map(p=>[p.publicationId,p]));
 if(byId.size!==eligible.length||byId.size!==receipt.eligible)throw Error('Payload BCP catalogue changed; await fresh receipt');
 const {readSecondary}=await import('../../supabase/functions/gpir-protected-publication/secondary-reader.mjs');
 const reader={GPIR_BCP_READER_ENABLED:'true',GPIR_BCP_READ_SECRET:env.GPIR_BCP_READ_SECRET,GPIR_BCP_READ_URL:'https://'+origin.hostname.replace(/^gpir-payload-cms\./,'gpir-payload-bcp.')+'/api/bcp/read'};
 const records=[];
 for(let i=0;i<receipt.receipts.length;i+=4){
  const batch=await Promise.all(receipt.receipts.slice(i,i+4).map(async r=>{
   const p=byId.get(r.publicationId);
   if(!p||!p.supabaseRecordId||p.sourceFingerprint!==r.fingerprint)throw Error('Payload BCP receipt edition changed');
   const replica=await readSecondary(reader,p,fetchImpl);
   if(!replica||replica.fingerprint!==r.fingerprint||digest(replica)!==r.digest)throw Error('Payload BCP independent recovery mismatch');
   return replica;
  }));
  records.push(...batch);
 }
 return {format:'GPIR-M43-PAYLOAD-SECONDARY-v1',receipt,records};
}
module.exports={validateReceipt,recoverPayloadSecondary,digest};
