import assert from 'node:assert/strict';
import {test} from 'node:test';
import {postingDay,eligiblePostingDay,originalPostingDay,scopeOriginalPostingDates} from '../supabase/functions/_shared/gpir-open-positions-freshness.mjs';
import {patchGateway,gatewayDigest} from '../scripts/patch-native-gpir-vacancy-tool.mjs';
import {fetchStructuredSource, isPublicJobBoardPostingLink, isTrangloPostingLink} from '../supabase/functions/_shared/gpir-open-positions.mjs';
const now=new Date('2026-12-24T10:00:00Z');
test('Workable groups matching requisitions across cities and withholds ambiguous placements', async () => {
    const source={sourceId:'workable-fixture',publisher:'Fixture Payments',sourceType:'OFFICIAL_EMPLOYER',
        paymentScope:'PAYMENTS',adapter:'workable-public-v1',site:'fixture',approved:true,enabled:true,completeSnapshot:true,
        employerNames:['Fixture Payments'],feedUrl:'https://apply.workable.com/api/v1/widget/accounts/fixture?details=true',
        sourceHosts:['apply.workable.com'],applicationHosts:['apply.workable.com']};
    const countryRegistry=[{countryCode:'IN',country:'India',region:'APAC'},{countryCode:'SG',country:'Singapore',region:'APAC'}];
    const job={shortcode:'ABCDE12345',title:'Payments Manager',description:'Process payments',published_on:'2026-12-23',
        country:'India',city:'Chennai',url:'https://apply.workable.com/j/ABCDE12345'};
    let duplicate={...job,city:'Bengaluru'};
    const run=()=>fetchStructuredSource(source,{now,countryRegistry,
        fetchImpl:async()=>Response.json({name:source.publisher,jobs:[job,duplicate]})});
    const records=await run();
    assert.equal(records.length,1);
    assert.equal(records[0].location,'Chennai / Bengaluru, India');
    duplicate={...duplicate,country:'Singapore'};
    assert.deepEqual(await run(),[]);
    duplicate={...job,published_on:'2026-12-22'};
    await assert.rejects(run(),/PUBLIC_BOARD_INVENTORY_IDENTITY/);
});
test('Greenhouse employer-hosted and EU application links retain exact requisition binding', () => {
    const source = { adapter: 'greenhouse-job-board-v1', site: 'thunes', applicationHosts: ['www.thunes.com'] };
    const posting = url => ({ requisitionId: '123', applicationUrl: url, source: { url } });
    assert.ok(isPublicJobBoardPostingLink(posting('https://www.thunes.com/jobs/123?gh_jid=123'), source));
    assert.equal(isPublicJobBoardPostingLink(posting('https://www.thunes.com/jobs/123?gh_jid=456'), source), false);
    assert.equal(isPublicJobBoardPostingLink(posting('https://www.thunes.com/jobs/123?gh_jid=123&next=other'), source), false);
    assert.ok(isPublicJobBoardPostingLink(posting('https://job-boards.eu.greenhouse.io/convera/jobs/123'),
        { ...source, site: 'convera', applicationHosts: ['job-boards.eu.greenhouse.io'] }));
});
test('official employer HTML requires a complete structured inventory and an allowlisted application URL', async () => {
    const host = 'jobs.example.test';
    const url = 'https://' + host + '/careers';
    const source = { sourceId: 'exchange-fixture', publisher: 'Fixture Exchange',
        adapter: 'official-careers-jsonld-v1', paymentScope: 'PAYMENTS', sourceType: 'OFFICIAL_EMPLOYER',
        approved: true, enabled: true, completeSnapshot: true, feedUrl: url,
        sourceHosts: [host], applicationHosts: [host], employerNames: ['Fixture Exchange'] };
    const posting = { '@type': 'JobPosting', identifier: { value: 'ROLE-1' },
        hiringOrganization: { name: 'Fixture Exchange' }, title: 'Settlement Analyst',
        datePosted: '2026-12-23', validThrough: '2026-12-29',
        url: url + '/role-1', directApplyUrl: url + '/role-1/apply',
        jobLocation: { address: { addressCountry: 'KW', addressLocality: 'Kuwait City' } } };
    const inventory = { '@type': 'ItemList', url, numberOfItems: 1, itemListElement: [{ item: posting }] };
    const run = () => fetchStructuredSource(source, { now,
        countryRegistry: [{ countryCode: 'KW', country: 'Kuwait', region: 'GCC & MIDDLE EAST' }],
        fetchImpl: async (target, options) => {
            assert.equal(target, url);
            assert.equal(options.redirect, 'error');
            return new Response('<script type="application/ld+json">' + JSON.stringify(inventory) + '</script>',
                { headers: { 'content-type': 'text/html' } });
        }
    });
    assert.equal((await run())[0].source.postedAt, '2026-12-23');
    posting.directApplyUrl = 'https://other.example.test/apply';
    await assert.rejects(run, /VACANCY_CAREER_APPLICATION_IDENTITY/);
    inventory.numberOfItems = 2;
    await assert.rejects(run, /VACANCY_CAREER_INVENTORY_INCOMPLETE/);
});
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

