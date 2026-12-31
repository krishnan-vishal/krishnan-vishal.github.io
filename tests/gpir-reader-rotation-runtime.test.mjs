import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync, sign, createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { verifyRotationOidc, createRotationHandler, rotationAudience } from '../supabase/functions/_shared/gpir-reader-rotation-oidc.mjs';
import { createRotationRuntime, deriveReplacement, sealForGitHub } from '../scripts/reader-rotation-runtime.mjs';
import { rotateReaderCredential } from '../scripts/rotate-reader-credential.mjs';

const now=Date.parse('2026-12-23T10:00:00Z');
const seconds=now/1000;
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const pem=privateKey.export({type:'pkcs8',format:'pem'});
const jwk={...publicKey.export({format:'jwk'}),kid:'fixture-kid',alg:'RS256',use:'sig'};
const repo='krishnan-vishal/krishnan-vishal.github.io';
const gateway='krishnan-vishal/gpir-mcp-gateway';
const sha='a'.repeat(40);
const claims={
    iss:'https://token.actions.githubusercontent.com',aud:rotationAudience,
    sub:'repo:krishnan-vishal@305315560/krishnan-vishal.github.io@1301143646:environment:gpir-oidc-verification',
    repository:repo,repository_id:'1301143646',repository_owner:'krishnan-vishal',repository_owner_id:'305315560',
    environment:'gpir-oidc-verification',ref:'refs/heads/main',ref_type:'branch',
    workflow_ref:repo+'/.github/workflows/m40-contentful-editorial-draft-handoff.yml@refs/heads/main',
    workflow_sha:sha,sha,runner_environment:'github-hosted',event_name:'schedule',actor_id:'305315560',
    run_id:'1234',run_attempt:'1',jti:'fixture-oidc-jti-12345',iat:seconds,nbf:seconds,exp:seconds+300
};
function jwt(overrides={}) {
    const parts=[{alg:'RS256',typ:'JWT',kid:'fixture-kid'},{...claims,...overrides}].map(v=>Buffer.from(JSON.stringify(v)).toString('base64url')).join('.');
    return parts+'.'+sign('RSA-SHA256',Buffer.from(parts),privateKey).toString('base64url');
}
const options={keys:async()=>[jwk],now:()=>now};
test('signed workflow/environment/repository main and audience are required',async()=>{
    assert.equal((await verifyRotationOidc(jwt(),options)).run,'1234:1');
    assert.equal((await verifyRotationOidc(jwt({event_name:'workflow_dispatch'}),options)).replayHash.length,64);
    for(const override of [{aud:'gpir-m44-binary:queue'},{environment:'other'},{ref:'refs/heads/feature'},
        {repository_id:'999'},{event_name:'pull_request'},{workflow_ref:repo+'/other@refs/heads/main'},
        {runner_environment:'self-hosted'},{exp:seconds},{event_name:'workflow_dispatch',actor_id:'999'}])
        await assert.rejects(verifyRotationOidc(jwt(override),options),/ROTATION_AUTH_DENIED/);
    const value=jwt();await assert.rejects(verifyRotationOidc(value.slice(0,-5)+'aaaaa',options),/ROTATION_AUTH_DENIED/);
});
test('handler permits only defined management actions after OIDC authorization',async()=>{
    let called=0;
    const handle=createRotationHandler({verify:t=>verifyRotationOidc(t,options),perform:async args=>{called++;assert.equal(args.p_run,'1234:1');return {status:'NOT_DUE'};}});
    const request=(bearer,body)=>new Request('https://example.test',{method:'POST',headers:{authorization:'Bearer '+bearer,'content-type':'application/json'},body:JSON.stringify(body)});
    const good={action:'begin',id:randomUUID(),digest:'a'.repeat(64),repository:repo};
    assert.equal((await handle(request('opaque-reader-token',good))).status,401);
    assert.equal((await handle(request(jwt({aud:'incorrect'}),good))).status,401);
    assert.equal((await handle(request(jwt(),{...good,actor:'arbitrary'}))).status,400);
    assert.equal(called,0);
    assert.equal((await handle(request(jwt(),good))).status,200);
    assert.equal(called,1);
    assert.equal((await handle(request(jwt(),{...good,repository:'krishnan-vishal/other'}))).status,400);
    assert.equal(called,1);
});
test('replacement derivation is stable, distinct per rotation and sealed with actual LibSodium',()=>{
    const id=randomUUID(),token=deriveReplacement(pem,id);
    assert.equal(token,deriveReplacement(pem,id));assert.notEqual(token,deriveReplacement(pem,randomUUID()));
    const keyPair=spawnSync('python3',['-c',[
        'import ctypes, ctypes.util, base64, json',
        's=ctypes.cdll.LoadLibrary(ctypes.util.find_library("sodium")); assert s.sodium_init() >= 0',
        'pk=ctypes.create_string_buffer(32); sk=ctypes.create_string_buffer(32); assert s.crypto_box_keypair(pk,sk)==0',
        'print(json.dumps([base64.b64encode(pk.raw).decode(),base64.b64encode(sk.raw).decode()]))'
    ].join('\n')],{encoding:'utf8'});
    assert.equal(keyPair.status,0);
    const [pub,priv]=JSON.parse(keyPair.stdout);
    const encrypted=sealForGitHub(token,pub);
    const open=spawnSync('python3',['-c',[
        'import ctypes,ctypes.util,base64,json,sys',
        's=ctypes.cdll.LoadLibrary(ctypes.util.find_library("sodium")); assert s.sodium_init() >= 0',
        'v=json.load(sys.stdin); b=base64.b64decode(v[0]); pk=base64.b64decode(v[1]); sk=base64.b64decode(v[2]); out=ctypes.create_string_buffer(len(b)-48)',
        's.crypto_box_seal_open.argtypes=[ctypes.c_void_p,ctypes.c_void_p,ctypes.c_ulonglong,ctypes.c_void_p,ctypes.c_void_p]',
        'assert s.crypto_box_seal_open(out,b,len(b),pk,sk)==0; sys.stdout.buffer.write(out.raw)'
    ].join('\n')],{input:JSON.stringify([Buffer.from(encrypted).toString('base64'),pub,priv]),encoding:'utf8'});
    assert.equal(open.status,0);assert.equal(open.stdout,token);
});
test('real runtime binding runs three direct probes, updates once and waits for actual consumer evidence',async()=>{
    const actors=[randomUUID(),randomUUID()],record=randomUUID();
    const toolNames=['get_relay_health','search_gpir','fetch_gpir_record'];
    let journal=null, hasConsumer=false, probes=0, writes=0, revokes=0, secretReads=0;
    const fakeFetch=async(url,opts)=>{
        const u=new URL(url);
        if(u.hostname==='fixture.actions.githubusercontent.com') {
            assert.equal(u.searchParams.get('audience'),rotationAudience);return Response.json({value:'fixture-oidc'});
        }
        if(u.pathname.endsWith('/gpir-reader-rotation')){
            assert.equal(opts.headers.authorization,'Bearer fixture-oidc');
            const b=JSON.parse(opts.body);
            assert.equal(b.repository,repo);
            switch(b.action){
                case 'begin':
                    if(!journal)journal={status:'ACTIVE',id:b.id,repository:b.repository,replacementId:actors[1],predecessorId:actors[0],digest:b.digest,stage:'ISSUED',expiresAt:new Date(now+3600000).toISOString()};
                    return Response.json(journal);
                case 'receipts': return Response.json({receipts:b.phase==='consumer'&&!hasConsumer?[]:toolNames.map(tool=>({tool,credentialId:actors[1],ok:true,auditId:randomUUID()}))});
                case 'advance':assert.equal(journal.stage,b.expectedStage);journal.stage=b.next;return Response.json({status:'ADVANCED'});
                case 'revoke':assert.equal(journal.stage,'CONSUMER_VERIFIED');revokes++;journal.stage='REVOKED';return Response.json({status:'REVOKED'});
                case 'release':return Response.json({status:'RELEASED'});
            }
        }
        if(u.pathname.endsWith('/gpir-mcp-parallel')){
            probes++;
            assert.equal(createHash('sha256').update(opts.headers.authorization.slice(7)).digest('hex'),journal.digest);
            const b=JSON.parse(opts.body),data=b.params.name==='get_relay_health'?{ok:true}:b.params.name==='search_gpir'?[{id:record}]:{record:{id:record}};
            return Response.json({id:b.id,result:{content:[{type:'text',text:JSON.stringify(data)}]}});
        }
        if(u.pathname.endsWith('/public-key'))return Response.json({key:Buffer.alloc(32).toString('base64'),key_id:'fixture-key'});
        if(opts.method==='PUT'){writes++;assert.ok(!opts.body.includes('gpir_ca_'));return new Response(null,{status:204});}
        secretReads++;
        return Response.json({
            name:'COPILOT_MCP_GPIR_READER_TOKEN',
            updated_at:secretReads===1?'2026-12-23T09:00:00Z':'2026-12-23T10:01:00Z'
        });
    };
    const runtime=createRotationRuntime({env:{GPIR_CREDENTIAL_ROTATION_APP_PRIVATE_KEY:pem,ACTIONS_ID_TOKEN_REQUEST_URL:'https://fixture.actions.githubusercontent.com/token',ACTIONS_ID_TOKEN_REQUEST_TOKEN:'fixture'},fetchImpl:fakeFetch,seal:t=>new Uint8Array(t.length+48)});
    runtime.getInstallationToken=async()=>'fixture-installation';
    assert.deepEqual(await rotateReaderCredential(runtime,fakeFetch,()=>now),{
        repository:repo,status:'WAITING_CONSUMER',
        secret:{name:'COPILOT_MCP_GPIR_READER_TOKEN',updatedAt:'2026-12-23T10:01:00Z'}
    });
    assert.deepEqual([probes,writes,revokes],[3,1,0]);
    assert.deepEqual(await rotateReaderCredential(runtime,fakeFetch,()=>now),{
        repository:repo,status:'WAITING_CONSUMER',secret:null
    });
    assert.deepEqual([probes,writes,revokes],[3,1,0]);
    hasConsumer=true;
    assert.deepEqual(await rotateReaderCredential(runtime,fakeFetch,()=>now),{repository:repo,status:'ROTATED',secret:null});
    assert.deepEqual([probes,writes,revokes],[3,1,1]);
});

test('rotation client binds each management request to one approved repository',async()=>{
    const requests=[];
    const runtime=createRotationRuntime({
        repository:gateway,
        env:{GPIR_CREDENTIAL_ROTATION_APP_PRIVATE_KEY:pem,ACTIONS_ID_TOKEN_REQUEST_URL:'https://fixture.actions.githubusercontent.com/token',ACTIONS_ID_TOKEN_REQUEST_TOKEN:'fixture'},
        fetchImpl:async(url,opts)=>{
            if(new URL(url).hostname==='fixture.actions.githubusercontent.com')return Response.json({value:'fixture-oidc'});
            requests.push(JSON.parse(opts.body));
            return Response.json({status:'NOT_DUE'});
        }
    });
    await runtime.withLease(()=>runtime.resumeOrIssue());
    assert.equal(requests[0].repository,gateway);
    assert.throws(()=>createRotationRuntime({repository:'krishnan-vishal/other'}),/REPOSITORY_NOT_AUTHORIZED/);
});
