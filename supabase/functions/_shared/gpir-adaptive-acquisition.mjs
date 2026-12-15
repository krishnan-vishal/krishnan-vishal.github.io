import { rotatingGdeltTopic } from './gpir-public-source-adapters.mjs';
import { PAYMENTS_PUBLISHERS } from './gpir-payments-publishers.mjs';

const DAY = 86_400_000;
const HALF_HOUR = 1_800_000;
const HISTORY_FLOOR = Date.parse('2021-11-19T00:00:00Z');
const DISCOVERY_SOURCE = 'GDELT-GLOBAL-001';
const LIVE_SOURCES = [
    [DISCOVERY_SOURCE, 'gdelt-doc-discovery'],
    ['CB-APAC-002', 'mas-rss'],
    ...Object.entries(PAYMENTS_PUBLISHERS).filter(([, profile]) => !profile.historyApiUrl).map(([id, profile]) => [id, profile.parserProfile]),
    ['CB-APAC-010', 'rbi-rss-profile'],
    ['CB-EUR-001', 'ecb-rss'],
    ['TEST-RBA-01', 'rba-rss-profile'],
    ['SFA-APAC-001', 'universal-finance'],
    ['FS-GLOBAL-003', 'universal-finance'],
    ['PYMNTS-GLOBAL-004', 'universal-finance']
];
// Owner-revoked Hyperswitch: GitHub code commits are not GPIR intelligence.
const TECHNICAL_SOURCES = ['MOJALOOP-OSS-001'];
const HISTORY_SOURCES = ['FINTECHNEWS-SG-008', 'ATLAS-APAC-009'];
const PROFILES = new Map([...LIVE_SOURCES,
    ...TECHNICAL_SOURCES.map(id => [id, 'github-technical-history-v1']),
    ...HISTORY_SOURCES.map(id => [id, 'wordpress-payments-v1'])]);

export function isRegistryGenericSource(source) {
    if (source.source_status !== 'GREEN' || source.acquisition_method !== 'A' ||
        !['standard-html', 'universal-finance', 'rss', 'atom'].includes(source.parser_profile) ||
        /hyperswitch/i.test(source.source_id || '')) return false;
    return isRegistrySourceUrl(source.feed_or_index_url, source.official_url);
}
export function isRegistrySourceUrl(value, official) {
    try {
        const u = new URL(value), o = new URL(official);
        const host = h => h.replace(/^www\./, '');
        return [u,o].every(v => v.protocol === 'https:' && !v.username && !v.password && !v.port &&
            /^[a-z][a-z0-9.-]*\.[a-z]{2,}$/i.test(v.hostname) && !/\.(local|internal|localhost|test|invalid)$/i.test(v.hostname)) &&
            host(u.hostname) === host(o.hostname) && !/hyperswitch/i.test(o.hostname);
    } catch { return false; }
}

