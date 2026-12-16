import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stageRawRecord} from '../supabase/functions/_shared/gpir-m31-stage-raw.mjs';
const id='11111111-1111-4111-8111-111111111111';
test('RAW adapter returns staging identity without exposing privileged insert API', async()=>{
 const record={source_id:'fixture',ingestion_status:'RAW',content_hash:'fixture'};
 const client={rpc:async(name,args)=>{assert.equal(name,'gpir_m31_stage_raw');assert.deepEqual(args,{p_record:record});return {data:id,error:null}}};
 assert.equal(await stageRawRecord(client,record),id);
});
test('rejects processed, overridden ID and rejection state before calling RPC',async()=>{
 for(const record of [{ingestion_status:'PROCESSED'},{ingestion_status:'RAW',id},{ingestion_status:'RAW',rejection_reason:null}]){
  await assert.rejects(stageRawRecord({rpc:()=>assert.fail('unexpected RPC')},record),/M31_RAW_INPUT_REJECTED/);
 }
});
test('RPC failure and invalid response fail closed',async()=>{
 for(const result of [{error:{message:'sensitive detail'}},{data:null},{data:'bad'}]) await assert.rejects(stageRawRecord({rpc:async()=>result},{ingestion_status:'RAW'}),/M31_RAW_STAGE_FAILED/);
});
test('standard acquisition preserves processor handshake and two deterministic reference paths',()=>{
 const source=readFileSync(new URL('../supabase/functions/gpir-intelligence-fetch/index.ts',import.meta.url),'utf8');
 assert.match(source,/rawId = await stageRawRecord\(ctx.supabaseAdmin, \{ \.\.\.rawRecord, ingestion_run_id: runId \}\)/);
 assert.match(source,/rpc\("gpir_process_raw_record", \{ p_raw_id: rawId \}\)/);
 assert.equal((source.match(/\.from\("intelligence_raw_ingestion"\)\.insert\(pending\)/g)||[]).length,2);
 assert.doesNotMatch(source,/\.insert\(\{ \.\.\.rawRecord, ingestion_run_id: runId \}\)/);
});
