import assert from 'node:assert/strict';
import test from 'node:test';
import { createAdaptiveAcquisition } from '../supabase/functions/_shared/gpir-adaptive-acquisition.mjs';
import { processCandidate } from '../supabase/functions/gpir-intelligence-publish/handler.mjs';
import { isWithinLiveWindow } from '../supabase/functions/_shared/gpir-intelligence-validation.mjs';
import { normalizeRepositoryRows } from '../supabase/functions/gpir-public-intelligence/handler.mjs';

const now = Date.parse('2026-12-06T09:00:00Z');
const origin = 'https://authority.example';
const articleUrl = origin + '/news/settlement';
const config = { url: 'https://fixture.supabase.co', key: 'fixture' };
const source = { source_id: 'APPROVED', source_status: 'GREEN', source_name: 'Payments Authority',
    official_url: origin, feed_or_index_url: origin + '/rss', parser_profile: 'rss', acquisition_method: 'A', trust_tier: 'T1' };

test('scheduled acquisition forwards approved RSS URLs once and respects publisher cooldown', async () => {
    const sent = [];
    let cooling = false;
    let rssUnavailable = false;
    const acquire = createAdaptiveAcquisition({ now: () => now, fetchImpl: async (input, init) => {
        const url = new URL(input);
        switch (url.pathname.split('/').at(-1)) {
            case 'source_registry':
                return Response.json([source, { ...source, source_id: 'UNAPPROVED', source_status: 'AMBER',
                    official_url: 'https://unapproved.example', feed_or_index_url: 'https://unapproved.example/rss' }]);
            case 'gpir_alerts':
                if (rssUnavailable) return new Response('', { status: 503 });
                assert.equal(url.searchParams.get('select'), 'source_url');
                return Response.json([
                    { source_url: articleUrl, source_name: '[VALIDATED] Untrusted label' },
                    { source_url: articleUrl + '#duplicate' },
                    { source_url: 'https://unapproved.example/news/story' },
                    { source_url: 'https://authority.example.unknown.example/news/story' },
                    { source_url: 'https://news.google.com/rss/articles/opaque' },
                ]);
            case 'intelligence_ingestion_runs':
                return Response.json(cooling ? [{ run_status: 'FAILED', started_at: '2026-12-06T08:30:00Z',
                    error_message: 'ARTICLE_FETCH_FAILED_HTTP_429', metadata: { retry_after: '2026-12-07T09:00:00Z' } }] : []);
            case 'gpir-intelligence-fetch':
                sent.push(JSON.parse(init.body));
                return Response.json({ ok: true, statistics: { raw_records_inserted: 1 } });
            default:
                assert.fail(url.pathname);
        }
    } });
    const args = { config, apiKey: 'scheduler' };
    assert.equal((await acquire(args)).attempts[0].status, 'ACQUIRED');
    assert.deepEqual(sent, [{ source_id: source.source_id, dry_run: false, supplementary_article_urls: [articleUrl] }]);
    cooling = true;
    const cooldownReceipt = await acquire(args);
    assert.equal(cooldownReceipt.status, 'NO_ATTEMPTS');
    assert.equal(cooldownReceipt.dueSources, 0);
    assert.deepEqual(cooldownReceipt.attempts, []);
    assert.deepEqual(cooldownReceipt.unavailableSources, []);
    assert.equal(sent.length, 1);
    cooling = false;
    rssUnavailable = true;
    assert.equal((await acquire(args)).supplementaryRead, 'UNAVAILABLE');
    assert.deepEqual(sent[1], { source_id: source.source_id, dry_run: false });
});

const evidence = [
    'The Payments Authority confirmed that regulated banks participating in the cross-border settlement network will offer instant transfers across six corridors when the expanded payment rail opens.',
    'Participating institutions will complete fraud controls and settlement testing before launching the new wallet and bank transfer services to consumers and merchants in the designated markets.',
    'The Payments Authority published operating rules requiring certified providers to reconcile merchant payouts and apply the same transaction reporting standard across the expanded network.',
    'The implementation schedule identifies onboarding deadlines for acquiring banks and sets out the monthly transaction reporting required of every operator in the initial rollout.',
].join(' ');

async function checkPublication({ stamp, body = evidence, confidence = 95, status = 200, stored } = {}) {
    const candidate = { id: 'rss-fixture', source_id: source.source_id, canonical_url: articleUrl,
        title: 'Cross-border payments settlement network expands', published_at: stored ?? stamp ?? '2026-12-06T08:00:00Z',
        confidence_score: confidence, raw_ingestion_id: 'raw-fixture' };
    const published = [];
    const fetchImpl = async url => {
        assert.equal(url, articleUrl);
        return new Response(`<meta property="article:modified_time" content="2026-12-06T08:59:00Z">
            <time datetime="2026-12-06T08:59:00Z"></time>
            ${stamp ? `<meta property="article:published_time" content="${stamp}">` : ''}
            <article>${body}</article>`, { status, headers: { 'content-type': 'text/html', 'Retry-After': '86400' } });
    };
    const repository = { async start() {}, async source() { return source; }, async duplicate() { return false; },
        async discoveryMethod(id) { assert.equal(id, 'raw-fixture'); return 'SUPPLEMENTARY_RSS'; },
        async record() {}, async corroboration() { return { source_id: 'VERIFIED-ALTERNATIVE' }; },
        async publish(item, validation) { published.push({ item, validation }); return 'announcement-fixture'; } };
    const outcome = await processCandidate({ candidate, repository, fetchImpl, now: () => now });
    return { outcome, published };
}

