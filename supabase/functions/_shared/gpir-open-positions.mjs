import { postingDay, eligiblePostingDay } from './gpir-open-positions-freshness.mjs';
import { fetchSmartRecruitersPostings } from './gpir-open-positions-smartrecruiters.mjs';
import { fetchLeverPostings, roleFor, experienceFor, employmentTypeFor } from './gpir-open-positions-lever.mjs';
import { vacancyExpiryReason } from '../../../assets/js/open-positions-model.mjs';
export { vacancyExpiryReason, filterVacancies, sortVacancies, vacancyAggregates } from '../../../assets/js/open-positions-model.mjs';
const workModes = new Set(['REMOTE', 'HYBRID', 'ONSITE', 'OFFSITE', 'NOT_STATED']);
const employmentTypes = new Set(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'FREELANCE', 'INTERNSHIP', 'TEMPORARY', 'NOT_STATED']);
const roleFamilies = new Set(['BUSINESS_LEADERSHIP', 'IT_FRONTEND', 'IT_BACKEND', 'IT_FULL_STACK', 'IT_OTHER', 'BANKING_PAYMENTS', 'PRODUCT_OPERATIONS', 'AML_RISK_COMPLIANCE', 'FINANCE_TREASURY', 'CYBER_AI_DATA', 'OTHER']);
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const cleanText = (value, max = 500) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max) : '';
const validDate = value => {
    if (typeof value !== 'string' || !isoDate.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const safeHttps = value => {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password ? url : null;
    } catch { return null; }
};

function hasExactHost(hosts, hostname) {
    return Array.isArray(hosts) && hosts.some(host => host === hostname);
}

function sourceAllowsHost(source, value, field) {
    const url = safeHttps(value);
    const hosts = source?.[field];
    return Boolean(url && hasExactHost(hosts, url.hostname));
}

// The repository registry classifies each actual employing organization.
// Never infer eligibility from a recruiter name or generic fintech boilerplate.
export function eligiblePaymentsVacancy(raw,source) {
    if(source?.paymentScope==='EXCLUDED_BANK'||source?.paymentScope==='EXCLUDED_NON_PAYMENTS')return false;
    const identity=String(raw?.employer||'');
    // Recruiter advertisements are discovery leads until corroborated by the
    // original eligible employer inventory; never publish standalone duplicates.
    if(source?.sourceType==='RECOGNIZED_PORTAL')return false;
    if(source?.paymentScope&&!['PAYMENTS','PAYMENT_ROLE_ONLY'].includes(source.paymentScope))return false;
    if(source?.paymentScope&&identity!==source.publisher)return false;
    if(!source?.paymentScope)return true; // legacy generic adapter / test contract
    const context=String(raw.title||'')+' '+String(raw.vertical||'');
    if(/\b(?:microfinance bank|mfb|payments bank|commercial bank|retail banking|business banking|personal banking|core banking|bank branch)\b/i.test(context))return false;
    if(/\b(?:future opportunities|talent pool|talent community|expressions? of interest|general application|open application)\b/i.test(context))return false;
    const roleEvidence=String(raw.summary||'');
    if(/\b(?:join|work for|at|within)\s+(?:the\s+)?(?:[\w-]+\s+){0,3}(?:microfinance bank|mfb|payments bank)\b/i.test(roleEvidence))return false;
    if(source.paymentScope==='PAYMENT_ROLE_ONLY'&&!/\b(?:payments?|remittances?|wallets?|acquiring|payouts?|money transfer|cross[- ]border|card issuing|payment gateways?|stablecoins?|merchant experience|merchant onboarding|merchant acceptance)\b/i.test(context)&&!/\b(?:build|develop|manage|operate|integrate|maintain|lead|design|deliver|implement|support|scale)\b[^.!?]{0,55}\b(?:payments?|remittances?|wallets?|acquiring|payouts?|money transfer|payment gateways?|stablecoins?)\b/i.test(roleEvidence))return false;
    return true;
}

// Documented public career-site RSS only. No credentials, applicant data,
// redirects, form submission, or inference of dates or countries.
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
      !hasExactHost(source.sourceHosts, source.site)||!hasExactHost(source.applicationHosts, source.site))throw Error('TEAMTAILOR_SOURCE_NOT_AUTHORIZED');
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

