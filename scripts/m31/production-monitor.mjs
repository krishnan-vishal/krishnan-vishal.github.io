import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
export function assess(db,bcp,now=Date.now()){
 const alerts=[]
 const add=(severity,code)=>alerts.push({severity,code})
 const fields=['missing_tables','missing_roles','rls_disabled','permission_violations','runs','failed_runs','recent_approved','invalid_ticker']
 if(!db||fields.some(k=>!Number.isSafeInteger(db[k])||db[k]<0)||!Number.isFinite(Date.parse(db.checked_at))||Math.abs(now-Date.parse(db.checked_at))>300000) add('critical','DATABASE_RECEIPT_UNAVAILABLE')
 else {
  if(db.missing_tables||db.missing_roles||db.rls_disabled||db.permission_violations) add('critical','PERMISSION_REGRESSION')
  if(!db.runs) add('critical','ACQUISITION_HEARTBEAT_MISSING')
  if(db.failed_runs) add('warning','ACQUISITION_FAILURE')
  if(!db.recent_approved) add('warning','INTELLIGENCE_STALE_24H')
  if(db.invalid_ticker) add('critical','TICKER_ELIGIBILITY_INVALID')
 }
 if(!bcp||!Number.isFinite(Date.parse(bcp.checked_at))||now-Date.parse(bcp.checked_at)>8*3600000||Date.parse(bcp.checked_at)>now+300000) add('warning','BCP_RECEIPT_MISSING_OR_STALE')
 else if(bcp.job!=='success'||!Number.isSafeInteger(bcp.eligible)||bcp.eligible<1||bcp.verified!==bcp.eligible||bcp.attempted!==bcp.eligible||bcp.deferred!==0||bcp.canary!=='VERIFIED'||!Array.isArray(bcp.receipts)||bcp.receipts.length!==bcp.eligible||new Set(bcp.receipts.map(r=>r.publicationId)).size!==bcp.eligible||bcp.receipts.some(r=>r.status!=='VERIFIED'||r.independentReadback!==true)) add('critical','BCP_RECONCILIATION_INCONSISTENT')
 return alerts
}
async function database(env){
 const u=new URL(env.SUPABASE_URL)
 if(u.origin!=='https://qlnvhfapctcpzqyuhhth.supabase.co'||!env.SUPABASE_SERVICE_ROLE_KEY)throw Error('DB_CONFIGURATION')
 const key=env.SUPABASE_SERVICE_ROLE_KEY
 const headers=new Headers({'content-type':'application/json'})
 headers.set('apikey',key)
 if(key.startsWith('eyJ'))headers.set('authorization','Bearer '+key)
 const r=await fetch(u.origin+'/rest/v1/rpc/gpir_m31_monitor_snapshot',{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers,body:'{}'})
 if(!r.ok)throw Error('DB_HTTP_'+r.status)
 return r.json()
}
function bcpReceipt(env){
 const repo='krishnan-vishal/krishnan-vishal.github.io'
 if(env.GITHUB_REPOSITORY!==repo)throw Error('REPO_UNAPPROVED')
 // Pass GitHub only its own token, never the database credential.
 const ghEnv={PATH:env.PATH,HOME:env.HOME,GH_TOKEN:env.GH_TOKEN}
 const gh=(args)=>execFileSync('gh',args,{env:ghEnv,encoding:'utf8',timeout:30000,maxBuffer:4*1024*1024,stdio:['ignore','pipe','ignore']})
 const runs=JSON.parse(gh(['api','repos/'+repo+'/actions/workflows/m44-dashboard-editorial.yml/runs?branch=main&status=completed&per_page=10'])).workflow_runs
 for(const run of runs){
  if(Date.now()-Date.parse(run.updated_at)>8*3600000)break
  const jobs=JSON.parse(gh(['api','repos/'+repo+'/actions/runs/'+run.id+'/jobs?per_page=100'])).jobs
  const job=jobs.find(j=>j.name==='payload-bcp-reconciliation')
  if(!job||job.conclusion==='skipped')continue
  if(job.conclusion!=='success')return {checked_at:job.completed_at,job:job.conclusion}
  const dir=mkdtempSync(join(tmpdir(),'gpir-m31-'))
  try{
   gh(['run','download',String(run.id),'--repo',repo,'--name','gpir-payload-bcp-receipts','--dir',dir])
   return {...JSON.parse(readFileSync(join(dir,'gpir-payload-bcp-receipts.json'),'utf8')),checked_at:job.completed_at,job:job.conclusion}
  }finally{rmSync(dir,{recursive:true,force:true})}
 }
 return null
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 let db=null,bcp=null
 try{db=await database(process.env)}catch{}
 try{bcp=bcpReceipt(process.env)}catch{}
 const alerts=assess(db,bcp)
 const receipt={checked_at:new Date().toISOString(),database:db,bcp:bcp?{checked_at:bcp.checked_at,job:bcp.job,eligible:bcp.eligible,verified:bcp.verified}:null,alerts}
 console.log(JSON.stringify(receipt))
 if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,'## M31 production anomaly monitor\n'+(alerts.length?alerts.map(a=>'- '+a.severity.toUpperCase()+': '+a.code).join('\n'):'PASS — no detected anomalies')+'\n')
 for(const a of alerts)console.log('::'+(a.severity==='critical'?'error':'warning')+'::'+a.code)
 if(alerts.some(a=>a.severity==='critical'))process.exitCode=1
}
