// Read-only genuine source canary: no GPIR credentials, no publication, no fixtures.
import {readFile} from 'node:fs/promises';
import {fetchStructuredSource,publicVacancy} from '../supabase/functions/_shared/gpir-open-positions.mjs';
import {vacancyAggregates} from '../assets/js/open-positions-model.mjs';
const {sources}=JSON.parse(await readFile(new URL('../assets/data/open-positions-sources.json',import.meta.url)));
const {countries:countryRegistry}=JSON.parse(await readFile(new URL('../assets/data/fx/country-currency-registry.json',import.meta.url)));
const now=new Date(),active=[];let failed=0;
for(const source of sources.filter(s=>s.approved&&s.enabled)){
    try{
        const rows=await fetchStructuredSource(source,{now,countryRegistry});
        active.push(...rows.map(row=>publicVacancy({...row,lastVerifiedAt:now.toISOString()})));
        console.log(JSON.stringify({source:source.sourceId,checkedAt:now.toISOString(),status:'VERIFIED_SOURCE_INVENTORY',accepted:rows.length}));
    }catch(error){
        failed++;console.log(JSON.stringify({source:source.sourceId,checkedAt:now.toISOString(),status:'SOURCE_UNVERIFIED',reason:String(error.message).slice(0,120)}));
    }
}
const counts=vacancyAggregates(active,now);
console.log(JSON.stringify({status:'READ_ONLY_CANDIDATE_PROJECTION',...counts,failedSources:failed}));
if(failed||!counts.active)process.exitCode=1;
