import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { fetchStructuredSource } from '../supabase/functions/_shared/gpir-open-positions.mjs';

function applicationUrlAllowed(value, source) {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password &&
            source.applicationHosts?.includes(url.hostname.toLowerCase());
    } catch { return false; }
}

async function verifyApplicationLink(record, source, fetchImpl) {
    if (!applicationUrlAllowed(record.applicationUrl, source)) return false;
    try {
        const response = await fetchImpl(record.applicationUrl, {
            method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000)
        });
        return response.status >= 200 && response.status < 300;
    } catch { return false; }
}

export async function runOpenPositionsCycle({ sources, rpc, fetchImpl = fetch, now = new Date() }) {
    const enabled = sources.filter(source => source.approved === true && source.enabled === true && source.completeSnapshot === true);
    const report = { discovery: 0, refreshed: 0, retired: 0, expired: 0 };
    await rpc('gpir_open_positions_sync_source_registry', { p_sources: enabled });
    report.expired = await rpc('gpir_open_positions_retire_expired', {});
    const schedule = await rpc('gpir_open_positions_schedule_state', {});
    const feeds = new Map();
    const getFeed = async source => {
        if (!feeds.has(source.sourceId)) feeds.set(source.sourceId, await fetchStructuredSource(source, { fetchImpl, now }));
        return feeds.get(source.sourceId);
    };

    if (schedule.validateDue) {
        const existing = await rpc('gpir_open_positions_active_records', {});
        if (!Array.isArray(existing)) throw new Error('VACANCY_ACTIVE_READ_INVALID');
        const sourceById = new Map(enabled.map(source => [source.sourceId, source]));
        const snapshotBySource = new Map();
        for (const source of enabled) snapshotBySource.set(source.sourceId, new Map((await getFeed(source)).map(record => [record.dedupeKey, record])));
        for (const record of existing) {
            const source = sourceById.get(record.source?.sourceId);
            if (!source) {
                if (await rpc('gpir_open_positions_retire', { p_dedupe_key: record.dedupeKey, p_reason: 'source-not-authorized' })) report.retired++;
                continue;
            }
            const current = snapshotBySource.get(source.sourceId).get(record.dedupeKey);
            if (!current) {
                if (await rpc('gpir_open_positions_retire', { p_dedupe_key: record.dedupeKey, p_reason: 'absent-from-authoritative-feed' })) report.retired++;
                continue;
            }
            if (!await verifyApplicationLink(current, source, fetchImpl)) {
                if (await rpc('gpir_open_positions_retire', { p_dedupe_key: record.dedupeKey, p_reason: 'original-application-link-unverified' })) report.retired++;
                continue;
            }
            await rpc('gpir_open_positions_sync', { p_listing: current });
            report.refreshed++;
        }
        await rpc('gpir_open_positions_mark_schedule', { p_kind: 'daily-validation' });
    }

    if (schedule.discoverDue && enabled.length) {
        for (const source of enabled) {
            for (const record of await getFeed(source)) {
                await rpc('gpir_open_positions_sync', { p_listing: record });
                report.discovery++;
            }
        }
        await rpc('gpir_open_positions_mark_schedule', { p_kind: 'weekly-discovery' });
    }
    return report;
}

async function main() {
    const config = JSON.parse(await readFile(new URL('../assets/data/open-positions-sources.json', import.meta.url), 'utf8'));
    if (config.schemaVersion !== '1.0' || !Array.isArray(config.sources)) throw new Error('VACANCY_SOURCE_REGISTRY_INVALID');
    const sources = config.sources;
    const urlValue = process.env.SUPABASE_URL || '';
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
    let base;
    try {
        base = new URL(urlValue);
        if (base.protocol !== 'https:' || !base.hostname.endsWith('.supabase.co') || base.username || base.password) throw new Error();
    } catch { throw new Error('VACANCY_ACQUISITION_CONFIGURATION_REQUIRED'); }
    if (!key) throw new Error('VACANCY_ACQUISITION_CONFIGURATION_REQUIRED');
    const headers = { apikey: key, 'content-type': 'application/json' };
    if (!key.startsWith('sb_secret_')) headers.authorization = 'Bearer ' + key;
    const rpc = async (name, body) => {
        const response = await fetch(new URL(`/rest/v1/rpc/${name}`, base), {
            method: 'POST', headers, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10000)
        });
        if (!response.ok) throw new Error(`VACANCY_RPC_UNAVAILABLE:${name}:${response.status}`);
        return response.json();
    };
    const report = await runOpenPositionsCycle({ sources, rpc });
    console.log(JSON.stringify({ status: 'VACANCY_CYCLE_COMPLETE', ...report }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch(error => {
        console.error(error instanceof Error ? error.message : 'VACANCY_CYCLE_FAILED');
        process.exitCode = 1;
    });
}
