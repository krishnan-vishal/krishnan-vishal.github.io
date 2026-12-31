import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { vacancyRegisters } from '../supabase/functions/_shared/gpir-open-positions-register-config.mjs';
import { validVacancyCatalogue, validVacancyEditionId, validVacancyGeneration, validVacancyDigest, vacancyPublicationRows } from '../apps/gpir-cms/src/release/vacancy-catalogue.mjs';

const core='https://qlnvhfapctcpzqyuhhth.supabase.co';
const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
const identity=v=>v&&validVacancyEditionId(v.editionId)&&validVacancyGeneration(v.generation)&&validVacancyDigest(v.digest)&&Number.isSafeInteger(v.recordCount)&&v.recordCount>=0&&v.recordCount<=1500;
const same=(a,b)=>identity(a)&&identity(b)&&a.editionId===b.editionId&&a.generation===b.generation&&a.digest===b.digest&&a.recordCount===b.recordCount;
const masterStorage=s=>s?.mode==='MASTER'&&s.masterBodies===1&&Number.isSafeInteger(s.legacyBodies)&&s.legacyBodies>=0;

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
    const qualification = cycle.qualification ?? null;
    if (qualification && (!['matched', 'promoted', 'verifiedEmpty', 'unavailable'].every(key =>
        Number.isSafeInteger(qualification[key]) && qualification[key] >= 0) ||
        qualification.promoted + qualification.unavailable !== qualification.matched ||
        qualification.verifiedEmpty > qualification.promoted)) throw Error('VACANCY_QUALIFICATION_RECEIPT_INVALID');
    const promotionCounts = qualification ? {
        matched: qualification.matched, promoted: qualification.promoted,
        verifiedEmpty: qualification.verifiedEmpty, unavailable: qualification.unavailable
    } : null;
    const regulatorDiscovery = cycle.regulatorDiscovery ?? null;
    const byRegister = new Map(vacancyRegisters.map(register => [register.id, register]));
    const observed = new Set();
    // Accept the prior CBK receipt during coordinated deployment of AA and M40.
    const legacy = regulatorDiscovery?.regulator === 'CBK' && !regulatorDiscovery.id;
    const reports = legacy ? [{ ...regulatorDiscovery, id: 'kw-cbk', countryCode: 'KW',
        register: regulatorDiscovery.register ?? byRegister.get('kw-cbk').url,
        scope: byRegister.get('kw-cbk').scope }] : regulatorDiscovery;
    if (reports !== null && !Array.isArray(reports)) throw Error('VACANCY_REGULATOR_RECEIPT_INVALID');
    const regulatorCoverage = reports?.map(report => {
        const expected = byRegister.get(report?.id);
        if (!expected || observed.has(report.id) ||
            report.regulator !== expected.regulator || report.countryCode !== expected.countryCode ||
            report.register !== expected.url || report.scope !== (expected.scope ?? null) ||
            !['DISCOVERED', 'SNAPSHOT', 'UNAVAILABLE', 'UNQUALIFIED_INTERFACE'].includes(report.status))
            throw Error('VACANCY_REGULATOR_RECEIPT_INVALID');
        observed.add(report.id);
        const hasRows = ['DISCOVERED', 'SNAPSHOT'].includes(report.status);
        if ((hasRows && (!Array.isArray(report.employers) || !report.employers.length ||
            report.employers.some(entry => typeof entry?.employer !== 'string' ||
                !entry.employer.trim() || entry.employer.length > 220 || /[<>\r\n]/.test(entry.employer)))) ||
            (!hasRows && report.employers !== undefined)) throw Error('VACANCY_REGULATOR_RECEIPT_INVALID');
        const employers = hasRows ? report.employers.map(entry => entry.employer) : [];
        return { id: report.id, regulator: report.regulator, countryCode: report.countryCode, register: report.register,
            scope: report.scope, status: report.status, discoveredEmployers: employers.length, employers };
    }) ?? null;
    const unavailableSources=cycle.unavailableSources??[];
    if(!Array.isArray(unavailableSources)||unavailableSources.length>250||unavailableSources.some(s=>typeof s!=='string'||!/^[a-z0-9-]{1,80}$/.test(s)))throw Error('VACANCY_SOURCE_RECEIPT_INVALID');
    const verifiedEmptySources = cycle.verifiedEmptySources ?? null;
    if (verifiedEmptySources !== null && (!Array.isArray(verifiedEmptySources) ||
        new Set(verifiedEmptySources).size !== verifiedEmptySources.length ||
        verifiedEmptySources.some(id => typeof id !== 'string' ||
            !/^[a-z0-9-]{1,80}$/.test(id) || unavailableSources.includes(id))))
        throw Error('VACANCY_SOURCE_RECEIPT_INVALID');
    const call=async body=>{
        const r=await post(origin.origin+'/api/release/editorial-entries',{authorization:'users API-Key '+key},body,60000);
        if(!r.ok)throw Error('VACANCY_PRIMARY_WITHHELD');
        return r.json();
    };
    let distribution,secondaryStorage;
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
        secondaryStorage=null;
        if(v.storage!==undefined){
            const proof=JSON.stringify(stable({editionId:edition.editionId,generation:edition.generation,digest:hash,storage:v.storage}));
            const proofDigest=createHash('sha256').update(proof).digest('hex');
            const proofSignature=createHmac('sha256',readKey).update(proof).digest('hex');
            if(!masterStorage(v.storage)||v.storageIntegrity?.sha256!==proofDigest||
               !validVacancyDigest(v.storageIntegrity?.signature)||
               !timingSafeEqual(Buffer.from(proofSignature,'hex'),Buffer.from(v.storageIntegrity.signature,'hex')))
                throw Error('VACANCY_SECONDARY_STORAGE_RECEIPT_INVALID');
            secondaryStorage=v.storage;
        }
        const employers = new Set();
        const byRegion = new Map();
        const bySource = new Map();
        for (const record of p.records) {
            employers.add(record.employer.trim().toLowerCase());
            const region = typeof record.region === 'string' && record.region.trim() ? record.region : 'UNSPECIFIED';
            byRegion.set(region, (byRegion.get(region) || 0) + 1);
            const sourceId = record.source.sourceId;
            bySource.set(sourceId, (bySource.get(sourceId) || 0) + 1);
        }
        distribution = { employers: employers.size, byRegion: Object.fromEntries([...byRegion].sort()),
            bySource: Object.fromEntries([...bySource].sort()) };
        return 'VERIFIED';
    };
    const proposed=await call({action:'vacancy-prepare'});
    if(!identity(proposed)||!['UNCHANGED','PRIMARY_MISSING','MIRRORED_PENDING_ACTIVATION'].includes(proposed.status))throw Error('VACANCY_EDITION_NOT_READY');
    let verified=await read(proposed);
    const unchanged=proposed.status==='UNCHANGED';
    let primaryStorage=proposed.storage;
    if(primaryStorage!==undefined&&!masterStorage(primaryStorage))throw Error('VACANCY_PRIMARY_STORAGE_RECEIPT_INVALID');
    const canCompact=()=>masterStorage(primaryStorage)&&masterStorage(secondaryStorage)&&
        (primaryStorage.legacyBodies>0||secondaryStorage.legacyBodies>0);
    if(unchanged&&verified==='VERIFIED'&&!canCompact())return {status:'RETAINED_UNCHANGED',editionId:proposed.editionId,generation:proposed.generation,digest:proposed.digest,recordCount:proposed.recordCount,cycle:cycle.status,unavailableSources,verifiedEmptySources,movements,distribution,regulatorCoverage,promotionCounts,relayAttempts:0,
        storage:{primary:primaryStorage??null,secondary:secondaryStorage??null}};
    let relayed=!unchanged;
    if((unchanged&&verified==='MISSING')||proposed.status==='PRIMARY_MISSING'){
        const recovered=await call({action:'vacancy-prepare',recover:true});
        if(recovered.status!=='MIRRORED_PENDING_ACTIVATION'||!same(proposed,recovered))throw Error('VACANCY_RECOVERY_IDENTITY');
        primaryStorage=recovered.storage;
        if(primaryStorage!==undefined&&!masterStorage(primaryStorage))throw Error('VACANCY_PRIMARY_STORAGE_RECEIPT_INVALID');
        relayed=true;
        verified=await read(proposed);
    }
    if(verified!=='VERIFIED')throw Error('VACANCY_SECONDARY_UNVERIFIED');
    const {editionId,generation,digest,recordCount}=proposed;
    const compact=canCompact();
    const activated=await call({action:'vacancy-activate',editionId,generation,digest,...(compact?{compact:true}:{})});
    if(activated.status!=='VERIFIED'||!same(proposed,activated))throw Error('VACANCY_ACTIVATION_UNVERIFIED');
    if(compact&&(!masterStorage(activated.storage)||activated.storage.legacyBodies!==0||
        await read(proposed)!=='VERIFIED'||!masterStorage(secondaryStorage)||secondaryStorage.legacyBodies!==0))
        throw Error('VACANCY_MASTER_COMPACTION_UNVERIFIED');
    return {status:'VERIFIED',editionId,generation,digest,recordCount,cycle:cycle.status,unavailableSources,verifiedEmptySources,movements,distribution,regulatorCoverage,promotionCounts,
        relayAttempts:relayed?1:0,storage:{primary:activated.storage??null,secondary:secondaryStorage??null}};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
    try{console.log(JSON.stringify(await reconcileVacancies(process.env)));}
    catch(error){console.error(/^VACANCY_[A-Z_]+$/.test(error?.message)?error.message:'VACANCY_RELEASE_WITHHELD');process.exitCode=1;}
}

