// Only the approved GitHub-hosted binary worker may use this evidence-only boundary.
// No Supabase credential is accepted from the caller; no publication operation exists here.
import { binaryWorkerAction } from './gpir-binary-worker.mjs';

const ISSUER='https://token.actions.githubusercontent.com';
const JWKS=ISSUER+'/.well-known/jwks';
const REPO='krishnan-vishal/krishnan-vishal.github.io';
const REPO_ID='1301143646', OWNER_ID='305315560';
const REF='refs/heads/main';
const WORKFLOW=REPO+'/.github/workflows/continuous-intelligence.yml@'+REF;
const SUBJECTS=new Set(['repo:'+REPO+':ref:'+REF,
    'repo:krishnan-vishal@'+OWNER_ID+'/krishnan-vishal.github.io@'+REPO_ID+':ref:'+REF]);
const enc=new TextEncoder(), dec=new TextDecoder('utf-8',{fatal:true});
const LIMIT=64_000;
const asId=v=>{const id=typeof v==='string'?v:Number.isSafeInteger(v)?String(v):'';return /^[1-9][0-9]{0,19}$/.test(id)?id:null;};
const hash=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(text))),b=>b.toString(16).padStart(2,'0')).join('');
const validObject=v=>v&&typeof v==='object'&&!Array.isArray(v);
const fail=()=>{throw Error('WORKLOAD_AUTH_DENIED');};
const b64=s=>{
    if(typeof s!=='string'||!s.length||!/^[A-Za-z0-9_-]+$/.test(s))fail();
    return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
};
export const workloadAudience=action=>'gpir-m44-binary:'+action;
export async function readBoundedJson(request, limit=LIMIT) {
    const length=request.headers.get('content-length');
    if(length!==null&&(!/^\d+$/.test(length)||Number(length)>limit))throw Error('BODY_LIMIT');
    const reader=request.body?.getReader();if(!reader)throw Error('BODY_REQUIRED');
    const chunks=[];let total=0;
    try {
        for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;
            if(total>limit)throw Error('BODY_LIMIT');chunks.push(value);}
    } finally {void reader.cancel().catch(()=>{});reader.releaseLock();}
    const bytes=new Uint8Array(total);let offset=0;for(const part of chunks){bytes.set(part,offset);offset+=part.length;}
    const value=JSON.parse(dec.decode(bytes));if(!validObject(value))throw Error('BODY_INVALID');return value;
}
let cachedKeys=null, cacheUntil=0;
async function trustedKeys() {
    if(cachedKeys&&Date.now()<cacheUntil)return cachedKeys;
    const r=await fetch(JWKS,{redirect:'error',signal:AbortSignal.timeout(5000),headers:{Accept:'application/json'}});
    if(!r.ok||r.url!==JWKS)fail();
    const data=await readBoundedJson(r,64_000);
    if(!Array.isArray(data.keys)||data.keys.length<1||data.keys.length>20)fail();
    cachedKeys=data.keys;cacheUntil=Date.now()+300_000;return cachedKeys;
}
export async function verifyWorkloadToken(token,action,{keys=trustedKeys,now=()=>Date.now()}={}) {
    if(!['queue','receipt'].includes(action)||typeof token!=='string'||token.length>12000)fail();
    const parts=token.split('.');if(parts.length!==3)fail();
    const header=JSON.parse(dec.decode(b64(parts[0]))), claims=JSON.parse(dec.decode(b64(parts[1])));
    if(!validObject(header)||!validObject(claims)||header.alg!=='RS256'||header.typ!=='JWT'||
        typeof header.kid!=='string'||! /^[A-Za-z0-9._-]{1,180}$/.test(header.kid)||
        Object.keys(header).some(k=>!['alg','kid','typ','x5t','x5t#S256'].includes(k)))fail();
    const t=Math.floor(now()/1000);
    if(claims.iss!==ISSUER||claims.aud!==workloadAudience(action)||!SUBJECTS.has(claims.sub)||
       claims.repository!==REPO||asId(claims.repository_id)!==REPO_ID||asId(claims.repository_owner_id)!==OWNER_ID||
       claims.repository_owner!=='krishnan-vishal'||claims.ref!==REF||claims.ref_type!=='branch'||
       claims.workflow_ref!==WORKFLOW||claims.runner_environment!=='github-hosted'||
       !['schedule','workflow_dispatch'].includes(claims.event_name)||
       (claims.event_name==='workflow_dispatch'&&asId(claims.actor_id)!==OWNER_ID)||
       !/^[a-f0-9]{40}$/.test(claims.workflow_sha||'')||!asId(claims.run_id)||!asId(claims.run_attempt)||
       !asId(claims.check_run_id)||! /^[A-Za-z0-9._-]{16,180}$/.test(claims.jti||'')||
       ![claims.iat,claims.nbf,claims.exp].every(Number.isSafeInteger)||
       claims.iat>t+30||claims.iat<t-600||claims.nbf>t+30||claims.exp<=t||
       claims.exp-claims.iat>600||claims.exp<=claims.iat||claims.nbf>claims.exp)fail();
    // Claims above are only a rejection prefilter. No caller is trusted until signature verification.
    const found=(await keys()).filter(k=>k.kid===header.kid&&k.kty==='RSA'&&(!k.alg||k.alg==='RS256')&&(!k.use||k.use==='sig'));
    if(found.length!==1)fail();
    const key=await crypto.subtle.importKey('jwk',found[0],{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    if(key.algorithm.modulusLength<2048||!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,b64(parts[2]),enc.encode(parts[0]+'.'+parts[1])))fail();
    return {run_id:asId(claims.run_id),run_attempt:asId(claims.run_attempt),check_run_id:asId(claims.check_run_id),
        workflow_sha:claims.workflow_sha,token_hash:await hash(claims.jti)};
}
const reply=(result,status=200)=>Response.json(result,{status,headers:{'Cache-Control':'no-store'}});
export function createWorkloadHandler({repository, verify=verifyWorkloadToken, action= binaryWorkerAction}){
    return async req=>{
        if(req.method!=='POST')return reply({error:'METHOD_NOT_ALLOWED'},405);
        const bearer=req.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_.-]{1,12000})$/);
        if(!bearer)return reply({error:'WORKLOAD_AUTH_DENIED'},401);
        if(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')return reply({error:'BODY_INVALID'},400);
        let payload, identity;
        try{
            payload=await readBoundedJson(req);
            const op=payload.binary_evidence_action;
            if(!['queue','receipt'].includes(op)||Object.keys(payload).some(k=>!(op==='queue'?['binary_evidence_action']:['binary_evidence_action','lead','receipt']).includes(k)))return reply({error:'ACTION_INVALID'},400);
            identity=await verify(bearer[1],op);
        }catch{return reply({error:'WORKLOAD_AUTH_DENIED'},401);}
        try{
            const repo=repository();
            const op=payload.binary_evidence_action;
            if(op==='queue'){
                if(await repo.queueClaim(identity.run_id,identity.run_attempt))return reply({error:'WORKLOAD_ALREADY_ASSIGNED'},409);
                const result=await action({binary_evidence_action:'queue'},repo);
                const l=result.lead;
                await repo.claim({...identity,action:op,lead_key:l?.key??null,lead_attempt:l?.attempt??null,ingestion_run_id:l?.run_id??null});
                return reply({lead:l??null});
            }
            const l=payload.lead;
            const claimed=await repo.queueClaim(identity.run_id,identity.run_attempt);
            if(!claimed||!claimed.lead_key||claimed.check_run_id!==identity.check_run_id||
                claimed.workflow_sha!==identity.workflow_sha||claimed.lead_key!==l?.key||
                claimed.lead_attempt!==l?.attempt||claimed.ingestion_run_id!==l?.run_id)return reply({error:'LEAD_NOT_ASSIGNED'},403);
            await repo.claim({...identity,action:op,lead_key:claimed.lead_key,lead_attempt:claimed.lead_attempt,ingestion_run_id:claimed.ingestion_run_id});
            const result=await action(payload,repo);
            return reply({status:result.status});
        }catch{return reply({error:'WORKLOAD_WITHHELD'},409);}
    };
}
