import { scopeOriginalPostingDates } from './gpir-open-positions-freshness.mjs';
import { runOpenPositionsCycle } from './gpir-open-positions-lifecycle.mjs';

async function phase(code,operation) {
    try { return await operation(); } catch { throw Error(code); }
}

// Plan with the existing source-verification/lifecycle contract. No per-item
// server mutation; the scoped RAW login commits one bounded batch, then Core
// applies the exact batch in one transaction. Counts here are approvals only.
export async function acquireVacancyCycle({ sources, countryRegistry, rpc, stage, discoverRegulator, fetchImpl=fetch, now=new Date() }) {
    const enabled = sources.filter(s=>s.approved===true&&s.enabled===true&&s.completeSnapshot===true);
    // The production registry must not activate a bank or an uncorroborated recruiter.
    if(enabled.some(s=>s.paymentScope?.startsWith('EXCLUDED_')||s.sourceType==='RECOGNIZED_PORTAL'))throw Error('VACANCY_SOURCE_OUT_OF_SCOPE');
    const state=await phase('VACANCY_STATE_WITHHELD',()=>rpc('gpir_open_positions_cycle_state',{p_sources:enabled}));
    if(!state||!/^\d{1,18}$/.test(state.generation||'')||!state.schedule||!Array.isArray(state.active))
        throw Error('VACANCY_CYCLE_STATE_INVALID');
    const discoverDue=state.sourceChanged===true||state.schedule.discoverDue===true;
    const validateDue=state.sourceChanged===true||state.schedule.validateDue===true;
    if(!discoverDue&&!validateDue&&state.hasExpired!==true)return {status:'NOT_DUE',unavailableSources:state.unavailableSources||[]};
    const discovery = discoverDue && discoverRegulator
        ? Promise.resolve().then(() => discoverRegulator(fetchImpl)).then(result => ({
            status: 'DISCOVERED', ...result
        }), () => ({ status: 'UNAVAILABLE', regulator: 'CBK' }))
        : null;
    const batch={baseGeneration:state.generation,sources:enabled,listings:[],retirements:[],marks:[]};
    const lookupHints=new Map();
    const report=await phase('VACANCY_SOURCE_PLAN_WITHHELD',()=>runOpenPositionsCycle({sources:enabled,countryRegistry,fetchImpl,now,lookupHints,isolateUnavailable:true,async rpc(name,args) {
        switch(name){
            case 'gpir_open_positions_sync_source_registry': return 0;
            case 'gpir_open_positions_retire_expired': return 0;
            case 'gpir_open_positions_schedule_state': return {discoverDue:discoverDue||validateDue,validateDue};
            case 'gpir_open_positions_active_records': return state.active;
            case 'gpir_open_positions_sync': batch.listings.push(args.p_listing);return true;
            case 'gpir_open_positions_retire': batch.retirements.push({dedupeKey:args.p_dedupe_key,reason:args.p_reason});return true;
            case 'gpir_open_positions_mark_schedule': if(args.p_kind!=='weekly-discovery'||discoverDue)batch.marks.push(args.p_kind);return true;
            default: throw Error('VACANCY_CYCLE_OPERATION_DENIED');
        }
    }}));
    if(discoverDue||validateDue)batch.unavailableSources=report.unavailableSources;
    const candidatesBeforeDateGate = batch.listings.length;
    batch.listings=await phase('VACANCY_DATE_SCOPE_WITHHELD',()=>scopeOriginalPostingDates(batch.listings,{active:state.active,sourceRegistry:enabled,now,fetchImpl,maxLookups:240,maxParallel:12,lookupBudgetMs:35000,lookupHints}));
    const id=await phase('VACANCY_RAW_STAGE_WITHHELD',()=>stage(batch));
    if(typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id))throw Error('VACANCY_RAW_RECEIPT_INVALID');
    const decision=await phase('VACANCY_CORE_DECISION_WITHHELD',()=>rpc('gpir_open_positions_decide_cycle',{p_raw_id:id,p_approved_sources:enabled}));
    if(decision?.status!=='APPROVED'||decision.accessClass!=='ENTITLED'||
      !/^[a-f0-9]{64}$/.test(decision.rawDigest||''))throw Error('VACANCY_CORE_APPROVAL_REFUSED');
    return {status:'CORE_APPROVED',generation:decision.generation,accepted:decision.accepted,
        retired:decision.retired,expired:decision.expired,
        withheldByDateGate:candidatesBeforeDateGate-batch.listings.length,
        regulatorDiscovery:discovery ? await discovery : null,
        unavailableSources:decision.unavailableSources||[]};
}