export function normalizeVacancy(raw, { source, now = new Date(), existing = null } = {}) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('VACANCY_RECORD_INVALID');
    const nowTime = now instanceof Date ? now.getTime() : Date.parse(now);
    if (!Number.isFinite(nowTime)) throw new Error('VACANCY_DATE_INVALID');
    const sourceId = cleanText(source?.sourceId, 80);
    const requisitionId = cleanText(raw.requisitionId, 160);
    const title = cleanText(raw.title, 180);
    const employer = cleanText(raw.employer, 180);
    const sourceUrl = cleanText(raw.sourceUrl, 2048);
    const applicationUrl = cleanText(raw.applicationUrl, 2048);
    const location = cleanText(raw.location, 180);
    const evidence = cleanText(raw.evidence, 1000);
    const region = cleanText(raw.region, 80);
    const sourceHost = safeHttps(sourceUrl)?.hostname.toLowerCase();
    const applicationHost = safeHttps(applicationUrl)?.hostname.toLowerCase();
    if (source?.approved !== true || source.enabled !== true || !sourceId || !requisitionId || !title || !employer ||
        !location || !evidence || !validDate(raw.validatedAt) || !sourceHost ||
        !sourceAllowsHost(source, sourceUrl, 'sourceHosts') ||
        !applicationHost || !sourceAllowsHost(source, applicationUrl, 'applicationHosts')) {
        throw new Error('VACANCY_EVIDENCE_OR_SOURCE_INVALID');
    }
    if (raw.validatedAt !== new Date(nowTime).toISOString().slice(0, 10)) throw new Error('VACANCY_EVIDENCE_STALE');
    if (raw.status !== 'ACTIVE') throw new Error('VACANCY_NOT_ACTIVE');
    if (!eligiblePaymentsVacancy(raw,source)) throw new Error('VACANCY_SOURCE_OUT_OF_SCOPE');
    if ((Array.isArray(source.regions) && source.regions.length && region && !source.regions.includes(region)) ||
        (Array.isArray(source.countries) && source.countries.length && raw.countryCode && !source.countries.includes(raw.countryCode))) {
        throw new Error('VACANCY_SOURCE_SCOPE_INVALID');
    }
    if (!workModes.has(raw.workMode) || !employmentTypes.has(raw.employmentType) ||
        !roleFamilies.has(raw.roleFamily)) throw new Error('VACANCY_CLASSIFICATION_INVALID');
    if (raw.experienceYears !== null && (!Number.isInteger(raw.experienceYears) || raw.experienceYears < 0 || raw.experienceYears > 60)) {
        throw new Error('VACANCY_EXPERIENCE_INVALID');
    }
    if (raw.countryCode !== null && !/^[A-Z]{2}$/.test(raw.countryCode)) throw new Error('VACANCY_COUNTRY_INVALID');
    if (raw.deadline !== null && !validDate(raw.deadline)) throw new Error('VACANCY_DEADLINE_INVALID');
    let hiringCountryCode = null;
    let firmCountryEvidence = null;
    if (typeof raw.hiringCountryCode === 'string' && /^[A-Z]{2}$/.test(raw.hiringCountryCode) &&
        validDate(raw.hiringCountryValidatedAt) &&
        sourceAllowsHost(source, raw.hiringCountryEvidenceUrl, 'employerCountryHosts')) {
        hiringCountryCode = raw.hiringCountryCode;
        firmCountryEvidence = {
            url: raw.hiringCountryEvidenceUrl,
            checkedAt: raw.hiringCountryValidatedAt
        };
    }
    const firstPublishedAt = existing?.firstPublishedAt || raw.firstPublishedAt || new Date(nowTime).toISOString();
    const firstTime = Date.parse(firstPublishedAt);
    if (!Number.isFinite(firstTime) || firstTime > nowTime) throw new Error('VACANCY_PUBLICATION_DATE_INVALID');
    const maximumExpiry = firstTime + 14 * 24 * 60 * 60 * 1000;
    const deadlineExpiry = raw.deadline ? Date.parse(`${raw.deadline}T00:00:00Z`) + 24 * 60 * 60 * 1000 : Infinity;
    const expiresAt = new Date(Math.min(maximumExpiry, deadlineExpiry)).toISOString();
    const id = `${sourceId}:${requisitionId}`;
    return {
        id,
        dedupeKey: id,
        requisitionId,
        title,
        employer,
        location,
        region,
        countryCode: raw.countryCode,
        hiringCountryCode,
        firmCountryEvidence,
        experienceYears: raw.experienceYears,
        roleFamily: raw.roleFamily,
        vertical: cleanText(raw.vertical, 100),
        workMode: raw.workMode,
        employmentType: raw.employmentType,
        summary: cleanText(raw.summary, 800),
        skills: Array.isArray(raw.skills) ? raw.skills.filter(value => typeof value === 'string').map(value => cleanText(value, 60)).filter(Boolean).slice(0, 20) : [],
        compensation: cleanText(raw.compensation, 180),
        visa: cleanText(raw.visa, 180),
        relocation: cleanText(raw.relocation, 180),
        deadline: raw.deadline,
        source: { sourceId, url: sourceUrl, publisher: cleanText(source.publisher, 180), evidence, validatedAt: raw.validatedAt, ...(postingDay(raw.datePosted) ? {postedAt:postingDay(raw.datePosted)} : {}) },
        applicationUrl,
        status: 'ACTIVE',
        firstPublishedAt,
        expiresAt
    };
}

export function mergeVacancy(existing, candidate, { source, now = new Date(), retiredKeys = new Set() } = {}) {
    if (!candidate || !source || source.approved !== true || source.enabled !== true || candidate.source?.sourceId !== source.sourceId ||
        retiredKeys.has(candidate.dedupeKey)) return null;
    const merged = normalizeVacancy({
        ...candidate,
        sourceUrl: candidate.source?.url,
        evidence: candidate.source?.evidence,
        validatedAt: candidate.source?.validatedAt,
        hiringCountryEvidenceUrl: candidate.firmCountryEvidence?.url,
        hiringCountryValidatedAt: candidate.firmCountryEvidence?.checkedAt
    }, {
        source,
        now,
        existing
    });
    if (existing && Date.parse(existing.expiresAt) <= new Date(now).getTime()) return null;
    return merged;
}

