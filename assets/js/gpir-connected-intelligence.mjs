// Aggregate-only relay; no protected publication content or credentials.
const ENDPOINT='https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-source-directory?view=editorial-inventory';
export function inventoryCounts(data){
 if(data?.schemaVersion!==1)throw Error('INVALID_INVENTORY');
 const keys=['countries','bankEntries','associationEntries','consumed','evidencedChapters','evidencedReports'];
 if(!keys.every(k=>Number.isSafeInteger(data[k])&&data[k]>=0))throw Error('INVALID_COUNTS');
 return {countries:data.countries,chapters:data.evidencedChapters,reports:data.evidencedReports,consumed:data.consumed};
}
let pending=false;
export async function refreshInventory(doc=globalThis.document,fetcher=globalThis.fetch){
 const status=doc?.getElementById('gci-metric-status');if(!status||pending)return false;
 pending=true;
 try{
  const response=await fetcher(ENDPOINT,{cache:'no-store',signal:AbortSignal.timeout(15000)});if(!response.ok)throw Error('INVENTORY_UNAVAILABLE');
  const data=await response.json(),counts=inventoryCounts(data);
  for(const [key,value] of Object.entries(counts)){const el=doc.querySelector('[data-gci-count="'+key+'"]');if(el)el.textContent=value.toLocaleString('en-US');}
  const details={countries:data.bankEntries+' banking entries · '+data.associationEntries+' association entries; directory reach, not published country dashboards.',chapters:'Distinct registered chapter identities with evidenced active policies',reports:'Distinct registered report identities with evidenced active policies',consumed:'Distinct canonical source URLs with approved or verified evidence'};
  for(const [key,value] of Object.entries(details)){const el=doc.querySelector('[data-gci-detail="'+key+'"]');if(el)el.textContent=value;}
  status.textContent='Live Intelligence Assets · Repository inventory refreshed from governed records.';
  setLiveState(doc,true);
  return true;
 }catch{
  for(const el of doc.querySelectorAll('[data-gci-count]'))el.textContent='—';
  status.textContent='Repository inventory temporarily unavailable; no estimated figures shown.';
  setLiveState(doc,false);
  return false;
 }finally{pending=false;}
}
function setLiveState(doc,live){
 const badge=doc.getElementById('gci-live-state');
 if(badge){badge.dataset.state=live?'live':'unavailable';badge.textContent=live?'Live & evolving':'Inventory unavailable';}
}
export function bindKnowledgeMenu(doc=globalThis.document){
 const button=doc.getElementById('gci-explore-knowledge');
 const heading=doc.getElementById('gpir-knowledge-menu-heading');
 const group=doc.getElementById('gpir-knowledge-menu-group');
 const item=heading?.closest('.nav-item-mega');
 const trigger=item?.querySelector('.nav-mega-trigger');
 if(!button||!heading||!group||!trigger)return;
 button.addEventListener('click',()=>{
  window.scrollTo({top:0,behavior:'instant'});
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
   const mobile=matchMedia('(max-width:1100px)').matches;
   if(mobile&&!doc.querySelector('.header')?.classList.contains('nav-open'))doc.querySelector('.nav-toggle')?.click();
   if(!item.classList.contains(mobile?'is-expanded':'is-open'))trigger.click();
   heading.focus({preventScroll:true});
   heading.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
  }));
 });
}
if(typeof document!=='undefined'){
 bindKnowledgeMenu();
 void refreshInventory();
 // Reconcile on the existing page only while it is visible. The single-flight
 // guard prevents overlapping requests; no new backend scheduler is created.
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')void refreshInventory();});
 if(document.getElementById('gci-metric-status')) setInterval(()=>{
  if(document.visibilityState==='visible')void refreshInventory();
 },120000);
}
