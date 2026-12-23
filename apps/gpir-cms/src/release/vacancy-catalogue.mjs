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
export function validVacancyCatalogue(p){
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
        return Number.isFinite(first)&&Number.isFinite(expiry)&&Number.isFinite(verified)&&expiry>first&&expiry<=first+14*86400000&&verified>=first;
    });
}