test('Nonbank payments scope keeps payment firms, excludes bank units, unrelated mixed-business roles and uncorroborated recruiters',async()=>{
    const {eligiblePaymentsVacancy}=await import('../supabase/functions/_shared/gpir-open-positions.mjs');
    const mixed={publisher:'Fixture Payments',paymentScope:'PAYMENT_ROLE_ONLY',sourceType:'OFFICIAL_EMPLOYER'};
    const job={employer:mixed.publisher,title:'Payments Operations Lead',vertical:'Product'};
    assert.equal(eligiblePaymentsVacancy(job,mixed),true);
    assert.equal(eligiblePaymentsVacancy({...job,title:'Payments Sales, MFB'},mixed),false);
    assert.equal(eligiblePaymentsVacancy({...job,title:'Credit Bureau Engineer'},mixed),false);
    assert.equal(eligiblePaymentsVacancy({...job,employer:'Different Employer'},mixed),false);
    assert.equal(eligiblePaymentsVacancy(job,{...mixed,paymentScope:'EXCLUDED_BANK'}),false);
    assert.equal(eligiblePaymentsVacancy(job,{...mixed,sourceType:'RECOGNIZED_PORTAL'}),false);
    assert.equal(eligiblePaymentsVacancy({...job,title:'Talent Pool'},{...mixed,paymentScope:'PAYMENTS'}),false);
    assert.equal(eligiblePaymentsVacancy({...job,title:'Engineering Manager'},{...mixed,paymentScope:'PAYMENTS'}),true);
});

