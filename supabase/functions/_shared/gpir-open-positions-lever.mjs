// Official employer posting inventory, never submit applications or collect applicant data.
const text = (v,n=180) => typeof v==='string' ? v.trim().replace(/\s+/g,' ').slice(0,n) : '';
const cities={'singapore':'SG','mumbai':'IN','bengaluru':'IN','bangalore':'IN','chennai':'IN','gurugram':'IN','gurgaon':'IN','noida':'IN','new delhi':'IN','delhi':'IN','hyderabad':'IN','pune':'IN','kolkata':'IN','ahmedabad':'IN','london':'GB','manchester':'GB','san francisco':'US','new york':'US','miami':'US','austin':'US','chicago':'US','los angeles':'US','toronto':'CA','vancouver':'CA','dubai':'AE','abu dhabi':'AE','riyadh':'SA','valletta':'MT','vilnius':'LT','amsterdam':'NL','tokyo':'JP','hong kong':'HK','sydney':'AU','melbourne':'AU','jakarta':'ID','manila':'PH','bangkok':'TH','kuala lumpur':'MY','sao paulo':'BR','mexico city':'MX','cape town':'ZA','johannesburg':'ZA','nairobi':'KE','lagos':'NG','paris':'FR','berlin':'DE','frankfurt':'DE','luxembourg':'LU','uk':'GB','usa':'US','uae':'AE'};
function countryFor(label, registry) {
    const matches=new Set();
    for(const part of label.toLowerCase().split(/[,/|;()]/).map(x=>x.trim())){
        if(cities[part]) matches.add(cities[part]);
        for(const c of registry) if(part===c.country.toLowerCase()||part===c.countryCode.toLowerCase()) matches.add(c.countryCode);
    }
    return matches.size===1 ? registry.find(c=>c.countryCode===[...matches][0]) : null;
}
function roleFor(title,team){
    const v=(title+' '+team).toLowerCase();
    for(const [pattern,role] of [[/\b(front[- ]?end|ui engineer)\b/,'IT_FRONTEND'],[/\b(back[- ]?end|server[- ]side)\b/,'IT_BACKEND'],[/\bfull[- ]?stack\b/,'IT_FULL_STACK'],[/\b(cyber|data scientist|data engineer|machine learning)\b/,'CYBER_AI_DATA'],[/\b(software|developer|engineer|devops|technology|technical|qa)\b/,'IT_OTHER'],[/\b(compliance|aml|risk|fraud|kyc|sanctions)\b/,'AML_RISK_COMPLIANCE'],[/\b(treasury|finance|accounting|accountant)\b/,'FINANCE_TREASURY'],[/\b(payments|remittance|banking|settlement)\b/,'BANKING_PAYMENTS'],[/\b(product|operations|customer success|support)\b/,'PRODUCT_OPERATIONS'],[/\b(business|sales|marketing|partnership|director|executive|manager)\b/,'BUSINESS_LEADERSHIP']]) if(pattern.test(v)) return role;
    return 'OTHER';
}
function experienceFor(value){
    const m=[...value.matchAll(/\b(\d{1,2})\s*(?:\+|[-–]\s*\d{1,2})?\s+years?\s+(?:of\s+)?(?:relevant\s+|professional\s+|work\s+)?experience\b/gi)].map(x=>Number(x[1])).filter(x=>x<=60);
    if(m.length&&new Set(m).size===1)return m[0];
    if(!m.length&&/\b(fresh graduates? welcome|freshers? welcome|no (?:prior |previous )?experience required)\b/i.test(value))return 0;
    return null;
}
function link(value,source,id,apply){
    try{const u=new URL(value),p='/'+source.site+'/'+id+(apply?'/apply':'');return u.protocol==='https:'&&u.hostname==='jobs.lever.co'&&!u.port&&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname.replace(/\/$/,'')===p;}catch{return false;}
}
export function isLeverPostingLink(record,source){return source.adapter==='lever-postings-v0'&&link(record.source?.url,source,record.requisitionId,false)&&link(record.applicationUrl,source,record.requisitionId,true);}
async function boundedJson(r){
    if(!r.ok||!/^application\/json(?:\s*;|$)/i.test(r.headers.get('content-type')||''))throw Error('LEVER_FEED_UNAVAILABLE');
    const reader=r.body?.getReader();if(!reader)throw Error('LEVER_FEED_BODY_MISSING');
    let size=0;const chunks=[];for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>5000000){await reader.cancel();throw Error('LEVER_FEED_TOO_LARGE');}chunks.push(value);}
    const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
    return JSON.parse(new TextDecoder().decode(bytes));
}
export async function fetchLeverPostings(source,{fetchImpl=fetch,now=new Date(),countryRegistry=[]}={}){
    if(!source.approved||!source.enabled||!source.completeSnapshot||!/^[a-z0-9-]+$/.test(source.site||'')||source.feedUrl!=='https://api.lever.co/v0/postings/'+source.site+'?mode=json')throw Error('LEVER_SOURCE_NOT_AUTHORIZED');
    const records=[],seen=new Set();
    for(let page=0;page<20;page++){
        const u=new URL(source.feedUrl);u.searchParams.set('limit','100');u.searchParams.set('skip',String(page*100));
        const batch=await boundedJson(await fetchImpl(u.href,{method:'GET',headers:{accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(12000)}));
        if(!Array.isArray(batch)||batch.length>100)throw Error('LEVER_INCOMPLETE_INVENTORY');
        for(const posting of batch){
            const id=text(posting?.id,160),title=text(posting?.text),c=posting?.categories||{};
            if(!/^[a-zA-Z0-9-]+$/.test(id)||seen.has(id)||!title||!link(posting.hostedUrl,source,id,false)||!link(posting.applyUrl,source,id,true))throw Error('LEVER_INVALID_INVENTORY');
            seen.add(id);
            const labels=[...new Set([c.location,...(Array.isArray(c.allLocations)?c.allLocations:[]),...(Array.isArray(posting.allLocations)?posting.allLocations:[])].filter(x=>typeof x==='string'&&x.trim()))];
            const mapped=labels.map(x=>countryFor(x,countryRegistry));const country=mapped.length&&mapped.every(x=>x&&x.countryCode===mapped[0]?.countryCode)?mapped[0]:null;
            const mode=({remote:'REMOTE',hybrid:'HYBRID',onsite:'ONSITE','on-site':'ONSITE'})[String(posting.workplaceType||'').toLowerCase()]||'NOT_STATED';
            const type=({'full-time':'FULL_TIME','full time':'FULL_TIME','part-time':'PART_TIME','part time':'PART_TIME',contract:'CONTRACT',contractor:'CONTRACT',freelance:'FREELANCE',internship:'INTERNSHIP',temporary:'TEMPORARY'})[String(c.commitment||'').toLowerCase()]||'NOT_STATED';
            const location=text(labels.join(' / '))||(mode==='REMOTE'?'Remote; location not stated':'Location not stated'),team=text(c.team||c.department,100);
            const description=text([posting.descriptionPlain,posting.additionalPlain,...(Array.isArray(posting.lists)?posting.lists.map(x=>String(x?.content||'').replace(/<[^>]*>/g,' ')):[])].filter(Boolean).join(' '),20000);
            records.push({requisitionId:id,title,employer:source.publisher,location,region:country?.region||'GLOBAL / UNSPECIFIED',countryCode:country?.countryCode||null,hiringCountryCode:source.hiringCountryCode||null,hiringCountryEvidenceUrl:source.hiringCountryEvidenceUrl||null,hiringCountryValidatedAt:source.hiringCountryCode?source.verifiedAt:null,experienceYears:experienceFor(description),roleFamily:roleFor(title,team),vertical:team,workMode:mode,employmentType:type,summary:[title,team?'Team: '+team:'',location].filter(Boolean).join(' · '),skills:[],compensation:'',visa:'',relocation:'',deadline:null,sourceUrl:posting.hostedUrl,applicationUrl:posting.applyUrl,evidence:'Active official employer listing in a complete Lever Postings API inventory; original matching application URL.',validatedAt:now.toISOString().slice(0,10),status:'ACTIVE'});
        }
        if(batch.length<100)return records;
    }
    throw Error('LEVER_INVENTORY_LIMIT_EXCEEDED');
}
