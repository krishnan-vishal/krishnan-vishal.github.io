import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { validVacancyCatalogue, validVacancyEditionId, validVacancyGeneration, validVacancyDigest, vacancyPublicationRows } from '../apps/gpir-cms/src/release/vacancy-catalogue.mjs';

const core='https://qlnvhfapctcpzqyuhhth.supabase.co';
const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
const identity=v=>v&&validVacancyEditionId(v.editionId)&&validVacancyGeneration(v.generation)&&validVacancyDigest(v.digest)&&Number.isSafeInteger(v.recordCount)&&v.recordCount>=0&&v.recordCount<=1500;
const same=(a,b)=>identity(a)&&identity(b)&&a.editionId===b.editionId&&a.generation===b.generation&&a.digest===b.digest&&a.recordCount===b.recordCount;

export async function reconcileVacancies(env,fetchImpl=fetch) {
    const origin=new URL(env.PAYLOAD_PUBLIC_SERVER_URL||'https://invalid.invalid');
    const key=env.PAYLOAD_RELEASE_API_KEY, readKey=env.GPIR_BCP_READ_SECRET, coreKey=env.SUPABASE_SERVICE_ROLE_KEY;
    if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash||
       !/^gpir-payload-cms\.[a-z0-9-]+\.workers\.dev$/.test(origin.hostname)||!key||!coreKey||
       (readKey||'').length<32||env.SUPABASE_URL!==core)throw Error('VACANCY_CONFIGURATION_PENDING');
    const secondary='https://'+origin.hostname.replace(/^gpir-payload-cms\./,'gpir-payload-bcp.')+'/api/bcp/read';
    const post=(url,headers,body,timeout=30000)=>fetchImpl(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(timeout),
        headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});
    const coreHeaders=new Headers();
    coreHeaders.set('apikey',coreKey);
    if(!coreKey.startsWith('sb_secret_'))coreHeaders.set('authorization','Bearer '+coreKey);
    const acquired=await post(core+'/functions/v1/gpir-intelligence-fetch',Object.fromEntries(coreHeaders),{open_positions_action:'cycle'},120000);
    if(!acquired.ok){
        let code;try{code=(await acquired.json()).error;}catch{}
        const allowed=['VACANCY_STATE_WITHHELD','VACANCY_CYCLE_STATE_INVALID','VACANCY_SOURCE_OUT_OF_SCOPE','VACANCY_SOURCE_PLAN_WITHHELD','VACANCY_DATE_SCOPE_WITHHELD','VACANCY_RAW_STAGE_WITHHELD','VACANCY_RAW_RECEIPT_INVALID','VACANCY_CORE_DECISION_WITHHELD','VACANCY_CORE_APPROVAL_REFUSED'];
        throw Error(allowed.includes(code)?code:'VACANCY_ACQUISITION_WITHHELD');
    }
    const cycle=await acquired.json();
    if(!['CORE_APPROVED','NOT_DUE'].includes(cycle.status))throw Error('VACANCY_CORE_NOT_APPROVED');
    const movements = cycle.status === 'CORE_APPROVED'
        ? { accepted: cycle.accepted, retired: cycle.retired, expired: cycle.expired }
        : null;
    if (movements && Object.values(movements).some(value => !Number.isSafeInteger(value) || value < 0))
        throw Error('VACANCY_MOVEMENT_RECEIPT_INVALID');
    const withheldByDateGate = cycle.withheldByDateGate ?? null;
    if (withheldByDateGate !== null && (!Number.isSafeInteger(withheldByDateGate) || withheldByDateGate < 0))
        throw Error('VACANCY_MOVEMENT_RECEIPT_INVALID');
    if (movements) movements.withheldByDateGate = withheldByDateGate;
    const regulatorDiscovery = cycle.regulatorDiscovery ?? null;
    if (regulatorDiscovery && (regulatorDiscovery.regulator !== 'CBK' ||
        !['DISCOVERED', 'UNAVAILABLE'].includes(regulatorDiscovery.status) ||
        (regulatorDiscovery.status === 'DISCOVERED' && (
            regulatorDiscovery.countryCode !== 'KW' ||
            regulatorDiscovery.register !== 'https://www.cbk.gov.kw/en/supervision/regulated-entities/exchange-companies' ||
            !Array.isArray(regulatorDiscovery.employers) || !regulatorDiscovery.employers.length ||
            regulatorDiscovery.employers.some(entry => typeof entry?.employer !== 'string' ||
                !entry.employer.trim() || entry.employer.length > 220 || /[<>\r\n]/.test(entry.employer))
        )))) throw Error('VACANCY_REGULATOR_RECEIPT_INVALID');
    const regulatorCoverage = regulatorDiscovery?.status === 'DISCOVERED'
        ? { regulator: 'CBK', countryCode: 'KW', register: regulatorDiscovery.register,
            employers: regulatorDiscovery.employers.map(entry => entry.employer) }
        : regulatorDiscovery ? { regulator: 'CBK', status: 'UNAVAILABLE' } : null;
    const unavailableSources=cycle.unavailableSources??[];
    if(!Array.isArray(unavailableSources)||unavailableSources.length>250||unavailableSources.some(s=>typeof s!=='string'||!/^[a-z0-9-]{1,80}$/.test(s)))throw Error('VACANCY_SOURCE_RECEIPT_INVALID');
    const call=async body=>{
        const r=await post(origin.origin+'/api/release/editorial-entries',{authorization:'users API-Key '+key},body,60000);
        if(!r.ok)throw Error('VACANCY_PRIMARY_WITHHELD');
        return r.json();
    };
    let distribution;
    const read=async edition=>{
        const r=await post(secondary,{authorization:'Bearer '+readKey},{vacancyEditionId:edition.editionId,generation:edition.generation});
        if(r.status===404){
            const data=await r.json();
            if(data.error==='BCP_RECORD_UNAVAILABLE')return 'MISSING';
            throw Error('VACANCY_SECONDARY_UNVERIFIED');
        }
        if(!r.ok)throw Error('VACANCY_SECONDARY_UNVERIFIED');
        const v=await r.json(),p=v.publication;
        if(v.status!=='BCP_SECONDARY_VACANCY_VERIFIED'||v.editionId!==edition.editionId||v.generation!==edition.generation||
           v.digest!==edition.digest||!validVacancyCatalogue(p)||p.editionId!==edition.editionId||p.generation!==edition.generation||
           p.records.length!==edition.recordCount)throw Error('VACANCY_SECONDARY_IDENTITY');
        const body=JSON.stringify(stable(p));
        const hash=createHash('sha256').update(body).digest('hex');
        const sig=createHmac('sha256',readKey).update(body).digest('hex');
        if(hash!==edition.digest||v.integrity?.sha256!==hash||!validVacancyDigest(v.integrity?.signature)||
           !timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(v.integrity.signature,'hex')))throw Error('VACANCY_SECONDARY_SIGNATURE');
        const items=vacancyPublicationRows(p,'secondary');
        if(!Array.isArray(v.itemReceipts)||v.itemReceipts.length!==items.length)throw Error('VACANCY_SECONDARY_ITEM_RECEIPTS');
        const receipts=new Map(v.itemReceipts.map(receipt=>[receipt.publicationId,receipt]));
        for(const item of items){
            const receipt=receipts.get(item.publication.publicationId);
            const signature=createHmac('sha256',readKey).update(JSON.stringify(stable(item.publication))).digest('hex');
            if(receipt?.digest!==item.digest||!validVacancyDigest(receipt.signature)||
               !timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(receipt.signature,'hex')))throw Error('VACANCY_SECONDARY_ITEM_SIGNATURE');
        }
        const employers = new Set();
        const byRegion = new Map();
        for (const record of p.records) {
            employers.add(record.employer.trim().toLowerCase());
            const region = typeof record.region === 'string' && record.region.trim() ? record.region : 'UNSPECIFIED';
            byRegion.set(region, (byRegion.get(region) || 0) + 1);
        }
        distribution = { employers: employers.size, byRegion: Object.fromEntries([...byRegion].sort()) };
        return 'VERIFIED';
    };
    const proposed=await call({action:'vacancy-prepare'});
    if(!identity(proposed)||!['UNCHANGED','PRIMARY_MISSING','MIRRORED_PENDING_ACTIVATION'].includes(proposed.status))throw Error('VACANCY_EDITION_NOT_READY');
    let verified=await read(proposed);
    const unchanged=proposed.status==='UNCHANGED';
    if(unchanged&&verified==='VERIFIED')return {status:'RETAINED_UNCHANGED',editionId:proposed.editionId,generation:proposed.generation,digest:proposed.digest,recordCount:proposed.recordCount,cycle:cycle.status,unavailableSources,movements,distribution,regulatorCoverage,relayAttempts:0};
    if((unchanged&&verified==='MISSING')||proposed.status==='PRIMARY_MISSING'){
        const recovered=await call({action:'vacancy-prepare',recover:true});
        if(recovered.status!=='MIRRORED_PENDING_ACTIVATION'||!same(proposed,recovered))throw Error('VACANCY_RECOVERY_IDENTITY');
        verified=await read(proposed);
    }
    if(verified!=='VERIFIED')throw Error('VACANCY_SECONDARY_UNVERIFIED');
    const {editionId,generation,digest,recordCount}=proposed;
    const activated=await call({action:'vacancy-activate',editionId,generation,digest});
    if(activated.status!=='VERIFIED'||!same(proposed,activated))throw Error('VACANCY_ACTIVATION_UNVERIFIED');
    return {status:'VERIFIED',editionId,generation,digest,recordCount,cycle:cycle.status,unavailableSources,movements,distribution,regulatorCoverage,relayAttempts:1};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
    try{console.log(JSON.stringify(await reconcileVacancies(process.env)));}
    catch(error){console.error(/^VACANCY_[A-Z_]+$/.test(error?.message)?error.message:'VACANCY_RELEASE_WITHHELD');process.exitCode=1;}
}