export function publicVacancy(record) {
    const { id, dedupeKey, status, lastVerifiedAt, title, employer, location, region, countryCode, hiringCountryCode, experienceYears, roleFamily, vertical,
        firmCountryEvidence, workMode, employmentType, summary, skills, compensation, visa, relocation, deadline, source, applicationUrl,
        firstPublishedAt, expiresAt } = record;
    return { id, dedupeKey, status, lastVerifiedAt, title, employer, location, region, countryCode, hiringCountryCode, firmCountryEvidence, experienceYears, roleFamily, vertical,
        workMode, employmentType, summary, skills, compensation, visa, relocation, deadline, source, applicationUrl,
        firstPublishedAt, expiresAt };
}

export function normalizeVacancyFilters(filters = {}) {
    const text = value => cleanText(value, 120);
    const region = text(filters.region);
    const countryCode = text(filters.countryCode);
    const roleFamily = text(filters.roleFamily);
    const workMode = text(filters.workMode);
    const employmentType = text(filters.employmentType);
    const experience = text(filters.experience);
    const sort = text(filters.sort) || 'NEWEST';
    if (countryCode && !/^[A-Z]{2}$/.test(countryCode)) throw new Error('VACANCY_FILTER_INVALID');
    if (roleFamily && !roleFamilies.has(roleFamily)) throw new Error('VACANCY_FILTER_INVALID');
    if (workMode && !workModes.has(workMode)) throw new Error('VACANCY_FILTER_INVALID');
    if (employmentType && !employmentTypes.has(employmentType)) throw new Error('VACANCY_FILTER_INVALID');
    if (experience && !['FRESHER', 'UNKNOWN', '1', '3', '5', '10'].includes(experience)) throw new Error('VACANCY_FILTER_INVALID');
    if (!['NEWEST', 'OLDEST', 'EMPLOYER', 'ROLE', 'LOCATION'].includes(sort)) throw new Error('VACANCY_FILTER_INVALID');
    return { q: text(filters.q), region, countryCode, roleFamily, workMode, employmentType, experience, sort };
}

