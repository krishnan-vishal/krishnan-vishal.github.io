// Documented public career-site RSS only. No credentials, applicant data,
// redirects, form submission, or inference of dates or countries.
import { postingDay, eligiblePostingDay } from './gpir-open-positions-freshness.mjs';
import { roleFor, experienceFor, employmentTypeFor } from './gpir-open-positions-lever.mjs';
const PAGE=100, MAX_PAGES=20;
const clean=(v,n=180)=>typeof v==='string'?v.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,n):'';
function decode(value){
    return value.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi,m=>{
        const entities={'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"};
        if(entities[m])return entities[m];
        const num=m.startsWith('&#x')?parseInt(m.slice(3,-1),16):Number(m.slice(2,-1));
        return Number.isInteger(num)&&num>0&&num<=0x10ffff?String.fromCodePoint(num):'';
    });
}
function field(item,tag){
    const matches=[...item.matchAll(new RegExp('<'+tag+'(?:\\s[^>]*)?>([\\s\\S]*?)</'+tag+'>','g'))];
    if(matches.length!==1)return '';
    const v=matches[0][1].trim(),cdata=v.match(/^<!\[CDATA\[([\s\S]*)\]\]>$/);
    return cdata?cdata[1].trim():decode(v);
}
function listingUrl(value,source){
    try{
        const u=new URL(value);
        if(u.protocol!=='https:'||u.hostname!==source.site||u.port||u.username||u.password||u.hash||
            !/^\/jobs\/[0-9]+-[a-zA-Z0-9_-]+$/.test(u.pathname)||
            [...u.searchParams.keys()].some(k=>!/^utm_(source|medium|campaign|content|term)$/.test(k)))return null;
        u.search='';return u;
    }catch{return null;}
}
export function isTeamtailorPostingLink(record,source){
    const u=listingUrl(record.source?.url,source);
    return source?.adapter==='teamtailor-rss-v1'&&u&&u.href===record.source?.url&&
        u.pathname.match(/^\/jobs\/(\d+)-/)[1]===record.requisitionId&&
        record.applicationUrl===u.href+'/applications/new';
}
function rssDay(value){
    if(!/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{1,2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} (?:[+-]\d{4}|GMT|UTC)$/.test(value))return null;
    const time=Date.parse(value);
    return Number.isFinite(time)?new Date(time).toISOString().slice(0,10):null;
}
async function getText(url,fetchImpl,kind){
    const response=await fetchImpl(url,{method:'GET',headers:{accept:kind==='rss'?'application/rss+xml, application/xml, text/xml':'text/html'},redirect:'error',signal:AbortSignal.timeout(6000)});
    const type=response.headers.get('content-type')||'';
    if(!response.ok||(response.url&&response.url!==url)||!(kind==='rss'?/^(application\/(rss\+xml|xml)|text\/xml)(?:;|$)/i:/^text\/html(?:;|$)/i).test(type))throw Error('TEAMTAILOR_SOURCE_UNAVAILABLE');
    const reader=response.body?.getReader();if(!reader)throw Error('TEAMTAILOR_BODY_MISSING');
    const decoder=new TextDecoder();let size=0,body='';
    try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>5000000){await reader.cancel();throw Error('TEAMTAILOR_BODY_LIMIT');}body+=decoder.decode(value,{stream:true});}body+=decoder.decode();}
    finally{reader.releaseLock();}
    return body;
}
function parseRss(body,source){
    // Parse only the fixed RSS channel/item envelope; never expand entities.
    if(/<!DOCTYPE|<!ENTITY/i.test(body)||!/<rss\b[^>]*>[\s\S]*<\/rss>\s*$/i.test(body)||!/<channel\b[^>]*>[\s\S]*<\/channel>/i.test(body))throw Error('TEAMTAILOR_RSS_INVALID');
    const header=body.slice(body.indexOf('<channel'),body.indexOf('<item')<0?body.indexOf('</channel>'):body.indexOf('<item'));
    let channelLink;try{channelLink=new URL(field(header,'link'));}catch{throw Error('TEAMTAILOR_RSS_IDENTITY');}
    if(channelLink.protocol!=='https:'||channelLink.hostname!==source.site||channelLink.username||channelLink.password||channelLink.port||!['/','/jobs','/jobs.rss'].includes(channelLink.pathname))throw Error('TEAMTAILOR_RSS_IDENTITY');
    const items=[...body.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/g)];
    if(items.length!==(body.match(/<item(?:\s[^>]*)?>/g)||[]).length||items.length>PAGE)throw Error('TEAMTAILOR_RSS_INCOMPLETE');
    return items.map(m=>({link:field(m[1],'link'),day:rssDay(field(m[1],'pubDate')),title:clean(field(m[1],'title'))}));
}
function postings(value){
    if(Array.isArray(value))return value.flatMap(postings);
    if(!value||typeof value!=='object')return [];
    return [...(value['@type']==='JobPosting'||Array.isArray(value['@type'])&&value['@type'].includes('JobPosting')?[value]:[]),...postings(value['@graph'])];
}
function detailPosting(html,url,id){
    const hits=[];
    for(const match of html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)){
        let parsed;try{parsed=JSON.parse(match[1]);}catch{continue;}
        for(const job of postings(parsed)){
            const identity=typeof job.identifier==='string'?job.identifier:job.identifier?.value;
            const link=job.url||job.mainEntityOfPage?.['@id'];
            if(link?link===url:String(identity||'')===id)hits.push(job);
        }
    }
    return hits.length===1?hits[0]:null;
}
function countryOf(job,registry){
    const places=Array.isArray(job.jobLocation)?job.jobLocation:[job.jobLocation];
    const countries=places.map(place=>{
        const c=place?.address?.addressCountry;
        const value=typeof c==='string'?c:c?.name;
        return registry.find(r=>typeof value==='string'&&(r.countryCode.toLowerCase()===value.toLowerCase()||r.country.toLowerCase()===value.toLowerCase()));
    });
    return countries.length&&countries.every(c=>c?.countryCode===countries[0]?.countryCode)?countries[0]:null;
}
export async function fetchTeamtailorPostings(source,{fetchImpl=fetch,now=new Date(),countryRegistry=[]}={}){
    if(source?.approved!==true||source.enabled!==true||source.completeSnapshot!==true||source.sourceType!=='OFFICIAL_EMPLOYER'||
      !/^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/.test(source.site||'')||source.feedUrl!=='https://'+source.site+'/jobs.rss'||
      !source.sourceHosts?.includes(source.site)||!source.applicationHosts?.includes(source.site))throw Error('TEAMTAILOR_SOURCE_NOT_AUTHORIZED');
    const recent=[],ids=new Set();let complete=false;
    for(let page=0;page<MAX_PAGES;page++){
        const url=source.feedUrl+'?offset='+page*PAGE+'&per_page='+PAGE;
        const items=parseRss(await getText(url,fetchImpl,'rss'),source);
        for(const item of items){
            const u=listingUrl(item.link,source),id=u?.pathname.match(/^\/jobs\/(\d+)-/)?.[1];
            if(!id||ids.has(id)||!item.title||!item.day)throw Error('TEAMTAILOR_INVENTORY_IDENTITY');
            ids.add(id);
            if(eligiblePostingDay(item.day,now))recent.push({...item,id,url:u.href});
        }
        if(items.length<PAGE){complete=true;break;}
    }
    if(!complete)throw Error('TEAMTAILOR_INVENTORY_LIMIT');
    recent.sort((a,b)=>b.day.localeCompare(a.day)||a.id.localeCompare(b.id));
    const rows=[];
    for(let i=0;i<recent.length;i+=8){
        const batch=await Promise.all(recent.slice(i,i+8).map(async item=>{
            const html=await getText(item.url,fetchImpl,'html'),job=detailPosting(html,item.url,item.id);
            if(!job)throw Error('TEAMTAILOR_DETAIL_IDENTITY');
            const employer=clean(job.hiringOrganization?.name);
            if(!source.employerNames?.includes(employer))return null;
            const datePosted=postingDay(job.datePosted);
            if(!datePosted||!eligiblePostingDay(datePosted,now)||datePosted>item.day)return null;
            const deadline=job.validThrough?postingDay(job.validThrough):null;
            if(job.validThrough&&(!deadline||Date.parse(deadline+'T00:00:00Z')+86400000<=new Date(now).getTime()))return null;
            const country=countryOf(job,countryRegistry);
            const title=clean(job.title),team=clean(job.occupationalCategory||job.industry,100),description=clean(job.description,20000);
            if(!title||title!==item.title||!country)return null;
            const places=Array.isArray(job.jobLocation)?job.jobLocation:[job.jobLocation];
            const location=clean([...new Set(places.map(p=>p?.address?.addressLocality).filter(x=>typeof x==='string'))].concat(country.country).join(', '));
            const applicationUrl=item.url+'/applications/new';
            const application=await fetchImpl(applicationUrl,{method:'HEAD',redirect:'manual',signal:AbortSignal.timeout(5000)});
            if(application.status===404||application.status===410)return null;
            if(!application.ok||(application.url&&application.url!==applicationUrl))throw Error('TEAMTAILOR_APPLICATION_UNAVAILABLE');
            return {requisitionId:item.id,title,employer:source.publisher,location,region:country.region,countryCode:country.countryCode,
              experienceYears:experienceFor(description),roleFamily:roleFor(title,team),vertical:team,workMode:job.jobLocationType==='TELECOMMUTE'?'REMOTE':'NOT_STATED',
              employmentType:employmentTypeFor(job.employmentType),summary:clean(description,500),skills:[],deadline,datePosted,
              applicationUrl,sourceUrl:item.url,
              evidence:'Active official public career-site RSS inventory; matched employer JobPosting with original date and documented application destination.',
              validatedAt:new Date(now).toISOString().slice(0,10),status:'ACTIVE'};
        }));
        rows.push(...batch.filter(Boolean));
    }
    return rows;
}