test('a supplementary record without a source publication date is withheld from relay', async () => {
    const { outcome, published } = await checkPublication();
    assert.equal(outcome.reasonCode, 'SOURCE_TIMESTAMP_MISSING');
    assert.deepEqual(published, []);
});

test('a verified date-only publisher record enters governed archival publication with explicit precision', async () => {
    const { outcome, published } = await checkPublication({ stamp: '2026-12-06', stored: '2026-12-06T00:00:00Z' });
    assert.equal(outcome.decision, 'PUBLISHED');
    assert.equal(outcome.sourcePublishedAt, '2026-12-06');
    assert.equal(outcome.validationPayload.publication_precision, 'DATE_ONLY');
    assert.equal(published.length, 1);
});

test('thin publisher evidence and a score below 95 withhold supplementary intelligence', async () => {
    const stamp = '2026-12-06T08:00:00Z';
    const thin = await checkPublication({ stamp, body: 'Short synopsis.' });
    assert.equal(thin.outcome.reasonCode, 'INSUFFICIENT_SOURCE_EVIDENCE');
    assert.deepEqual(thin.published, []);
    const low = await checkPublication({ stamp, confidence: 94 });
    assert.equal(low.outcome.reasonCode, 'AUTO_PUBLICATION_THRESHOLD_NOT_MET');
    assert.deepEqual(low.published, []);
});

test('verified alternatives are attached as review evidence after a publisher restriction', async () => {
    const result = await checkPublication({ stamp: '2026-12-06T08:00:00Z', status: 429 });
    assert.equal(result.outcome.reasonCode, 'SOURCE_HTTP_429');
    assert.equal(result.outcome.validationPayload.retry_after, '2026-12-07T09:00:00.000Z');
    assert.equal(result.outcome.validationPayload.related_authority.source_id, 'VERIFIED-ALTERNATIVE');
    assert.deepEqual(result.published, []);
});

test('qualifying exact-time intelligence enters governed publication and ages out of relay', async () => {
    const { outcome, published } = await checkPublication({ stamp: '2026-12-06T12:00:00+05:30' });
    assert.equal(outcome.announcementId, 'announcement-fixture');
    assert.equal(outcome.sourcePublishedAt, '2026-12-06T06:30:00.000Z');
    assert.equal(outcome.validationPayload.publication_precision, 'EXACT');
    assert.equal(isWithinLiveWindow(outcome.sourcePublishedAt, now), true);
    assert.equal(isWithinLiveWindow(outcome.sourcePublishedAt, now + 12 * 3600000), false);
    assert.equal(published.length, 1);
    const [archived] = normalizeRepositoryRows({
        now: now + 12 * 3600000, sources: [source], announcements: [{
            id: outcome.announcementId, source_id: source.source_id, canonical_url: articleUrl,
            published_at: outcome.sourcePublishedAt, title: published[0].item.title,
            summary_narration: outcome.summary, publication_status: 'approved', ticker_eligible: true
        }]
    });
    assert.equal(archived.id, outcome.announcementId);
    assert.equal(archived.lifecycleStatus, 'HISTORICAL');
    assert.equal(archived.tickerEligible, false);
});

test('a due WordPress backfill starts with a distinct live publisher inside the first pair', async () => {
    const sent = [];
    const historySource = { ...source, source_id: 'FINTECHNEWS-SG-008',
        official_url: 'https://fintechnews.sg', parser_profile: 'wordpress-payments-v1' };
    const sources = [historySource, ...Array.from({length: 5}, (_, index) => ({
        ...source, source_id: 'LIVE-' + index, official_url: 'https://publisher' + index + '.example',
        feed_or_index_url: 'https://publisher' + index + '.example/rss'
    }))];
    const acquire = createAdaptiveAcquisition({ now: () => now, fetchImpl: async (input, init) => {
        const url = new URL(input);
        if (url.pathname.endsWith('/source_registry')) return Response.json(sources);
        if (url.pathname.endsWith('/gpir_alerts')) return Response.json([
            { source_url: 'https://fintechnews.sg/current' },
            { source_url: 'https://publisher0.example/current' }
        ]);
        if (url.pathname.endsWith('/intelligence_ingestion_runs')) return Response.json([]);
        assert.ok(url.pathname.endsWith('/gpir-intelligence-fetch'));
        sent.push(JSON.parse(init.body));
        return Response.json({ ok: true, statistics: { raw_records_inserted: 1 } });
    } });
    const receipt = await acquire({config, apiKey:'scheduler'});
    assert.deepEqual(receipt.attempts.slice(0, 2).map(({mode}) => mode), ['LIVE', 'HISTORY']);
    assert.equal(sent[0].source_id, 'LIVE-0');
    assert.deepEqual(sent[0].supplementary_article_urls, ['https://publisher0.example/current']);
    assert.equal(sent[1].source_id, historySource.source_id);
    assert.ok(Date.parse(sent[1].start_datetime) < now - 72 * 3600000);
    assert.equal(sent[1].supplementary_article_urls, undefined);
    assert.equal(sent.filter(item => item.source_id === historySource.source_id).length, 1);
    assert.equal(sent.length, 5);
});
