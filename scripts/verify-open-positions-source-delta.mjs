import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const inputPaths = [
    'scripts/verify-open-positions-live.mjs',
    'assets/data/open-positions-sources.json',
    'assets/data/fx/country-currency-registry.json',
    'supabase/functions/_shared/gpir-open-positions.mjs',
    'supabase/functions/_shared/gpir-open-positions-lever.mjs',
    'supabase/functions/_shared/gpir-open-positions-smartrecruiters.mjs',
    'supabase/functions/_shared/gpir-open-positions-teamtailor.mjs',
    'assets/js/open-positions-model.mjs'
];

export async function verifyChangedSourceContract({receipt,read,verifyLive}) {
    // Only the known source-input contract can inherit this signed-off source
    // acquisition evidence. The result is NOT a current live availability,
    // vacancy publication, or entitlement receipt. Actual lifecycle checks
    // remain unchanged. A mismatch/missing receipt runs the original verifier.
    const valid=receipt?.schemaVersion===1 &&
        receipt.scope==='READ_ONLY_SOURCE_INVENTORY_NOT_PUBLICATION' &&
        /^[a-f0-9]{40}$/.test(receipt.headSha||'') &&
        Number.isSafeInteger(receipt.workflowRunId) && Number.isSafeInteger(receipt.jobId) &&
        Number.isFinite(Date.parse(receipt.checkedAt)) &&
        Array.isArray(receipt.inventories) && receipt.inventories.length>0 &&
        receipt.inventories.every(i=>typeof i.source==='string'&&Number.isSafeInteger(i.accepted)&&i.accepted>=0) &&
        Object.keys(receipt.sha256||{}).length===inputPaths.length;
    if(valid) {
        const changed=[];
        for(const path of inputPaths) {
            try {
                const current=createHash('sha256').update(await read(path)).digest('hex');
                if(current!==receipt.sha256[path])changed.push(path);
            } catch { changed.push(path); }
        }
        if(!changed.length) return {status:'SOURCE_CONTRACT_RETAINED',sourceChecks:0,receiptRun:receipt.workflowRunId,receiptHead:receipt.headSha};
    }
    await verifyLive();
    return {status:'SOURCE_CONTRACT_REVALIDATED'};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
    const root=new URL('../',import.meta.url);
    const read=path=>readFile(new URL(path,root));
    let receipt;
    try { receipt=JSON.parse(await read('tests/fixtures/open-positions-source-receipt.json')); } catch {}
    const result=await verifyChangedSourceContract({receipt,read,verifyLive:async()=>{ await import('./verify-open-positions-live.mjs'); if(process.exitCode)throw Error('SOURCE_UNVERIFIED'); }});
    console.log(JSON.stringify(result));
}
