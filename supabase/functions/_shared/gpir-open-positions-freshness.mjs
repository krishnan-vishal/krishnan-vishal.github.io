// Verify an explicit original datePosted from the original employer's
// approved listing. Never infer posting date from acquisition or createdAt.
import { isLeverPostingLink } from './gpir-open-positions-lever.mjs';
export const postingDay = value => {
    if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value))return null;
    const day=value.slice(0,10),timestamp=Date.parse(day+'T00:00:00Z');
    return Number.isFinite(timestamp)&&new Date(timestamp).toISOString().slice(0,10)===day&&Number.isFinite(Date.parse(value))?day:null;
};
export const eligiblePostingDay=(day,now)=>{
    const parsed=postingDay(day),time=Date.parse(parsed+'T00:00:00Z'),current=new Date(now).getTime();
    return Boolean(parsed&&Number.isFinite(current)&&time<=current&&time+14*86400000>current);
};
function jobPostings(value){
    if(Array.isArray(value))return value.flatMap(jobPostings);
    if(!value||typeof value!=='object')return [];
    return [...((value['@type']==='JobPosting'||Array.isArray(value['@type'])&&value['@type'].includes('JobPosting'))?[value]:[]),
      ...jobPostings(value['@graph'])];
}
// Some Lever detail pages omit both JSON-LD link and identifier. Only
// consider that shape on the verified requisition response, with one posting
// and independently matching employer and full title.
const displayText = value => typeof value==='string'
    ? value.replace(/&amp;|&#38;/gi,'&').normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase()
    : '';
export function originalPostingDay(html,record,boundEmployer=''){
    const dates=new Set(), unlinked=[];
    let postingCount=0;
    for(const hit of html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)){
        let parsed;try{parsed=JSON.parse(hit[1]);}catch{continue;}
        for(const job of jobPostings(parsed)){
            postingCount++;
            const url=typeof job.url==='string'?job.url:job.mainEntityOfPage?.['@id'];
            const identifier=typeof job.identifier==='string'?job.identifier:job.identifier?.value;
            // Never trust unrelated JobPosting markup or inferred dates.
            if(!url&&!identifier){
                if(boundEmployer&&displayText(job.hiringOrganization?.name)===displayText(boundEmployer)&&
                    displayText(job.title)&&displayText(job.title)===displayText(record.title))
                    unlinked.push(postingDay(job.datePosted));
                continue;
            }
            if(url?url!==record.source.url:String(identifier||'')!==record.requisitionId)continue;
            const day=postingDay(job.datePosted);if(day)dates.add(day);
        }
    }
    if(!dates.size&&postingCount===1&&unlinked.length===1)return unlinked[0];
    return dates.size===1?[...dates][0]:null;
}
async function readPostingDay(record,source,fetchImpl){
    if(!isLeverPostingLink(record,source))return null;
    try{
        const response=await fetchImpl(record.source.url,{method:'GET',headers:{accept:'text/html'},redirect:'error',signal:AbortSignal.timeout(4000)});
        if(!response.ok||(response.url&&response.url!==record.source.url)||!/^text\/html(?:;|$)/i.test(response.headers.get('content-type')||''))return null;
        const reader=response.body?.getReader();if(!reader)return null;
        // Nium includes large inline assets before its authoritative JobPosting JSON-LD.
        const limit=source.sourceId==='lever-nium'&&source.site==='nium'?1000000:750000;
        const decoder=new TextDecoder();let html='',size=0;
        try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
            if(size>limit){await reader.cancel();return null;}html+=decoder.decode(value,{stream:true});}html+=decoder.decode();}
        finally{reader.releaseLock();}
        return originalPostingDay(html,record,source.publisher);
    }catch{return null;}
}
export async function scopeOriginalPostingDates(listings,{active,sourceRegistry,now,fetchImpl,maxLookups=240, maxParallel=12, lookupBudgetMs=48000,lookupHints=new Map()}){
    const approved=new Map(sourceRegistry.map(s=>[s.sourceId,s]));
    const existing=new Map(active.map(r=>[r.dedupeKey,r]));
    const accepted=[],unknown=new Map();
    for(const record of listings){
        const prior=existing.get(record.dedupeKey),old=postingDay(prior?.source?.postedAt),current=postingDay(record.source?.postedAt);
        const sameOrigin=prior?.source?.sourceId===record.source?.sourceId&&prior?.source?.url===record.source?.url&&prior?.applicationUrl===record.applicationUrl;
        // Approved original evidence is retained; a re-post cannot move it forward.
        const day=(current||sameOrigin)?[old,current].filter(Boolean).sort()[0]:null;
        if(day){
            if(eligiblePostingDay(day,now))accepted.push({...record,source:{...record.source,postedAt:day}});
            continue;
        }
        if(!approved.has(record.source?.sourceId))continue;
        const list=unknown.get(record.source.sourceId)||[];list.push(record);unknown.set(record.source.sourceId,list);
    }
    // Same daily inventory, bounded lookup budget and rotation across sources.
    // Do not rescan already verified original-date evidence.
    const dayIndex=Math.floor(new Date(now).getTime()/86400000);
    // Recent provider creation metadata prioritizes scarce listing-page reads only.
    // It is NOT a posting date; every selected candidate still requires matching
    // authoritative datePosted and the unchanged original/first-publication cap.
    // Keep one in four reads available for older/unknown hints (rotating fairness).
    const recentCutoff=new Date(now).getTime()-14*86400000;
    const priorityCutoff=new Date(now).getTime()-48*3600000;
    const queues=[...unknown.values()].map(rows=>{
        rows.sort((a,b)=>a.dedupeKey.localeCompare(b.dedupeKey));
        const recent=rows.filter(r=>(lookupHints.get(r.dedupeKey)||0)>=recentCutoff).sort((a,b)=>Number(lookupHints.get(b.dedupeKey)>=priorityCutoff)-Number(lookupHints.get(a.dedupeKey)>=priorityCutoff)||lookupHints.get(b.dedupeKey)-lookupHints.get(a.dedupeKey)||a.dedupeKey.localeCompare(b.dedupeKey));
        const others=rows.filter(r=>!((lookupHints.get(r.dedupeKey)||0)>=recentCutoff));
        const cursor=others.length?(dayIndex*Math.max(1,Math.floor(maxLookups/Math.max(1,unknown.size))))%others.length:0;
        const rotating=[...others.slice(cursor),...others.slice(0,cursor)],ordered=[];
        while(recent.length||rotating.length){for(let n=0;n<3&&recent.length;n++)ordered.push(recent.shift());if(rotating.length)ordered.push(rotating.shift());}
        return ordered;
    });
    const lookups=[];
    while(lookups.length<maxLookups&&queues.some(q=>q.length)){
        for(const q of queues){if(q.length&&lookups.length<maxLookups)lookups.push(q.shift());}
    }
    const deadline=Date.now()+lookupBudgetMs;
    for(let i=0;i<lookups.length&&Date.now()+4000<=deadline;i+=maxParallel){
        const verified=await Promise.all(lookups.slice(i,i+maxParallel).map(async record=>{
            const verified=await readPostingDay(record,approved.get(record.source.sourceId),fetchImpl);
            const priorDay=postingDay(existing.get(record.dedupeKey)?.source?.postedAt);
            const day=verified?[priorDay,verified].filter(Boolean).sort()[0]:null;
            return eligiblePostingDay(day,now)?{...record,source:{...record.source,postedAt:day}}:null;
        }));
        accepted.push(...verified.filter(Boolean));
    }
    return accepted;
}
