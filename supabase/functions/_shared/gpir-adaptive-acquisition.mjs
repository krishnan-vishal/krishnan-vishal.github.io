import { eventSearchAnchors, eventTypeLabels, samePaymentEvent, independentEventEvidence, rotatingGdeltTopic } from './gpir-public-source-adapters.mjs';
import { PAYMENTS_PUBLISHERS, approvedArticleUrl } from './gpir-payments-publishers.mjs';
import { groupRelayItems, classifyTopicIds, TOPIC_TAXONOMY } from './gpir-topic-intelligence.mjs';
import { verifiedAmberInstitution, qualificationEvidence, qualifiedActivation } from './gpir-source-qualification.mjs';

const DAY = 86_400_000;
const HALF_HOUR = 1_800_000;
const QUALIFICATION_WIDTH = 8;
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

export function institutionalDiscoveryTarget(source) {
    if (source?.source_status !== 'GREEN' || source.trust_tier !== 'T1' ||
        typeof source.source_id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(source.source_id) ||
        typeof source.country !== 'string' || !source.country.trim() ||
        !/central bank|regulator|regulatory|monetary authority/i.test(source.category || '') ||
        !isRegistrySourceUrl(source.official_url, source.official_url)) return null;
    return { sourceId: source.source_id, domain: new URL(source.official_url).hostname, country: source.country };
}

export function rotatingInstitutionalTarget(registry, time) {
    const targets = registry.map(institutionalDiscoveryTarget).filter(Boolean)
        .sort((a, b) => a.country.localeCompare(b.country) || a.domain.localeCompare(b.domain) ||
            a.sourceId.localeCompare(b.sourceId));
    if (!targets.length) return null;
    const slot = Math.floor(time / HALF_HOUR);
    return targets[Math.floor(slot / TOPIC_TAXONOMY.length) % targets.length];
}

// Regulatory targeting is reserved for topics with a regulatory mandate.
// Commercial topics use worldwide discovery without an institutional domain constraint.
export function isRegulatoryTopic(topic) {
    return ['regulatory', 'licences', 'aml', 'payments-licensing', 'fintech-licensing'].includes(topic);
}

export function acquisitionDiscoveryTarget(registry, time) {
    return isRegulatoryTopic(rotatingGdeltTopic(time)) ? rotatingInstitutionalTarget(registry, time) : null;
}