test('Teamtailor public RSS qualification requires matching employer, original date, country and live exact application',async()=>{
    const {fetchStructuredSource,isTeamtailorPostingLink}=await import('../supabase/functions/_shared/gpir-open-positions.mjs');
    const host='careers.example.test',site='https://'+host,ad=site+'/jobs/123-payment-manager';
    const source={sourceId:'teamtailor-fixture',sourceType:'OFFICIAL_EMPLOYER',publisher:'Fixture Payments',paymentScope:'PAYMENTS',employerNames:['Fixture Payments'],
        adapter:'teamtailor-rss-v1',site:host,feedUrl:site+'/jobs.rss',approved:true,enabled:true,completeSnapshot:true,sourceHosts:[host],applicationHosts:[host]};
    const rss='<rss version="2.0"><channel><title>Jobs</title><link>'+site+'/jobs</link><item><title>Payment Manager</title><link>'+ad+'</link><pubDate>Wed, 23 Dec 2026 10:00:00 +0000</pubDate></item></channel></rss>';
    const posting={'@type':'JobPosting',url:ad,title:'Payment Manager',datePosted:'2026-12-23',hiringOrganization:{name:source.publisher},jobLocation:{address:{addressCountry:'AE',addressLocality:'Dubai'}},description:'Payment operations',employmentType:'FULL_TIME'};
    const countryRegistry=[{country:'United Arab Emirates',countryCode:'AE',region:'GCC'}];
    const requests=[];
    const fetchWith=(job=posting,body=rss,status=200)=>async(url,opt)=>{
        requests.push([url,opt.method]);
        if(url===source.feedUrl+'?offset=0&per_page=100')return new Response(body,{headers:{'content-type':'application/rss+xml'}});
        if(url===ad)return new Response('<script type="application/ld+json">'+JSON.stringify(job)+'</script>',{headers:{'content-type':'text/html'}});
        if(url===ad+'/applications/new'&&opt.method==='HEAD')return new Response(null,{status});
        throw Error('unexpected URL');
    };
    const rows=await fetchStructuredSource(source,{now,countryRegistry,fetchImpl:fetchWith()});
    assert.equal(rows.length,1);
    assert.equal(rows[0].countryCode,'AE');
    assert.equal(rows[0].source.postedAt,'2026-12-23');
    assert.equal(rows[0].applicationUrl,ad+'/applications/new');
    assert.equal(isTeamtailorPostingLink({...rows[0],applicationUrl:'https://elsewhere.test/application'},source),false);
    assert.deepEqual(requests.map(r=>r[1]),['GET','GET','HEAD']);
    assert.equal((await fetchStructuredSource(source,{now,countryRegistry,fetchImpl:fetchWith({...posting,hiringOrganization:{name:'Other Bank'}})})).length,0);
    assert.equal((await fetchStructuredSource(source,{now,countryRegistry,fetchImpl:fetchWith({...posting,datePosted:'2026-11-01'})})).length,0);
    assert.equal((await fetchStructuredSource(source,{now,countryRegistry,fetchImpl:fetchWith(posting,rss,410)})).length,0);
    await assert.rejects(fetchStructuredSource(source,{now,countryRegistry,fetchImpl:fetchWith(posting,rss,503)}),/APPLICATION_UNAVAILABLE/);
    await assert.rejects(fetchStructuredSource(source,{now,countryRegistry,fetchImpl:fetchWith(posting,rss.replace(ad,'https://elsewhere.test/jobs/123-payment-manager'))}),/INVENTORY_IDENTITY/);
    await assert.rejects(fetchStructuredSource(source,{now,countryRegistry,fetchImpl:fetchWith(posting,'<!DOCTYPE rss>'+rss)}),/RSS_INVALID/);
});

test('Lever permits one bounded transport retry, still rejects second failure and non-transport response errors',async()=>{
    const {fetchLeverPostings}=await import('../supabase/functions/_shared/gpir-open-positions-lever.mjs');
    const source={sourceId:'lever-fixture',publisher:'Fixture Payments',site:'fixture',feedUrl:'https://api.lever.co/v0/postings/fixture?mode=json',approved:true,enabled:true,completeSnapshot:true};
    const requested=[];
    const data=options=>new Response(JSON.stringify([]),{headers:{'content-type':'application/json'},...options});
    const rows=await fetchLeverPostings(source,{now,fetchImpl:async(url,opt)=>{
        requested.push(url);assert.equal(opt.method,'GET');assert.equal(opt.redirect,'error');
        if(requested.length===1)throw new DOMException('timeout','TimeoutError');
        return data();
    }});
    assert.deepEqual(rows,[]);assert.equal(requested.length,2);assert.equal(requested[0],requested[1]);
    let failed=0;
    await assert.rejects(fetchLeverPostings(source,{now,fetchImpl:async()=>{failed++;throw new DOMException('timeout','TimeoutError');}}),/timeout/);
    assert.equal(failed,2);
    let bad=0;
    await assert.rejects(fetchLeverPostings(source,{now,fetchImpl:async()=>{bad++;return data({status:503});}}),/LEVER_SOURCE_UNAVAILABLE|LEVER_FEED_UNAVAILABLE|LEVER_INVENTORY_UNAVAILABLE|LEVER_HTTP/);
    assert.equal(bad,1);
});

