import { discoverOfficialAttachments } from "./gpir-document-evidence.mjs";
// Recovery operates only on trusted acquisition receipts, not caller-supplied
// URLs, timestamps or content. No publication or database privileges here.
const PDF = /\.pdf$/i;
const BINARY = /\.(?:pdf|jpe?g|png|webp|mp4|m4a|mp3|wav|webm|mkv|ogg)$/i;
const DEFERRED = new Set(['PDF_DEFERRED','DOCUMENT_DEFERRED']);
const REASONS = new Set(['PDF_DATE_UNCORROBORATED','PDF_UNREADABLE','PDF_PAGE_LIMIT','PDF_TEXT_LIMIT','PDF_TIMEOUT']);
export function officialBinaryUrl(value, official) {
    try {
        const u=new URL(value), o=new URL(official);
        const host=v=>v.hostname.toLowerCase().replace(/^www\./,'');
        if([u,o].some(v=>v.protocol!=='https:'||v.username||v.password||v.port)||
            u.search||u.hash||host(u)!==host(o)||host(u).includes('xn--')||
            !/^[a-z0-9.-]+$/.test(host(u))||!host(u).includes('.')||/^[\d.]+$/.test(host(u))||
            u.href.length>1000||!BINARY.test(u.pathname)) return null;
        return u.href;
    } catch { return null; }
}
export function pdfRecoveryLead(item, source, reason, now=Date.now()) {
    const url=officialBinaryUrl(item?.url,source?.official_url);
    const date=Date.parse(item?.indexPublishedAt||'');
    if(!url||!PDF.test(new URL(url).pathname)||source?.source_status!=='GREEN'||item?.supplementary||
        !REASONS.has(reason)||!Number.isFinite(date)||date>now) return null;
    return {...item,url,indexPublishedAt:new Date(date).toISOString(),
        discovery:{...item.discovery,method:'OFFICIAL_PDF_RECOVERY',reason}};
}
// New publications are always selected before repeatedly deferred documents.
// Identical failed documents cool down, but a newly observed publication date
// or versioned URL gets a fresh opportunity. No source or document is retired.
function isBinaryPath(value){try{return BINARY.test(new URL(value).pathname);}catch{return false;}}
export function rankDocumentRecovery(items, priorRuns, sourceId, now=Date.now()) {
    const retry=new Map();
    for(const run of priorRuns||[]) {
        if(run.source_id!==sourceId||run.metadata?.dry_run||run.metadata?.qualification_probe) continue;
        const t=Date.parse(run.completed_at||'');
        if(!Number.isFinite(t)||t>now) continue;
        for(const d of (Array.isArray(run.metadata?.acquisition_dispositions)?run.metadata.acquisition_dispositions:[]).slice(0,10)) {
            if(!DEFERRED.has(d?.type)||typeof d.url!=='string') continue;
            const previous=retry.get(d.url);
            if(!previous||t>previous.time) retry.set(d.url,{time:t,date:d.index_published_at||null});
        }
    }
    const fresh=[],due=[];
    for(const item of items) {
        const last=retry.get(item.url);
        if(item.supplementary||!last||!isBinaryPath(item.url)||
            (item.indexPublishedAt&&(!last.date||Date.parse(item.indexPublishedAt)!==Date.parse(last.date)))) fresh.push(item);
        else if(now-last.time>=8*3600000) due.push(item);
    }
    return [...fresh,...due.slice(0,1)];
}

// Read only backend-verified records joined with the original acquisition run.
// The original media link alone never grants the right to publish its transcript.
function safeParent(value, official) {
    try {
        const u=new URL(value),o=new URL(official);
        if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||
            u.hostname.replace(/^www\./,'')!==o.hostname.replace(/^www\./,'')||
            BINARY.test(u.pathname))return null;
        return u.href;
    } catch{return null;}
}
export function binaryParentCandidates(receipts,runs,source) {
    if(source?.source_status!=='GREEN')return [];
    const result=[];
    for(const receipt of receipts||[]) {
        if(receipt.status!=='BYTES_VERIFIED_EVIDENCE_ONLY'||receipt.source_id!==source.source_id||
            !/^[a-f0-9]{64}$/.test(receipt.lead_key||''))continue;
        const run=(runs||[]).find(r=>String(r.id)===String(receipt.ingestion_run_id)&&r.source_id===source.source_id);
        if(!run||run.metadata?.dry_run||run.metadata?.qualification_probe)continue;
        const leads=Array.isArray(run.metadata?.deferred_media_leads)?run.metadata.deferred_media_leads:[];
        // The index date may include a time; compare calendar day rather than
        // inventing a midnight publication timestamp.
        const dated=leads.find(l=>l?.status==="UNVERIFIED"&&l.url===receipt.source_url&&
            Number.isFinite(Date.parse(l.indexPublishedAt))&&
            new Date(l.indexPublishedAt).toISOString().slice(0,10)===receipt.claimed_publication_date);
        const original=dated;
        const parent=safeParent(original?.discovery?.parent_url,source.official_url);
        if(!parent||!officialBinaryUrl(receipt.source_url,source.official_url)||result.some(i=>i.url===parent))continue;
        result.push({url:parent,title:String(original.title||'').slice(0,180),indexPublishedAt:original.indexPublishedAt,
            discovery:{method:'OFFICIAL_BINARY_PARENT_RECOVERY',lead_key:receipt.lead_key}});
    }
    return result.slice(0,8);
}

// Independently fetched parent HTML is the only publication text. A worker
// transcript can be cited as related evidence only after an exact public link,
// date, content overlap and receipt integrity are corroborated.
export async function corroborateBinaryParent({receipt,source,canonical,publicationDate,html,content}) {
    if(receipt?.status!=='BYTES_VERIFIED_EVIDENCE_ONLY'||source?.source_status!=='GREEN'||
        receipt.source_id!==source.source_id||!safeParent(canonical,source.official_url)||
        !officialBinaryUrl(receipt.source_url,source.official_url)||
        receipt.claimed_publication_date!==publicationDate.slice(0,10)||
        !/^[a-f0-9]{64}$/.test(receipt.source_sha256||'')||
        !/^[a-f0-9]{64}$/.test(receipt.text_sha256||'')||
        typeof receipt.evidence_text!=='string'||receipt.evidence_text.length>12000)return null;
    const enc=new TextEncoder();
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(receipt.evidence_text))),b=>b.toString(16).padStart(2,'0')).join('');
    if(hash!==receipt.text_sha256)return null;
    const parent={url:canonical,indexPublishedAt:publicationDate,title:'official publication'};
    const approved=url=>url===canonical||Boolean(officialBinaryUrl(url,source.official_url));
    const links=[...discoverOfficialAttachments(html,parent,approved,2),
        ...discoverOfficialAttachments(html,parent,approved,2,true)];
    if(!links.some(l=>l.url===receipt.source_url))return null;
    const words=v=>String(v||'').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
    const transcript=words(receipt.evidence_text), text=' '+words(content).join(' ')+' ';
    if(transcript.length<24)return null;
    let matched=0;
    for(let i=0;i+12<=transcript.length;i++){
        if(text.includes(' '+transcript.slice(i,i+12).join(' ')+' ')){
            matched++;i+=11;
            if(matched>=2)return {original_url:receipt.source_url,verified_parent_url:canonical,
                sha256:receipt.source_sha256,publication_date:receipt.claimed_publication_date,
                method:'INDEPENDENT_LINK_DATE_AND_TEXT_MATCH'};
        }
    }
    return null;
}
