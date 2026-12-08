// Public inventory only. No reader body access, credentials or new scheduler.
export function inventoryCounts(manifest){
 if(manifest?.deploymentEligible!==true || !Array.isArray(manifest.routes) || manifest.routes.length!==manifest.recordCount) throw Error('INVENTORY_UNAVAILABLE');
 const rows=manifest.routes.filter(x=>typeof x.identity==='string' && /^\/[a-z0-9][a-z0-9-]*\/$/.test(x.route||'') && x.authAuthority==='supabase' && x.controlledValidation===false);
 const distinct=type=>new Set(rows.filter(x=>x.publicationType===type).map(x=>x.identity)).size;
 const countries=new Set(rows.filter(x=>x.publicationType==='Country Intelligence' && /-gpir-country-intelligence-fintechoisis\/$/.test(x.route)).map(x=>x.route.split('-gpir-country-intelligence-fintechoisis/')[0]));
 return {countries:countries.size,chapters:distinct('Research Chapter'),reports:distinct('Research Publication')};
}
export async function refreshInventory(doc=globalThis.document,fetcher=globalThis.fetch){
 const status=doc?.getElementById('gci-metric-status');if(!status)return false;
 try{
  const response=await fetcher('/routes.json',{cache:'no-store'});if(!response.ok)throw Error('INVENTORY_UNAVAILABLE');
  const counts=inventoryCounts(await response.json());
  for(const [key,value] of Object.entries(counts)){const el=doc.querySelector('[data-gci-count="'+key+'"]');if(el)el.textContent=value.toLocaleString('en-US');}
  const detail=doc.querySelector('[data-gci-detail="countries"]');if(detail)detail.textContent='Distinct registered country profile routes; dashboard coverage may be broader.';
  const consumed=doc.querySelector('[data-gci-detail="consumed"]');if(consumed)consumed.textContent='Awaiting verified distinct-source aggregate.';
  status.textContent='Published route inventory checked • Source-publication total not yet verified. Counts reflect the latest deployed registry.';
  return true;
 }catch{
  for(const el of doc.querySelectorAll('[data-gci-count]'))el.textContent='—';
  status.textContent='Published inventory temporarily unavailable; no estimated figures shown.';
  return false;
 }
}
if(typeof document!=='undefined'){
 void refreshInventory();
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')void refreshInventory();});
}
