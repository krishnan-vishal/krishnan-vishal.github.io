import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyWorkloadToken, workloadAudience, createWorkloadHandler } from '../supabase/functions/_shared/gpir-m44-workload.mjs';
const now=Date.now(), sec=Math.floor(now/1000);
const kp=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',kp.publicKey),kid:'fixture-signing-key',alg:'RS256',use:'sig'};
const header={alg:'RS256',typ:'JWT',kid:jwk.kid};
const claims={iss:'https://token.actions.githubusercontent.com',aud:workloadAudience('queue'),
  sub:'repo:krishnan-vishal/krishnan-vishal.github.io:ref:refs/heads/main',
  repository:'krishnan-vishal/krishnan-vishal.github.io',repository_id:'1301143646',repository_owner:'krishnan-vishal',repository_owner_id:'305315560',
  ref:'refs/heads/main',ref_type:'branch',workflow_ref:'krishnan-vishal/krishnan-vishal.github.io/.github/workflows/continuous-intelligence.yml@refs/heads/main',
  runner_environment:'github-hosted',event_name:'schedule',actor_id:'305315560',
  workflow_sha:'a'.repeat(40),run_id:'100',run_attempt:'1',check_run_id:'200',jti:'fixture-unique-token-0001',
  iat:sec-2,nbf:sec-2,exp:sec+298};
