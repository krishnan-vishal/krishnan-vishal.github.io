import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stageRawRecord,scopedStagingUrl} from '../supabase/functions/_shared/gpir-m31-stage-raw.mjs';
const id='11111111-1111-4111-8111-111111111111';
test('RAW adapter returns staging identity without exposing privileged insert API', async()=>{
 const record={source_id:'fixture',ingestion_status:'RAW',content_hash:'fixture'};
 const insert=async(input)=>{assert.deepEqual(input,record);return id};
 assert.equal(await stageRawRecord(insert,record),id);
});
test('rejects processed, overridden ID and rejection state before calling RPC',async()=>{
 for(const record of [{ingestion_status:'PROCESSED'},{ingestion_status:'RAW',id},{ingestion_status:'RAW',rejection_reason:null}]){
  await assert.rejects(stageRawRecord(()=>assert.fail('unexpected RPC'),record),/M31_RAW_INPUT_REJECTED/);
 }
});
test('RPC failure and invalid response fail closed',async()=>{
 for(const insert of [async()=>{throw Error('sensitive detail')},async()=>null,async()=>'bad']) await assert.rejects(stageRawRecord(insert,{ingestion_status:'RAW'}),/M31_RAW_STAGE_FAILED/);
 await assert.rejects(stageRawRecord(async()=>{throw {code:'PT429'}},{ingestion_status:'RAW'}),/M31_RAW_QUOTA_EXCEEDED/);
});
test('standard acquisition preserves processor handshake and two deterministic reference paths',()=>{
 const source=readFileSync(new URL('../supabase/functions/gpir-intelligence-fetch/index.ts',import.meta.url),'utf8');
 assert.match(source,/rawId = await stageRawRecord\(restrictedRawInsert, \{ \.\.\.rawRecord, ingestion_run_id: runId \}\)/);
 assert.match(source,/rpc\("gpir_process_raw_record", \{ p_raw_id: rawId \}\)/);
 assert.equal((source.match(/\.from\("intelligence_raw_ingestion"\)\.insert\(pending\)/g)||[]).length,2);
 assert.doesNotMatch(source,/\.insert\(\{ \.\.\.rawRecord, ingestion_run_id: runId \}\)/);
});
test('scoped URL rejects privileged users, wrong projects and query overrides',()=>{
 const p='https://qlnvhfapctcpzqyuhhth.supabase.co';
 const good='postgresql://gpir_m31_stage_client:fixture@db.qlnvhfapctcpzqyuhhth.supabase.co:5432/postgres';
 assert.equal(scopedStagingUrl(good,p),good);
 for(const v of [undefined,good.replace('gpir_m31_stage_client','postgres'),good.replace('qlnvhfapctcpzqyuhhth','aaaaaaaaaaaaaaaaaaaa'),good+'?sslmode=disable'])
  assert.throws(()=>scopedStagingUrl(v,p),/M31_SCOPED_CREDENTIAL_REQUIRED/);
});

test('runtime uses text binding before JSONB cast to avoid a double-encoded JSON string',()=>{
 const source=readFileSync(new URL('../supabase/functions/gpir-intelligence-fetch/index.ts',import.meta.url),'utf8');
 assert.ok(source.includes('gpir_m31_private.insert_raw(${JSON.stringify(record)}::text::jsonb)'));
 assert.ok(!source.includes('gpir_m31_private.insert_raw(${JSON.stringify(record)}::jsonb)'));
});