// Documented public ATS inventory only. Original employer identity, explicit
// country and original publication date are mandatory; never use update dates,
// company HQ, recruiter guesses, or a generic careers-page application link.
function publicBoardLink(value,source,id) {
    const u=safeHttps(value);
    if(!u||u.port||!hasExactHost(source.applicationHosts, u.hostname)||u.hash)return null;
    // The employer's embedded Greenhouse application binds the same numeric
    // requisition in both its path and its sole query parameter.
    if (source.adapter === 'greenhouse-job-board-v1' && source.site === 'thunes' &&
        u.hostname === 'www.thunes.com' && u.pathname === '/jobs/' + id &&
        u.search === '?gh_jid=' + id) return u.href;
    if (u.search) return null;
    const parts=u.pathname.replace(/\/$/,'').split('/');
    if(source.adapter==='workable-public-v1'&&u.hostname==='apply.workable.com'&&
        ((parts[1]===source.site&&parts[2]==='j'&&parts[3]===id&&
        (parts.length===4||(parts.length===5&&parts[4]==='apply')))||
        (parts[1]==='j'&&parts[2]===id&&(parts.length===3||(parts.length===4&&parts[3]==='apply')))))return u.href;
    if(source.adapter==='greenhouse-job-board-v1'&&['job-boards.greenhouse.io','boards.greenhouse.io','job-boards.eu.greenhouse.io'].includes(u.hostname)&&
        parts.length===4&&parts[1]===source.site&&parts[2]==='jobs'&&parts[3]===id)return u.href;
    return null;
}
export function isPublicJobBoardPostingLink(record,source) {
    return !!publicBoardLink(record.applicationUrl,source,record.requisitionId)&&
        !!publicBoardLink(record.source?.url,source,record.requisitionId);
}
async function publicBoardJson(url,fetchImpl,withHeaders=false) {
    const res=await fetchImpl(url,{method:'GET',redirect:'error',headers:{accept:'application/json'},signal:AbortSignal.timeout(7000)});
    if(!res.ok||(res.url&&res.url!==url)||!/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type')||''))throw Error('PUBLIC_BOARD_UNAVAILABLE');
    const reader=res.body?.getReader();if(!reader)throw Error('PUBLIC_BOARD_BODY');
    const decoder=new TextDecoder();let size=0,body='';
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2500000){await reader.cancel();throw Error('PUBLIC_BOARD_LIMIT');}body+=decoder.decode(value,{stream:true});}
    body+=decoder.decode();
    const data=JSON.parse(body);
    return withHeaders?{data,headers:res.headers}:data;
}
function boardCountry(value,registry) {
    if(typeof value!=='string'||!value.trim())return null;
    const aliases={'usa':'US','united states of america':'US','uk':'GB','uae':'AE','united arab emirates':'AE'};
    const v=value.trim(),code=aliases[v.toLowerCase()]||v;
    return registry.find(r=>r.countryCode===code.toUpperCase()&&code.length===2||r.country.toLowerCase()===v.toLowerCase())||null;
}
function boardLocation(value,registry) {
    if(typeof value!=='string'||/[;|/]/.test(value)||/\s+and\s+/i.test(value))return null;
    const parts=value.split(',').map(s=>s.trim()).filter(Boolean);
    const tail=parts.at(-1);
    // Free-text US state codes (CA, IN, etc.) are NOT country evidence.
    if(!tail||/^[A-Za-z]{2}$/.test(tail)&&tail.toUpperCase()!=='UK'||
       (parts.length>1&&tail.toLowerCase()==='georgia'))return null;
    return boardCountry(tail,registry);
}
function greenhouseCountry(detail,location,registry) {
    const prefix=typeof location==='string'?location.split(' - ')[0].trim():'';
    const tailCountry=boardLocation(location,registry);
    const prefixCountry=prefix!==location&&prefix.length>2?boardCountry(prefix,registry):null;
    const offices=Array.isArray(detail.offices)?detail.offices:[];
    const countries=offices.map(office=>boardLocation(office?.location,registry));
    const known=[tailCountry,prefixCountry,...countries].filter(Boolean);
    if(new Set(known.map(country=>country.countryCode)).size>1)return null;
    return tailCountry||prefixCountry||(countries.length&&countries.every(Boolean)?countries[0]:null);
}
function greenhouseWorkMode(detail) {
    const values=(Array.isArray(detail.metadata)?detail.metadata:[])
        .filter(entry=>entry?.name==='Work Type'&&entry.value_type==='single_select')
        .map(entry=>entry.value);
    return values.length===1&&typeof values[0]==='string'?values[0]:null;
}
function boardEmployer(value,source) {
    return typeof value==='string'&&source.employerNames?.some(n=>n.toLowerCase()===value.trim().toLowerCase());
}
function boardRecord({id,title,description,department,country,location,source,now,day,deadline=null,mode,type,jobUrl,applicationUrl}){
    if(!day||!eligiblePostingDay(day,now)||!country||!clean(title)||!clean(location)||!jobUrl||!applicationUrl)return null;
    if(deadline&&Date.parse(deadline+'T00:00:00Z')+86400000<=new Date(now).getTime())return null;
    const desc=clean(decode(typeof description==='string'?description:''),20000),team=clean(department,100);
    const workMode={remote:'REMOTE',hybrid:'HYBRID',on_site:'ONSITE',onsite:'ONSITE','on-site':'ONSITE',offsite:'OFFSITE',off_site:'OFFSITE','off-site':'OFFSITE'}[String(mode||'').toLowerCase()]||'NOT_STATED';
    return {requisitionId:id,title:clean(title),employer:source.publisher,location:clean(location),region:country.region,countryCode:country.countryCode,
        experienceYears:experienceFor(desc),roleFamily:roleFor(title,team),vertical:team,workMode,employmentType:employmentTypeFor(type),
        summary:clean(desc,500),skills:[],deadline,datePosted:day,applicationUrl,sourceUrl:jobUrl,
        evidence:'Complete official public ATS inventory; matched employer, original posting date, country and requisition-specific application destination.',
        validatedAt:new Date(now).toISOString().slice(0,10),status:'ACTIVE'};
}
export async function fetchPublicJobBoard(source,{fetchImpl=fetch,now=new Date(),countryRegistry=[]}={}){
    if(source?.approved!==true||source.enabled!==true||source.completeSnapshot!==true||source.sourceType!=='OFFICIAL_EMPLOYER'||
       !/^[a-z0-9][a-z0-9-]{0,79}$/.test(source.site||'')||!Array.isArray(source.employerNames)||!source.employerNames.length)throw Error('PUBLIC_BOARD_SOURCE_NOT_AUTHORIZED');
    const workable=source.adapter==='workable-public-v1';
    const url=workable?'https://apply.workable.com/api/v1/widget/accounts/'+source.site+'?details=true':'https://boards-api.greenhouse.io/v1/boards/'+source.site+'/jobs';
    if(source.feedUrl!==url||!hasExactHost(source.sourceHosts, new URL(url).hostname))throw Error('PUBLIC_BOARD_SOURCE_NOT_AUTHORIZED');
    const payload=await publicBoardJson(url,fetchImpl),jobs=payload?.jobs;
    if(!Array.isArray(jobs)||jobs.length>500||(!workable&&payload.meta?.total!==jobs.length)||
       (workable&&!boardEmployer(payload.name,source)))throw Error('PUBLIC_BOARD_INVENTORY_IDENTITY');
    const ids=new Set(), rows=[];
    const organizations = new Map();
    for(const job of jobs){
        const id=workable?job?.shortcode:String(job?.id??'');
        if(typeof id!=='string'||!(workable?/^[A-Za-z0-9]{5,24}$/:/^\d{1,16}$/).test(id)||(!workable&&ids.has(id))||!clean(job.title))throw Error('PUBLIC_BOARD_INVENTORY_IDENTITY');
        ids.add(id);
        if(workable){
            const group=organizations.get(id)||[];
            if(group.length&&['title','url','application_url','shortlink','published_on','description','department','workplace_type','employment_type']
                .some(key=>group[0][key]!==job[key]))throw Error('PUBLIC_BOARD_INVENTORY_IDENTITY');
            group.push(job);
            organizations.set(id,group);
        }
    }
    if(workable){
        for(const group of organizations.values()){
            const [job]=group;
            const id=job.shortcode;
            const links=[job.url,job.application_url,job.shortlink].map(v=>publicBoardLink(v,source,id)).filter(Boolean);
            const jobUrl=links.find(v=>!new URL(v).pathname.replace(/\/$/,'').endsWith('/apply'))||links[0];
            const applicationUrl=links.find(v=>new URL(v).pathname.replace(/\/$/,'').endsWith('/apply'))||jobUrl;
            if(!jobUrl||!applicationUrl)throw Error('PUBLIC_BOARD_LINK_IDENTITY');
            const country=boardCountry(job.country||job.location?.country||job.location?.countryCode,countryRegistry);
            if(!country||group.some(entry=>{
                const actual=boardCountry(entry.country||entry.location?.country||entry.location?.countryCode,countryRegistry);
                return actual?.countryCode!==country.countryCode||
                    (Array.isArray(entry.locations)&&entry.locations.some(l=>boardCountry(l?.country||l?.countryCode,countryRegistry)?.countryCode!==country.countryCode));
            }))continue;
            const places=[...new Set(group.map(entry=>[clean(entry.city||entry.location?.city),
                clean(entry.state||entry.location?.region)].filter(Boolean).join(', ')).filter(Boolean))];
            const location=[places.join(' / '),country.country].filter(Boolean).join(', ');
            const row=boardRecord({id,title:job.title,description:job.description,department:job.department,country,location,source,now,
                day:postingDay(job.published_on),mode:job.workplace_type,type:job.employment_type,jobUrl,applicationUrl});
            if(row)rows.push(row);
        }
        return rows;
    }
    // Each public job's detail provides the original first_published field.
    // Prospect posts lack an internal requisition and are not active vacancies.
    const actual=jobs.filter(j=>Number.isSafeInteger(j.internal_job_id)&&j.internal_job_id>0);
    for(let i=0;i<actual.length;i+=6){
        const batch=await Promise.all(actual.slice(i,i+6).map(async job=>{
            const id=String(job.id),detail=await publicBoardJson(url+'/'+id,fetchImpl);
            if(String(detail?.id)!==id||!boardEmployer(detail.company_name,source)||detail.title!==job.title||
               (job.updated_at&&detail.updated_at!==job.updated_at))throw Error('PUBLIC_BOARD_DETAIL_IDENTITY');
            const jobUrl=publicBoardLink(detail.absolute_url,source,id);
            if(!jobUrl||jobUrl!==publicBoardLink(job.absolute_url,source,id))throw Error('PUBLIC_BOARD_LINK_IDENTITY');
            const day=postingDay(detail.first_published), deadline=detail.application_deadline?postingDay(detail.application_deadline):null;
            if(detail.application_deadline&&!deadline)return null;
            const location=detail.location?.name||job.location?.name;
            const country=greenhouseCountry(detail,location,countryRegistry);
            return boardRecord({id,title:detail.title,description:detail.content,department:detail.departments?.[0]?.name,country,location,source,now,
                day,deadline,mode:greenhouseWorkMode(detail),type:null,jobUrl,applicationUrl:jobUrl});
        }));
        rows.push(...batch.filter(Boolean));
    }
    return rows;
}