test('Workable public job board uses original publication date, exact employer and requisition links',async()=>{
    const {fetchStructuredSource}=await import('../supabase/functions/_shared/gpir-open-positions.mjs');
    const source={sourceId:'workable-fixture',publisher:'Fixture Payments',sourceType:'OFFICIAL_EMPLOYER',paymentScope:'PAYMENTS',adapter:'workable-public-v1',site:'fixture',approved:true,enabled:true,completeSnapshot:true,employerNames:['Fixture Payments'],feedUrl:'https://apply.workable.com/api/v1/widget/accounts/fixture?details=true',sourceHosts:['www.workable.com','apply.workable.com'],applicationHosts:['apply.workable.com']};
    const registry=[{countryCode:'AE',country:'United Arab Emirates',region:'GCC'}];
    const job=(id,props={})=>({shortcode:id,title:'Payments Partnerships',country:'United Arab Emirates',city:'Dubai',published_on:'2026-12-23',workplace_type:'hybrid',employment_type:'Full time',description:'Build cross-border payments',url:'https://apply.workable.com/fixture/j/'+id+'/apply/',application_url:'https://apply.workable.com/fixture/j/'+id+'/',...props});
    const payload={name:'Fixture Payments',jobs:[job('ABCDE12345'),job('ABCDE12346',{published_on:'2026-11-24'}),job('ABCDE12347',{published_on:undefined,created_at:'2026-12-23'}),job('ABCDE12348',{country:'Unknown'}),job('ABCDE12349',{title:'Bank Branch Manager'}),job('ABCDE12340',{locations:[{country:'United Arab Emirates'},{country:'Singapore'}]})]};
    const request=async url=>{assert.equal(url,source.feedUrl);return Response.json(payload);};
    const rows=await fetchStructuredSource(source,{now,countryRegistry:registry,fetchImpl:request});
    assert.equal(rows.length,1);assert.equal(rows[0].countryCode,'AE');assert.equal(rows[0].workMode,'HYBRID');assert.equal(rows[0].source.postedAt,'2026-12-23');
    assert.match(rows[0].applicationUrl,/ABCDE12345\/apply\/$/);
    const offsite=await fetchStructuredSource(source,{now,countryRegistry:registry,fetchImpl:async()=>Response.json({
        name:payload.name,jobs:[job('ABCDE12345',{workplace_type:'off-site'})]
    })});
    assert.equal(offsite.length,1);
    assert.equal(offsite[0].workMode,'OFFSITE');
    assert.equal(offsite[0].dedupeKey,rows[0].dedupeKey);
    await assert.rejects(fetchStructuredSource(source,{now,countryRegistry:registry,fetchImpl:async()=>Response.json({...payload,name:'Unrelated company'})}),/INVENTORY_IDENTITY/);
    await assert.rejects(fetchStructuredSource(source,{now,countryRegistry:registry,fetchImpl:async()=>Response.json({name:payload.name,jobs:[job('ABCDE12345',{url:'https://apply.workable.com/other/j/9999999999/apply',application_url:'https://example.test'})]})}),/LINK_IDENTITY/);
});

