'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const folder = '1xuLLW2zCn_IRreNwBdQRuETzAcLDmgKz';
const scope = 'https://www.googleapis.com/auth/drive.file';
function seal(bytes,key){ const iv=crypto.randomBytes(12); const c=crypto.createCipheriv('aes-256-gcm',key,iv); return Buffer.concat([Buffer.from('GPIR1'),iv,c.update(bytes),c.final(),c.getAuthTag()]); }
function open(bytes,key){ if(bytes.length<33 || bytes.subarray(0,5).toString()!=='GPIR1') throw Error('Invalid archive'); const d=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(5,17)); d.setAuthTag(bytes.subarray(-16)); return Buffer.concat([d.update(bytes.subarray(17,-16)),d.final()]); }
const driveReasons = new Set(['invalid_grant','invalid_request','unauthorized_client','invalid_client',
 'badRequest','invalidArgument','notFound','insufficientPermissions','forbidden','storageQuotaExceeded',
 'userRateLimitExceeded','rateLimitExceeded','dailyLimitExceeded','backendError']);
async function checked(url,options={},fetchImpl=fetch){
 const target=new URL(url);
 const operation=target.hostname==='oauth2.googleapis.com'?'DRIVE_OAUTH_REFRESH':
  target.searchParams.has('upload_id')?'DRIVE_RESUMABLE_PUT':
  target.searchParams.has('uploadType')?'DRIVE_UPLOAD_INIT':
  target.searchParams.has('alt')?'DRIVE_DOWNLOAD':
  target.searchParams.has('q')?'DRIVE_LIST':'DRIVE_FOLDER_READ';
 const r=await fetchImpl(url,{...options,redirect:'error',signal:AbortSignal.timeout(120000)});
 if(!r.ok){
  const response=await r.json().catch(()=>null);
  const reason=response?.error?.errors?.[0]?.reason || response?.error;
  const error=Error('Remote request failed: HTTP '+r.status+' operation='+operation+
   ' reason='+(driveReasons.has(reason)?reason:'UNKNOWN'));
  error.archiveOperation=operation;error.archiveHttpStatus=r.status;
  error.archiveReason=driveReasons.has(reason)?reason:'UNKNOWN';
  throw error;
 }
 return r;
}
// Drive permits multipart upload only for files up to 5 MB. M43 uses 16 MiB
// encrypted chunks: upload larger sealed blobs through the SAME Drive folder
// and credential using the existing Drive v3 resumable protocol.
const MULTIPART_LIMIT=5*1000*1000;
async function uploadEncrypted(sealed,metadata,headers,fetchImpl=fetch){
 const endpoint='https://www.googleapis.com/upload/drive/v3/files';
 if(sealed.length<=MULTIPART_LIMIT){
  const boundary=crypto.randomBytes(24).toString('hex');
  const body=Buffer.concat([
   Buffer.from('--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(metadata)+'\r\n--'+boundary+'\r\nContent-Type: application/octet-stream\r\n\r\n'),
   sealed,
   Buffer.from('\r\n--'+boundary+'--\r\n')
  ]);
  return (await checked(endpoint+'?uploadType=multipart&fields=id',{
   method:'POST',headers:{...headers,'content-type':'multipart/related; boundary='+boundary},body
  },fetchImpl)).json();
 }
 const initiated=await checked(endpoint+'?uploadType=resumable&fields=id',{
  method:'POST',
  headers:{...headers,'content-type':'application/json; charset=UTF-8',
    'x-upload-content-type':'application/octet-stream',
    'x-upload-content-length':String(sealed.length)},
  body:JSON.stringify(metadata)
 },fetchImpl);
 const location=initiated.headers.get('location');
 let session;
 try{session=new URL(location)}catch{throw Error('Drive resumable session missing')}
 if(session.protocol!=='https:'||session.hostname!=='www.googleapis.com'||
   session.pathname!=='/upload/drive/v3/files'||session.username||session.password||
   session.searchParams.get('uploadType')!=='resumable')
   throw Error('Drive resumable session origin invalid');
 return (await checked(session.toString(),{
  method:'PUT',headers:{...headers,'content-type':'application/octet-stream',
   'content-length':String(sealed.length),'content-range':'bytes 0-'+(sealed.length-1)+'/'+sealed.length},
  body:sealed
 },fetchImpl)).json();
}

async function refresh(env){ const body=new URLSearchParams({client_id:env.GPIR_DRIVE_CLIENT_ID,client_secret:env.GPIR_DRIVE_CLIENT_SECRET,refresh_token:env.GPIR_DRIVE_REFRESH_TOKEN,grant_type:'refresh_token'}); const r=await checked('https://oauth2.googleapis.com/token',{method:'POST',body}); const t=await r.json(); if(!t.access_token || t.scope && t.scope!==scope) throw Error('Unexpected OAuth authorization'); return t.access_token; }
async function archive(bytes,env){ if(bytes.length>32*1024*1024) throw Error('Archive exceeds 32 MiB canary limit'); for(const k of ['GPIR_DRIVE_CLIENT_ID','GPIR_DRIVE_CLIENT_SECRET','GPIR_DRIVE_REFRESH_TOKEN','GPIR_ARCHIVE_KEY']) if(!env[k]) throw Error('Missing '+k); if(!/^[a-f0-9]{64}$/i.test(env.GPIR_ARCHIVE_KEY)) throw Error('Invalid archive key'); const key=Buffer.from(env.GPIR_ARCHIVE_KEY,'hex'); const identity=crypto.createHmac('sha256',key).update(bytes).digest('hex'); const headers={authorization:'Bearer '+await refresh(env)}; const base='https://www.googleapis.com/drive/v3'; const meta=await (await checked(`${base}/files/${folder}?fields=id,mimeType,trashed,capabilities(canAddChildren)`,{headers})).json(); if(meta.id!==folder||meta.trashed||meta.mimeType!=='application/vnd.google-apps.folder'||!meta.capabilities?.canAddChildren) throw Error('Archive folder not authorized'); const q=new URLSearchParams({q:`'${folder}' in parents and trashed = false and appProperties has { key='gpirIdentity' and value='${identity}' }`,fields:'nextPageToken,files(id)',pageSize:'100'}); const list=await (await checked(`${base}/files?${q}`,{headers})).json(); if(list.nextPageToken||list.files.length>1) throw Error('Duplicate archive conflict'); let id=list.files[0]?.id; const reused=!!id; if(!id){ const metadata={name:`gpir-${identity}.enc`,parents:[folder],appProperties:{gpirIdentity:identity}}; const result=await uploadEncrypted(seal(bytes,key),metadata,headers); id=result.id; } if(!id) throw Error('Missing Drive file ID'); const readback=Buffer.from(await (await checked(`${base}/files/${encodeURIComponent(id)}?alt=media`,{headers})).arrayBuffer()); if(!open(readback,key).equals(bytes)) throw Error('Archive readback mismatch'); return {status:'READBACK_VERIFIED',identity,reused,bytes:bytes.length,verifiedAt:new Date().toISOString()}; }
if(require.main===module){ if(process.argv[2]==='--self-test'){const k=crypto.randomBytes(32), b=Buffer.from('GPIR synthetic fixture'), e=seal(b,k); assert.deepEqual(open(e,k),b); e[20]^=1; assert.throws(()=>open(e,k)); console.log('PASS encryption and tamper rejection');}else if(process.argv[2]==='--canary'){archive(Buffer.from('GPIR M43.4A synthetic canary v1'),process.env).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.message);process.exitCode=1;});}else{console.error('Use --self-test or --canary');process.exitCode=1;} }
module.exports={seal,open,archive,uploadEncrypted};