const trangloHost='tranglo.com';
const trangloOrigin='https://'+trangloHost;
const trangloIndex=trangloOrigin+'/career/';
const trangloApi=trangloOrigin+'/wp-json/wp/v2/vacancy?per_page=100';
const trangloPath=/^\/vacancy\/[a-z0-9-]+\/$/;
// The CMS uses en dashes where the same official card uses a hyphen.
const trangloTitleKey=title=>title.replace(/[–—]/g,'-');

function trangloPostingUrl(value, fragment = '') {
    if (typeof value !== 'string') return null;
    const url = safeHttps(value);
    return url && url.hostname === trangloHost && !url.port && !url.search &&
        url.hash === fragment && trangloPath.test(url.pathname) && url.href === value ? url : null;
}

export function isTrangloPostingLink(record,source) {
    const url=trangloPostingUrl(record.source?.url);
    const application = trangloPostingUrl(record.applicationUrl, '#upload');
    return source.feedUrl === trangloApi && hasExactHost(source.sourceHosts, trangloHost) &&
        hasExactHost(source.applicationHosts, trangloHost) && Boolean(url && application && url.pathname === application.pathname);
}

async function fetchTrangloPostings(source,{fetchImpl,now,countryRegistry}) {
    if(source.feedUrl!==trangloApi||source.approved!==true||source.enabled!==true||
       source.completeSnapshot!==true||source.sourceType!=='OFFICIAL_EMPLOYER'||source.publisher!=='Tranglo'||
       !hasExactHost(source.sourceHosts, trangloHost)||!hasExactHost(source.applicationHosts, trangloHost))
        throw Error('VACANCY_TRANGLO_SOURCE_NOT_AUTHORIZED');
    const [index,{data:inventory,headers}]=await Promise.all([
        getText(trangloIndex,fetchImpl,'html'),publicBoardJson(trangloApi,fetchImpl,true)
    ]);
    const total=headers.get('x-wp-total'),pages=headers.get('x-wp-totalpages');
    if(!Array.isArray(inventory)||total!==String(inventory.length)||inventory.length>100||
       !(inventory.length?pages==='1':pages==='0')||!/<[^>]+class=["'][^"']*career-vacanc/i.test(index))
        throw Error('VACANCY_TRANGLO_INVENTORY_INCOMPLETE');
    const cards=new Map();
    for(const [,attrs,body] of index.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)){
        if(!/\bclass=["'][^"']*\bcareer-vacancy-link\b/i.test(attrs))continue;
        const url=trangloPostingUrl(attrs.match(/\bhref=["']([^"']+)["']/i)?.[1]);
        const title=clean(decode(body.match(/<p class="career-vacancy-name">([^<]+)<\/p>/i)?.[1]||''));
        const location=clean(body.match(/<p class="career-vacancy-location">([^<]+)<\/p>/i)?.[1]);
        if(!url||!title||!location)throw Error('VACANCY_TRANGLO_INVENTORY_IDENTITY');
        const prior=cards.get(url.href);
        if(prior&&(prior.title!==title||prior.location!==location))throw Error('VACANCY_TRANGLO_INVENTORY_IDENTITY');
        cards.set(url.href,{title,location,department:attrs.match(/data-department=["']([a-z0-9-]+)["']/i)?.[1]?.replace(/-/g,' ')});
    }
    if(cards.size!==inventory.length)throw Error('VACANCY_TRANGLO_INVENTORY_INCOMPLETE');
    const ids=new Set(),links=new Set(),rows=[];
    for(const post of inventory){
        const url=trangloPostingUrl(post?.link),card=url&&cards.get(url.href);
        const day=typeof post?.date_gmt==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(post.date_gmt)
            ?postingDay(post.date_gmt+'Z'):null;
        const title=clean(decode(typeof post?.title?.rendered==='string'?post.title.rendered:''));
        if(!card||!Number.isSafeInteger(post.id)||post.id<=0||ids.has(post.id)||links.has(url.href)||
           post.status!=='publish'||post.type!=='vacancy'||post.content?.protected!==false||!day||trangloTitleKey(title)!==trangloTitleKey(card.title))
            throw Error('VACANCY_TRANGLO_INVENTORY_IDENTITY');
        ids.add(post.id);links.add(url.href);
        if(!eligiblePostingDay(day,now))continue;
        const country=boardLocation(card.location,countryRegistry)||
            (card.location==='Kuala Lumpur'?boardCountry('MY',countryRegistry):null);
        const detail=await getText(url.href,fetchImpl,'html');
        const expectedAction=url.pathname+'#wpcf7-';
        const actions=[...detail.matchAll(/<form\b[^>]*\baction=["']([^"']+)["']/gi)].map(m=>m[1]);
        if(!country||!/<a\b[^>]*href=["']#upload["'][^>]*>\s*Apply now\s*<\/a>/i.test(detail)||
            !actions.some(action=>action.startsWith(expectedAction) && /^[a-z0-9-]+$/i.test(action.slice(expectedAction.length))))
            throw Error('VACANCY_TRANGLO_APPLICATION_IDENTITY');
        const row=boardRecord({id:String(post.id),title,description:post.content.rendered,department:card.department,
            country,location:card.location,source,now,day,jobUrl:url.href,applicationUrl:url.href+'#upload'});
        if(row)rows.push({...row,evidence:'Complete official Tranglo vacancy register matches the careers index, original vacancy publication time and on-page application form.'});
    }
    return rows;
}

export async function fetchStructuredSource(source, { fetchImpl = fetch, now = new Date(), countryRegistry = [], lookupHints = null } = {}) {
    if (source?.paymentScope?.startsWith('EXCLUDED_') || source?.sourceType==='RECOGNIZED_PORTAL') throw new Error('VACANCY_SOURCE_OUT_OF_SCOPE');
    if (source?.adapter === 'official-careers-jsonld-v1') {
        const board = safeHttps(source.feedUrl);
        if (!board || board.port || board.search || board.hash || source.approved !== true ||
            source.enabled !== true || source.completeSnapshot !== true || source.sourceType !== 'OFFICIAL_EMPLOYER' ||
            !hasExactHost(source.sourceHosts, board.hostname) || !source.employerNames?.length)
            throw Error('VACANCY_SOURCE_NOT_AUTHORIZED');
        const html = await getText(board.href, fetchImpl, 'html');
        const documents = [...html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)]
            .map(match => JSON.parse(match[1]));
        const lists = documents.flatMap(doc => Array.isArray(doc) ? doc : [doc])
            .flatMap(doc => [doc, ...(Array.isArray(doc?.['@graph']) ? doc['@graph'] : [])])
            .filter(doc => doc?.['@type'] === 'ItemList' && doc.url === board.href);
        const list = lists[0];
        if (lists.length !== 1 || !Array.isArray(list.itemListElement) ||
            list.numberOfItems !== list.itemListElement.length || 'nextItem' in list || 'nextPage' in list)
            throw Error('VACANCY_CAREER_INVENTORY_INCOMPLETE');
        const rows = [];
        const ids = new Set();
        for (const entry of list.itemListElement) {
            const job = entry?.item;
            const id = job?.identifier?.value;
            const jobUrl = safeHttps(job?.url);
            if (job?.['@type'] !== 'JobPosting' || typeof id !== 'string' || !/^[a-z0-9._-]{1,100}$/i.test(id) ||
                ids.has(id) || !jobUrl || jobUrl.port || jobUrl.href === board.href ||
                !hasExactHost(source.sourceHosts, jobUrl.hostname) || !boardEmployer(job.hiringOrganization?.name, source))
                throw Error('VACANCY_CAREER_INVENTORY_IDENTITY');
            ids.add(id);
            if (job.active === false || job.status === 'CLOSED') continue;
            const day = postingDay(job.datePosted);
            const deadline = job.validThrough ? postingDay(job.validThrough) : null;
            if (!day || (job.validThrough && !deadline)) throw Error('VACANCY_CAREER_POSTING_DATE');
            if (!eligiblePostingDay(day, now)) continue;
            const country = countryOf(job, countryRegistry);
            const application = safeHttps(job.directApplyUrl || job.applicationUrl);
            if (!country || !application || application.port || application.href === board.href ||
                !hasExactHost(source.applicationHosts, application.hostname)) throw Error('VACANCY_CAREER_APPLICATION_IDENTITY');
            const places = Array.isArray(job.jobLocation) ? job.jobLocation : [job.jobLocation];
            const location = [...new Set(places.map(place => clean(place?.address?.addressLocality)).filter(Boolean)), country.country].join(', ');
            const row = boardRecord({ id, title: job.title, description: job.description, department: job.occupationalCategory,
                country, location, source, now, day, deadline, type: job.employmentType,
                mode: job.jobLocationType === 'TELECOMMUTE' ? 'remote' : null, jobUrl: jobUrl.href, applicationUrl: application.href });
            if (row && eligiblePaymentsVacancy(row, source)) rows.push(normalizeVacancy(row, { source, now }));
        }
        return rows;
    }
    if (source?.adapter === 'tranglo-wordpress-v1') {
        return (await fetchTrangloPostings(source,{fetchImpl,now,countryRegistry})).filter(row=>eligiblePaymentsVacancy(row,source)).map(row=>normalizeVacancy(row,{source,now}));
    }
    if (['workable-public-v1','greenhouse-job-board-v1'].includes(source?.adapter)) {
        return (await fetchPublicJobBoard(source,{fetchImpl,now,countryRegistry})).filter(row=>eligiblePaymentsVacancy(row,source)).map(row=>normalizeVacancy(row,{source,now}));
    }
    if (source?.adapter === 'teamtailor-rss-v1') {
        return (await fetchTeamtailorPostings(source,{fetchImpl,now,countryRegistry})).filter(row=>eligiblePaymentsVacancy(row,source)).map(row=>normalizeVacancy(row,{source,now}));
    }
    if (source?.adapter === 'smartrecruiters-postings-v1') {
        return (await fetchSmartRecruitersPostings(source,{fetchImpl,now,countryRegistry})).filter(row=>eligiblePaymentsVacancy(row,source)).map(row=>normalizeVacancy(row,{source,now}));
    }
    if (source?.adapter === 'lever-postings-v0') {
        const rows = await fetchLeverPostings(source, { fetchImpl, now, countryRegistry });
        return rows.filter(row=>eligiblePaymentsVacancy(row,source)).map(row => {
            const record=normalizeVacancy(row,{source,now});
            if(lookupHints instanceof Map&&Number.isSafeInteger(row.sourceLookupCreatedAt)&&row.sourceLookupCreatedAt<=new Date(now).getTime())lookupHints.set(record.dedupeKey,row.sourceLookupCreatedAt);
            return record;
        });
    }
    const feed = safeHttps(source?.feedUrl);
    const sourceHosts = Array.isArray(source?.sourceHosts) ? source.sourceHosts.map(host => host.toLowerCase()) : [];
    if (source?.approved !== true || source.enabled !== true || !feed ||
        !sourceHosts.includes(feed.hostname.toLowerCase()) || feed.username || feed.password) {
        throw new Error('VACANCY_SOURCE_NOT_AUTHORIZED');
    }
    const response = await fetchImpl(feed.href, {
        method: 'GET',
        headers: { accept: 'application/json, application/ld+json' },
        redirect: 'error',
        signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error('VACANCY_SOURCE_UNAVAILABLE');
    const contentType = response.headers.get('content-type') || '';
    if (!/^(application\/json|application\/ld\+json)(?:\s*;|$)/i.test(contentType)) throw new Error('VACANCY_SOURCE_FORMAT_INVALID');
    const contentLength = Number(response.headers.get('content-length') || 0);
    if (contentLength > 1_000_000) throw new Error('VACANCY_SOURCE_TOO_LARGE');
    const reader = response.body?.getReader();
    if (!reader) throw new Error('VACANCY_SOURCE_BODY_INVALID');
    const chunks = [];
    let length = 0;
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > 1_000_000) {
            await reader.cancel();
            throw new Error('VACANCY_SOURCE_TOO_LARGE');
        }
        chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const body = new TextDecoder().decode(bytes);
    let payload;
    try { payload = JSON.parse(body); } catch { throw new Error('VACANCY_SOURCE_JSON_INVALID'); }
    if (!Array.isArray(payload) && payload?.jobPostings !== undefined && !Array.isArray(payload.jobPostings)) {
        throw new Error('VACANCY_SOURCE_RECORDS_INVALID');
    }
    if (!Array.isArray(payload) && !Array.isArray(payload?.jobPostings) && !Array.isArray(payload?.['@graph'])) {
    throw new Error('VACANCY_SOURCE_RECORDS_INVALID');
    }
    const records = Array.isArray(payload) ? payload : Array.isArray(payload?.jobPostings) ? payload.jobPostings :
    Array.isArray(payload?.['@graph']) ? payload['@graph'] : [];
    const checkedAt = (now instanceof Date ? now : new Date(now)).toISOString().slice(0, 10);
    const accepted = [];
    for (const item of records) {
        if (!item || (item['@type'] !== 'JobPosting' && !(Array.isArray(item['@type']) && item['@type'].includes('JobPosting')) && item.kind !== 'JobPosting') ||
            item.active === false || item.status === 'CLOSED' || (item.active !== true && item.status !== 'ACTIVE')) continue;
        const mapped = {
            requisitionId: item.requisitionId || item.identifier?.value,
            title: item.title,
            employer: item.hiringOrganization?.name || item.employer,
            location: item.locationLabel || item.jobLocation?.address?.addressLocality || item.location,
            region: item.gpirRegion || item.region || source.region || '',
            countryCode: item.gpirCountryCode || item.countryCode || null,
            hiringCountryCode: item.hiringCountryCode || null,
            hiringCountryEvidenceUrl: item.hiringCountryEvidenceUrl,
            hiringCountryValidatedAt: checkedAt,
            experienceYears: Number.isInteger(item.experienceYears) ? item.experienceYears : null,
            roleFamily: item.gpirRoleFamily || item.roleFamily,
            vertical: item.gpirVertical || '',
            workMode: item.gpirWorkMode || item.workMode || (item.jobLocationType === 'TELECOMMUTE' ? 'REMOTE' : 'NOT_STATED'),
            employmentType: item.gpirEmploymentType || item.employmentType || 'NOT_STATED',
            summary: item.description || '',
            skills: Array.isArray(item.skills) ? item.skills : [],
            compensation: item.compensation || '',
            visa: item.visa || '',
            relocation: item.relocation || '',
            datePosted: item.datePosted,
            deadline: item.deadline || (item.validThrough ? String(item.validThrough).slice(0, 10) : null),
            sourceUrl: item.sourceUrl || item.url,
            applicationUrl: item.applicationUrl || item.directApplyUrl,
            evidence: item.evidence,
            validatedAt: item.validatedAt || checkedAt,
            status: 'ACTIVE'
        };
        try { if(eligiblePaymentsVacancy(mapped,source))accepted.push(normalizeVacancy(mapped, { source, now })); } catch { /* Invalid or unverifiable source records stay quarantined. */ }
    }
    return accepted;
}

export async function readVacanciesThroughReader({
    bearerToken, authenticate, policy, consumeQuota, writeAudit, readActive, now = new Date(), filters = {}
}) {
    if (!bearerToken || typeof authenticate !== 'function') return { status: 401, code: 'AUTHENTICATION_REQUIRED' };
    let identity;
    try { identity = await authenticate(bearerToken); } catch { return { status: 503, code: 'AUTHENTICATION_UNAVAILABLE' }; }
    const time = now instanceof Date ? now.getTime() : Date.parse(now);
    if (!identity || identity.verified !== true || identity.userId !== policy.readerId ||
        identity.clientId !== policy.clientId || identity.audience !== policy.audience ||
        identity.role !== policy.role || !Number.isFinite(Date.parse(identity.expiresAt)) ||
        Date.parse(identity.expiresAt) <= time) return { status: 403, code: 'READER_ACCESS_DENIED' };
    if (await consumeQuota(identity.userId) !== true) {
        await writeAudit({ readerId: identity.userId, audience: identity.audience, count: 0, outcome: 'RATE_LIMITED', at: new Date(time).toISOString() });
        return { status: 429, code: 'RATE_LIMITED' };
    }
    await writeAudit({ readerId: identity.userId, audience: identity.audience, count: null, outcome: 'ALLOWED', at: new Date(time).toISOString() });
    let scopedFilters;
    try { scopedFilters = normalizeVacancyFilters(filters); } catch { return { status: 400, code: 'INVALID_FILTER' }; }
    const rows = await readActive(scopedFilters);
    if (!Array.isArray(rows)) return { status: 503, code: 'VACANCY_READ_UNAVAILABLE' };
    const records = rows.filter(row => !vacancyExpiryReason(row, now)).map(publicVacancy);
    return { status: 200, body: { access: 'reader', records } };
}

