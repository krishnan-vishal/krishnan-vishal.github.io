import { fetchStructuredSource, isTeamtailorPostingLink, isPublicJobBoardPostingLink, isTrangloPostingLink } from './gpir-open-positions.mjs';
import { isSmartRecruitersPostingLink } from './gpir-open-positions-smartrecruiters.mjs';
import { isLeverPostingLink } from './gpir-open-positions-lever.mjs';

function applicationUrlAllowed(value, source) {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password &&
            source.applicationHosts?.includes(url.hostname.toLowerCase());
    } catch { return false; }
}

async function verifyApplicationLink(record, source, fetchImpl) {
    if (!applicationUrlAllowed(record.applicationUrl, source)) return false;
    // An exact matching apply URL exposed by the active official employer inventory is authoritative.
    if (source.adapter === 'teamtailor-rss-v1') return isTeamtailorPostingLink(record,source);
    if (source.adapter === 'lever-postings-v0') return isLeverPostingLink(record, source);
    if (source.adapter === 'smartrecruiters-postings-v1') return isSmartRecruitersPostingLink(record,source);
    if (['workable-public-v1','greenhouse-job-board-v1'].includes(source.adapter)) return isPublicJobBoardPostingLink(record,source);
    if (source.adapter === 'tranglo-wordpress-v1') return isTrangloPostingLink(record,source);
    try {
        const response = await fetchImpl(record.applicationUrl, {
            method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000)
        });
        return response.status >= 200 && response.status < 300;
    } catch { return false; }
}

export async function runOpenPositionsCycle({ sources, rpc, fetchImpl = fetch, now = new Date(), countryRegistry = [], lookupHints = null, preloaded = [], isolateUnavailable = false }) {
    const enabled = sources.filter(source => source.approved === true && source.enabled === true && source.completeSnapshot === true);
    const report = { discovery: 0, refreshed: 0, retired: 0, expired: 0 };
    await rpc('gpir_open_positions_sync_source_registry', { p_sources: enabled });
    report.expired = await rpc('gpir_open_positions_retire_expired', {});
    const schedule = await rpc('gpir_open_positions_schedule_state', {});
    const feeds = new Map(preloaded);
    const unavailable = new Set();
    const budget = isolateUnavailable ? AbortSignal.timeout(55000) : null;
    const getFeed = async source => {
        if (!feeds.has(source.sourceId)) {
            const bound = isolateUnavailable ? AbortSignal.timeout(22000) : null;
            const boundedFetch = bound ? (url, options={}) => fetchImpl(url, {...options,
                signal: AbortSignal.any([budget,bound,...(options.signal?[options.signal]:[])])}) : fetchImpl;
            const records = await fetchStructuredSource(source, { fetchImpl:boundedFetch, now, countryRegistry, lookupHints });
            if (new Set(records.map(record => record.dedupeKey)).size !== records.length)
                throw new Error('VACANCY_DUPLICATE_INVENTORY');
            feeds.set(source.sourceId, records);
        }
        return feeds.get(source.sourceId);
    };

    // Weekly discovery and daily freshness must share the same initial
    // inventory. A previously accepted active key is not a new publication,
    // even if both cadences are due in the same cycle.
    const existing = schedule.validateDue || schedule.discoverDue
        ? await rpc('gpir_open_positions_active_records', {}) : [];
    if (!Array.isArray(existing)) throw new Error('VACANCY_ACTIVE_READ_INVALID');
    const existingKeys = new Set(existing.map(record => record.dedupeKey));
    if (existingKeys.size !== existing.length || existingKeys.has(undefined))
        throw new Error('VACANCY_ACTIVE_READ_INVALID');

    // Bounded inventory acquisition. An unavailable source is not an authoritative empty inventory.
    if (schedule.validateDue || schedule.discoverDue) {
        if(isolateUnavailable){
            let cursor=0;
            await Promise.all(Array.from({length:Math.min(6,enabled.length)},async()=>{
                while(cursor<enabled.length){
                    const source=enabled[cursor++];
                    if(budget.aborted){unavailable.add(source.sourceId);continue;}
                    try { await getFeed(source); } catch { unavailable.add(source.sourceId); }
                }
            }));
        } else {
            for(let i=0;i<enabled.length;i+=4)await Promise.all(enabled.slice(i,i+4).map(getFeed));
        }
        if(isolateUnavailable){
            report.unavailableSources=[...unavailable].sort();
            report.verifiedEmptySources=[...feeds].filter(([, records])=>records.length===0)
                .map(([sourceId])=>sourceId).sort();
        }
    }

    if (schedule.validateDue) {
        const sourceById = new Map(enabled.map(source => [source.sourceId, source]));
        const snapshotBySource = new Map();
        for (const source of enabled.filter(s=>!unavailable.has(s.sourceId))) snapshotBySource.set(source.sourceId, new Map((await getFeed(source)).map(record => [record.dedupeKey, record])));
        for (const record of existing) {
            const source = sourceById.get(record.source?.sourceId);
            if (!source) {
                if (await rpc('gpir_open_positions_retire', { p_dedupe_key: record.dedupeKey, p_reason: 'source-not-authorized' })) report.retired++;
                continue;
            }
            if(unavailable.has(source.sourceId))continue;
            const current = snapshotBySource.get(source.sourceId).get(record.dedupeKey);
            if (!current) {
                if (await rpc('gpir_open_positions_retire', { p_dedupe_key: record.dedupeKey, p_reason: 'absent-from-authoritative-feed' })) report.retired++;
                continue;
            }
            if (!await verifyApplicationLink(current, source, fetchImpl)) {
                if (await rpc('gpir_open_positions_retire', { p_dedupe_key: record.dedupeKey, p_reason: 'original-application-link-unverified' })) report.retired++;
                continue;
            }
            if (await rpc('gpir_open_positions_sync', { p_listing: current })) report.refreshed++;
        }
        await rpc('gpir_open_positions_mark_schedule', { p_kind: 'daily-validation' });
    }

    if (schedule.discoverDue && enabled.length) {
        for (const source of enabled.filter(s=>!unavailable.has(s.sourceId))) {
            for (const record of await getFeed(source)) {
                // Includes any keys retired during daily validation above.
                // The Core retired-key guard remains authoritative across cycles.
                if (existingKeys.has(record.dedupeKey)) continue;
                if (!await verifyApplicationLink(record, source, fetchImpl)) continue;
                if (await rpc('gpir_open_positions_sync', { p_listing: record })) report.discovery++;
            }
        }
        await rpc('gpir_open_positions_mark_schedule', { p_kind: 'weekly-discovery' });
    }
    return report;
}