// Only actual article URLs on an unambiguous, acquisition-enabled registry
// identity are forwarded. Neither the RSS label nor its clock is read.
export function supplementaryArticleUrl(value, source) {
    if (typeof value !== 'string' || value.length > 600 || source.source_status !== 'GREEN' ||
        source.source_id === DISCOVERY_SOURCE || TECHNICAL_SOURCES.includes(source.source_id) ||
        !isRegistrySourceUrl(value, source.official_url)) return null;
    const url = new URL(value);
    if (url.hostname === 'news.google.com' || (!url.pathname.replace(/\//g, '') && !url.search)) return null;
    url.hash = '';
    return url.href;
}

export function groupSupplementaryDiscoveries(rows, registry) {
    const discoveries = new Map();
    for (const row of rows) {
        const matches = registry.filter(source => supplementaryArticleUrl(row.source_url, source));
        if (matches.length !== 1) continue;
        const source = matches[0];
        const urls = discoveries.get(source.source_id) || new Set();
        urls.add(supplementaryArticleUrl(row.source_url, source));
        discoveries.set(source.source_id, urls);
    }
    return discoveries;
}

function iso(time) { return new Date(time).toISOString(); }

function bounds(run) {
    const from = Date.parse(run.metadata?.start_datetime || '');
    const to = Date.parse(run.metadata?.end_datetime || '');
    return from < to ? { from, to } : null;
}

function closedHistoryWindow(run) {
    const metadata = run.metadata || {};
    return run.run_status === 'SUCCESS' && metadata.unseen_remaining === 0 &&
        (metadata.window_truncated === false || (metadata.window_truncated === undefined &&
            Number.isInteger(metadata.links_discovered) && metadata.links_discovered < 100));
}

// An exact interval is complete only when every overlapping subinterval is covered.
// Start with the most recent gap and bisect an interval when its publisher capped it.
export function nextHistoryWindow(runs, now) {
    const done = runs.filter(closedHistoryWindow).map(bounds).filter(Boolean).sort((a, b) => a.to - b.to);
    const truncated = runs.filter(run => run.metadata?.window_truncated === true).map(bounds).filter(Boolean);
    // A failed interval is not complete. Temporarily defer its exact range so
    // older gaps can advance, then revisit it automatically after one day.
    const deferred = runs.filter(run => run.run_status === 'FAILED' &&
        now - Date.parse(run.started_at || '') >= 0 &&
        now - Date.parse(run.started_at || '') < DAY).map(bounds).filter(Boolean);
    const covered = [...done, ...deferred].sort((a, b) => a.to - b.to);
    const date = new Date(now);
    let to = Math.floor(now / DAY) * DAY;
    let from = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
    while (to > HISTORY_FLOOR) {
        from = Math.max(from, HISTORY_FLOOR);
        let end = to;
        while (end > from) {
            const covering = covered.findLast(range => range.from < end && range.to >= end);
            if (covering) { end = covering.from; continue; }
            let start = covered.findLast(range => range.to < end && range.to > from)?.to ?? from;
            // Keep trying the newest missing segment of a capped range. At one
            // day the source's capacity issue remains explicit in its run.
            while (end - start > DAY && truncated.some(range => range.from === start && range.to === end)) {
                start = start + Math.floor((end - start) / 2);
            }
            if (truncated.some(range => range.from === start && range.to === end)) {
                end = start;
                continue;
            }
            return { start_datetime: iso(start), end_datetime: iso(end), max_records: 100 };
        }
        to = from;
        const floorDate = new Date(from);
        from = Date.UTC(floorDate.getUTCFullYear(), floorDate.getUTCMonth() - 1, 1);
    }
    return null;
}

function technicalWindow(runs, now) {
    const today = Math.floor(now / DAY) * DAY;
    const completed = runs.find(run => run.run_status === 'SUCCESS' &&
        run.metadata?.statistics?.possibly_truncated?.changes === false &&
        run.metadata?.statistics?.possibly_truncated?.releases === false &&
        /^\d{4}-\d{2}-\d{2}$/.test(run.metadata?.technical_end_date || ''));
    // With no explicit saved range, recheck seven days through yesterday. The
    // existing acquisition adapter deduplicates identities across both windows.
    let start = completed ? Date.parse(completed.metadata.technical_end_date) + DAY : today - 7 * DAY;
    if (start >= today) return null;
    const capped = runs.find(run => run.metadata?.technical_start_date === iso(start).slice(0, 10) &&
        (run.metadata?.statistics?.possibly_truncated?.changes || run.metadata?.statistics?.possibly_truncated?.releases));
    const last = Math.min(today - DAY, start + 6 * DAY,
        capped ? Math.floor((start + Date.parse(capped.metadata.technical_end_date)) / 2 / DAY) * DAY : Infinity);
    return { start_date: iso(start).slice(0, 10), end_date: iso(last).slice(0, 10), max_pages: 3 };
}

function due(run, now, live, historical = false) {
    const started = Date.parse(run?.started_at || '');
    if (!Number.isFinite(started)) return true;
    if (run.run_status === 'RUNNING') return now - started >= HALF_HOUR;
    if (/HTTP_(401|403)$/.test(run.error_message || '')) return now - started >= 7 * DAY;
    const retryAfter = Math.max(
        Date.parse(run.metadata?.retry_after || '') || 0,
        Date.parse(run.metadata?.gdelt_retry_after_at || '') || 0
    );
    if (Number.isFinite(retryAfter) && now < retryAfter) return false;
    if (/HTTP_429|RATE_LIMIT/i.test(run.error_message || '')) return now - started >= 6 * HALF_HOUR;
    const backoff = live || historical ? HALF_HOUR : run.run_status === 'SUCCESS' ? DAY : 6 * HALF_HOUR;
    return now - started >= backoff;
}

export function createAdaptiveAcquisition({ fetchImpl = fetch, now = Date.now } = {}) {
    return async ({ config, apiKey }) => {
        if (!apiKey) return null;
        const time = now();
        // Reuse the ten-minute trigger; each live source retains its own cooldown.
        const liveSource = id => !HISTORY_SOURCES.includes(id) && !TECHNICAL_SOURCES.includes(id);
        const deadline = time + 25_000;
        const headers = new Headers();
        headers.set('apikey', config.key);
        headers.set('authorization', `Bearer ${config.key}`);
        async function list(table, filters) {
            const response = await fetchImpl(`${config.url}/rest/v1/${table}?${new URLSearchParams(filters)}`,
                { headers, redirect: 'error', signal: AbortSignal.timeout(4_000) });
            if (!response.ok) throw Error('ACQUISITION_CHECKPOINT_UNAVAILABLE');
            const rows = await response.json();
            if (!Array.isArray(rows)) throw Error('ACQUISITION_CHECKPOINT_INVALID');
            return rows;
        }

        const registry = await list('source_registry', {
            select: 'source_id,parser_profile,source_status,acquisition_method,official_url,feed_or_index_url', or: '(source_status.eq.GREEN,and(source_id.eq.GDELT-GLOBAL-001,source_status.eq.AMBER))',
            feed_or_index_url: 'not.is.null', order: 'source_id.asc', limit: '1000'
        });
        const eligible = registry.filter(row =>
            (row.source_status === 'GREEN' ||
             (row.source_id === DISCOVERY_SOURCE && row.source_status === 'AMBER')) &&
            (PROFILES.has(row.source_id) ? PROFILES.get(row.source_id) === row.parser_profile : isRegistryGenericSource(row)));
        const rssRead = Promise.allSettled([
            list('gpir_alerts', { select: 'source_url', discovered_at: `gte.${iso(time - 7 * DAY)}`,
                order: 'discovered_at.desc,headline_hash.asc', limit: '400' }),
            list('gpir_alerts', { select: 'source_url', discovered_at: 'is.null',
                published_at: `gte.${iso(time - 7 * DAY)}`, order: 'published_at.desc,headline_hash.asc', limit: '100' })
        ]).then(reads => ({
            discoveries: groupSupplementaryDiscoveries(reads.flatMap(read =>
                read.status === 'fulfilled' ? read.value : []), eligible),
            available: reads.every(read => read.status === 'fulfilled')
        }));
        const acquisitionModes = eligible.flatMap(source =>
            HISTORY_SOURCES.includes(source.source_id)
                ? [{ ...source, historical: false }, { ...source, historical: true }]
                : [{ ...source, historical: false }]);
        const checkpointReads = await Promise.allSettled(acquisitionModes.map(async ({ source_id: sourceId, historical }) => {
            const filter = { source_id: `eq.${sourceId}`, select: 'started_at,run_status,metadata,error_message',
                order: 'started_at.desc,id.desc', limit: historical ? '512' : '12' };
            if (HISTORY_SOURCES.includes(sourceId)) {
                filter['metadata->>start_datetime'] = historical ? 'not.is.null' : 'is.null';
            }
            const runs = await list('intelligence_ingestion_runs', filter);
            return { sourceId, runs, historical };
        }));

        const checkpoints = checkpointReads.flatMap(item => item.status === 'fulfilled' ? [item.value] : []);
        const unavailableSources = acquisitionModes.filter((_, index) => checkpointReads[index].status === 'rejected')
            .map(row => row.source_id);
        const supplementary = await rssRead;

        const attempts = [];
        const oldestFirst = checkpoints.filter(({ sourceId, runs, historical }) => due(runs[0], time, !historical && !TECHNICAL_SOURCES.includes(sourceId), historical)).sort((left, right) =>
            Number(!right.historical && !TECHNICAL_SOURCES.includes(right.sourceId)) - Number(!left.historical && !TECHNICAL_SOURCES.includes(left.sourceId)) ||
            (Date.parse(left.runs[0]?.started_at) || 0) - (Date.parse(right.runs[0]?.started_at) || 0) ||
            [...PROFILES.keys()].indexOf(left.sourceId) - [...PROFILES.keys()].indexOf(right.sourceId));
        // At most two concurrent requests, five total, within the existing deadline.
        const scheduled = oldestFirst.flatMap(({ sourceId, runs, historical }) => {
            const window = historical ? nextHistoryWindow(runs, time)
                : TECHNICAL_SOURCES.includes(sourceId) ? technicalWindow(runs, time) : {};
            return window ? [{ sourceId, window }] : [];
        });
        const live = scheduled.filter(item => !item.window.start_datetime && !item.window.start_date);
        const archive = scheduled.filter(item => item.window.start_datetime || item.window.start_date);
        const leadSource = live.find(item => supplementary.discoveries.has(item.sourceId));
        // Reserve one existing live slot for direct, governed RSS leads so the
        // widened source roster cannot starve an alternative to GDELT.
        const rankedLive = leadSource ? [leadSource, ...live.filter(item => item !== leadSource)] : live;
        // Start the due historical lane in the first pair. A live request for
        // the same publisher would compete for its acquisition lease.
        const historical = archive.find(item => item.window.start_datetime) || archive[0];
        const queue = [];
        const firstLive = rankedLive.find(item => item.sourceId !== historical?.sourceId);
        if (firstLive) queue.push(firstLive);
        if (historical) queue.push(historical);
        for (const item of [...rankedLive, ...archive]) {
            if (queue.length >= 5) break;
            if (!queue.some(queued => queued.sourceId === item.sourceId)) queue.push(item);
        }
        async function acquire({ sourceId, window }, remaining) {
            const result = { sourceId, mode: window.start_datetime ? 'HISTORY' : window.start_date ? 'TECHNICAL' : 'LIVE',
                ...(window.start_datetime ? { from: window.start_datetime, to: window.end_datetime } : {}),
                ...(window.start_date ? { from: window.start_date, to: window.end_date } : {}) };
            try {
                const sourceHeaders = new Headers({ 'content-type': 'application/json' });
                sourceHeaders.set('apikey', apiKey);
                sourceHeaders.set('authorization', `Bearer ${apiKey}`);
                const leads = result.mode === 'LIVE'
                    ? [...(supplementary.discoveries.get(sourceId) || [])].slice(0, 40)
                    : [];
                const response = await fetchImpl(`${config.url}/functions/v1/gpir-intelligence-fetch`, {
                    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(remaining), headers: sourceHeaders,
                    body: JSON.stringify({ source_id: sourceId, dry_run: false,
                        ...(sourceId === DISCOVERY_SOURCE ? { gdelt_topic: rotatingGdeltTopic(time) } : {}),
                        ...(leads.length ? { supplementary_article_urls: leads } : {}),
                        ...window })
                });
                const payload = await response.json();
                const stats = payload.statistics;
                result.status = !response.ok || payload.ok !== true ? 'FAILED'
                    : payload.mode === 'SKIPPED_OVERLAP' ? 'ALREADY_RUNNING' : !stats ? 'UNVERIFIED' : 'ACQUIRED';
                if (result.status === 'ACQUIRED') {
                    result.inserted = stats.raw_records_inserted;
                    result.unseenRemaining = stats.unseen_remaining;
                    if (result.inserted === 0) result.status = 'NO_NEW_RECORDS';
                }
            } catch {
                // If the caller times out, the source lease and run record own
                // recovery. The next publisher must never assume an empty fetch.
                result.status = 'UNCONFIRMED';
            }
            return result;
        }
        for (let offset = 0; offset < queue.length; offset += 2) {
            const remaining = Math.min(10_000, deadline - now());
            if (remaining < 1_000) break;
            attempts.push(...await Promise.all(queue.slice(offset, offset + 2)
                .map(item => acquire(item, remaining))));
        }
        return {
            status: attempts.length ? 'ATTEMPTED' : 'NO_ATTEMPTS',
            eligibleSources: eligible.length,
            dueSources: oldestFirst.length,
            supplementarySources: supplementary.discoveries.size,
            attempts,
            unavailableSources,
            ...(!supplementary.available ? { supplementaryRead: 'UNAVAILABLE' } : {})
        };
    };
}
