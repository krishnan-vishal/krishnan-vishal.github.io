import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fetchStructuredSource, publicVacancy} from '../supabase/functions/_shared/gpir-open-positions.mjs';
import {runOpenPositionsCycle} from '../supabase/functions/_shared/gpir-open-positions-lifecycle.mjs';
import {filterVacancies,vacancyAggregates} from '../assets/js/open-positions-model.mjs';
const now=new Date('2026-12-23T12:00:00Z');
const config=JSON.parse(await readFile(new URL('../assets/data/open-positions-sources.json',import.meta.url)));
const source=config.sources.find(s=>s.site==='paytm');
const countryRegistry=[{country:'India',countryCode:'IN',region:'SOUTH ASIA'},{country:'United Kingdom',countryCode:'GB',region:'EUROPE'}];
const posting={id:'fixture-1',text:'Backend developer',categories:{location:'Noida, India',commitment:'Full-time',team:'Technology'},workplaceType:'hybrid',descriptionPlain:'Requires 3+ years of experience.',hostedUrl:'https://jobs.lever.co/paytm/fixture-1',applyUrl:'https://jobs.lever.co/paytm/fixture-1/apply'};
const feed=rows=>async(url,options)=>{assert.equal(new URL(url).hostname,'api.lever.co');assert.equal(options.redirect,'error');return Response.json(rows)};
test('documented Lever fields become approved card records with exact source, employer evidence and experience',async()=>{
 const [row]=await fetchStructuredSource(source,{fetchImpl:feed([posting]),now,countryRegistry});
 assert.equal(row.countryCode,'IN');assert.equal(row.hiringCountryCode,'IN');assert.equal(row.roleFamily,'IT_BACKEND');assert.equal(row.experienceYears,3);assert.equal(row.workMode,'HYBRID');assert.equal(row.employmentType,'FULL_TIME');
 const publicRow=publicVacancy({...row,lastVerifiedAt:now.toISOString()});
 assert.equal(publicRow.status,'ACTIVE');assert.equal(publicRow.dedupeKey,row.id);
 assert.equal(vacancyAggregates(filterVacancies([publicRow],{experience:'3',countryCode:'IN',workMode:'HYBRID'},now),now).active,1);
 assert.equal(vacancyAggregates([publicRow],new Date(now.getTime()+14*86400000)).active,0);
});
test('malformed/foreign apply URL invalidates complete snapshot rather than retiring jobs from partial evidence',async()=>{
 await assert.rejects(()=>fetchStructuredSource(source,{fetchImpl:feed([{...posting,applyUrl:'https://example.com/apply'}]),now,countryRegistry}),/LEVER_INVALID_INVENTORY/);
});
test('a multi-country listing does not invent geography or duplicate vacancy',async()=>{
 const [row]=await fetchStructuredSource(source,{fetchImpl:feed([{...posting,categories:{...posting.categories,allLocations:['Noida, India','London, United Kingdom']}}]),now,countryRegistry});
 assert.equal(row.countryCode,null);assert.equal(row.region,'GLOBAL / UNSPECIFIED');assert.equal(row.location.includes('London'),true);
});
test('discovery uses same approved official inventory to publish, then confirmed absence retires',async()=>{
 const rows=[];let discover=true;let validate=false;
 const rpc=async(name,args)=>{
   if(name==='gpir_open_positions_schedule_state')return {discoverDue:discover,validateDue:validate};
   if(name==='gpir_open_positions_active_records')return [...rows];
   if(name==='gpir_open_positions_sync'){rows.push(args.p_listing);return true;}
   if(name==='gpir_open_positions_retire'){rows.splice(0);return true;}
   if(name==='gpir_open_positions_retire_expired')return 0;
   return true;
 };
 const result=await runOpenPositionsCycle({sources:[source],rpc,fetchImpl:feed([posting]),now,countryRegistry});
 assert.equal(result.discovery,1);assert.equal(rows.length,1);
 discover=false;validate=true;
 const close=await runOpenPositionsCycle({sources:[source],rpc,fetchImpl:feed([]),now,countryRegistry});
 assert.equal(close.retired,1);assert.equal(rows.length,0);
});
