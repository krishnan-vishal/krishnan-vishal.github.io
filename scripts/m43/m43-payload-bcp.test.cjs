'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const {validateReceipt,recoverPayloadSecondary,digest}=require('./m43-payload-bcp.cjs');
const now=Date.now(),publicationId='VK-GPIR-P-000000000094-3',fingerprint='a'.repeat(64),supabaseRecordId='test-id';
const replica={publicationId,supabaseRecordId,fingerprint,record:{fields:{gpirPublicationId:publicationId,supabaseRecordId,publicationStatus:'CURRENT',validationStatus:'PASS'}}};
const env={PAYLOAD_PUBLIC_SERVER_URL:'https://gpir-payload-cms.example.workers.dev',PAYLOAD_RELEASE_API_KEY:'test',GPIR_BCP_READ_SECRET:'z'.repeat(32)};
const receipt={checked_at:new Date(now).toISOString(),eligible:1,attempted:1,verified:1,deferred:0,canary:'VERIFIED',receipts:[{publicationId,fingerprint,digest:digest(replica),status:'VERIFIED',independentReadback:true}]};
const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
function fetchFixture(tamper=false){return async (url,options)=>{
 const b=JSON.parse(options.body);
 if(b.action==='candidates')return Response.json({status:'CANDIDATES',count:1,publications:[{publicationId,supabaseRecordId,sourceFingerprint:fingerprint,editorialState:'PUBLISHED_EVIDENCED'}]});
 const signature=createHmac('sha256',env.GPIR_BCP_READ_SECRET).update(JSON.stringify(stable(replica))).digest('hex');
 return Response.json({publication:replica,integrity:{sha256:digest(replica),signature:tamper?'0'.repeat(64):signature}});
};}
test('valid complete receipt and independently signed secondary edition',async()=>{assert.deepEqual(validateReceipt(receipt,now),receipt);const r=await recoverPayloadSecondary(receipt,env,fetchFixture(),now);assert.deepEqual(r.records,[replica]);});
test('reject stale, partial, duplicate and unsigned receipts',()=>{for(const bad of [{...receipt,checked_at:new Date(now-9*3600000).toISOString()},{...receipt,deferred:1},{...receipt,eligible:2,attempted:2,verified:2,receipts:[receipt.receipts[0],receipt.receipts[0]]},{...receipt,receipts:[{...receipt.receipts[0],independentReadback:false}]}])assert.throws(()=>validateReceipt(bad,now));});
test('reject tampered signatures or mismatched receipt digest',async()=>{await assert.rejects(recoverPayloadSecondary(receipt,env,fetchFixture(true),now),/recovery mismatch/);await assert.rejects(recoverPayloadSecondary({...receipt,receipts:[{...receipt.receipts[0],digest:'f'.repeat(64)}]},env,fetchFixture(),now),/recovery mismatch/);});
