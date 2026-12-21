// Trusted workflow steps only; never run a parser with the function secret.
import fs from 'node:fs';
const [mode,path]=process.argv.slice(2);
const base=process.env.SUPABASE_URL, secret=process.env.GPIR_EDGE_FUNCTION_SECRET;
if(!base||!secret)throw Error('EXISTING_GOVERNED_CREDENTIAL_UNAVAILABLE');
const u=new URL(base);
if(u.protocol!=='https:'||!u.hostname.endsWith('.supabase.co')||u.username||u.password||u.port||u.pathname!=='/'||u.search||u.hash)throw Error('BACKEND_ORIGIN_INVALID');
const request=mode==='queue'?{binary_evidence_action:'queue'}:
  mode==='receipt'?{binary_evidence_action:'receipt',...JSON.parse(fs.readFileSync(path,'utf8'))}:null;
if(!request)throw Error('INVALID_MODE');
const headers=new Headers();
headers.set('apikey',secret);
headers.set('Authorization','Bearer '+secret);
headers.set('Content-Type','application/json');
const response=await fetch(new URL('/functions/v1/gpir-intelligence-fetch',u),{method:'POST',redirect:'error',
  signal:AbortSignal.timeout(30000),headers,
  body:JSON.stringify(request)});
if(!response.ok)throw Error('GOVERNED_BACKEND_WITHHELD_'+response.status);
const result=await response.json();
if(mode==='queue'){
  if(!Object.hasOwn(result,'lead') || (result.lead!==null&&typeof result.lead!=='object'))throw Error('QUEUE_CONTRACT_UNAVAILABLE');
  fs.writeFileSync(path,JSON.stringify(result),{mode:0o600,flag:'wx'});
  if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,'has_lead='+Boolean(result.lead)+'\n'+'has_media='+Boolean(result.lead&&['mp3','mp4','m4a','wav','webm','mkv','ogg'].includes(result.lead.format))+'\n');
} else {
  if(!['ALREADY_RECORDED','DEFERRED','BYTES_VERIFIED_EVIDENCE_ONLY'].includes(result.status))throw Error('RECEIPT_INVALID');
  process.stdout.write('M44 private evidence disposition: '+result.status+'\n');
}