// Only actual article URLs on an unambiguous, acquisition-enabled registry
// identity are forwarded. Neither the RSS label nor its clock is read.
export function supplementaryArticleUrl(value, source) {
    if (typeof value !== 'string' || value.length > 600 || source.source_status !== 'GREEN' ||
        source.source_id === DISCOVERY_SOURCE || TECHNICAL_SOURCES.includes(source.source_id) ||
        !isRegistrySourceUrl(value, source.official_url)) return null;
    // Apply the same publisher-specific path and canonical URL policy to RSS leads,
    // redirects and direct discovery. Never forward sponsored or non-article paths.
    if (Object.hasOwn(PAYMENTS_PUBLISHERS, source.source_id)) return approvedArticleUrl(source.source_id, value);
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
    const date = new Date(now);
    let to = Math.floor(now / DAY) * DAY;
    let from = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
    while (to > HISTORY_FLOOR) {
        from = Math.max(from, HISTORY_FLOOR);
        let end = to;
        while (end > from) {
            const covering = done.findLast(range => range.from < end && range.to >= end);
            if (covering) { end = covering.from; continue; }
            let start = done.findLast(range => range.to < end && range.to > from)?.to ?? from;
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

function due(run, now, live, successInterval = DAY) {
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
    const backoff = live ? HALF_HOUR : run.run_status === 'SUCCESS' ? successInterval : 6 * HALF_HOUR;
    return now - started >= backoff;
}

// Operational routing is recalculated from actual acquisition receipts. It never
// changes registry trust or publication eligibility. Unknown sources retain
// an exploration lane; access restrictions and retry deadlines always win.
export function sourceRoute(runs, now, hasLead = false) {
    const recent = runs.filter(run => {
        const at = Date.parse(run.started_at || '');
        return Number.isFinite(at) && at <= now && now - at <= 7 * DAY &&
            run.run_status === 'SUCCESS';
    });
    const productive = recent.filter(run => Number(run.records_candidate || 0) > 0);
    if (hasLead || productive.some(run => now - Date.parse(run.started_at) <= DAY))
        return { role: 'PRIMARY', interval: HALF_HOUR };
    if (productive.length || recent.length < 3)
        return { role: 'SECONDARY', interval: 2 * HALF_HOUR };
    return { role: 'ROTATIONAL', interval: 8 * HALF_HOUR };
}

// Rotate four bounded readback checks; retain the existing compare-and-set gate.
export function activationBatch(seeds, time) {
    const width = Math.min(4, seeds.length);
    if (seeds.length <= width) return seeds;
    const start = (Math.floor(time / 600_000) * width) % seeds.length;
    return Array.from({ length: width }, (_, i) => seeds[(start + i) % seeds.length]);
}

function hasQualificationProof(run) {
    return run?.run_status === 'SUCCESS' && (run?.metadata?.acquisition_dispositions || []).some(item =>
        item.source_qualification?.status === 'EVIDENCE_READY_FOR_GOVERNED_REVIEW' &&
        item.source_qualification?.publicationEligible === false);
}

export function qualificationDue(run, time, persistedProof = false) {
    // An older proof does not justify polling an empty latest run every ten minutes.
    const proof = hasQualificationProof(run);
    // Successful first proof can seek a different document next cycle.
    // Empty probes rotate hourly, even if an older proof exists; all failure and publisher restriction backoffs remain unchanged.
    return due(run, time, false, proof ? 600_000 : 2 * HALF_HOUR);
}

// Resolve intermediary links against independently retrieved documents. No
// alert-supplied identity, URL or date can authorize a fetch or publication.
export function resolveAlertEvidence(alerts, originals, audits, sources, time) {
    const key = value => String(value || '').normalize('NFKC').toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const publisher = value => key(value).replaceAll(' ', '');
    const registry = new Map(sources.filter(s => s.source_status === 'GREEN').map(s => [s.source_id, s]));
    const verified = new Map();
    for (const audit of audits) {
        const candidate = audit.candidate;
        if (!candidate || !audit.announcement_id || audit.decision !== 'PUBLISHED' ||
            audit.validation_payload?.source_verified !== true || audit.validation_payload?.timestamp_verified !== true ||
            candidate.canonical_url !== audit.canonical_url) continue;
        verified.set(candidate.raw_ingestion_id, audit);
    }
    const byTitle = new Map(), byUrl = new Map(), published = [];
    for (const doc of originals) {
        const source = registry.get(doc.source_id);
        const stamp = Date.parse(doc.source_published_at);
        if (!source || doc.http_status !== 200 || !doc.id || !Number.isFinite(stamp) || stamp > time ||
            !supplementaryArticleUrl(doc.canonical_url, source)) continue;
        const host = new URL(doc.canonical_url).hostname.replace(/^www\./, '');
        const labels = new Set([publisher(source.source_name), publisher(host)]);
        if (source.source_id === 'FINTECHNEWS-SG-008' && host === 'fintechnews.sg') labels.add('fintechsingapore');
        const title = String(doc.raw_title || '').replace(/\s+[|–—-]\s+([^|–—]+)$/, (suffix, name) =>
            labels.has(publisher(name)) ? '' : suffix);
        const normalized = key(title);
        if (normalized.length < 24) continue;
        const audit = verified.get(doc.id);
        const announcement = audit?.candidate.source_id === source.source_id &&
            audit.canonical_url === doc.canonical_url && Date.parse(audit.source_published_at) === stamp
            ? audit.announcement_id : null;
        const item = { id: doc.id, title, publishedAt: doc.source_published_at, stamp, host, labels,
            sourceId: source.source_id, url: doc.canonical_url, announcement, trustTier: source.trust_tier, category: source.category };
        if (!byTitle.has(normalized)) byTitle.set(normalized, []);
        byTitle.get(normalized).push(item);
        byUrl.set(item.url, item);
        if (announcement) published.push(item);
    }
    const groups = groupRelayItems(published);
    // Direct regional feeds can supply an original before the first article
    // fetch. Queue the original for normal AA validation, never as proof.
    const feed = new Map(), directAlerts = new Map();
    const feedKey = alert => publisher(String(alert.source_name || '').replace(/^\[DEVELOPING\]\s*/i, '')) + ':' + key(alert.headline);
    for (const alert of alerts) {
        if (!alert.source_name || key(alert.headline).length < 24 || !isRegistrySourceUrl(alert.source_url, alert.source_url) ||
            new URL(alert.source_url).hostname === 'news.google.com') continue;
        const identity = feedKey(alert);
        if (!feed.has(identity)) feed.set(identity, []);
        feed.get(identity).push(alert);
        directAlerts.set(alert.source_url, alert);
    }
    // Bounded direct lead pool prioritized by original source timestamp. The
    // registry URL checks run once per lead, not once per alert-pair comparison.
    const directCandidates = [...directAlerts.values()].filter(direct =>
        [...registry.values()].filter(source => supplementaryArticleUrl(direct.source_url, source)).length === 1
    ).sort((a,b) => Date.parse(b.published_at) - Date.parse(a.published_at)).slice(0, 80);
    const resolved = new Map(), leads = new Set(), alternatives = new Set(), searchEvents = new Map(), eventLeads = new Map();
    for (const alert of alerts) {
        if (!/^[a-f0-9]{64}$/.test(alert.headline_hash || '') || resolved.has(alert.headline_hash) ||
            !isRegistrySourceUrl(alert.source_url, alert.source_url)) continue;
        const url = new URL(alert.source_url);
        url.hash = '';
        const opaque = url.hostname === 'news.google.com';
        let item = byUrl.get(url.href);
        // Search event leads regardless of registry membership or original resolution.
        const alertStamp = Date.parse(alert.published_at);
        const alertAnchors = eventSearchAnchors(alert.headline);
        if (Number.isFinite(alertStamp) && alertStamp <= time && alertStamp >= time - 7 * DAY &&
            alertAnchors.length >= 2 && eventTypeLabels(alert.headline).length &&
            classifyTopicIds({ title: alert.headline, summary: alert.summary, category: alert.category }).length)
            searchEvents.set(alert.headline_hash, { alertHash: alert.headline_hash, anchors: alertAnchors, stamp: alertStamp, resolved: false });
        if (opaque) {
            const label = publisher(String(alert.source_name || '').replace(/^\[DEVELOPING\]\s*/i, ''));
            // GA already contains direct regional leads for some opaque alerts.
            // Look for same-event secondary URLs even before the original is acquired.
            // Only the existing eligible publisher URL policy can route a fetch.
            if (searchEvents.has(alert.headline_hash) && label) {
                for (const direct of directCandidates) {
                    const directUrl = new URL(direct.source_url);
                    const directLabel = publisher(String(direct.source_name || '').replace(/^\[DEVELOPING\]\s*/i, ''));
                    if (!directLabel || directLabel === label || byUrl.has(directUrl.href) ||
                        !(Math.abs(Date.parse(direct.published_at) - alertStamp) <= 4 * DAY) ||
                        !samePaymentEvent(alert.headline, direct.headline)) continue;
                    if (!eventLeads.has(direct.source_url)) eventLeads.set(direct.source_url, {
                        source_url: direct.source_url, originalAlertHash: alert.headline_hash, secondaryAlertHash: direct.headline_hash });
                }
            }
            const matches = (byTitle.get(key(alert.headline)) || []).filter(doc =>
                label && doc.labels.has(label) && Math.abs(doc.stamp - Date.parse(alert.published_at)) <= DAY);
            if (!matches.length && label) {
                const urls = new Set();
                for (const direct of feed.get(feedKey(alert)) || []) {
                    if (!(Math.abs(Date.parse(direct.published_at) - Date.parse(alert.published_at)) <= DAY)) continue;
                    const approved = [...registry.values()].map(source => supplementaryArticleUrl(direct.source_url, source)).filter(Boolean);
                    if (approved.length === 1) urls.add(approved[0]);
                }
                if (urls.size === 1) alternatives.add([...urls][0]);
            }
            if (new Set(matches.map(doc => doc.url)).size !== 1) continue;
            item = matches[0];
        }
        if (!item) continue;
        if (opaque && !item.announcement) leads.add(item.url);
        const anchors = eventSearchAnchors(item.title);
        if (anchors.length >= 2 && eventTypeLabels(item.title).length) searchEvents.set(alert.headline_hash, { alertHash: alert.headline_hash, anchors, stamp: item.stamp, resolved: true });
        for (const direct of directAlerts.values()) {
            const directUrl = new URL(direct.source_url);
            if (directUrl.hostname.replace(/^www\./, '') === item.host || byUrl.has(directUrl.href) ||
                !(Math.abs(Date.parse(direct.published_at) - item.stamp) <= 4 * DAY) ||
                !samePaymentEvent(item.title, direct.headline)) continue;
            if (!eventLeads.has(direct.source_url)) eventLeads.set(direct.source_url, {
                source_url: direct.source_url, originalAlertHash: alert.headline_hash, secondaryAlertHash: direct.headline_hash });
        }
        const group = item.announcement && groups.find(g => g.memberIds.includes(item.id));
        const supporting = published.filter(other => (group?.memberIds.includes(other.id) || samePaymentEvent(item.title, other.title)) &&
            other.host !== item.host && other.sourceId !== item.sourceId &&
            other.announcement !== item.announcement && Math.abs(other.stamp - item.stamp) <= 4 * DAY);
        resolved.set(alert.headline_hash, { alertHash: alert.headline_hash, rawId: item.id, opaque,
            announcementId: item.announcement, supportingIds: [], reviewIds: [...new Set(supporting.map(doc => doc.announcement))] });
    }
    const links = [...resolved.values()].sort((a,b) => b.reviewIds.length - a.reviewIds.length ||
        Number(b.opaque) - Number(a.opaque) || a.alertHash.localeCompare(b.alertHash));
    return { reviewLinks: links, resolvedHashes: new Set(resolved.keys()), searchEvents: [...searchEvents.values()], eventLeads: [...eventLeads.values()], published, leads: [...new Set([...alternatives, ...leads])].map(source_url => ({ source_url })), receipt: {
        pendingOriginals: alternatives.size,
        directEventLeads: eventLeads.size,
        resolved: links.length, opaqueResolved: links.filter(link => link.opaque).length,
        publishedOriginals: new Set(links.map(link => link.announcementId).filter(Boolean)).size,
        crossPublisherMatches: links.filter(link => link.supportingIds.length).length,
        crossPublisherReviewMatches: links.filter(link => link.reviewIds.length).length,
        links: links.slice(0, 20)
    } };
}

// GA leads drive search selection before publisher lookup. A title collision
// is a candidate for review only, never source or timestamp evidence.
// An exact, unambiguous publisher identity in a recent opaque GA alert
// may prioritize the already registered feed. It cannot grant trust, pass a
// URL through the host boundary, or change the source's publication authority.
export function opaquePublisherHints(alerts, sources, resolvedHashes, time) {
    const identity = value => String(value || '').normalize('NFKC').toLowerCase()
        .replace(/^\[developing\]\s*/i, '').replace(/[^\p{L}\p{N}]+/gu, '');
    const identities = new Map();
    for (const source of sources) {
        if (!source.source_id || !source.source_name || !source.official_url) continue;
        if (source.source_id === DISCOVERY_SOURCE || TECHNICAL_SOURCES.includes(source.source_id)) continue;
        const labels = new Set([identity(source.source_name)]);
        try { labels.add(identity(new URL(source.official_url).hostname.replace(/^www\./, ''))); } catch { continue; }
        for (const label of labels) {
            if (!label) continue;
            if (!identities.has(label)) identities.set(label, new Set());
            identities.get(label).add(source.source_id);
        }
    }
    const hints = new Map();
    for (const alert of alerts) {
        if (resolvedHashes.has(alert.headline_hash) || !/^[a-f0-9]{64}$/.test(alert.headline_hash || '')) continue;
        let url;
        try { url = new URL(alert.source_url); } catch { continue; }
        if (url.protocol !== 'https:' || url.hostname !== 'news.google.com') continue;
        const stamp = Date.parse(alert.published_at);
        if (!Number.isFinite(stamp) || stamp > time || stamp < time - DAY ||
            !classifyTopicIds({ title: alert.headline, summary: alert.summary, category: alert.category,
                keywords: Array.isArray(alert.matched_keywords) ? alert.matched_keywords.slice(0,40) : [] }).length) continue;
        const ids = identities.get(identity(alert.source_name));
        if (!ids || ids.size !== 1) continue;
        const id = [...ids][0];
        hints.set(id, Math.max(hints.get(id) || 0, stamp));
    }
    return hints;
}

export function screenGlobalAlerts(alerts, originals, time) {
    const titleKey = value => typeof value === 'string'
        ? value.slice(0, 500).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() : '';
    const documents = new Map();
    for (const row of originals) {
        const key = titleKey(row.raw_title);
        if (key.length < 24 || row.http_status !== 200 || !isRegistrySourceUrl(row.canonical_url, row.canonical_url)) continue;
        if (!documents.has(key)) documents.set(key, new Set());
        documents.get(key).add(row.canonical_url);
    }
    const regional = new Map();
    const seen = new Set(), topics = new Set(), leads = [], matches = new Set();
    let opaque = 0, classified = 0, matched = 0;
    for (const row of alerts) {
        if (typeof row?.source_url !== 'string' || !isRegistrySourceUrl(row.source_url, row.source_url)) continue;
        const url = new URL(row.source_url);
        url.hash = '';
        if (seen.has(url.href)) continue;
        seen.add(url.href);
        const ids = classifyTopicIds({ title: row.headline, summary: row.summary, category: row.category,
            keywords: Array.isArray(row.matched_keywords) ? row.matched_keywords.slice(0, 40) : [] });
        if (ids.length) {
            classified++;
            const region = typeof row.region === 'string' && /^[A-Z ]{2,30}$/.test(row.region) ? row.region : 'GLOBAL';
            if (!regional.has(region)) regional.set(region, new Set());
            for (const id of ids) regional.get(region).add(id);
        }
        for (const id of ids) topics.add(id);
        const related = documents.get(titleKey(row.headline));
        if (related) {
            matched++;
            for (const value of related) matches.add(value);
        }
        if (url.hostname === 'news.google.com') opaque++;
        else leads.push({ source_url: url.href });
    }
    const ordered = TOPIC_TAXONOMY.map(topic => topic.id).filter(id => topics.has(id));
    const slot = Math.floor(time / HALF_HOUR);
    // Retain full taxonomy sweeps and reserved institutional event windows.
    const scheduled = rotatingGdeltTopic(time);
    const useAlert = ordered.length && !isRegulatoryTopic(scheduled) &&
        (slot + Math.floor(slot / TOPIC_TAXONOMY.length)) % 3 !== 0;
    // Give each observed region a turn regardless of its volume. Region and
    // headline text never become query parameters.
    const regions = [...regional.keys()].sort();
    const region = useAlert ? regions[slot % regions.length] : null;
    const choices = ordered.filter(id => region && regional.get(region).has(id));
    const topic = useAlert ? choices[Math.floor(slot / regions.length) % choices.length] : scheduled;
    return { leads, topic, receipt: { screened: seen.size, opaque, classified, titleMatches: matched,
        distinctMatchingDocuments: matches.size, topics: ordered, regionCount: regions.length, searchTopic: topic,
        searchBasis: useAlert ? 'GA' : 'TAXONOMY' } };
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

        async function listRegistry(filters) {
            const rows = [];
            let after = null;
            while (now() < deadline) {
                const page = await list('source_registry', { ...filters, order: 'source_id.asc', limit: '1000',
                    ...(after ? { source_id: 'gt.' + after } : {}) });
                rows.push(...page);
                if (page.length < 1000) return rows;
                const next = page.at(-1)?.source_id;
                if (!next || next === after) throw Error('REGISTRY_PAGINATION_INVALID');
                after = next;
            }
            throw Error('REGISTRY_PAGINATION_DEADLINE');
        }

        // Always read the current GA head and rotate through the seven-day
        // backlog by stable URL digest, independent of publisher eligibility.
        const alertFields = 'source_url,headline,summary,category,matched_keywords,region,headline_hash,source_name,published_at';
        const recent = { select: alertFields, discovered_at: 'gte.' + iso(time - 7 * DAY),
            order: 'discovered_at.desc,headline_hash.asc' };
        const shard = (Math.floor(time / 600_000) % 16).toString(16);
        const globalRead = Promise.allSettled([
            list('gpir_alerts', { ...recent, limit: '200' }),
            list('gpir_alerts', { ...recent, headline_hash: 'like.' + shard + '*', limit: '1000' }),
            list('intelligence_raw_ingestion', { select: 'id,source_id,source_published_at,raw_title,canonical_url,http_status',
                discovered_at: recent.discovered_at, http_status: 'eq.200',
                order: 'discovered_at.desc,id.asc', limit: '1000' }),
            list('gpir_alerts', { ...recent, source_url: 'not.like.https://news.google.com/*', limit: '400' }),
            list('gpir_alerts', { select: alertFields, discovered_at: 'is.null',
                published_at: 'gte.' + iso(time - 7 * DAY), order: 'published_at.desc,headline_hash.asc', limit: '100' }),
            list('intelligence_publication_audits', {
                select: 'candidate:intelligence_candidates!inner(source_id,raw_ingestion_id,canonical_url),announcement_id,canonical_url,decision,source_published_at,validation_payload',
                decision: 'eq.PUBLISHED', completed_at: recent.discovered_at,
                'validation_payload->>source_verified': 'eq.true', 'validation_payload->>timestamp_verified': 'eq.true',
                order: 'completed_at.desc,candidate_id.asc', limit: '500'
            })
        ]);
        const fields = 'source_id,source_name,parser_profile,source_status,acquisition_method,official_url,feed_or_index_url,trust_tier,country,category';
        const [registry, amberRead, proofRead] = await Promise.all([
            listRegistry({ select: fields,
                or: '(source_status.eq.GREEN,and(source_id.eq.GDELT-GLOBAL-001,source_status.eq.AMBER))',
                feed_or_index_url: 'not.is.null' }).catch(() => null),
            listRegistry({ select: fields, source_status: 'eq.AMBER' })
                .then(rows => ({ rows, available: true }), () => ({ rows: [], available: false })),
            // Query only persisted successful evidence receipts. Empty successful
            // runs cannot obscure prior proofs or consume promotion slots.
            list('intelligence_ingestion_runs', {
                select: 'id,source_id,completed_at,run_status,metadata',
                run_status: 'eq.SUCCESS', completed_at: 'gte.' + iso(time - 30 * DAY),
                metadata: 'cs.' + JSON.stringify({qualification_probe:true, acquisition_dispositions:[
                    {source_qualification:{status:'EVIDENCE_READY_FOR_GOVERNED_REVIEW',publicationEligible:false}}
                ]}),
                order: 'completed_at.desc,id.desc', limit:'512'
            }).then(rows => ({ rows, available: true }), () => ({ rows: [], available: false }))
        ]);
        const globalResults = await globalRead;
        const rowsAt = i => globalResults[i].status === 'fulfilled' ? globalResults[i].value : [];
        const alerts = [...rowsAt(1), ...rowsAt(0), ...rowsAt(3), ...rowsAt(4)];
        const ga = screenGlobalAlerts(alerts, rowsAt(2), time);
        const globalAlerts = { ...ga.receipt, shard, shardFull: rowsAt(1).length === 1000,
                intakeAvailable: globalResults.slice(0, 2).every(read => read.status === 'fulfilled'),
                comparisonAvailable: globalResults[2].status === 'fulfilled' };
        if (!registry) return { status: 'REGISTRY_UNAVAILABLE', globalAlerts, attempts: [], activations: [] };
        const eligible = registry.filter(row =>
            (row.source_status === 'GREEN' ||
             (row.source_id === DISCOVERY_SOURCE && row.source_status === 'AMBER')) &&
            (PROFILES.has(row.source_id) ? PROFILES.get(row.source_id) === row.parser_profile : isRegistryGenericSource(row)));
        const evidence = resolveAlertEvidence(alerts, rowsAt(2), rowsAt(5), eligible, time);

        const amberSeeds = amberRead.rows.filter(row => verifiedAmberInstitution(row))
            .sort((a, b) => a.country.localeCompare(b.country) || a.source_id.localeCompare(b.source_id));
        // Promote evidence-ready sources before checkpoint reads consume the
        // cycle deadline. The same validator and compare-and-set remain authoritative.
        const activations = [];
        const proofBySource = new Map();
        for (const row of proofRead.rows) {
            if (!proofBySource.has(row.source_id)) proofBySource.set(row.source_id, []);
            proofBySource.get(row.source_id).push(row);
        }
        const activationReady = new Map();
        const proofReady = new Set();
        for (const seed of amberSeeds) {
            if (qualificationEvidence(seed, proofBySource.get(seed.source_id) || [], time).length) proofReady.add(seed.source_id);
            const activation = qualifiedActivation(seed, proofBySource.get(seed.source_id) || [], time);
            if (activation && !PROFILES.has(seed.source_id) && isRegistrySourceUrl(seed.feed_or_index_url, seed.official_url))
                activationReady.set(seed.source_id, activation);
        }
        await Promise.all(activationBatch(amberSeeds.filter(seed => activationReady.has(seed.source_id)), time).map(async seed => {
            if (now() >= deadline - 10000) return;
            try {
                const activation = activationReady.get(seed.source_id);
                // Never activate special adapters through the generic pathway.
                if (PROFILES.has(seed.source_id) || !isRegistrySourceUrl(seed.feed_or_index_url, seed.official_url)) return;
                const filters = new URLSearchParams({ source_id: `eq.${seed.source_id}`,
                    source_status: 'eq.AMBER', official_url: `eq.${seed.official_url}`,
                    feed_or_index_url: `eq.${seed.feed_or_index_url}`, source_name: `eq.${seed.source_name}`,
                    country: `eq.${seed.country}`, category: `eq.${seed.category}`, trust_tier: `eq.${seed.trust_tier}`,
                    acquisition_method: `eq.${seed.acquisition_method}`, parser_profile: `eq.${seed.parser_profile}`,
                    select: 'source_id,source_status' });
                const activationHeaders = new Headers(headers);
                activationHeaders.set('content-type', 'application/json');
                activationHeaders.set('prefer', 'return=representation');
                const response = await fetchImpl(`${config.url}/rest/v1/source_registry?${filters}`, {
                    method:'PATCH', headers: activationHeaders,
                    redirect:'error', signal:AbortSignal.timeout(4000), body:JSON.stringify(activation.patch)
                });
                if (!response.ok) throw Error('SOURCE_ACTIVATION_FAILED');
                const rows = await response.json();
                if (rows.length === 1 && rows[0].source_id === seed.source_id && rows[0].source_status === 'GREEN')
                    activations.push({sourceId:seed.source_id,status:'ACTIVATED',evidence:activation.evidence});
            } catch { activations.push({sourceId:seed.source_id,status:'UNCONFIRMED'}); }
        }));
        const acquisitionModes = eligible.flatMap(source =>
            HISTORY_SOURCES.includes(source.source_id)
                ? [{ ...source, historical: false }, { ...source, historical: true }]
                : [{ ...source, historical: false }]);
        const eventRunsRead = list('intelligence_ingestion_runs', { select: 'metadata,completed_at', source_id: 'eq.' + DISCOVERY_SOURCE,
            'metadata->>event_alert_hash': 'not.is.null', completed_at: recent.discovered_at,
            order: 'completed_at.desc,id.desc', limit: '12' }).catch(() => []);
        const checkpointReads = await Promise.allSettled(acquisitionModes.map(async ({ source_id: sourceId, historical }) => {
            const filter = { source_id: `eq.${sourceId}`, select: 'started_at,run_status,metadata,error_message,records_candidate',
                'metadata->>qualification_probe': 'is.null',
                order: 'started_at.desc,id.desc', limit: historical ? '512' : '12' };
            if (HISTORY_SOURCES.includes(sourceId)) {
                filter['metadata->>start_datetime'] = historical ? 'not.is.null' : 'is.null';
            }
            const runs = await list('intelligence_ingestion_runs', filter);
            return { sourceId, runs, historical };
        }));

        const eventRuns = await eventRunsRead;
        const searched = eventRuns.flatMap(run => Array.isArray(run.metadata?.event_search_leads)
            ? run.metadata.event_search_leads.map(row => ({ source_url: row.url })) : []);
        const prioritized = [...evidence.eventLeads, ...evidence.leads, ...searched, ...ga.leads];
        const checkpoints = checkpointReads.flatMap(item => item.status === 'fulfilled' ? [item.value] : []);
        const unavailableSources = acquisitionModes.filter((_, index) => checkpointReads[index].status === 'rejected')
            .map(row => row.source_id);
        // Retrieve bounded original evidence only for shortlisted audited pairs.
        const allPairs = evidence.reviewLinks.flatMap(link => link.reviewIds.map(id => ({ link, id })));
        const start = allPairs.length ? (Math.floor(time / 600_000) * 10) % allPairs.length : 0;
        const pairs = [...allPairs.slice(start), ...allPairs.slice(0, start)].slice(0, 10);
        evidence.receipt.reviewPairBacklog = allPairs.length;
        // Report exactly the selected review batch, including links beyond the
        // former first-20 diagnostic sample. Selection never grants approval.
        if (pairs.length) evidence.receipt.links = [...new Set(pairs.map(pair => pair.link))];
        if (pairs.length && now() < deadline - 10000) {
            const rawIds = [...new Set(pairs.flatMap(({ link, id }) => [link.rawId,
                evidence.published.find(item => item.announcement === id)?.id]).filter(id => /^[a-f0-9-]{36}$/i.test(id)))];
            if (rawIds.length) {
                const docs = await list('intelligence_raw_ingestion', { select: 'id,raw_content', id: 'in.(' + rawIds.join(',') + ')', http_status: 'eq.200', limit: '20' }).catch(() => []);
                const bodies = new Map(docs.map(doc => [doc.id, doc.raw_content]));
                for (const { link, id } of pairs) {
                    const left = evidence.published.find(item => item.id === link.rawId);
                    const right = evidence.published.find(item => item.announcement === id);
                    if (left && right && independentEventEvidence({ ...left, content: bodies.get(left.id) }, { ...right, content: bodies.get(right.id) }))
                        link.supportingIds.push(id);
                }
                evidence.receipt.crossPublisherMatches = evidence.receipt.links.filter(link => link.supportingIds.length).length;
            }
        }
        const supplementary = {
            eventDiscoveries: groupSupplementaryDiscoveries(evidence.eventLeads, eligible),
            discoveries: groupSupplementaryDiscoveries(prioritized, eligible),
            // This mapping admits only qualification dry runs, never live AMBER acquisition.
            qualificationDiscoveries: groupSupplementaryDiscoveries([...evidence.eventLeads, ...searched, ...ga.leads],
                amberSeeds.map(seed => ({ ...seed, source_status: 'GREEN' }))),
            available: globalResults.slice(3, 5).every(read => read.status === 'fulfilled')
        };
        const publisherHints = opaquePublisherHints(alerts, [...eligible, ...amberSeeds], evidence.resolvedHashes, time);
        const institutionalTarget = acquisitionDiscoveryTarget(registry, time);
        const regulatoryCycle = isRegulatoryTopic(rotatingGdeltTopic(time));
        const previousSearch = new Map();
        for (const run of eventRuns) if (!previousSearch.has(run.metadata?.event_alert_hash))
            previousSearch.set(run.metadata?.event_alert_hash, Date.parse(run.completed_at) || time);
        const eventCandidates = evidence.searchEvents.filter(event => event.stamp >= time - 7 * DAY)
            .filter(event => !previousSearch.has(event.alertHash))
            .sort((a, b) => Number(b.resolved) - Number(a.resolved) || a.alertHash.localeCompare(b.alertHash));
        const event = !institutionalTarget && !regulatoryCycle && Math.floor(time / HALF_HOUR) % 3 !== 0 && eventCandidates.length
            ? eventCandidates[Math.floor(time / HALF_HOUR) % eventCandidates.length] : null;
        const gdeltStamp = stamp => iso(stamp).replace(/[-:T]/g, '').slice(0, 14);
        // Inspect the eligible institutional cohort, not a single clock-selected
        // seed. Never-attempted sources take precedence; cooling sources cannot
        // waste the reserved qualification slot.
        const pendingSeeds = amberSeeds.filter(seed => !activationReady.has(seed.source_id));
        const qualificationChecks = await Promise.allSettled(pendingSeeds.map(async seed => {
            const runs = await list('intelligence_ingestion_runs', {
                source_id: `eq.${seed.source_id}`, 'metadata->>qualification_probe': 'eq.true',
                select: 'started_at,run_status,metadata,error_message', order: 'started_at.desc,id.desc', limit: '1'
            });
            return { seed, run: runs[0] };
        }));
        const regulatory = seed => /central bank|regulator|regulatory|monetary authority|AML \/ FIU/i.test(seed.category || '');
        const dueQualification = qualificationChecks.flatMap((check, i) => {
            if (check.status === 'rejected') {
                unavailableSources.push(pendingSeeds[i].source_id);
                return [];
            }
            return qualificationDue(check.value.run, time, proofReady.has(check.value.seed.source_id)) ? [check.value] : [];
        }).sort((a,b) => {
            // Commercial acquisition retains the first slot even during a regulatory event cycle.
            return Number(regulatory(a.seed)) - Number(regulatory(b.seed)) ||
                Number(Boolean(a.run)) - Number(Boolean(b.run)) ||
                Number(proofReady.has(b.seed.source_id) || hasQualificationProof(b.run)) - Number(proofReady.has(a.seed.source_id) || hasQualificationProof(a.run)) ||
                Number(publisherHints.has(b.seed.source_id)) - Number(publisherHints.has(a.seed.source_id)) ||
                (Date.parse(a.run?.started_at) || 0) - (Date.parse(b.run?.started_at) || 0) ||
                a.seed.source_id.localeCompare(b.seed.source_id);
        });
        const commercial = dueQualification.filter(item => !regulatory(item.seed));
        const institutional = dueQualification.filter(item => regulatory(item.seed));
        // Eight bounded commercial-first qualification slots, with at most one regulatory
        // source on regulatory event cycles. Preserve independent publisher backoffs.
        const selectedQualification = regulatoryCycle && institutional.length
            ? [...commercial.slice(0, QUALIFICATION_WIDTH - 1), institutional[0]] : commercial.slice(0, QUALIFICATION_WIDTH);
        const qualifications = selectedQualification.map(({ seed }) => ({
            sourceId: seed.source_id, window: {}, qualification: true
        }));

        const attempts = [];
        const routes = new Map(checkpoints.filter(item => !item.historical && !TECHNICAL_SOURCES.includes(item.sourceId))
            .map(item => [item.sourceId, sourceRoute(item.runs, time,
                supplementary.discoveries.has(item.sourceId) || publisherHints.has(item.sourceId))]));
        const oldestFirst = checkpoints.filter(({ sourceId, runs, historical }) => {
            const live = !historical && !TECHNICAL_SOURCES.includes(sourceId);
            if (!due(runs[0], time, live)) return false;
            const last = Date.parse(runs[0]?.started_at || '');
            return !live || runs[0]?.run_status !== 'SUCCESS' || !Number.isFinite(last) ||
                time - last >= (routes.get(sourceId)?.interval || HALF_HOUR);
        }).sort((left, right) =>
            Number(!right.historical && !TECHNICAL_SOURCES.includes(right.sourceId)) - Number(!left.historical && !TECHNICAL_SOURCES.includes(left.sourceId)) ||
            (Date.parse(left.runs[0]?.started_at) || 0) - (Date.parse(right.runs[0]?.started_at) || 0) ||
            [...PROFILES.keys()].indexOf(left.sourceId) - [...PROFILES.keys()].indexOf(right.sourceId));
        // Preserve live/history lanes; up to eight qualification requests in one bounded wave.
        const scheduled = oldestFirst.flatMap(({ sourceId, runs, historical }) => {
            const window = historical ? nextHistoryWindow(runs, time)
                : TECHNICAL_SOURCES.includes(sourceId) ? technicalWindow(runs, time) : {};
            return window ? [{ sourceId, window }] : [];
        });
        const live = scheduled.filter(item => !item.window.start_datetime && !item.window.start_date);
        const archive = scheduled.filter(item => item.window.start_datetime || item.window.start_date);
        const eventDirect = live.find(item => supplementary.eventDiscoveries.has(item.sourceId));
        const direct = eventDirect || live.find(item => supplementary.discoveries.has(item.sourceId));
        const search = (event || ga.receipt.searchBasis === 'GA') && live.find(item => item.sourceId === DISCOVERY_SOURCE);
        const hinted = live.filter(item => publisherHints.has(item.sourceId))
            .sort((a,b) => publisherHints.get(b.sourceId) - publisherHints.get(a.sourceId))[0];
        // If global search is cooling down, use the known publisher feed instead.
        // On ordinary cycles preserve the existing direct/global-search rotation.
        const localLead = direct && hinted
            ? (Math.floor(time / 600_000) % 2 ? hinted : direct) : direct || hinted;
        const leadSource = eventDirect || (search && (!localLead || Math.floor(time / HALF_HOUR) % 2)
            ? search : localLead);
        // Share the first live slot between direct originals and GA-driven global search.
        const rankedLive = leadSource ? [leadSource, ...live.filter(item => item !== leadSource)] : live;
        // Start the due historical lane in the first pair. A live request for
        // the same publisher would compete for its acquisition lease.
        const historical = archive.find(item => item.window.start_datetime) || archive[0];
        const queue = [];
        const firstLive = rankedLive.find(item => item.sourceId !== historical?.sourceId);
        if (firstLive) queue.push(firstLive);
        if (historical) queue.push(historical);
        for (const qualification of qualifications) {
            if (!activations.some(item => item.sourceId === qualification.sourceId && item.status === 'ACTIVATED') && !queue.some(item => item.sourceId === qualification.sourceId)) queue.push(qualification);
        }
        for (const item of [...rankedLive, ...archive]) {
            if (queue.length >= Math.max(5, 2 + qualifications.length)) break;
            if (!queue.some(queued => queued.sourceId === item.sourceId)) queue.push(item);
        }
        const liveWatermarkReads = queue.filter(item => !item.qualification && !item.window.start_datetime && !item.window.start_date &&
            item.sourceId !== DISCOVERY_SOURCE && !TECHNICAL_SOURCES.includes(item.sourceId))
            .map(async ({ sourceId }) => {
                try {
                    const rows = await list('intelligence_publication_audits', {
                        select: 'candidate:intelligence_candidates!inner(source_id),announcement_id,decision,source_published_at,validation_payload',
                        'candidate.source_id': `eq.${sourceId}`, decision: 'eq.PUBLISHED',
                        announcement_id: 'not.is.null', 'validation_payload->>source_verified': 'eq.true',
                        'validation_payload->>timestamp_verified': 'eq.true',
                        source_published_at: `lte.${iso(time)}`,
                        order: 'source_published_at.desc,candidate_id.asc', limit: '1'
                    });
                    if (!rows.length) return { sourceId, status: 'NONE', publishedAt: null };
                    const row = rows[0], stamp = Date.parse(row.source_published_at || '');
                    if (row.candidate?.source_id !== sourceId || row.decision !== 'PUBLISHED' ||
                        !row.announcement_id || row.validation_payload?.source_verified !== true ||
                        row.validation_payload?.timestamp_verified !== true || !Number.isFinite(stamp) || stamp > time)
                        throw Error('PUBLICATION_WATERMARK_INVALID');
                    return { sourceId, status: 'VERIFIED', publishedAt: iso(stamp) };
                } catch {
                    return { sourceId, status: 'UNAVAILABLE', publishedAt: null };
                }
            });
        async function acquire({ sourceId, window, qualification }, remaining) {
            const result = { sourceId, mode: qualification ? 'QUALIFICATION' : window.start_datetime ? 'HISTORY' : window.start_date ? 'TECHNICAL' : 'LIVE',
                ...(window.start_datetime ? { from: window.start_datetime, to: window.end_datetime } : {}),
                ...(window.start_date ? { from: window.start_date, to: window.end_date } : {}) };
            try {
                const sourceHeaders = new Headers({ 'content-type': 'application/json' });
                sourceHeaders.set('apikey', apiKey);
                sourceHeaders.set('authorization', `Bearer ${apiKey}`);
                const leads = result.mode === 'LIVE'
                    ? [...(supplementary.discoveries.get(sourceId) || [])].slice(0, 40)
                    : qualification ? [...(supplementary.qualificationDiscoveries.get(sourceId) || [])].slice(0, 2) : [];
                const response = await fetchImpl(`${config.url}/functions/v1/gpir-intelligence-fetch`, {
                    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(remaining), headers: sourceHeaders,
                    body: JSON.stringify({ source_id: sourceId, dry_run: Boolean(qualification),
                        ...(qualification ? { qualification_probe: true } : {}),
                        ...(sourceId === DISCOVERY_SOURCE ? {
                            gdelt_topic: ga.topic,
                            ...(event ? { gdelt_event_anchors: event.anchors, gdelt_event_alert_hash: event.alertHash,
                                start_datetime: gdeltStamp(event.stamp - DAY),
                                end_datetime: gdeltStamp(Math.min(time, event.stamp + 4 * DAY)) } : {}),
                            ...(institutionalTarget ? { gdelt_publisher_source_id: institutionalTarget.sourceId } : {})
                        } : {}),
                        ...(leads.length ? { supplementary_article_urls: leads } : {}),
                        ...window })
                });
                const payload = await response.json();
                const stats = payload.statistics;
                result.status = !response.ok || payload.ok !== true ? 'FAILED'
                    : payload.mode === 'SKIPPED_OVERLAP' ? 'ALREADY_RUNNING' : !stats ? 'UNVERIFIED' : 'ACQUIRED';
                if (result.status === 'ACQUIRED') {
                    result.inserted = stats.raw_records_inserted;
                    if (supplementary.eventDiscoveries.has(sourceId)) result.eventLinkedLeads = supplementary.eventDiscoveries.get(sourceId).size;
                    if (sourceId === DISCOVERY_SOURCE) {
                        result.eventAlertHash = event?.alertHash || null;
                        result.discovered = stats.links_discovered;
                        result.unmatchedPublisherSources = stats.unmatched_publisher_sources;
                    }
                    result.unseenRemaining = stats.unseen_remaining;
                    if (qualification) {
                        result.status = (payload.preview || []).some(item =>
                            item.source_qualification?.status === 'EVIDENCE_READY_FOR_GOVERNED_REVIEW')
                            ? 'QUALIFICATION_EVIDENCE_READY' : 'QUALIFICATION_WITHHELD';
                    } else if (result.inserted === 0) result.status = 'NO_NEW_RECORDS';
                }
            } catch {
                // If the caller times out, the source lease and run record own
                // recovery. The next publisher must never assume an empty fetch.
                result.status = 'UNCONFIRMED';
            }
            return result;
        }
        for (let offset = 0; offset < queue.length;) {
            const remaining = Math.min(10_000, deadline - now());
            if (remaining < 1_000) break;
            const qualification = Boolean(queue[offset].qualification);
            const width = qualification ? QUALIFICATION_WIDTH : 2;
            let end = offset + 1;
            while (end < queue.length && end - offset < width &&
                Boolean(queue[end].qualification) === qualification) end++;
            attempts.push(...await Promise.all(queue.slice(offset, end)
                .map(item => acquire(item, remaining))));
            offset = end;
        }
        return {
            status: attempts.length ? 'ATTEMPTED' : 'NO_ATTEMPTS',
            eligibleSources: eligible.length,
            dueSources: oldestFirst.length + dueQualification.length,
            qualificationEligible: amberSeeds.length,
            qualificationDue: dueQualification.length,
            activations,
            qualificationProofRead: proofRead.available ? 'AVAILABLE' : 'UNAVAILABLE',
            activationReady: activationReady.size,
            globalAlerts: { ...globalAlerts, opaquePublisherHintSources: publisherHints.size },
            alertEvidence: { ...evidence.receipt, auditAvailable: globalResults[5].status === 'fulfilled' },
            supplementarySources: supplementary.discoveries.size,
            sourceRoutes: [...routes].map(([sourceId, route]) => ({ sourceId, ...route })),
            attempts,
            unavailableSources,
            liveWatermarks: await Promise.all(liveWatermarkReads),
            ...(!amberRead.available ? { qualificationRead: 'UNAVAILABLE' } : {}),
            ...(!supplementary.available ? { supplementaryRead: 'UNAVAILABLE' } : {})
        };
    };
}