test('Greenhouse requires matching complete board and explicit original date and country; prospects excluded',async()=>{
    const {fetchStructuredSource}=await import('../supabase/functions/_shared/gpir-open-positions.mjs');
    const source={sourceId:'greenhouse-fixture',publisher:'Fixture Payments',sourceType:'OFFICIAL_EMPLOYER',paymentScope:'PAYMENTS',adapter:'greenhouse-job-board-v1',site:'fixture',approved:true,enabled:true,completeSnapshot:true,employerNames:['Fixture Payments'],feedUrl:'https://boards-api.greenhouse.io/v1/boards/fixture/jobs',sourceHosts:['boards-api.greenhouse.io','job-boards.greenhouse.io'],applicationHosts:['job-boards.greenhouse.io']};
    const registry=[{countryCode:'SG',country:'Singapore',region:'APAC'},{countryCode:'CA',country:'Canada',region:'NORTH_AMERICA'}];
    const job=(id,props={})=>({id,internal_job_id:id,title:'Payments Manager',updated_at:'2026-12-23T00:00:00Z',absolute_url:'https://job-boards.greenhouse.io/fixture/jobs/'+id,location:{name:'Singapore'},...props});
    const jobs=[job(1),job(2,{location:{name:'San Francisco, CA'}}),job(3,{internal_job_id:null}),job(4)];
    const request=async url=>{
        if(url===source.feedUrl)return Response.json({jobs,meta:{total:jobs.length}});
        const id=Number(url.split('/').pop());assert.notEqual(id,3);
        return Response.json({...jobs.find(j=>j.id===id),company_name:'Fixture Payments',first_published:id===4?undefined:'2026-12-23T00:00:00Z',content:'Payments infrastructure'});
    };
    const rows=await fetchStructuredSource(source,{now,countryRegistry:registry,fetchImpl:request});
    assert.equal(rows.length,1);assert.equal(rows[0].countryCode,'SG');assert.equal(rows[0].source.postedAt,'2026-12-23');
    await assert.rejects(fetchStructuredSource(source,{now,countryRegistry:registry,fetchImpl:async()=>Response.json({jobs,meta:{total:99}})}),/INVENTORY_IDENTITY/);
    await assert.rejects(fetchStructuredSource(source,{now,countryRegistry:registry,fetchImpl:async url=>url===source.feedUrl?Response.json({jobs,meta:{total:jobs.length}}):Response.json({...jobs[0],company_name:'Unrelated company'})}),/DETAIL_IDENTITY/);
});
test('Lever bound JobPosting evidence requires a unique exact title and employer',async()=>{
    const {originalPostingDay}=await import('../supabase/functions/_shared/gpir-open-positions-freshness.mjs');
    const listing={title:'Director & Operations',source:{url:'https://jobs.lever.co/nium/fixture-123'},requisitionId:'fixture-123'};
    const posting={'@type':'JobPosting',title:'Director &amp; Operations',hiringOrganization:{name:'Nium'},datePosted:'2026-12-23'};
    const html=value=>'<script type="application/ld+json">'+JSON.stringify(value)+'</script>';
    assert.equal(originalPostingDay(html(posting),listing,'Nium'),'2026-12-23');
    assert.equal(originalPostingDay(html(posting),listing),null);
    assert.equal(originalPostingDay(html({...posting,title:'Different role'}),listing,'Nium'),null);
    assert.equal(originalPostingDay(html({...posting,url:'https://jobs.lever.co/nium/other'}),listing,'Nium'),null);
    assert.equal(originalPostingDay(html([posting,{...posting,datePosted:'2026-12-24'}]),listing,'Nium'),null);
});

test('Greenhouse preserves explicit prefix or office country and provider work type',async()=>{
    const source={sourceId:'greenhouse-fixture',publisher:'Fixture Payments',sourceType:'OFFICIAL_EMPLOYER',paymentScope:'PAYMENTS',
        adapter:'greenhouse-job-board-v1',site:'fixture',approved:true,enabled:true,completeSnapshot:true,
        employerNames:['Fixture Payments'],feedUrl:'https://boards-api.greenhouse.io/v1/boards/fixture/jobs',
        sourceHosts:['boards-api.greenhouse.io','job-boards.greenhouse.io'],applicationHosts:['job-boards.greenhouse.io']};
    const countryRegistry=[{countryCode:'US',country:'United States',region:'NORTH AMERICA'},{countryCode:'CA',country:'Canada',region:'NORTH AMERICA'}];
    const jobs=['USA - GA - Atlanta','Dallas, TX','Toronto, Canada'].map((location,index)=>({
        id:index+1,internal_job_id:index+1,title:'Payments Operations',location:{name:location},
        absolute_url:'https://job-boards.greenhouse.io/fixture/jobs/'+(index+1)
    }));
    const rows=await fetchStructuredSource(source,{now,countryRegistry,fetchImpl:async url=>{
        if(url===source.feedUrl)return Response.json({jobs,meta:{total:jobs.length}});
        const id=Number(url.split('/').at(-1));
        return Response.json({...jobs[id-1],company_name:'Fixture Payments',first_published:'2026-12-23T12:00:00Z',
            offices:id===1?[]:[{location:'Texas, United States'}],
            metadata:[{name:'Work Type',value_type:'single_select',value:'Hybrid'}]});
    }});
    assert.deepEqual(rows.map(row=>[row.requisitionId,row.countryCode,row.workMode]),[['1','US','HYBRID'],['2','US','HYBRID']]);
});

