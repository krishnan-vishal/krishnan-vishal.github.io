import { scopeOriginalPostingDates } from './gpir-open-positions-freshness.mjs';
import { runOpenPositionsCycle } from './gpir-open-positions-lifecycle.mjs';
import { fetchStructuredSource } from './gpir-open-positions.mjs';
import { regulatorPromotionMatch, regulatorPromotionPolicy } from './gpir-open-positions-regulators.mjs';

const canonical = value => Array.isArray(value) ? value.map(canonical)
    : value && typeof value === 'object'
        ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const sameSources = (left, right) => JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));

async function phase(code,operation) {
    try { return await operation(); } catch { throw Error(code); }
}

// Plan with the existing source-verification/lifecycle contract. No per-item
// server mutation; the scoped RAW login commits one bounded batch, then Core
// applies the exact batch in one transaction. Counts here are approvals only.
export async function acquireVacancyCycle({ sources, prioritySourceIds = [], countryRegistry, rpc, stage, discoverRegulator, fetchImpl=fetch, now=new Date() }) {
    const enabled = sources.filter(s=>s.approved===true&&s.enabled===true&&s.completeSnapshot===true);
    const fixedSourceCount = enabled.length;
    // Prioritize fetches only. Preserve the existing exact Core source order.
    const priority = new Map(prioritySourceIds.map((id, index) => [id, index]));
    const priorityOf = source => priority.get(source.sourceId) ?? priority.size;
    const byPriority = (left, right) => priorityOf(left) - priorityOf(right);
    // The production registry must not activate a bank or an uncorroborated recruiter.
    if(enabled.some(s=>s.paymentScope?.startsWith('EXCLUDED_')||s.sourceType==='RECOGNIZED_PORTAL'))throw Error('VACANCY_SOURCE_OUT_OF_SCOPE');
    const state=await phase('VACANCY_STATE_WITHHELD',()=>rpc('gpir_open_positions_cycle_state',{p_sources:enabled}));
    if(!state||!/^\d{1,18}$/.test(state.generation||'')||!state.schedule||!Array.isArray(state.active))
        throw Error('VACANCY_CYCLE_STATE_INVALID');
    const prior = Array.isArray(state.sourceConfig) ? state.sourceConfig : null;
    const pending = [];
    const retained = [];
    const sourceIds = new Set(enabled.map(source => source.sourceId));
    for (const source of sources) {
        const policy = regulatorPromotionPolicy(source);
        if (!policy || sourceIds.has(source.sourceId)) continue;
        sourceIds.add(source.sourceId);
        const approved = { ...source, approved: true, enabled: true, completeSnapshot: true };
        const previous = prior?.find(record => record.sourceId === source.sourceId);
        if (previous && sameSources(previous, approved)) retained.push(approved);
        else pending.push({ approved, policy });
    }
    const bySourceId = (left, right) => left.sourceId.localeCompare(right.sourceId);
    enabled.push(...retained.sort(bySourceId));
    const sourceChanged = prior ? !sameSources(prior, enabled) : state.sourceChanged === true;
    const discoverDue=sourceChanged||state.schedule.discoverDue===true;
    const validateDue=sourceChanged||state.schedule.validateDue===true;
    if(!discoverDue&&!validateDue&&state.hasExpired!==true)return {status:'NOT_DUE',unavailableSources:state.unavailableSources||[]};
    const discovery = discoverDue && discoverRegulator
        ? await Promise.resolve().then(() => discoverRegulator(fetchImpl)).catch(() => [])
        : null;
    const qualification = { matched: 0, promoted: 0, verifiedEmpty: 0, unavailable: 0 };
    const preloaded = new Map();
    const lookupHints=new Map();
    if (discovery?.length && prior) {
        const matched = pending.filter(entry => regulatorPromotionMatch(entry.policy, discovery))
            .sort((left, right) => byPriority(left.approved, right.approved));
        qualification.matched = matched.length;
        const budget = AbortSignal.timeout(20000);
        const boundedFetch = (url, options = {}) => fetchImpl(url, {
            ...options, signal: AbortSignal.any([budget, ...(options.signal ? [options.signal] : [])])
        });
        for (let offset = 0; offset < matched.length; offset += 4) {
            if (budget.aborted) { qualification.unavailable += matched.length - offset; break; }
            const group = matched.slice(offset, offset + 4);
            const inventories = await Promise.allSettled(group.map(({ approved }) =>
                fetchStructuredSource(approved, { fetchImpl: boundedFetch, now, countryRegistry, lookupHints })));
            for (const [index, inventory] of inventories.entries()) {
                if (inventory.status !== 'fulfilled' ||
                    new Set(inventory.value.map(record => record.dedupeKey)).size !== inventory.value.length) {
                    qualification.unavailable++;
                    continue;
                }
                const source = group[index].approved;
                retained.push(source);
                preloaded.set(source.sourceId, inventory.value);
                qualification.promoted++;
                if (!inventory.value.length) qualification.verifiedEmpty++;
            }
        }
    }
    enabled.splice(fixedSourceCount, enabled.length - fixedSourceCount, ...retained.sort(bySourceId));
    const batch={baseGeneration:state.generation,sources:enabled,listings:[],retirements:[],marks:[]};
    const report=await phase('VACANCY_SOURCE_PLAN_WITHHELD',()=>runOpenPositionsCycle({sources:[...enabled].sort(byPriority),countryRegistry,fetchImpl,now,lookupHints,preloaded,isolateUnavailable:true,async rpc(name,args) {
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
        verifiedEmptySources:report.verifiedEmptySources||[],
        regulatorDiscovery:discovery,
        qualification,
        unavailableSources:decision.unavailableSources||[]};
}

