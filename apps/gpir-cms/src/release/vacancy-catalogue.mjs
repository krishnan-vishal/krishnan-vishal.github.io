import { createHash } from 'node:crypto';
const hash=value=>createHash('sha256').update(value).digest('hex');
const stable=value=>Array.isArray(value)?value.map(stable):
    value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
const canonical=value=>JSON.stringify(stable(value));
export const vacancyPrimaryKey='gpir-vacancy:current';
export const vacancySecondaryKey='bcp:vacancy:current';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sha=/^[a-f0-9]{64}$/;
const gen=/^[1-9][0-9]{0,17}$/;
const fields=new Set(['id','dedupeKey','requisitionId','title','employer','location','region','countryCode',
    'hiringCountryCode','firmCountryEvidence','experienceYears','roleFamily','vertical','workMode','employmentType',
    'summary','skills','compensation','visa','relocation','deadline','source','applicationUrl','status',
    'firstPublishedAt','expiresAt','lastVerifiedAt','accessClass']);
const https=value=>{try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password;}catch{return false;}};
export const validVacancyGeneration=value=>typeof value==='string'&&gen.test(value);
export const validVacancyEditionId=value=>typeof value==='string'&&uuid.test(value);
export const validVacancyDigest=value=>typeof value==='string'&&sha.test(value);
export function validVacancyCatalogue(p,{allowLegacyDates=false}={}){
    if(!p||p.kind!=='gpir-vacancy-catalogue'||p.accessClass!=='ENTITLED'||
       !validVacancyEditionId(p.editionId)||!validVacancyGeneration(p.generation)||
       Object.keys(p).some(k=>!['kind','editionId','generation','accessClass','records'].includes(k))||
       !Array.isArray(p.records)||p.records.length>1500||Buffer.byteLength(JSON.stringify(p),'utf8')>900000)return false;
    const seen=new Set();
    return p.records.every(r=>{
        if(!r||Object.keys(r).some(k=>!fields.has(k))||r.accessClass!=='ENTITLED'||r.status!=='ACTIVE'||
           typeof r.dedupeKey!=='string'||r.id!==r.dedupeKey||seen.has(r.id)||
           typeof r.source?.sourceId!=='string'||r.dedupeKey!==r.source.sourceId+':'+r.requisitionId||
           typeof r.title!=='string'||!r.title||typeof r.employer!=='string'||!r.employer||
           !https(r.source?.url)||!https(r.applicationUrl)||!r.source.evidence||
           !Array.isArray(r.skills))return false;
        seen.add(r.id);
        const first=Date.parse(r.firstPublishedAt),expiry=Date.parse(r.expiresAt),verified=Date.parse(r.lastVerifiedAt);
        const postedDate=r.source?.postedAt,posted=Date.parse(postedDate+'T00:00:00Z');
        if(!(allowLegacyDates&&postedDate===undefined)&&(!/^\d{4}-\d{2}-\d{2}$/.test(postedDate||'')||!Number.isFinite(posted)||
           new Date(posted).toISOString().slice(0,10)!==postedDate||posted>first||expiry>posted+14*86400000))return false;
        return Number.isFinite(first)&&Number.isFinite(expiry)&&Number.isFinite(verified)&&expiry>first&&expiry<=first+14*86400000&&verified>=first;
    });
}


// Individual current-only publication identity is independent of the catalogue
// generation. The approved catalogue still gates the whole live edition.
export function vacancyPublicationRows(p,namespace) {
    if(!validVacancyCatalogue(p)||!['primary','secondary'].includes(namespace))
        throw Error('VACANCY_ITEM_PACKAGE_INVALID');
    const prefix=namespace==='primary'?'gpir-vacancy:item:':'bcp:vacancy:item:';
    return p.records.map(record=>{
        const publicationId='gpir-vacancy:'+hash(record.dedupeKey);
        const publication={kind:'gpir-vacancy-publication',publicationId,accessClass:'ENTITLED',record};
        return {key:prefix+hash(record.dedupeKey),publication,digest:hash(canonical(publication))};
    });
}
export function vacancyItemPlan(p,namespace,rows) {
    const target=vacancyPublicationRows(p,namespace);
    const expected=new Map(target.map(item=>[item.key,item]));
    const observed=new Map();
    for(const row of rows){
        const value=typeof row.source_payload==='string'?JSON.parse(row.source_payload):row.source_payload;
        if(observed.has(row.source_record_key)||value?.kind!=='gpir-vacancy-publication'||
           value.accessClass!=='ENTITLED'||typeof value.record?.dedupeKey!=='string'||
           value.publicationId!=='gpir-vacancy:'+hash(value.record.dedupeKey)||
           row.source_record_key!==(namespace==='primary'?'gpir-vacancy:item:':'bcp:vacancy:item:')+hash(value.record.dedupeKey)||
           hash(canonical(value))!==row.source_hash)throw Error('VACANCY_ITEM_INTEGRITY');
        observed.set(row.source_record_key,row.source_hash);
    }
    return {
        target,
        legacyRows: [...observed].map(([key, digest]) => ({ key, digest })),
        changes:target.filter(item=>observed.get(item.key)!==item.digest),
        retire:[...observed.keys()].filter(key=>!expected.has(key)),
        complete:target.length===observed.size&&target.every(item=>observed.get(item.key)===item.digest)
    };
}
