import assert from 'node:assert/strict';
import {test} from 'node:test';
import {postingDay,eligiblePostingDay,originalPostingDay,scopeOriginalPostingDates} from '../supabase/functions/_shared/gpir-open-positions-freshness.mjs';
import {patchGateway,gatewayDigest} from '../scripts/patch-native-gpir-vacancy-tool.mjs';
const now=new Date('2026-12-24T10:00:00Z');
const src={sourceId:'lever-fixture',adapter:'lever-postings-v0',site:'fixture'};
const record=(id,postedAt)=>({dedupeKey:'lever-fixture:'+id,requisitionId:id,source:{sourceId:src.sourceId,url:'https://jobs.lever.co/fixture/'+id,...(postedAt?{postedAt}:{})},applicationUrl:'https://jobs.lever.co/fixture/'+id+'/apply'});
const html=(r,date,url=r.source.url)=>'<script type="application/ld+json">'+JSON.stringify({'@context':'https://schema.org','@type':'JobPosting',url,identifier:{value:r.requisitionId},datePosted:date})+'</script>';
test('source dates are explicit, genuine calendar days, and original 14-day cap',()=>{
    assert.equal(postingDay('2026-12-24T09:30:00Z'),'2026-12-24');
    for(const value of ['2026-02-30','2026-12-24garbage',1798070400000,null])assert.equal(postingDay(value),null);
    assert.equal(eligiblePostingDay('2026-12-11',now),true);
    assert.equal(eligiblePostingDay('2026-12-10',now),false);
    assert.equal(eligiblePostingDay('2026-12-25',now),false);
    const r=record('x');
    assert.equal(originalPostingDay(html(r,'2026-12-23'),r),'2026-12-23');
    assert.equal(originalPostingDay(html(r,'2026-12-23','https://jobs.lever.co/other/x'),r),null);
    assert.equal(originalPostingDay(html(r,'2026-12-23')+html(r,'2026-12-22'),r),null);
    assert.equal(originalPostingDay('<html>createdAt: 2026-12-23</html>',r),null);
});
test('known original dates retained without lookup, only new bounded official records checked',async()=>{
    const old=record('old','2026-12-20'),fresh=record('fresh'),stale=record('stale','2026-12-10');
    const requests=[];
    const result=await scopeOriginalPostingDates([{...old,source:{...old.source,postedAt:'2026-12-24'}},fresh,stale],
      {active:[old],sourceRegistry:[src],now,maxLookups:1,fetchImpl:async url=>{
        requests.push(url);
        return new Response(html(fresh,'2026-12-23'),{headers:{'content-type':'text/html'}});
      }});
    assert.deepEqual(requests,[fresh.source.url]);
    assert.deepEqual(result.map(r=>r.source.postedAt),['2026-12-20','2026-12-23']);
    const withheld=await scopeOriginalPostingDates([fresh],{active:[],sourceRegistry:[src],now,fetchImpl:async()=>new Response('<html>Open position</html>',{headers:{'content-type':'text/html'}})});
    assert.equal(withheld.length,0);
});
test('native private gateway patch is exact-base bound, additive, and retains cloud-reader scope',()=>{
    const fixture=[
      'import { ListToolsRequestSchema } from "npm:@modelcontextprotocol/sdk@1.26.0/types.js";',
      'async function rpc(name: "gpir_mcp_reader_search"|"gpir_mcp_reader_fetch"|"gpir_mcp_reader_health", body: Record<string,unknown>) {}',
      '  // Override only the discovery schema; runtime Zod validation and tool callbacks remain intact.',
      '  server.server.setRequestHandler(ListToolsRequestSchema, async()=>({tools:[',
      '    {name:"get_relay_health"}',
      '  ]}));',
    ].join('\n');
    const patch=patchGateway(fixture,gatewayDigest(fixture));
    assert.match(patch,/if\(vacancyMachineEntitled\)server\.registerTool\("search_open_positions"/);
    assert.match(patch,/const vacancyMachineEntitled=oauth&&!cloudAgent&&user\.id===readerId/);
    assert.match(patch,/if\(!vacancyMachineEntitled\)response=fail\("ENTITLEMENT_REQUIRED"\)/);
    assert.match(patch,/const logged=await audit/);
    assert.match(patch,/gpir_open_positions_mcp/);
    assert.match(patch,/get_relay_health/);
    assert.throws(()=>patchGateway(fixture+'\n// unexpected drift',gatewayDigest(fixture)),/BASE_CHANGED/);
});


test('bounded authoritative lookup can qualify 100+ distinct dated candidates without resetting dates or rechecking accepted evidence',async()=>{
    const now=new Date('2026-12-25T12:00:00Z');
    const rows=Array.from({length:144},(_,i)=>record('fresh-'+i));
    const retained=record('retained','2026-12-20');
    const rejected=record('undated');
    const prior=[retained];
    const requests=[];
    const accepted=await scopeOriginalPostingDates([...rows,retained,rejected],{
        active:prior,sourceRegistry:[src],now,maxLookups:240,maxParallel:12,
        fetchImpl:async url=>{
            requests.push(url);const current=[...rows,rejected].find(r=>r.source.url===url);
            return new Response(current===rejected?'<html>No original posting date</html>':html(current,'2026-12-24'),{headers:{'content-type':'text/html'}});
        }
    });
    assert.equal(accepted.length,145);
    assert.equal(requests.length,145);
    assert.ok(!requests.includes(retained.source.url));
    assert.equal(accepted.find(r=>r.dedupeKey===retained.dedupeKey).source.postedAt,'2026-12-20');
    assert.ok(!accepted.some(r=>r.dedupeKey===rejected.dedupeKey));
});

test('provider creation metadata prioritizes recent lookup only and is never accepted as a posting date',async()=>{
    const older=record('older'),candidate=record('recent');
    const requested=[];
    const result=await scopeOriginalPostingDates([older,candidate],{
        active:[],sourceRegistry:[src],now,maxLookups:1,lookupHints:new Map([[older.dedupeKey,+now-60*86400000],[candidate.dedupeKey,+now-86400000]]),
        fetchImpl:async url=>{requested.push(url);return new Response('<html>No authoritative datePosted</html>',{headers:{'content-type':'text/html'}});}
    });
    assert.deepEqual(requested,[candidate.source.url]);
    assert.deepEqual(result,[]);
});

test('SmartRecruiters public inventory uses explicitly released date, validates exact detail and link, withholds stale/unknown/closed roles',async()=>{
    const {fetchSmartRecruitersPostings,isSmartRecruitersPostingLink}=await import('../supabase/functions/_shared/gpir-open-positions-smartrecruiters.mjs');
    const source={sourceId:'smartrecruiters-fixture',publisher:'Fixture Bank',adapter:'smartrecruiters-postings-v1',site:'Fixture',feedUrl:'https://api.smartrecruiters.com/v1/companies/Fixture/postings',approved:true,enabled:true,completeSnapshot:true};
    const row=(id,date)=>({id,uuid:'uuid-'+id,jobAdId:'ad-'+id,name:'Payment Manager',releasedDate:date,visibility:'PUBLIC',company:{identifier:'Fixture'},location:{country:'gb'},ref:source.feedUrl+'/'+id});
    const fresh=row('123','2026-12-23T12:00:00Z'),old=row('124','2026-11-23T00:00:00Z'),unknown=row('125',null),closed=row('126','2026-12-23T12:00:00Z');
    const detail=r=>({...r,active:r!==closed,postingUrl:'https://jobs.smartrecruiters.com/Fixture/'+r.id+'-payment-manager',applyUrl:'https://jobs.smartrecruiters.com/Fixture/'+r.id+'-payment-manager?oga=true',location:{country:'gb',city:'London',hybrid:true}});
    const req=[];const res=v=>new Response(JSON.stringify(v),{headers:{'content-type':'application/json'}});
    const result=await fetchSmartRecruitersPostings(source,{now,countryRegistry:[{country:'United Kingdom',countryCode:'GB',region:'EUROPE'}],fetchImpl:async url=>{
        req.push(url);if(url.includes('?limit='))return res({totalFound:4,content:[fresh,old,unknown,closed]});
        return res(detail(url.endsWith('/123')?fresh:closed));
    }});
    assert.equal(req.length,3);assert.equal(result.length,1);assert.equal(result[0].datePosted,'2026-12-23');
    assert.equal(result[0].countryCode,'GB');assert.equal(result[0].workMode,'HYBRID');
    const record={requisitionId:'123',source:{url:result[0].sourceUrl},applicationUrl:result[0].applicationUrl};
    assert.equal(isSmartRecruitersPostingLink(record,source),true);
    assert.equal(isSmartRecruitersPostingLink({...record,applicationUrl:'https://jobs.smartrecruiters.com/Other/123-payment-manager?oga=true'},source),false);
    await assert.rejects(fetchSmartRecruitersPostings(source,{now,fetchImpl:async()=>res({totalFound:4,content:[fresh]})}),/INCOMPLETE_INVENTORY/);
});
