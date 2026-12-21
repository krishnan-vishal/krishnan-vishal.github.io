// Trusted queue/receipt steps only. The parser never receives a workload token.
import fs from 'node:fs';
import { workloadAudience } from '../../supabase/functions/_shared/gpir-m44-workload.mjs';
const [mode,path]=process.argv.slice(2);
if(!['queue','receipt'].includes(mode)||!path)throw Error('INVALID_MODE');
const base=process.env.SUPABASE_URL;
const requestUrl=process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
const requestToken=process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
if(!base||!requestUrl||!requestToken)throw Error('WORKLOAD_OIDC_UNAVAILABLE');
const u=new URL(base), oidc=new URL(requestUrl);
if(u.origin!=='https://qlnvhfapctcpzqyuhhth.supabase.co'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('BACKEND_ORIGIN_INVALID');
if(oidc.protocol!=='https:'||!oidc.hostname.endsWith('.actions.githubusercontent.com')||oidc.username||oidc.password||oidc.port||oidc.hash)throw Error('OIDC_ORIGIN_INVALID');
oidc.searchParams.set('audience',workloadAudience(mode));
const tokenResponse=await fetch(oidc,{redirect:'error',signal:AbortSignal.timeout(10000),headers:new Headers([['Authorization','Bearer '+requestToken]])});
if(!tokenResponse.ok)throw Error('WORKLOAD_OIDC_WITHHELD_'+tokenResponse.status);
const {value:token}=await tokenResponse.json();
if(typeof token!=='string'||token.length>12000||! /^[A-Za-z0-9_.-]+$/.test(token))throw Error('WORKLOAD_TOKEN_INVALID');
const request=mode==='queue'?{binary_evidence_action:'queue'}:
  {...JSON.parse(fs.readFileSync(path,'utf8')),binary_evidence_action:'receipt'};
const headers=new Headers();
headers.set('Authorization','Bearer '+token);
headers.set('Content-Type','application/json');
const response=await fetch(new URL('/functions/v1/gpir-m44-workload',u),{method:'POST',redirect:'error',
  signal:AbortSignal.timeout(30000),headers,body:JSON.stringify(request)});
if(!response.ok)throw Error('GOVERNED_BACKEND_WITHHELD_'+response.status);
const result=await response.json();
if(mode==='queue'){
  if(!Object.hasOwn(result,'lead') || (result.lead!==null&&typeof result.lead!=='object'))throw Error('QUEUE_CONTRACT_UNAVAILABLE');
  fs.writeFileSync(path,JSON.stringify(result),{mode:0o600,flag:'wx'});
  if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,'has_lead='+Boolean(result.lead)+'\n'+'has_media='+Boolean(result.lead&&['mp3','mp4','m4a','wav','webm','mkv','ogg'].includes(result.lead.format))+'\n');
  process.stdout.write(result.lead?'M44 private eligible lead assigned\n':'M44 no eligible private leads\n');
} else {
  if(!['ALREADY_RECORDED','DEFERRED','BYTES_VERIFIED_EVIDENCE_ONLY'].includes(result.status))throw Error('RECEIPT_INVALID');
  process.stdout.write('M44 private evidence disposition: '+result.status+'\n');
}