test('Tranglo requires API total, matching current index, publication date and exact apply form',async()=>{
    const source={sourceId:'tranglo-wordpress',publisher:'Tranglo',sourceType:'OFFICIAL_EMPLOYER',paymentScope:'PAYMENTS',
        adapter:'tranglo-wordpress-v1',approved:true,enabled:true,completeSnapshot:true,sourceHosts:['tranglo.com'],
        applicationHosts:['tranglo.com'],feedUrl:'https://tranglo.com/wp-json/wp/v2/vacancy?per_page=100'};
    const location='Kuala Lumpur',job='https://tranglo.com/vacancy/fixture/';
    const countryRegistry=[{countryCode:'MY',country:'Malaysia',region:'APAC'}];
    const get=({total='1',action='/vacancy/fixture/#wpcf7-test',date='2026-12-23T00:10:00'}={})=>async url=>{
        if(url===source.feedUrl)return Response.json([{id:42,link:job,type:'vacancy',status:'publish',date_gmt:date,
            title:{rendered:'Payments &#8211; Analyst'},content:{protected:false,rendered:'Payments fixture'}}],
            {headers:{'x-wp-total':total,'x-wp-totalpages':'1'}});
        if(url==='https://tranglo.com/career/')return new Response('<a href="'+job+'" class="career-vacancy-link" data-department="payments"><p class="career-vacancy-name">Payments - Analyst</p><p class="career-vacancy-location">'+location+'</p></a>',{headers:{'content-type':'text/html'}});
        assert.equal(url,job);
        return new Response('<a href="#upload">Apply now</a><form action="'+action+'"></form>',{headers:{'content-type':'text/html'}});
    };
    const run=fetchImpl=>fetchStructuredSource(source,{fetchImpl,now,countryRegistry});
    const rows=await run(get());
    assert.deepEqual(rows.map(row=>[row.dedupeKey,row.source.postedAt,row.applicationUrl]),[['tranglo-wordpress:42','2026-12-23',job+'#upload']]);
    assert.deepEqual(await run(get({date:'2026-11-01T00:00:00'})),[]);
    await assert.rejects(run(get({total:'2'})),/INCOMPLETE/);
    await assert.rejects(run(get({action:'/vacancy/other/#wpcf7-test'})),/APPLICATION_IDENTITY/);
});

test('Tranglo authorizes only canonical official source and application URLs', async () => {
    const source = {
        publisher: 'Tranglo', sourceType: 'OFFICIAL_EMPLOYER', adapter: 'tranglo-wordpress-v1',
        approved: true, enabled: true, completeSnapshot: true,
        sourceHosts: ['tranglo.com'], applicationHosts: ['tranglo.com'],
        feedUrl: 'https://tranglo.com/wp-json/wp/v2/vacancy?per_page=100'
    };
    const job = 'https://tranglo.com/vacancy/fixture/';
    const record = {source: {url: job}, applicationUrl: job + '#upload'};
    assert.equal(isTrangloPostingLink(record, source), true);
    for (const url of [
        'https://tranglo.com.example.test/vacancy/fixture/',
        'https://example.test/vacancy/tranglo.com/',
        'https://example.test/vacancy/fixture/?site=https://tranglo.com',
        'https://tranglo.com@example.test/vacancy/fixture/',
        'https://tranglo.com:8443/vacancy/fixture/',
        'http://tranglo.com/vacancy/fixture/',
        'https://[tranglo.com/vacancy/fixture/'
    ]) {
        assert.equal(isTrangloPostingLink({...record, source: {url}}, source), false, url);
        assert.equal(isTrangloPostingLink({...record, applicationUrl: url + '#upload'}, source), false, url);
    }
    for (const field of ['sourceHosts', 'applicationHosts']) {
        const invalid = {...source, [field]: 'tranglo.com.example.test'};
        assert.equal(isTrangloPostingLink(record, invalid), false);
        await assert.rejects(fetchStructuredSource(invalid, {
            fetchImpl: async () => assert.fail('Unapproved source reached fetch')
        }), /SOURCE_NOT_AUTHORIZED/);
    }
    await assert.rejects(fetchStructuredSource(source, {
        fetchImpl: async (url, options) => {
            assert.ok(['https://tranglo.com/career/', source.feedUrl].includes(url));
            assert.equal(options.redirect, 'error');
            return Response.redirect('https://example.test/vacancy/fixture/');
        }
    }), /UNAVAILABLE/);
});
