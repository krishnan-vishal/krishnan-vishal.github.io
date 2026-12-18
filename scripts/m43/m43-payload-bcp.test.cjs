'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {validateReceipt,packageVerifiedReceipt}=require('./m43-payload-bcp.cjs');
const now=Date.now(),publicationId='VK-GPIR-P-000000000094-3';
const receipt={checked_at:new Date(now).toISOString(),source_run_id:'123456',eligible:1,attempted:1,verified:1,deferred:0,canary:'VERIFIED',receipts:[{publicationId,fingerprint:'a'.repeat(64),digest:'b'.repeat(64),status:'VERIFIED',independentReadback:true}]};
test('archive existing BCP evidence without secondary credentials or network calls',()=>{
 assert.deepEqual(validateReceipt(receipt,now),receipt);
 const result=packageVerifiedReceipt(receipt,now);
 assert.deepEqual(result.receipt,receipt);
 assert.equal(result.scope,'EXISTING_VERIFICATION_EVIDENCE_ONLY');
 assert.equal(result.source,'M44 payload-bcp-reconciliation');
 assert.equal(Object.hasOwn(result,'records'),false);
});
test('reject stale, partial, duplicate or unverified evidence',()=>{
 for(const bad of [{...receipt,checked_at:new Date(now-9*3600000).toISOString()},{...receipt,deferred:1},{...receipt,eligible:2,attempted:2,verified:2,receipts:[receipt.receipts[0],receipt.receipts[0]]},{...receipt,receipts:[{...receipt.receipts[0],independentReadback:false}]}])assert.throws(()=>packageVerifiedReceipt(bad,now),/Invalid or stale/);
});
test('reject missing workflow provenance and invalid digest',()=>{
 for(const bad of [{...receipt,source_run_id:''},{...receipt,receipts:[{...receipt.receipts[0],digest:'invalid'}]}])assert.throws(()=>packageVerifiedReceipt(bad,now),/Invalid or stale/);
});
