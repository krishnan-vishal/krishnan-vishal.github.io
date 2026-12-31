import { createHash, hkdfSync, createPrivateKey, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const base = 'https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1';
const managementUrl = base + '/gpir-reader-rotation';
const readerUrl = base + '/gpir-mcp-parallel';
const audience = 'gpir-reader-rotation-v1';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = token => createHash('sha256').update(token).digest('hex');
const boundedFetch = (fetchImpl,url,opts) => fetchImpl(url,{...opts,redirect:'error',signal:AbortSignal.timeout(15000)});
const allowedRepositories = new Set([
    'krishnan-vishal/krishnan-vishal.github.io',
    'krishnan-vishal/gpir-mcp-gateway'
]);

// Stable, pseudorandom per-operation value. The existing App private key never
// leaves GitHub. Only the digest is sent to the management action; no new
// cryptographic key, persistent plaintext credential or secret store is needed.
export function deriveReplacement(privateKey, id) {
    if (!uuid.test(id || '')) throw Error('ROTATION_ID_INVALID');
    const der = createPrivateKey(privateKey).export({type:'pkcs8',format:'der'});
    try {
        return 'gpir_ca_' + Buffer.from(hkdfSync('sha256',der,Buffer.from('GPIR/reader/rotation/v1'),Buffer.from(id),32)).toString('base64url');
    } finally { der.fill(0); }
}

export function sealForGitHub(token,key) {
    // GitHub requires LibSodium sealed-box ciphertext. Use Ubuntu's existing
    // libsodium via a minimal stdin-only helper; never put secrets in argv.
    const proc=spawnSync('python3',[fileURLToPath(new URL('./seal-reader-secret.py',import.meta.url))],
        {input:JSON.stringify({token,key}),encoding:null,maxBuffer:4096,timeout:10000});
    if (proc.status !== 0 || proc.error || proc.stdout?.length !== Buffer.byteLength(token)+48)
        throw Error('AGENT_ENCRYPTION_FAILED');
    return new Uint8Array(proc.stdout);
}
export function createRotationRuntime({
    env=process.env,fetchImpl=fetch,seal=sealForGitHub,
    repository=env.GPIR_READER_ROTATION_REPOSITORY || 'krishnan-vishal/krishnan-vishal.github.io'
}={}) {
    if (!allowedRepositories.has(repository)) throw Error('REPOSITORY_NOT_AUTHORIZED');
    let rotation=null, revoked=false;
    const pem=()=> {
        const key=env.GPIR_CREDENTIAL_ROTATION_APP_PRIVATE_KEY;
        if (!key) throw Error('APP_AUTH_UNAVAILABLE');
        return key;
    };
    async function oidc() {
        if (!env.ACTIONS_ID_TOKEN_REQUEST_URL || !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) throw Error('OIDC_UNAVAILABLE');
        const url=new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
        // GitHub-managed runner token endpoint, never accept arbitrary user URLs.
        if (url.protocol!=='https:' || !/(^|\.)actions\.githubusercontent\.com$/.test(url.hostname)) throw Error('OIDC_ENDPOINT_INVALID');
        url.searchParams.set('audience',audience);
        const r=await boundedFetch(fetchImpl,url.toString(),{headers:{authorization:'Bearer '+env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}});
        if(!r.ok) throw Error('OIDC_UNAVAILABLE');
        const {value}=await r.json();
        if(typeof value!=='string'||!value||value.length>12000)throw Error('OIDC_UNAVAILABLE');
        return value;
    }
    async function manage(body) {
        const r=await boundedFetch(fetchImpl,managementUrl,{method:'POST',
            headers:{authorization:'Bearer '+await oidc(),'content-type':'application/json'},
            body:JSON.stringify({...body,repository})});
        if(!r.ok)throw Error('ROTATION_MANAGEMENT_WITHHELD');
        return r.json();
    }
    async function callReader(token,tool,args) {
        const id=randomUUID();
        const r=await boundedFetch(fetchImpl,readerUrl,{method:'POST',
            headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json, text/event-stream','mcp-protocol-version':'2025-03-26'},
            body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name:tool,arguments:args}})});
        if(!r.ok)throw Error('READER_TOOL_UNAVAILABLE');
        const value=await r.json();
        if(value.id!==id||value.error||value.result?.isError||value.result?.content?.length!==1||
            value.result.content[0].type!=='text')throw Error('READER_TOOL_UNAVAILABLE');
        return JSON.parse(value.result.content[0].text);
    }
    const runtime={
        async withLease(run) {
            try{return await run()}finally{
                if(rotation) await manage({action:'release',id:rotation.id}).catch(()=>{});
                rotation=null; revoked=false;
            }
        },
        async resumeOrIssue(targetRepository=repository) {
            if(targetRepository!==repository)throw Error('REPOSITORY_NOT_AUTHORIZED');
            const id=randomUUID();
            const proposed=deriveReplacement(pem(),id);
            const result=await manage({action:'begin',id,digest:digest(proposed)});
            if(result.status==='NOT_DUE')return null;
            if(result.status==='BUSY')return result;
            if(result.status!=='ACTIVE'||!uuid.test(result.id||'')||!uuid.test(result.replacementId||'')||
                (result.predecessorId!==null&&!uuid.test(result.predecessorId||''))||
                !Number.isFinite(Date.parse(result.expiresAt))||!/^[a-f0-9]{64}$/.test(result.digest||'')||
                result.repository!==repository) throw Error('ROTATION_STATE_INVALID');
            rotation=result;
            return result;
        },
        async loadReplacement(id) {
            if(!rotation||rotation.id!==id)throw Error('ROTATION_ID_INVALID');
            const value=deriveReplacement(pem(),id);
            if(digest(value)!==rotation.digest)throw Error('ROTATION_KEY_CHANGED');
            return value;
        },
        async verifyReader({replacementId,token}) {
            if(!rotation||rotation.replacementId!==replacementId)throw Error('ROTATION_ID_INVALID');
            if(token!==null) {
                if(digest(token)!==rotation.digest)throw Error('READER_CREDENTIAL_MISMATCH');
                const health=await callReader(token,'get_relay_health',{});
                if(!health||typeof health!=='object')throw Error('READER_HEALTH_INVALID');
                const search=await callReader(token,'search_gpir',{q:'payment',limit:5});
                const rows=Array.isArray(search)?search:search?.records;
                const record=rows?.find(row=>uuid.test(row?.id||''));
                if(!record)throw Error('READER_SEARCH_NO_CANARY');
                const fetched=await callReader(token,'fetch_gpir_record',{id:record.id});
                const item=Array.isArray(fetched)?fetched[0]:fetched?.record||fetched;
                if(item?.id!==record.id)throw Error('READER_FETCH_MISMATCH');
            }
            const result=await manage({action:'receipts',id:rotation.id,phase:token===null?'consumer':'direct'});
            if(!Array.isArray(result.receipts))throw Error('READER_RECEIPTS_UNAVAILABLE');
            if(token===null&&result.receipts.length<3)return null; // no paid/forced AI invocation
            return result.receipts;
        },
        async advance({id,expectedStage,next,auditIds}) {
            if(next==='REVOKED') {
                if(!revoked||expectedStage!=='CONSUMER_VERIFIED')throw Error('READER_REVOCATION_UNCONFIRMED');
                return; // atomic terminal transition already committed by revoke
            }
            const r=await manage({action:'advance',id,expectedStage,next,auditIds});
            if(r.status!=='ADVANCED')throw Error('ROTATION_TRANSITION_UNCONFIRMED');
        },
        async revokePredecessor({id,predecessorId,replacementId}) {
            if(!rotation||rotation.id!==id||rotation.predecessorId!==predecessorId||rotation.replacementId!==replacementId)
                throw Error('ROTATION_ID_INVALID');
            const r=await manage({action:'revoke',id});
            if(r.status!=='REVOKED')throw Error('READER_REVOCATION_UNCONFIRMED');
            revoked=true;
        },
        sealForGitHub:seal
    };
    return runtime;
}
export default createRotationRuntime();