async function sign(c=claims,h=header){
  const x=Buffer.from(JSON.stringify(h)).toString('base64url')+'.'+Buffer.from(JSON.stringify(c)).toString('base64url');
  const sig=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',kp.privateKey,new TextEncoder().encode(x));
  return x+'.'+Buffer.from(sig).toString('base64url');
}
const options={keys:async()=>[jwk],now:()=>now};
test('real RSA signatures, exact legacy and immutable subject IDs and separate action audiences',async()=>{
  const signed=await sign();
  const result=await verifyWorkloadToken(signed,'queue',options);
  assert.equal(result.run_id,'100');assert.equal(result.check_run_id,'200');assert.match(result.token_hash,/^[a-f0-9]{64}$/);
  assert.equal(Object.hasOwn(result,'jti'),false);
  const immutable={...claims,sub:'repo:krishnan-vishal@305315560/krishnan-vishal.github.io@1301143646:ref:refs/heads/main'};
  await verifyWorkloadToken(await sign(immutable),'queue',options);
  await verifyWorkloadToken(await sign({...claims,aud:workloadAudience('receipt')}),'receipt',options);
  await assert.rejects(verifyWorkloadToken(signed,'receipt',options));
});
test('ref, repository, owner, wrong workflow, fork, event, runtime, actor, expired and future claims denied',async()=>{
  for(const changes of [{repository_id:'9'},{repository_owner_id:'10'},{repository:'other/repo'},{sub:'repo:other/repo:ref:refs/heads/main'},
    {ref:'refs/heads/other'},{ref_type:'tag'},{event_name:'pull_request'},{event_name:'push'},{runner_environment:'self-hosted'},
    {workflow_ref:'another-workflow'},{event_name:'workflow_dispatch',actor_id:'9'},{exp:sec-1},{iat:sec+90},{nbf:sec+90},{exp:sec+900},
    {iss:'https://elsewhere.example'},{check_run_id:undefined},{jti:'x'}]){
    await assert.rejects(verifyWorkloadToken(await sign({...claims,...changes}),'queue',options));
  }
  await verifyWorkloadToken(await sign({...claims,event_name:'workflow_dispatch'}),'queue',options);
});
test('unsigned, tampered, wrong algorithm, untrusted key references, wrong kid and JWKS failure denied',async()=>{
  const x=await sign(), p=x.split('.');
  const modified=Buffer.from(JSON.stringify({...claims,run_id:'999'})).toString('base64url');
  for(const token of [p[0]+'.'+modified+'.'+p[2],p[0]+'.'+p[1]+'.AA',await sign(claims,{...header,alg:'none'}),await sign(claims,{...header,jku:'https://evil.example'}),await sign(claims,{...header,kid:'unknown'})])
    await assert.rejects(verifyWorkloadToken(token,'queue',options));
  await assert.rejects(verifyWorkloadToken(x,'queue',{...options,keys:async()=>{throw Error('network')}}));
});
const lead={key:'b'.repeat(64),attempt:1,run_id:'123'};
function harness(){
  const rows=[],calls=[];
  const repo={
    queueClaim:async (r,a)=>rows.find(x=>x.run_id===r&&x.run_attempt===a&&x.action==='queue'),
    claim:async row=>{if(rows.some(x=>x.token_hash===row.token_hash||(x.run_id===row.run_id&&x.run_attempt===row.run_attempt&&x.action===row.action)))throw Error('duplicate');rows.push(row);}
  };
  const handler=createWorkloadHandler({repository:()=>{calls.push('repo');return repo},verify:(token,op)=>verifyWorkloadToken(token,op,options),
    action:async payload=>{calls.push(payload.binary_evidence_action);return payload.binary_evidence_action==='queue'?{lead}:{status:'BYTES_VERIFIED_EVIDENCE_ONLY'};}});
  return {handler,rows,calls};
}
async function req(handler,payload,token,method='POST'){
  return handler(new Request('https://example.test/',{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(method==='POST'?{body:JSON.stringify(payload)}:{})}));
}
test('anonymous, forged, unknown actions and oversized payload never reach storage',async()=>{
  const {handler,calls}=harness();
  assert.equal((await req(handler,{binary_evidence_action:'queue'})).status,401);
  assert.equal((await req(handler,{binary_evidence_action:'queue'},'fake')).status,401);
  assert.equal((await req(handler,{binary_evidence_action:'publish'},await sign())).status,400);
  assert.equal((await req(handler,{binary_evidence_action:'queue',other:'x'},await sign())).status,400);
  assert.equal((await req(handler,{binary_evidence_action:'receipt',lead,receipt:{text:'x'.repeat(65000)}},await sign())).status,401);
  assert.equal((await req(handler,{},null,'GET')).status,405);
  assert.deepEqual(calls,[]);
});
test('same run and job must present assigned lead; queue/receipt replay rejected, only evidence disposition returned',async()=>{
  const {handler,rows,calls}=harness();
  const queue=await sign();
  const receipt=await sign({...claims,aud:workloadAudience('receipt'),jti:'fixture-unique-token-0002'});
  const payload={binary_evidence_action:'receipt',lead,receipt:{status:'EXTRACTED'}};
  assert.equal((await req(handler,payload,receipt)).status,403);
  const qr=await req(handler,{binary_evidence_action:'queue'},queue);assert.equal(qr.status,200);assert.deepEqual(await qr.json(),{lead});
  assert.equal((await req(handler,{binary_evidence_action:'queue'},queue)).status,409);
  const freshQueue=await sign({...claims,jti:'fixture-unique-token-0003'});
  assert.equal((await req(handler,{binary_evidence_action:'queue'},freshQueue)).status,409);
  const wrongJob=await sign({...claims,aud:workloadAudience('receipt'),check_run_id:'201',jti:'fixture-unique-token-0004'});
  assert.equal((await req(handler,payload,wrongJob)).status,403);
  assert.equal((await req(handler,{...payload,lead:{...lead,attempt:2}},receipt)).status,403);
  const rr=await req(handler,payload,receipt);assert.equal(rr.status,200);assert.deepEqual(await rr.json(),{status:'BYTES_VERIFIED_EVIDENCE_ONLY'});
  assert.equal((await req(handler,payload,receipt)).status,409);
  assert.equal(rows.length,2);assert.equal(calls.filter(x=>x==='receipt').length,1);
});
test('deployment exception applies only to isolated workload endpoint; private append-only authorization receipts',async()=>{
  const {readFile}=await import('node:fs/promises');
  const load=p=>readFile(new URL('../'+p,import.meta.url),'utf8');
  const workflow=await load('.github/workflows/continuous-intelligence.yml');
  const job=workflow.split('  m44-binary-evidence:')[1];
  assert.match(job,/contents: read\s+id-token: write/);
  assert.doesNotMatch(job,/GPIR_EDGE_FUNCTION_SECRET|SUPABASE_SERVICE_ROLE_KEY|GPIR_SUPABASE_SECRET_KEY/);
  assert.match(job,/env -i PATH=/);
  assert.doesNotMatch(workflow.split('  m44-binary-evidence:')[0],/id-token: write/);
  const gate=await load('supabase/functions/gpir-m44-workload/index.ts');
  assert.match(gate,/createWorkloadHandler/);assert.doesNotMatch(gate,/\.rpc\(|intelligence_raw_ingestion|global_announcements/);
  const existing=await load('supabase/functions/gpir-intelligence-fetch/index.ts');
  assert.match(existing,/auth: \["secret"\]/);
  const sql=await load('supabase/release/m44-workload-oidc.sql');
  assert.match(sql,/enable row level security/);assert.match(sql,/grant select, insert on table public\.gpir_m44_workload_receipts to service_role/);
  assert.match(sql,/primary key\(run_id,run_attempt,action\)/);assert.doesNotMatch(sql,/security definer/i);
});
test('handoff requests action-bound OIDC and never forwards the runner request credential to Supabase',async()=>{
  const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'gpir-oidc-test-'));
  const originalArgv=process.argv,originalFetch=globalThis.fetch;
  const keys=['SUPABASE_URL','ACTIONS_ID_TOKEN_REQUEST_URL','ACTIONS_ID_TOKEN_REQUEST_TOKEN','GITHUB_OUTPUT'];
  const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  try{
    process.env.SUPABASE_URL='https://qlnvhfapctcpzqyuhhth.supabase.co';
    process.env.ACTIONS_ID_TOKEN_REQUEST_URL='https://pipelines.actions.githubusercontent.com/fixture?api-version=2';
    process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN='synthetic-runner-request';
    process.env.GITHUB_OUTPUT=path.join(tmp,'output');
    process.argv=['node','handoff','queue',path.join(tmp,'lead.json')];
    const requests=[];
    globalThis.fetch=async (url,opts)=>{
      requests.push({url:String(url),opts});
      if(requests.length===1)return Response.json({value:'synthetic.workload.jwt'});
      return Response.json({lead:null});
    };
    await import('../scripts/m44/binary-handoff.mjs?fixture');
    assert.equal(requests.length,2);
    assert.equal(new URL(requests[0].url).searchParams.get('audience'),workloadAudience('queue'));
    assert.equal(requests[0].opts.headers.get('Authorization'),'Bearer synthetic-runner-request');
    assert.equal(requests[1].url,'https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-m44-workload');
    assert.equal(requests[1].opts.headers.get('Authorization'),'Bearer synthetic.workload.jwt');
    assert.equal(requests[1].opts.headers.has('apikey'),false);
    assert.equal(requests[1].opts.redirect,'error');
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(tmp,'lead.json'),'utf8')),{lead:null});
  }finally{
    process.argv=originalArgv;globalThis.fetch=originalFetch;
    for(const k of keys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}
    await fs.rm(tmp,{recursive:true,force:true});
  }
});
