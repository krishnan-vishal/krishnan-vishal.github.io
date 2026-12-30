import { confirmedAdminWebSession } from '../_shared/gpir-admin-web.mjs';
import { publicVacancy } from '../_shared/gpir-open-positions.mjs';
import { isGpirMcpOAuthRequest } from '../_shared/gpir-mcp-oauth.mjs';
import { expertDirectory } from "../_shared/gpir-expert-directory.mjs";
import { industryDirectory } from "../_shared/gpir-industry-directory.mjs";
import { resolveSubscriberAccess } from "../_shared/gpir-reader-entitlement.mjs";

const origin = "https://fintechoisis.com";
const projectUrl = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const qaReaderId = Deno.env.get("GPIR_SOURCE_DIRECTORY_QA_READER_ID");

Deno.serve(async (request) => {
    const headers = {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "authorization, apikey, content-type",
        "Cache-Control": "private, no-store",
        "Content-Type": "application/json"
    };
    const reply = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers });

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (isGpirMcpOAuthRequest(request) && !(await confirmedAdminWebSession(request))) return reply({ error: "MCP_GATEWAY_REQUIRED" }, 403);
    const routeParams=new URL(request.url).searchParams;
    const preferenceWrite=request.method==="POST"&&routeParams.get("catalog")==="open-positions"&&routeParams.get("preferences")==="1";
    if(request.method!=="GET"&&!preferenceWrite)return reply({error:"METHOD_NOT_ALLOWED"},405);
    if(preferenceWrite&&request.headers.get("origin")!==origin)return reply({error:"ORIGIN_DENIED"},403);
    if (!projectUrl || !serviceKey) return reply({ error: "DIRECTORY_UNAVAILABLE" }, 503);

    try {
        const params = new URL(request.url).searchParams;
        if (params.get('catalog') === 'open-positions') {
            if ([...params.keys()].some(key => key !== 'catalog' && !(preferenceWrite&&key==='preferences'))) return reply({error:'VACANCY_FILTER_INVALID'},400);
            // The existing subscriber authorization is authoritative; never
            // use a browser flag or the directory QA exception for job cards.
            const token = request.headers.get("Authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
            if (!token) return reply({error:'READER_REQUIRED'},401);
            const access = await resolveSubscriberAccess({supabaseUrl:projectUrl,serviceKey,accessToken:token,
                adminReaderId:Deno.env.get("GPIR_ADMIN_READER_ID")});
            if (access.decision === "ERROR") return reply({error:'DIRECTORY_UNAVAILABLE'},503);
            if (access.decision === "UNAUTHENTICATED") return reply({error:'READER_REQUIRED'},401);
            if (access.decision !== "ALLOW") return reply({error:'ENTITLEMENT_REQUIRED'},403);
            const databaseHeaders = new Headers({'content-type':'application/json'});
            databaseHeaders.set('apikey',serviceKey);
            if (!serviceKey.startsWith('sb_secret_')) databaseHeaders.set('Authorization','Bearer '+serviceKey);
            // No user identity or subscription claim arrives in the body.
            // The same verified human subscriber boundary controls preferences.
            const preferences=async(action:string,filters:Record<string,unknown>|null=null)=>{
                if(!access.userId)throw Error('PREFERENCE_READER_REQUIRED');
                const response=await fetch(projectUrl+'/rest/v1/rpc/gpir_open_positions_preferences',{
                    method:'POST',headers:databaseHeaders,body:JSON.stringify({p_user_id:access.userId,p_action:action,p_filters:filters}),
                    redirect:'error',signal:AbortSignal.timeout(5000)
                });
                if(!response.ok)throw Error('PREFERENCES_UNAVAILABLE');
                const value=await response.json();
                if(!value||typeof value!=='object'||Array.isArray(value))throw Error('PREFERENCES_UNAVAILABLE');
                return value;
            };
            if(preferenceWrite){
                if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))return reply({error:'PREFERENCE_INVALID'},400);
                const reader=request.body?.getReader();
                if(!reader)return reply({error:'PREFERENCE_INVALID'},400);
                let body='',size=0;const decoder=new TextDecoder();
                try{for(;;){
                    const {done,value}=await reader.read();
                    if(done)break;size+=value.byteLength;if(size>2048){await reader.cancel();return reply({error:'PREFERENCE_INVALID'},413);}
                    body+=decoder.decode(value,{stream:true});
                }body+=decoder.decode();}finally{reader.releaseLock();}
                let input:any;try{input=JSON.parse(body);}catch{return reply({error:'PREFERENCE_INVALID'},400);}
                if(!input||!['save','reset'].includes(input.action)||Object.keys(input).some(k=>!['action','filters'].includes(k))||
                    (input.action==='save'&&(!input.filters||typeof input.filters!=='object'||Array.isArray(input.filters)))||
                    (input.action==='reset'&&input.filters!==undefined))return reply({error:'PREFERENCE_INVALID'},400);
                try{return reply({preferences:await preferences(input.action,input.action==='save'?input.filters:null)});}
                catch{return reply({error:'PREFERENCE_NOT_SAVED'},503);}
            }
            const response=await fetch(projectUrl+'/rest/v1/rpc/gpir_open_positions_catalogue',{
                method:'POST',headers:databaseHeaders,body:'{}',redirect:'error',signal:AbortSignal.timeout(8000)
            });
            if (!response.ok) return reply({error:'VACANCY_PUBLICATION_NOT_AUTHORIZED'},503);
            const catalogue=await response.json();
            if(catalogue?.status!=='VERIFIED'||!Array.isArray(catalogue.records))
                return reply({error:'VACANCY_PUBLICATION_NOT_AUTHORIZED'},503);
            const records=catalogue.records.filter((r: Record<string,unknown>)=>r.accessClass==='ENTITLED')
                .map((r: Record<string,unknown>)=>({...publicVacancy(r),accessClass:'ENTITLED'}));
            let savedPreferences=null;
            try{savedPreferences=await preferences('read');}catch{/* independent optional account preference read; never block approved inventory */}
            return reply({schemaVersion:'1.0',access:'ALLOW',records,preferences:savedPreferences});
        }
        const experts = params.get('catalog') === 'experts';
        const fintech = params.get('catalog') === 'fintech';
        const industry = params.get('catalog') === 'industry';
        const previewOnly = fintech && params.get('view') === 'preview';
        const token = request.headers.get("Authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
        const access = token && !previewOnly
            ? await resolveSubscriberAccess({ supabaseUrl: projectUrl, serviceKey, accessToken: token, adminReaderId: Deno.env.get("GPIR_ADMIN_READER_ID"), ...(!fintech && !experts && !industry && { directoryQaReaderId: qaReaderId, directoryQaEmail: 'testxyz@fintechoisis.com' }) })
            : { decision: "UNAUTHENTICATED" };
        if (access.decision === "ERROR") return reply({ error: "DIRECTORY_UNAVAILABLE" }, 503);
        const full = access.decision === "ALLOW";
        const select = full ? "region,kind,country_code,country,name,official_url,summary,coverage" : "region,kind,country_code,country,name";
        const databaseHeaders = new Headers();
        databaseHeaders.set("apikey", serviceKey);
        databaseHeaders.set("Authorization", `Bearer ${serviceKey}`);
        // Aggregate-only homepage relay; do not expose protected directory rows.
        if (params.get('view') === 'editorial-inventory' && !params.has('catalog')) {
            const read = async (table: string, query: Record<string,string>, order: string) => {
                const rows: any[] = [];
                for (let offset=0; offset<50000; offset+=500) {
                    const q = new URLSearchParams({...query, order, limit:'500', offset:String(offset)});
                    const res = await fetch(projectUrl + '/rest/v1/' + table + '?' + q, {headers:databaseHeaders});
                    if (!res.ok) throw Error('Inventory unavailable');
                    const page = await res.json();
                    if (!Array.isArray(page) || page.length>500) throw Error('Invalid inventory');
                    rows.push(...page);
                    if(page.length<500) return rows;
                }
                throw Error('Inventory bound exceeded');
            };
            const [directory,announcements,candidates,regulatory,evidence,manifest,policies] = await Promise.all([
                read('gpir_source_directory',{select:'kind,country_code,name'},'region,kind,country_code,name'),
                read('global_announcements',{select:'canonical_url',publication_status:'eq.approved'},'id'),
                read('intelligence_candidates',{select:'canonical_url',candidate_status:'eq.APPROVED',validated_at:'not.is.null'},'id'),
                read('gpir_regulatory_documents',{select:'canonical_url',validation_state:'eq.VALIDATED'},'id'),
                read('gpir_intelligence_topic_sources',{select:'canonical_url',verified_at:'not.is.null'},'id'),
                fetch('https://fintechoisis.com/routes.json',{redirect:'error'}).then(async res => {
                    if (!res.ok) throw Error('Public route manifest unavailable');
                    const data = await res.json();
                    if (!Array.isArray(data?.routes) || data.routes.length !== data.recordCount || data.routes.length > 10000) throw Error('Invalid route manifest');
                    return data;
                }),
                read('gpir_publication_access_policies',{select:'publication_id',status:'eq.ACTIVE',review_state:'eq.EVIDENCED',access_class:'in.(PUBLIC,AUTHENTICATED,ENTITLED)'},'publication_id')
            ]);
            const countries=new Set(directory.map(row=>String(row.country_code||'').trim().toUpperCase()).filter(code=>/^[A-Z]{2,3}$/.test(code)));
            const urls=new Set([...announcements,...candidates,...regulatory,...evidence].map(row=>String(row.canonical_url||'').trim()).filter(url=>/^https?:\/\//i.test(url)));
            const eligible=new Set(policies.map(row=>row.publication_id));
            // Public route metadata is not itself a release approval. Intersect it with active evidenced policies.
            const published=manifest.routes.filter((row:any)=>eligible.has(row.identity)&&row.authAuthority==='supabase'&&row.controlledValidation===false&&/^\/[a-z0-9][a-z0-9-]*\/$/.test(row.route||''));
            const count=(type:string)=>new Set(published.filter((row:any)=>String(row.publicationType).toLowerCase().replace(/ /g,'-')===type).map((row:any)=>row.identity)).size;
            return reply({schemaVersion:1,countries:countries.size,bankEntries:directory.filter(row=>row.kind==='bank').length,associationEntries:directory.filter(row=>row.kind==='association').length,consumed:urls.size,evidencedChapters:count('research-chapter'),evidencedReports:count('research-publication')});
        }
        if (industry) {
            // Existing human subscription authority; no QA exemption, public preview,
            // new database grant, machine scope, publication or mutation.
            return reply(await industryDirectory(params, access.decision, async () => {
                const rows: unknown[] = [];
                for (let offset = 0; offset < 2000; offset += 100) {
                    const query = new URLSearchParams({
                        select: 'source_id,source_name,source_status,trust_tier,country,region_tags,category,official_url',
                        source_status: 'eq.GREEN', order: 'source_id', limit: '100', offset: String(offset)
                    });
                    const result = await fetch(projectUrl + '/rest/v1/source_registry?' + query, {
                        headers: databaseHeaders, redirect: 'error', signal: AbortSignal.timeout(5000)
                    });
                    if (!result.ok) throw Error('Industry directory unavailable');
                    const page = await result.json();
                    if (!Array.isArray(page) || page.length > 100) throw Error('Invalid industry registry page');
                    rows.push(...page);
                    if (page.length < 100) return rows;
                }
                throw Error('Industry registry bound exceeded');
            }));
        }
        if (experts) {
            databaseHeaders.set("Content-Type", "application/json");
            return reply(await expertDirectory(params, access.decision, async (query: Record<string, unknown>) => {
                const result = await fetch(projectUrl + '/rest/v1/rpc/gpir_domain_experts', {
                    method: 'POST', headers: databaseHeaders, body: JSON.stringify(query)
                });
                if (!result.ok) throw Error('Expert directory unavailable');
                return result.json();
            }));
        }
        if (fintech) {
            const result = await fetch(projectUrl + '/rest/v1/gpir_fintech_source_catalog?select=record', { headers: databaseHeaders });
            if (!result.ok) return reply({ error: 'DIRECTORY_UNAVAILABLE' }, 503);
            const records = (await result.json()).map((row: {record: Record<string, any>}) => row.record);
            const regions = [...new Set(records.flatMap((row: any) => row.regions))];
            const ranked = [...records].sort((a, b) =>
                Number(b.approved) - Number(a.approved) || a.name.localeCompare(b.name));
            const previewLimit = Math.floor(records.length / 10);
            const preview = new Set(ranked.filter(row => row.approved).slice(0, previewLimit));
            for (const region of [...new Set([...regions, 'Global'])].sort()) {
                if (preview.size >= previewLimit) break;
                const inRegion = (row: any) => row.regions.length ? row.regions.includes(region) : region === 'Global';
                if ([...preview].some(inRegion)) continue;
                const row = ranked.find(inRegion);
                if (row) preview.add(row);
            }
            for (const row of ranked) {
                if (preview.size >= previewLimit) break;
                preview.add(row);
            }
            const cards = full ? records : [...preview].map(row => ({
                name: row.name, regions: row.regions, category: row.category, approved: row.approved, sets: row.sets
            }));
            return reply({ cards, access: access.decision, totals: {
                sources: records.length, approved: records.filter((row: any) => row.approved).length,
                regions: regions.length, categories: new Set(records.map((row: any) => row.category)).size
            } });
        }
        const response = await fetch(`${projectUrl}/rest/v1/gpir_source_directory?select=${select}&order=region,kind,name,country_code`, {
            headers: databaseHeaders
        });
        if (!response.ok) return reply({ error: "DIRECTORY_UNAVAILABLE" }, 503);

        const groups = new Map<string, Array<Record<string, unknown>>>();
        for (const row of await response.json()) {
            const key = `${row.region}:${row.kind}`;
            const group = groups.get(key) ?? [];
            group.push(row);
            groups.set(key, group);
        }
        const cards = [...groups.values()].flatMap((group) =>
            full ? group : group.slice(0, Math.ceil(group.length / 10)));
        return reply({ cards, access: access.decision });
    } catch {
        return reply({ error: "DIRECTORY_UNAVAILABLE" }, 503);
    }
});



