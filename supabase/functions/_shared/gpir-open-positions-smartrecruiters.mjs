// Public employer Posting API, documented by SmartRecruiters. No applicant
// data, private postings, credentials, submission, redirects or inferred dates.
import { postingDay, eligiblePostingDay } from './gpir-open-positions-freshness.mjs';
import { roleFor, experienceFor, employmentTypeFor } from './gpir-open-positions-lever.mjs';

const clean=(v,n=180)=>typeof v==='string'?v.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,n):'';
const PAGE=100,MAX=2000;
function base(source){return 'https://api.smartrecruiters.com/v1/companies/'+source.site+'/postings';}
function validPostingUrl(value,id,source,application=false){
    try{
        const u=new URL(value),path=u.pathname.split('/'),slug=path[2]||'';
        return u.protocol==='https:'&&u.hostname==='jobs.smartrecruiters.com'&&!u.port&&!u.username&&!u.password&&!u.hash&&
            path.length===3&&path[1].toLowerCase()===source.site.toLowerCase()&&
            (slug===id||slug.startsWith(id+'-'))&&(!u.search||(application&&u.search==='?oga=true'));
    }catch{return false;}
}
export function isSmartRecruitersPostingLink(record,source){
    return source?.adapter==='smartrecruiters-postings-v1'&&/^\d+$/.test(record.requisitionId)&&
        validPostingUrl(record.source?.url,record.requisitionId,source)&&validPostingUrl(record.applicationUrl,record.requisitionId,source,true)&&
        new URL(record.source.url).pathname===new URL(record.applicationUrl).pathname;
}
async function getJson(url,fetchImpl){
    let response;
    for(let attempt=0;attempt<2;attempt++){
        try{response=await fetchImpl(url,{method:'GET',headers:{accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(12000)});break;}
        catch(error){if(attempt||!['AbortError','TimeoutError','TypeError'].includes(error?.name))throw error;}
    }
    if(!response.ok||(response.url&&response.url!==url)||!/^application\/json(?:;|$)/i.test(response.headers.get('content-type')||''))throw Error('SMARTRECRUITERS_SOURCE_UNAVAILABLE');
    const reader=response.body?.getReader();if(!reader)throw Error('SMARTRECRUITERS_BODY_MISSING');
    let size=0;const decoder=new TextDecoder();let body='';
    try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>5000000){await reader.cancel();throw Error('SMARTRECRUITERS_BODY_LIMIT');}body+=decoder.decode(value,{stream:true});}body+=decoder.decode();}
    finally{reader.releaseLock();}
    return JSON.parse(body);
}
export async function fetchSmartRecruitersPostings(source,{fetchImpl=fetch,now=new Date(),countryRegistry=[]}={}){
    if(source?.approved!==true||source.enabled!==true||source.completeSnapshot!==true||!/^[A-Za-z0-9-]+$/.test(source.site||'')||source.feedUrl!==base(source))throw Error('SMARTRECRUITERS_SOURCE_NOT_AUTHORIZED');
    const inventory=[],ids=new Set();let total;
    for(let offset=0;offset<MAX;offset+=PAGE){
        const payload=await getJson(base(source)+'?limit='+PAGE+'&offset='+offset,fetchImpl);
        if(!Number.isSafeInteger(payload?.totalFound)||payload.totalFound<0||payload.totalFound>MAX||!Array.isArray(payload.content)||payload.content.length!==Math.min(PAGE,Math.max(0,payload.totalFound-offset))||(total!==undefined&&payload.totalFound!==total))throw Error('SMARTRECRUITERS_INCOMPLETE_INVENTORY');
        total=payload.totalFound;
        for(const row of payload.content){
            const id=row?.id;
            if(typeof id!=='string'||!/^\d+$/.test(id)||ids.has(id)||row.company?.identifier?.toLowerCase()!==source.site.toLowerCase()||row.ref!==base(source)+'/'+id)throw Error('SMARTRECRUITERS_INVENTORY_IDENTITY');
            ids.add(id);
            // Explicit releasedDate is the official API's date when the posting
            // was released; a provider creation/updated date is never used.
            if(row.visibility==='PUBLIC'&&eligiblePostingDay(row.releasedDate,now))inventory.push(row);
        }
        if(offset+PAGE>=total)break;
    }
    // Every recent public posting needs authoritative details and its exact
    // original application destination. Failure to fetch a detail aborts this
    // source cycle rather than mistaking an incomplete response for a closure.
    const records=[];
    for(let i=0;i<inventory.length;i+=12){
        const batch=await Promise.all(inventory.slice(i,i+12).map(async row=>{
            const detail=await getJson(base(source)+'/'+row.id,fetchImpl);
            if(detail.id!==row.id||detail.company?.identifier?.toLowerCase()!==source.site.toLowerCase())throw Error('SMARTRECRUITERS_DETAIL_IDENTITY');
            if(detail.uuid!==row.uuid||detail.jobAdId!==row.jobAdId)return null;
            if(detail.active!==true||detail.visibility!=='PUBLIC')return null;
            if(postingDay(detail.releasedDate)!==postingDay(row.releasedDate))return null;
            const check={requisitionId:row.id,source:{url:detail.postingUrl},applicationUrl:detail.applyUrl};
            if(!isSmartRecruitersPostingLink(check,source))return null;
            const code=String(detail.location?.country||'').toUpperCase();
            const country=countryRegistry.find(c=>c.countryCode===code);
            if(!country||code!==String(row.location?.country||'').toUpperCase())return null;
            const title=clean(detail.name),team=clean(row.department?.label||detail.function?.label,100);
            const sections=detail.jobAd?.sections||{};
            const description=clean([sections.jobDescription?.text,sections.qualifications?.text].filter(Boolean).join(' '),20000);
            const location=clean(detail.location?.fullLocation||[detail.location?.city,country.country].filter(Boolean).join(', '));
            if(!title||!location)return null;
            const workMode=detail.location?.remote===true?'REMOTE':detail.location?.hybrid===true?'HYBRID':'NOT_STATED';
            return {requisitionId:row.id,title,employer:source.publisher,location,region:country.region,countryCode:country.countryCode,
                hiringCountryCode:source.hiringCountryCode||null,hiringCountryEvidenceUrl:source.hiringCountryEvidenceUrl||null,hiringCountryValidatedAt:source.hiringCountryCode?new Date(now).toISOString().slice(0,10):null,
                experienceYears:experienceFor(description),roleFamily:roleFor(title,team),vertical:team,workMode,employmentType:employmentTypeFor(detail.typeOfEmployment?.label),
                summary:clean(description,500),skills:[],compensation:'',visa:'',relocation:'',datePosted:postingDay(detail.releasedDate),deadline:null,
                sourceUrl:detail.postingUrl,applicationUrl:detail.applyUrl,evidence:'Active public posting in complete official SmartRecruiters employer inventory; matching public detail, explicit release date and canonical application link.',
                validatedAt:new Date(now).toISOString().slice(0,10),status:'ACTIVE'};
        }));
        records.push(...batch.filter(Boolean));
    }
    return records;
}
