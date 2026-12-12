import {readFile,writeFile,mkdir,access} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {selectComposition} from './m44-visual-composition.mjs';
import '../../../assets/js/gpir-visual-contract.js';
const root=new URL('../../../',import.meta.url);
const indexUrl=new URL('assets/data/gpir-contextual-visuals.json',root);
const assetRoot=new URL('assets/images/intelligence/contextual/',root);
const publicEndpoint='https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-public-intelligence?scope=history&collection=announcements&limit=1000';
const contract=globalThis.GPIRVisualContract;
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,24);
export function eligibleRecord(record){
 if(!record||record.status!=='GPIR_CLASSIFIED'||record.dataClass||!['CONTENT_VERIFIED','SOURCE_VERIFIED'].includes(record.contentStatus)||(record.publicationStatus!=null&&record.publicationStatus!=='approved'))return false;
 if(!contract.recordKey(record)||typeof record.summary!=='string'||record.summary.trim().length<40||typeof record.category!=='string'||!record.category.trim()||typeof record.source?.name!=='string'||!record.source.name.trim())return false;
 try{const u=new URL(record.source.url||record.canonicalUrl);return u.protocol==='https:'&&!u.username&&!u.password&&/^\d{4}-\d{2}-\d{2}/.test(record.publishedAt||record.publicationDate||'');}catch{return false;}
}
export function makePlan(records,previous,limit=12){
 const existing=new Map(previous.map(entry=>[entry.key,entry]));
 const selected=new Map();
 for(const r of records){
  if(!eligibleRecord(r))continue;
  const composition=selectComposition(r);
  if(!composition)continue;
  const key=contract.recordKey(r);
  const analysis={...composition,sourceUrl:new URL(r.source.url||r.canonicalUrl).href};
  const asset='/assets/images/intelligence/contextual/'+hash(['M44-ECHARTS-1',analysis,key,r.summary,r.category,r.country,r.region,r.source.name,r.publishedAt||r.publicationDate,r.contentStatus,r.developments||[],contract.selectTemplate(r)])+'.svg';
  if(existing.get(key)?.asset===asset||selected.has(key))continue;
  selected.set(key,{key,asset,record:r});
  if(selected.size>=limit)break;
 }
 return [...selected.values()];
}
// One bounded retry for upstream transient HTTP failures; fail closed on
// authentication, malformed payloads and all other statuses. Never clear the
// existing publication manifest on failure.
export async function retrievePublicVisualEvidence(fetchImpl=fetch){
 const started=performance.now();
 for(let attempt=0;attempt<2;attempt++){
  const remaining=Math.floor(13500-(performance.now()-started));
  if(remaining<=0)throw Error('PUBLIC_INTELLIGENCE_RETRIEVAL_BUDGET_EXCEEDED');
  const response=await fetchImpl(publicEndpoint,{redirect:'error',signal:AbortSignal.timeout(Math.min(attempt===0?8000:5000,remaining)),headers:{accept:'application/json'}});
  if(!response.ok){
   if(attempt===0&&[502,503,504].includes(response.status)){
    try{await response.body?.cancel();}catch{}
    continue;
   }
   throw Error('PUBLIC_INTELLIGENCE_HTTP_'+response.status);
  }
  const data=await response.json();
  if(data.status!=='OK'||!Array.isArray(data.records))throw Error('PUBLIC_INTELLIGENCE_INVALID');
  return data;
 }
 throw Error('PUBLIC_INTELLIGENCE_UNAVAILABLE');
}
async function plan(file){
 const data=await retrievePublicVisualEvidence();
 const index=JSON.parse(await readFile(indexUrl,'utf8'));
 if(index.version!=='M44-CONTEXTUAL-1'||!Array.isArray(index.entries))throw Error('VISUAL_INDEX_INVALID');
 const existing=[];
 for(const e of index.entries){
  if(!/^\/assets\/images\/intelligence\/contextual\/[a-f0-9]{24}\.svg$/.test(e.asset))continue;
  try{await access(new URL(e.asset.slice(1),root));existing.push(e);}catch{}
 }
 const next=makePlan(data.records,existing);
 await writeFile(file,JSON.stringify(next));
 if(process.env.GITHUB_OUTPUT)await writeFile(process.env.GITHUB_OUTPUT,'count='+next.length+'\n',{flag:'a'});
 console.log(JSON.stringify({status:'CONTEXTUAL_VISUAL_PLAN',publicRecords:data.records.length,selected:next.length}));
}
async function render(file){
 const {renderAnalyticalSvg}=await import('./m44-analytical-renderer.mjs');
 const records=JSON.parse(await readFile(file,'utf8'));
 const index=JSON.parse(await readFile(indexUrl,'utf8'));
 const entries=new Map(index.entries.map(e=>[e.key,e]));
 await mkdir(assetRoot,{recursive:true});
 for(const item of records){
  if(!eligibleRecord(item.record)||!selectComposition(item.record)||item.key!==contract.recordKey(item.record)||!/^\/assets\/images\/intelligence\/contextual\/[a-f0-9]{24}\.svg$/.test(item.asset))throw Error('INVALID_RENDER_PLAN');
  const started=performance.now();
  const composition=selectComposition(item.record);
  const analysis={...composition,sourceUrl:new URL(item.record.source.url||item.record.canonicalUrl).href};
  if(makePlan([item.record],[])[0]?.asset!==item.asset)throw Error('INVALID_RENDER_FINGERPRINT');
  const svg=renderAnalyticalSvg(analysis);
  const renderMs=Math.round(performance.now()-started);
  if(!svg.startsWith('<svg')||!svg.includes('</svg>')||/<script|<foreignObject|onload\s*=/i.test(svg))throw Error('UNSAFE_CONTEXTUAL_SVG');
  await writeFile(new URL(item.asset.slice(1),root),svg);
  const elapsedMs=Math.round(performance.now()-started);
  console.log(JSON.stringify({status:elapsedMs<=15000?'CONTEXTUAL_VISUAL_WITHIN_BUDGET':'CONTEXTUAL_VISUAL_BUDGET_EXCEEDED',recordId:item.record.id,renderMs,elapsedMs,budgetMs:15000}));
  if(elapsedMs>15000)throw Error('CONTEXTUAL_VISUAL_LATENCY_BUDGET_EXCEEDED');
  const description=composition.kind==='relationship'
   ? composition.items.map(entry=>entry.label).join(' and ')+' '+composition.caption
   : composition.kind==='chronology'
    ? composition.items.map(entry=>entry.label+' '+entry.text).join(' ')
    : composition.items.map(entry=>entry.text).join(' '+composition.caption+' ');
  entries.set(item.key,{key:item.key,asset:item.asset,description:description.slice(0,800),analysis});
  console.log('ECHARTS_CONTEXTUAL_RENDERED',item.record.id,item.asset);
 }
 if(records.length)await writeFile(indexUrl,JSON.stringify({version:index.version,entries:[...entries.values()].sort((a,b)=>a.key.localeCompare(b.key))},null,2)+'\n');
 console.log(JSON.stringify({status:'CONTEXTUAL_VISUAL_GENERATION_COMPLETE',rendered:records.length,indexed:entries.size}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [mode,file]=process.argv.slice(2);
 if(mode==='plan'&&file)await plan(file);
 else if(mode==='render'&&file)await render(file);
 else throw Error('EXPECTED_PLAN_OR_RENDER');
}
