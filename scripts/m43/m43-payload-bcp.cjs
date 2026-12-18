'use strict';
// The M44 reconciliation job owns secondary recovery tests. M43 archives its
// successful existing receipt; it never calls the secondary provider again.
const SHA=/^[a-f0-9]{64}$/;
const ID=/^VK-GPIR-P-[0-9]{12}-[0-9]$/;
function validateReceipt(r,now=Date.now()){
 if(!r||!Number.isSafeInteger(r.eligible)||r.eligible<1||r.eligible>600||r.attempted!==r.eligible||r.verified!==r.eligible||r.deferred!==0||r.canary!=='VERIFIED'||
 !Number.isFinite(Date.parse(r.checked_at))||now-Date.parse(r.checked_at)>8*3600000||Date.parse(r.checked_at)>now+300000||
 !Array.isArray(r.receipts)||r.receipts.length!==r.eligible||r.receipts.some(p=>!p||!ID.test(p.publicationId)||p.status!=='VERIFIED'||p.independentReadback!==true||!SHA.test(p.fingerprint)||!SHA.test(p.digest))||
 new Set(r.receipts.map(p=>p.publicationId)).size!==r.eligible||typeof r.source_run_id!=='string'||!/^[1-9][0-9]*$/.test(r.source_run_id))throw Error('Invalid or stale Payload BCP receipt');
 return r;
}
function packageVerifiedReceipt(receipt,now=Date.now()){
 validateReceipt(receipt,now);
 return {format:'GPIR-M43-PAYLOAD-SECONDARY-RECEIPT-v1',source:'M44 payload-bcp-reconciliation',scope:'EXISTING_VERIFICATION_EVIDENCE_ONLY',receipt};
}
module.exports={validateReceipt,packageVerifiedReceipt};
