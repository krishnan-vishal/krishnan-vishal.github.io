import assert from 'node:assert/strict';
import test from 'node:test';
import { createAdaptiveAcquisition, acquisitionDiscoveryTarget, isRegulatoryTopic, institutionalDiscoveryTarget, nextHistoryWindow, rotatingInstitutionalTarget, supplementaryArticleUrl, groupSupplementaryDiscoveries } from '../supabase/functions/_shared/gpir-adaptive-acquisition.mjs';
import { TOPIC_TAXONOMY } from '../supabase/functions/_shared/gpir-topic-intelligence.mjs';
import { processCandidate } from '../supabase/functions/gpir-intelligence-publish/handler.mjs';
import { isWithinLiveWindow } from '../supabase/functions/_shared/gpir-intelligence-validation.mjs';
import { normalizeRepositoryRows } from '../supabase/functions/gpir-public-intelligence/handler.mjs';

const now = Date.parse('2026-12-06T09:00:00Z');
const origin = 'https://authority.example';
const articleUrl = origin + '/news/settlement';
const config = { url: 'https://fixture.supabase.co', key: 'fixture' };
const source = { source_id: 'APPROVED', source_status: 'GREEN', source_name: 'Payments Authority',
    official_url: origin, feed_or_index_url: origin + '/rss', parser_profile: 'rss', acquisition_method: 'A', trust_tier: 'T1' };

test('GDELT rotates verified institutions and jurisdictions independently of the topic cycle', () => {
    const bank = { source_id: 'CB-1', source_status: 'GREEN', trust_tier: 'T1', country: 'India',
        category: 'Central Bank', official_url: 'https://rbi.org.in' };
    const other = { ...bank, source_id: 'CB-2', country: 'Singapore', official_url: 'https://mas.gov.sg' };
    assert.equal(institutionalDiscoveryTarget({ ...bank, source_status: 'AMBER' }), null);
    assert.equal(institutionalDiscoveryTarget({ ...bank, official_url: 'https://rbi.org.in.evil.test' }), null);
    assert.equal(institutionalDiscoveryTarget({ ...bank, category: 'Media' }), null);
    assert.equal(rotatingInstitutionalTarget([bank, other], 0).sourceId, 'CB-1');
    assert.equal(rotatingInstitutionalTarget([bank, other], (TOPIC_TAXONOMY.length - 1) * 1800000).sourceId, 'CB-1');
    assert.equal(rotatingInstitutionalTarget([bank, other], TOPIC_TAXONOMY.length * 1800000).sourceId, 'CB-2');
});

test('acquisition sends only a verified target identity to the existing GDELT fetch path', async () => {
    const sent = [];
    const bank = { source_id: 'CB-1', source_status: 'GREEN', trust_tier: 'T1', country: 'India',
        category: 'Central Bank', official_url: 'https://rbi.org.in', feed_or_index_url: 'https://rbi.org.in/rss',
        parser_profile: 'rss', acquisition_method: 'A' };
    const gdelt = { source_id: 'GDELT-GLOBAL-001', source_status: 'AMBER', parser_profile: 'gdelt-doc-discovery',
        feed_or_index_url: 'https://api.gdeltproject.org/api/v2/doc/doc' };
    const acquire = createAdaptiveAcquisition({ now: () => now, fetchImpl: async (input, init) => {
        const path = new URL(input).pathname;
        if (path.endsWith('/source_registry')) return Response.json([bank, gdelt]);
        if (path.endsWith('/gpir_alerts') || path.endsWith('/intelligence_ingestion_runs') ||
            path.endsWith('/intelligence_publication_audits')) return Response.json([]);
        assert.ok(path.endsWith('/gpir-intelligence-fetch'));
        sent.push(JSON.parse(init.body));
        return Response.json({ ok: true, statistics: { raw_records_inserted: 0 } });
    } });
    await acquire({ config, apiKey: 'fixture' });
    const request = sent.find(item => item.source_id === gdelt.source_id);
    assert.equal(request.gdelt_publisher_source_id, acquisitionDiscoveryTarget([bank], now)?.sourceId);
    assert.equal(request.gdelt_publisher_source_id, undefined);
    assert.ok(TOPIC_TAXONOMY.some(topic => topic.id === request.gdelt_topic));
});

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
                assert.equal(url.searchParams.get('select'), 'source_url,headline,summary,category,matched_keywords,region,headline_hash,source_name,published_at');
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
            case 'intelligence_publication_audits':
                assert.equal(url.searchParams.get('candidate.source_id'), 'eq.APPROVED');
                return Response.json([{ candidate: { source_id: 'APPROVED' }, announcement_id: 'published',
                    decision: 'PUBLISHED', source_published_at: '2026-12-05T00:00:00Z',
                    validation_payload: { source_verified: true, timestamp_verified: true } }]);
            case 'gpir-intelligence-fetch':
                sent.push(JSON.parse(init.body));
                return Response.json({ ok: true, statistics: { raw_records_inserted: 1 } });
            default:
                assert.fail(url.pathname);
        }
    } });
    const args = { config, apiKey: 'scheduler' };
    const first = await acquire(args);
    assert.equal(first.attempts[0].status, 'ACQUIRED');
    assert.deepEqual(first.liveWatermarks, [{ sourceId: 'APPROVED', status: 'VERIFIED',
        publishedAt: '2026-12-05T00:00:00.000Z' }]);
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

test('qualification uses a reserved bounded slot and separate publisher cooldown checkpoints', async () => {
    const amber = { source_id: 'AMBER-RBI', source_name: 'Reserve Bank of India', country: 'India',
        source_status: 'AMBER', trust_tier: 'T1', official_url: 'https://rbi.org.in' };
    const unverified = { ...amber, source_id: 'AMBER-FAKE', official_url: 'https://unverified.example' };
    const history = { source_id: 'FINTECHNEWS-SG-008', source_status: 'GREEN',
        parser_profile: 'wordpress-payments-v1', feed_or_index_url: 'https://fintechnews.sg/feed/' };
    let previousProbe = [];
    const sent = [], checkpointFilters = [];
    const acquire = createAdaptiveAcquisition({ now: () => now, fetchImpl: async (input, init) => {
        const url = new URL(input);
        const path = url.pathname.split('/').at(-1);
        if (path === 'source_registry') return Response.json([source, history, amber, unverified]);
        if (path === 'intelligence_ingestion_runs') {
            checkpointFilters.push(url.searchParams.get('metadata->>qualification_probe'));
            return Response.json(url.searchParams.get('metadata->>qualification_probe') === 'eq.true'
                ? previousProbe : []);
        }
        if (path === 'gpir_alerts' || path === 'intelligence_publication_audits') return Response.json([]);
        assert.equal(path, 'gpir-intelligence-fetch');
        const request = JSON.parse(init.body);
        sent.push(request);
        return Response.json({ ok: true, statistics: { raw_records_inserted: 0 }, preview: [{
            source_qualification: { status: 'EVIDENCE_READY_FOR_GOVERNED_REVIEW', publicationEligible: false }
        }] });
    } });
    const args = { config, apiKey: 'scheduler' };
    const first = await acquire(args);
    assert.deepEqual(first.attempts.slice(0, 3).map(item => item.mode), ['LIVE', 'HISTORY', 'QUALIFICATION']);
    assert.equal(first.attempts[2].status, 'QUALIFICATION_EVIDENCE_READY');
    assert.deepEqual(sent[2], { source_id: amber.source_id, dry_run: true, qualification_probe: true });
    assert.ok(!sent.some(item => item.source_id === unverified.source_id));
    assert.ok(checkpointFilters.includes('eq.true'));
    assert.ok(checkpointFilters.includes('is.null'));
    for (const previous of [
        { run_status: 'FAILED', started_at: '2026-12-05T09:00:00Z', error_message: 'INDEX_FETCH_FAILED_HTTP_403' },
        { run_status: 'FAILED', started_at: '2026-12-06T05:00:00Z', error_message: 'ARTICLE_FETCH_FAILED_HTTP_429',
            metadata: { retry_after: '2026-12-07T09:00:00Z' } }
    ]) {
        previousProbe = [previous];
        const receipt = await acquire(args);
        assert.ok(!receipt.attempts.some(item => item.mode === 'QUALIFICATION'));
    }
});

test('historical gaps remain independent of live publication watermarks', () => {
    const end = '2026-12-06T00:00:00.000Z';
    const gap = nextHistoryWindow([], now);
    assert.equal(gap.end_datetime, end);
    assert.equal(gap.start_datetime, '2026-12-01T00:00:00.000Z');
    const complete = { run_status: 'SUCCESS', metadata: {
        start_datetime: gap.start_datetime, end_datetime: gap.end_datetime,
        unseen_remaining: 0, window_truncated: false
    } };
    const next = nextHistoryWindow([complete], now);
    assert.equal(next.end_datetime, '2026-12-01T00:00:00.000Z');
    assert.equal(next.start_datetime, '2026-11-01T00:00:00.000Z');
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
        if (url.pathname.endsWith('/intelligence_publication_audits')) return Response.json([]);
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


test('supplementary publisher leads enforce direct adapter article paths and canonical deduplication', () => {
    const finextra = { ...source, source_id: 'FINEXTRA-PAY-006', official_url: 'https://www.finextra.com/' };
    const dive = { ...source, source_id: 'PAYMENTSDIVE-US-005', official_url: 'https://www.paymentsdive.com/' };
    const f = finextra.official_url + 'newsarticle/48888/mesh-buys-aurex';
    const d = dive.official_url + 'news/visa-fiserv-react-to-cyberthreats/877233/';
    assert.equal(supplementaryArticleUrl(f + '?utm_source=rss#story', finextra), f);
    assert.equal(supplementaryArticleUrl(d + '?utm_medium=rss', dive), d);
    assert.equal(supplementaryArticleUrl(finextra.official_url + 'blogposting/33709/other', finextra), null);
    assert.equal(supplementaryArticleUrl(dive.official_url + 'spons/advertisement/876875/', dive), null);
    assert.equal(supplementaryArticleUrl(d, finextra), null);
    assert.equal(supplementaryArticleUrl(f, { ...finextra, source_status: 'AMBER' }), null);
    assert.deepEqual([...groupSupplementaryDiscoveries([{ source_url: f }, { source_url: f + '?utm_source=rss' }, { source_url: d }], [finextra, dive]).get(finextra.source_id)], [f]);
});

test('legal settlement is not a stablecoin event and verification time is sourced', () => {
 const rows = normalizeRepositoryRows({ now, announcements: [{id:'a',source_id:source.source_id,title:'Synapse Settlement Exposes a Blind Spot in FinTech Finance',summary_narration:'The settlement negotiations concluded with a proposed payment without admitting the allegations.',canonical_url:articleUrl,published_at:'2026-12-06T08:00:00Z',publication_status:'approved',ticker_eligible:true,topic_headers:['STABLECOINS_DIGITAL_ASSETS']}],sources:[source],topics:[{id:'t',announcement_id:'a'}],topicSources:[{topic_id:'t',source_id:source.source_id,canonical_url:articleUrl,verified_at:'2026-12-06T08:30:00Z'}]});
 assert.equal(rows[0].category,'Regulatory Actions');
 assert.equal(rows[0].topics.includes('STABLECOINS_DIGITAL_ASSETS'),false);
 assert.equal(rows[0].sourceVerifiedAt,'2026-12-06T08:30:00.000Z');
});

test('retrieved time uses matching original publication audit, not verification or publication clock', () => {
 const row={id:'a',source_id:source.source_id,title:'Bank expands payment network',summary_narration:'The bank has expanded its payment network to support cross-border transfers for businesses.',canonical_url:articleUrl,published_at:'2026-12-06T08:00:00Z',publication_status:'approved',ticker_eligible:true,topic_headers:['PAYMENTS']};
 const base={now,announcements:[row],sources:[source]};
 assert.equal(normalizeRepositoryRows(base)[0].retrievedAt,null);
 const receipt={announcement_id:'a',canonical_url:articleUrl,source_published_at:row.published_at,retrieved_at:'2026-12-06T08:15:00Z'};
 assert.equal(normalizeRepositoryRows({...base,retrievalEvidence:[receipt]})[0].retrievedAt,'2026-12-06T08:15:00.000Z');
 assert.equal(normalizeRepositoryRows({...base,retrievalEvidence:[{...receipt,canonical_url:articleUrl+'/wrong'}]})[0].retrievedAt,null);
 assert.equal(normalizeRepositoryRows({...base,retrievalEvidence:[{...receipt,retrieved_at:'2026-12-07T08:15:00Z'}]})[0].retrievedAt,null);
});

test('qualification selects an unattempted verified source rather than wasting the slot on cooldown', async () => {
    const india = { source_id:'AMBER-RBI',source_name:'Reserve Bank of India',country:'India',source_status:'AMBER',trust_tier:'T1',official_url:'https://rbi.org.in' };
    const second = {...india,source_id:'AMBER-RBI-SECOND'};
    const sent=[];
    const acquire=createAdaptiveAcquisition({now:()=>now,fetchImpl:async(input,init)=>{
        const url=new URL(input),path=url.pathname.split('/').at(-1);
        if(path==='source_registry')return Response.json([india,second]);
        if(path==='gpir_alerts'||path==='intelligence_publication_audits')return Response.json([]);
        if(path==='intelligence_ingestion_runs')return Response.json(url.searchParams.get('source_id')==='eq.AMBER-RBI'?[{run_status:'FAILED',started_at:'2026-12-05T09:00:00Z',error_message:'INDEX_FETCH_FAILED_HTTP_403'}]:[]);
        assert.equal(path,'gpir-intelligence-fetch');
        sent.push(JSON.parse(init.body));
        return Response.json({ok:true,statistics:{raw_records_inserted:0},preview:[]});
    }});
    const receipt=await acquire({config,apiKey:'scheduler'});
    assert.equal(receipt.qualificationDue,1);
    assert.equal(receipt.qualificationEligible,2);
    assert.deepEqual(sent,[{source_id:second.source_id,dry_run:true,qualification_probe:true}]);
});

 test('dynamic source routing responds to actual feed productivity without changing source trust', async () => {
 const {sourceRoute}=await import('../supabase/functions/_shared/gpir-adaptive-acquisition.mjs');
 const runs=[1,2,3].map(h=>({started_at:new Date(now-h*3600000).toISOString(),run_status:'SUCCESS',records_candidate:0}));
 assert.equal(sourceRoute(runs,now).role,'ROTATIONAL');
 assert.equal(sourceRoute(runs,now,true).role,'PRIMARY');
 assert.equal(sourceRoute([],now).role,'SECONDARY');
 assert.equal(sourceRoute([{...runs[0],records_candidate:1},...runs.slice(1)],now).role,'PRIMARY');
 });


test('explicitly corroborated T3 payment operators qualify without changing trust or admitting discovery-only sources', async () => {
    const { verifiedAmberInstitution, qualifiedActivation, qualificationEvidence } = await import('../supabase/functions/_shared/gpir-source-qualification.mjs');
    const source = {source_id:'DIR-2b82a2a6b1f7a3931ee9041d289d3118', source_name:'Payments Canada',
        country:'Canada', source_status:'AMBER', trust_tier:'T3', category:'Statutory payment-system organisation',
        official_url:'https://payments.ca', feed_or_index_url:'https://www.payments.ca/insights/news-research'};
    const institution = verifiedAmberInstitution(source);
    assert.ok(institution);
    assert.ok(verifiedAmberInstitution({...source,source_id:'PAPSS',source_name:'Pan-African Payment and Settlement System (PAPSS)',country:'Global',category:'Regional payment-system operator',official_url:'https://papss.com'}));
    assert.ok(verifiedAmberInstitution({...source,source_id:'AFAQ',source_name:'Gulf Payments Company - AFAQ',country:'Global',category:'Regional payment-system operator',official_url:'https://gulf-payments.com'}));
    assert.equal(verifiedAmberInstitution({...source, category:'Bank directory — classification pending'}), null);
    assert.equal(verifiedAmberInstitution({...source, official_url:'https://other.example'}), null);
    const registry = [{id:'test',organization:'Payments Canada',country:'Canada',tier:2,
        sourceType:'Payment Infrastructure / Operator',officialDomains:['payments.ca'],sourceTrustStatus:'VERIFIED_OFFICIAL'}];
    assert.equal(verifiedAmberInstitution(source,registry),null);
    assert.equal(verifiedAmberInstitution(source,[{...registry[0],t3QualificationEligible:true,verificationUrl:'https://payments.ca/about'}]),null);
    assert.equal(verifiedAmberInstitution(source,[{...registry[0],t3QualificationEligible:true,verificationUrl:'https://regulator.example',sourceTrustStatus:'DISCOVERY_ONLY'}]),null);
    const stamp = new Date(now-3600000).toISOString();
    const run = (id,slug,hash) => ({id,source_id:source.source_id,run_status:'SUCCESS',completed_at:stamp,
        metadata:{qualification_probe:true,acquisition_dispositions:[{source_qualification:{
            status:'EVIDENCE_READY_FOR_GOVERNED_REVIEW',publicationEligible:false,institution,
            canonicalUrl:'https://payments.ca/'+slug,publishedAt:stamp,contentFingerprint:hash.repeat(64),evidenceExcerpt:'x'.repeat(140)
        }}]}});
    const first=run('one','article-one','a'),second=run('two','article-two','b');
    assert.equal(qualifiedActivation(source,[first],now),null);
    assert.equal(qualificationEvidence(source,[first],now).length,1);
    assert.equal(qualificationEvidence(source,[first,{...second,id:'one'}],now).length,1);
    assert.equal(qualificationEvidence(source,[first,second],now).length,2);
    const duplicateAlias=run('alias','article-one','c');
    duplicateAlias.metadata.acquisition_dispositions[0].source_qualification.canonicalUrl=
        'https://www.payments.ca/article-one/?utm_source=feed#section';
    assert.equal(qualificationEvidence(source,[first,duplicateAlias],now).length,1);
    assert.equal(qualifiedActivation(source,[first,duplicateAlias],now),null);
    assert.equal(qualifiedActivation(source,[first,{...second,id:'one'}],now),null);
    const activation=qualifiedActivation(source,[first,second],now);
    assert.equal(activation.patch.source_status,'GREEN');
    assert.equal(Object.hasOwn(activation.patch,'trust_tier'),false);
    assert.equal(activation.evidence.length,2);
});
test('bounded activation checks rotate across all successful qualification sources', async () => {
    const { activationBatch } = await import('../supabase/functions/_shared/gpir-adaptive-acquisition.mjs');
    const seeds=['a','b','c','d','e'], seen=new Set();
    for(let i=0;i<5;i++) {
        const batch=activationBatch(seeds,i*600000);
        assert.equal(batch.length,4);
        batch.forEach(x=>seen.add(x));
    }
    assert.equal(seen.size,5);
    assert.deepEqual(activationBatch(['a'],0),['a']);
});

test('commercial topics retain worldwide discovery and regulatory topics retain official event discovery', () => {
    const bank = { source_id:'CB-1', source_status:'GREEN', trust_tier:'T1', country:'India', category:'Central Bank', official_url:'https://rbi.org.in' };
    for (let i=0;i<TOPIC_TAXONOMY.length;i++) {
        const topic=TOPIC_TAXONOMY[i].id;
        assert.equal(acquisitionDiscoveryTarget([bank], i*1800000)?.sourceId,
            isRegulatoryTopic(topic) ? bank.source_id : undefined);
    }
    for (const topic of ['cross-border','remittances','cards-money-movements','deals','payment-gateways'])
        assert.equal(isRegulatoryTopic(topic),false);
    for (const topic of ['regulatory','licences','aml'])
        assert.equal(isRegulatoryTopic(topic),true);
});

test('first-party commercial MTOs and card networks need explicit independent identity evidence', async () => {
    const { verifiedAmberInstitution, qualifiedActivation } = await import('../supabase/functions/_shared/gpir-source-qualification.mjs');
    for(const [source_name, category, official_url, country] of [
        ['The Western Union Company','Money Transfer Operator','https://westernunion.com','United States'],
        ['Remitly Global, Inc','Money Transfer Operator','https://ir.remitly.com','United States'],
        ['Visa Inc.','Card Network','https://corporate.visa.com','United States'],
        ['Mastercard','Payment Network','https://mastercard.com','Global']
    ]) {
        const row={source_id:'fixture-commercial',source_name,category,official_url,country,source_status:'AMBER',trust_tier:'T3'};
        assert.ok(verifiedAmberInstitution(row));
        assert.equal(verifiedAmberInstitution({...row,official_url:'https://unverified.example'}),null);
        assert.equal(verifiedAmberInstitution({...row,category:'Bank directory — classification pending'}),null);
        assert.equal(qualifiedActivation(row,[],now),null);
    }
});

test('AA reserves the first qualification slot for commercial sources and retains regulatory event coverage', async () => {
 const bank={source_id:'CB-TEST',source_name:'Reserve Bank of India',country:'India',category:'Central Bank',source_status:'AMBER',trust_tier:'T1',official_url:'https://rbi.org.in'};
 const mto={source_id:'COMM-REMITLY-026',source_name:'Remitly Global, Inc',country:'United States',category:'Money Transfer Operator',source_status:'AMBER',trust_tier:'T3',official_url:'https://ir.remitly.com'};
 for (const [time,expected] of [[0,mto.source_id],[2*1800000,mto.source_id]]) {
  const sent=[];
  const acquire=createAdaptiveAcquisition({now:()=>time,fetchImpl:async(input,init)=>{
   const path=new URL(input).pathname.split('/').at(-1);
   if(path==='source_registry')return Response.json([bank,mto]);
   if(path==='gpir_alerts'||path==='intelligence_ingestion_runs'||path==='intelligence_publication_audits')return Response.json([]);
   assert.equal(path,'gpir-intelligence-fetch');
   sent.push(JSON.parse(init.body));
   return Response.json({ok:true,statistics:{raw_records_inserted:0},preview:[]});
  }});
  await acquire({config,apiKey:'fixture'});
  assert.equal(sent[0].source_id,expected);
  const {rotatingGdeltTopic}=await import('../supabase/functions/_shared/gpir-public-source-adapters.mjs');
  assert.equal(sent.length,isRegulatoryTopic(rotatingGdeltTopic(time)) ? 2 : 1);
  assert.ok(sent.every(item => item.dry_run && item.qualification_probe));
 }
});


test('P1 additional commercial cohort observes existing qualification and activation gates', async () => {
 const {verifiedAmberInstitution,qualifiedActivation}=await import('../supabase/functions/_shared/gpir-source-qualification.mjs');
 const cohort=[
  [
    "Thunes",
    "Global",
    "Payment Service Provider",
    "https://www.thunes.com",
    true
  ],
  [
    "TerraPay",
    "Global",
    "Payment Service Provider",
    "https://www.terrapay.com",
    true
  ],
  [
    "Nium",
    "Global",
    "Payment Service Provider",
    "https://www.nium.com",
    true
  ],
  [
    "dLocal",
    "Uruguay",
    "Payment Service Provider",
    "https://www.dlocal.com",
    true
  ],
  [
    "EBANX",
    "Brazil",
    "Payment Service Provider",
    "https://business.ebanx.com",
    true
  ],
  [
    "Payoneer Global Inc.",
    "United States",
    "Payment Service Provider",
    "https://www.payoneer.com",
    true
  ],
  [
    "Wise",
    "Global",
    "Money Transfer Operator",
    "https://newsroom.wise.com",
    true
  ],
  [
    "MoneyGram",
    "United States",
    "Money Transfer Operator",
    "https://corporate.moneygram.com",
    true
  ],
  [
    "DBS Bank",
    "Singapore",
    "Commercial Bank",
    "https://www.dbs.com",
    true
  ],
  [
    "Standard Chartered",
    "United Kingdom",
    "Commercial Bank",
    "https://www.sc.com",
    true
  ],
  [
    "J.P. Morgan Payments",
    "United States",
    "Commercial Bank",
    "https://www.jpmorgan.com",
    true
  ],
  [
    "Revolut",
    "Global",
    "Digital Bank / Neobank",
    "https://www.revolut.com",
    true
  ],
  [
    "Adyen",
    "Netherlands",
    "Payment Service Provider",
    "https://www.adyen.com",
    true
  ],
  [
    "Checkout.com",
    "United Kingdom",
    "Payment Service Provider",
    "https://www.checkout.com",
    true
  ],
  [
    "Stripe",
    "Global",
    "Payment Service Provider",
    "https://stripe.com",
    true
  ],
  [
    "PPRO",
    "Global",
    "Payment Service Provider",
    "https://www.ppro.com",
    true
  ],
  [
    "Boku",
    "Global",
    "Payment Service Provider",
    "https://investors.boku.com",
    true
  ],
  [
    "ComplyAdvantage",
    "Global",
    "AML / Compliance Technology",
    "https://complyadvantage.com",
    true
  ],
  [
    "Sumsub",
    "Global",
    "AML / Compliance Technology",
    "https://sumsub.com",
    true
  ],
  [
    "fscom",
    "United Kingdom",
    "Licensing / Compliance Consultancy",
    "https://fscom.co",
    true
  ],
  [
    "PaymentGenes",
    "Netherlands",
    "Payments Consultancy",
    "https://www.paymentgenes.com",
    true
  ]
];
 for(const [source_name,country,category,official_url,eligible] of cohort) {
  const row={source_id:'fixture-p1',source_name,country,category,official_url,trust_tier:'T3',source_status:'AMBER'};
  assert.equal(Boolean(verifiedAmberInstitution(row)),eligible,source_name);
  assert.equal(qualifiedActivation(row,[],now),null,source_name);
 }
});


test('qualification accelerates valid first-proof retry while respecting publisher cooldowns', async () => {
 const {qualificationDue}=await import('../supabase/functions/_shared/gpir-adaptive-acquisition.mjs');
 const run={run_status:'SUCCESS',started_at:new Date(now-600_000).toISOString(),metadata:{acquisition_dispositions:[{source_qualification:{status:'EVIDENCE_READY_FOR_GOVERNED_REVIEW',publicationEligible:false}}]}};
 assert.equal(qualificationDue(run,now),true);
 assert.equal(qualificationDue({...run,metadata:{}},now),false);
 assert.equal(qualificationDue({...run,metadata:{}},now,true),false);
 assert.equal(qualificationDue({...run,metadata:{}},now+3600_000,true),true);
 assert.equal(qualificationDue({...run,run_status:'FAILED',error_message:'INDEX_FETCH_FAILED_HTTP_403'},now),false);
 assert.equal(qualificationDue({...run,run_status:'FAILED',error_message:'INDEX_FETCH_FAILED_HTTP_429',metadata:{retry_after:new Date(now+600_000).toISOString()}},now),false);
});


test('official company newsroom and press-release leaf paths are discoverable, not landing pages', async () => {
 const {registryPublicationPath}=await import('../supabase/functions/_shared/gpir-public-source-adapters.mjs');
 for (const url of ['https://www.nium.com/newsroom/apa-and-nium','https://www.nium.com/newsroom/kun-partners-with-nium','https://www.terrapay.com/media/airtelmoney-terrapay-xend-cross-border-payments-africa/','https://publisher.example/news-and-events/news-releases/news-release-details/payment-partnership','https://publisher.example/news/local-payment-methods/','https://newsroom.wise.com/en-UKI/277780-wise-platform-brings-its-international-payments-technology-to-national-bank-of-canada/']) assert.equal(registryPublicationPath(url),true,url);
 for (const url of ['https://www.nium.com/newsroom','https://www.nium.com/newsroom?page=5','https://www.terrapay.com/media/contact-us','https://www.adyen.com/press-and-media/newsroom','https://www.dbs.com/media/news-list.page','https://www.nium.com/newsroom/category/payments','http://www.nium.com/newsroom/apa-and-nium','https://newsroom.wise.com/en-UKI/releases/','https://newsroom.wise.com/en-UKI/1234-about']) assert.equal(registryPublicationPath(url),false,url);
});

test('AA forwards verified AMBER direct RSS leads for qualification only', async () => {
 const wise={source_id:'COMM-WISE-026',source_name:'Wise',country:'Global',source_status:'AMBER',category:'Money Transfer Operator',trust_tier:'T3',official_url:'https://newsroom.wise.com'};
 const verifiedUrl='https://newsroom.wise.com/en-UKI/277780-wise-platform-brings-its-international-payments-technology-to-national-bank-of-canada/';
 const sent=[];
 const acquire=createAdaptiveAcquisition({now:()=>now,fetchImpl:async(input,init)=>{
   const path=new URL(input).pathname.split('/').at(-1);
   if(path==='source_registry')return Response.json([wise]);
   if(path==='gpir_alerts')return Response.json([{source_url:verifiedUrl},{source_url:'https://unverified.example/news/other'}]);
   if(path==='intelligence_ingestion_runs'||path==='intelligence_publication_audits')return Response.json([]);
   assert.equal(path,'gpir-intelligence-fetch');
   sent.push(JSON.parse(init.body));
   return Response.json({ok:true,statistics:{raw_records_inserted:0},preview:[]});
 }});
 await acquire({config,apiKey:'fixture'});
 assert.deepEqual(sent,[{source_id:wise.source_id,dry_run:true,qualification_probe:true,supplementary_article_urls:[verifiedUrl]}]);
 assert.equal(wise.source_status,'AMBER');
});

test('P1 batch serves up to eight independently verified commercial sources per cycle without granting publication rights', async () => {
 const {verifiedAmberInstitution,qualifiedActivation}=await import('../supabase/functions/_shared/gpir-source-qualification.mjs');
 const seeds=[
  ['Adyen','Netherlands','Payment Service Provider','https://www.adyen.com'],
  ['Stripe','Global','Payment Service Provider','https://stripe.com'],
  ['DBS Bank','Singapore','Commercial Bank','https://www.dbs.com'],
  ['Revolut','Global','Digital Bank / Neobank','https://www.revolut.com'],
  ['Sumsub','Global','AML / Compliance Technology','https://sumsub.com'],
  ['PaymentGenes','Netherlands','Payments Consultancy','https://www.paymentgenes.com']
 ].map(([source_name,country,category,official_url],i)=>({source_id:'BATCH-'+i,source_name,country,category,official_url,source_status:'AMBER',trust_tier:'T3'}));
 const sent=[]; let active=0,peak=0;
 const acquire=createAdaptiveAcquisition({now:()=>now,fetchImpl:async(input,init)=>{
   const path=new URL(input).pathname.split('/').at(-1);
   if(path==='source_registry')return Response.json(seeds);
   if(path==='gpir_alerts'||path==='intelligence_ingestion_runs'||path==='intelligence_publication_audits')return Response.json([]);
   sent.push(JSON.parse(init.body)); active++; peak=Math.max(active,peak);
   await new Promise(resolve=>setTimeout(resolve,1));active--;
   return Response.json({ok:true,statistics:{raw_records_inserted:0},preview:[]});
 }});
 const receipt=await acquire({config,apiKey:'fixture'});
 assert.equal(receipt.qualificationEligible,6); assert.equal(sent.length,6);assert.equal(peak,6);
 assert.ok(sent.every(item=>item.dry_run===true && item.qualification_probe===true));
 for(const seed of seeds){assert.ok(verifiedAmberInstitution(seed));assert.equal(qualifiedActivation(seed,[],now),null);assert.equal(verifiedAmberInstitution({...seed,category:'Bank directory — classification pending'}),null);}
});

test('AA promotes two persisted proofs before slow checkpoints, not merely latest successful probes', async () => {
 const {verifiedAmberInstitution}=await import('../supabase/functions/_shared/gpir-source-qualification.mjs');
 const seed={source_id:'COMM-STRIPE-026',source_name:'Stripe',country:'Global',category:'Payment Service Provider',
  official_url:'https://stripe.com',feed_or_index_url:'https://stripe.com/newsroom/news',source_status:'AMBER',
  trust_tier:'T3',acquisition_method:'C',parser_profile:'standard-html'};
 const institution=verifiedAmberInstitution(seed), stamp=new Date(now-3600000).toISOString();
 const run=(id,slug,hash)=>({id,source_id:seed.source_id,completed_at:stamp,run_status:'SUCCESS',
  metadata:{qualification_probe:true,acquisition_dispositions:[{source_qualification:{
    status:'EVIDENCE_READY_FOR_GOVERNED_REVIEW',publicationEligible:false,institution,canonicalUrl:'https://stripe.com/blog/'+slug,
    publishedAt:stamp,contentFingerprint:hash.repeat(64),evidenceExcerpt:'x'.repeat(140)
  }}]}});
 const other={...seed,source_id:'NO-PROOF'};
 let clock=now; const patches=[],sent=[];
 const acquire=createAdaptiveAcquisition({now:()=>clock,fetchImpl:async(input,init)=>{
  const url=new URL(input),path=url.pathname.split('/').at(-1);
  if(path==='source_registry' && init.method==='PATCH'){
   assert.equal(url.searchParams.get('source_status'),'eq.AMBER');assert.equal(url.searchParams.get('trust_tier'),'eq.T3');
   assert.equal(url.searchParams.get('category'),'eq.Payment Service Provider');
   patches.push(JSON.parse(init.body));
   return Response.json([{source_id:seed.source_id,source_status:'GREEN'}]);
  }
  if(path==='source_registry')return Response.json([seed,other]);
  if(path==='intelligence_ingestion_runs' && url.searchParams.get('metadata')?.startsWith('cs.'))
   return Response.json([run('one','one','a'),run('two','two','b')]);
  if(path==='intelligence_ingestion_runs'){clock=now+16000;return Response.json([]);}
  if(path==='gpir_alerts'||path==='intelligence_publication_audits')return Response.json([]);
  sent.push(JSON.parse(init.body));return Response.json({ok:true,statistics:{raw_records_inserted:0},preview:[]});
 }});
 const result=await acquire({config,apiKey:'fixture'});
 assert.deepEqual(patches,[{source_status:'GREEN',acquisition_method:'A',parser_profile:'standard-html'}]);
 assert.equal(result.activationReady,1);
 assert.equal(result.activations[0].sourceId,seed.source_id);
 assert.equal(result.activations[0].evidence.length,2);
 assert.ok(sent.every(r=>r.source_id!==seed.source_id)); // no redundant dry-run after promotion
});

test('P1 probes rotate unseen articles first and retry oldest observations without losing candidates', async () => {
    const { rankQualificationRetries } = await import('../supabase/functions/_shared/gpir-source-qualification.mjs');
    const now = Date.parse('2026-12-18T00:00:00Z');
    const items = ['a','b','c','d','e'].map(url => ({url}));
    const receipt = (url, age) => ({
        source_id: 'A', run_status: 'SUCCESS', completed_at: new Date(now-age).toISOString(),
        metadata: {qualification_probe: true, acquisition_dispositions: [{canonical_url: url}]}
    });
    const runs = [receipt('a', 100), receipt('a', 500), receipt('b', 300), receipt('c', 86400000),
        {...receipt('d', 50), source_id: 'B'}, {...receipt('e', 50), run_status: 'FAILED'}];
    runs[0].metadata.acquisition_dispositions[0].discovery_url = 'e?ref=home';
    const ranked = rankQualificationRetries(items, runs, 'A', now, url => url.split('?')[0]);
    assert.deepEqual(ranked.map(item => item.url), ['c','d','b','a','e']);
    assert.equal(items[0].url, 'a');
    assert.deepEqual(rankQualificationRetries(items, runs, 'A', now+86400000, String), items);
});

test('P1 acquisition qualification accepts independently verified undated publisher content without authorizing publication', async () => {
 const {qualifyAcquiredSourceDocument,qualifiedActivation}=await import('../supabase/functions/_shared/gpir-source-qualification.mjs');
 const {validateCandidateSource}=await import('../supabase/functions/_shared/gpir-intelligence-validation.mjs');
 const source={source_id:'COMM-STRIPE-026',source_name:'Stripe',country:'Global',category:'Payment Service Provider',
  official_url:'https://stripe.com',feed_or_index_url:'https://stripe.com/newsroom/news',source_status:'AMBER',
  trust_tier:'T3',acquisition_method:'C',parser_profile:'standard-html'};
 const date=Date.parse('2026-12-18T00:00:00Z');
 const title='Stripe expands cross-border payment settlement';
 const body='Stripe is expanding its network of cross-border payment partners to provide merchants with more reliable access to international settlements. Merchants can receive settlement transfers through eligible partner institutions and reduce reconciliation delays across their international payment operations. The payment platform provides additional tools for businesses to manage their treasury transactions across multiple currencies. The new settlement routing capabilities support businesses operating across multiple markets with transparent transaction reporting and new reconciliation tools.';
 const fixture=(slug,htmlBody=body)=>{const url='https://stripe.com/newsroom/news/'+slug;return {source,discoveredUrl:url,retrievedUrl:url,url,title,html:'<html><head><link rel="canonical" href="'+url+'"></head><body><article><h1>'+title+'</h1><p>'+htmlBody+'</p></article></body></html>',httpStatus:200,assessment:{decision:'CANDIDATE',score:60},now:()=>date};};
 const first=await qualifyAcquiredSourceDocument(fixture('expands-settlement'));
 const second=await qualifyAcquiredSourceDocument(fixture('improves-payments',body.replaceAll('merchants','businesses')+' The payment network is expanding to additional markets in the next quarter and will provide transaction support for local partners.'));
 assert.equal(first.status,'EVIDENCE_READY_FOR_GOVERNED_REVIEW');
 assert.equal(first.publishedAt,null); assert.equal(first.publicationEligible,false);
 assert.equal(second.status,'EVIDENCE_READY_FOR_GOVERNED_REVIEW');
 assert.equal((await qualifyAcquiredSourceDocument({...fixture('expands-settlement'),retrievedUrl:'https://other.example/news/a'})).status,'WITHHELD');
 assert.equal((await qualifyAcquiredSourceDocument({...fixture('expands-settlement'),gate1Reason:'NAVIGATION'})).status,'WITHHELD');
 assert.equal((await qualifyAcquiredSourceDocument(fixture('expands-settlement','Short teaser'))).status,'WITHHELD');
 const run=(id,proof)=>({id,source_id:source.source_id,completed_at:new Date(date+2000).toISOString(),run_status:'SUCCESS',metadata:{qualification_probe:true,acquisition_dispositions:[{source_qualification:proof}]}});
 const one=run('a',first),two=run('b',second);
 assert.equal(qualifiedActivation(source,[one],date+3000),null);
 assert.equal(qualifiedActivation(source,[one,run('b',first)],date+3000),null);
 assert.equal(qualifiedActivation(source,[one,{...two,id:'a'}],date+3000),null);
 assert.equal(qualifiedActivation(source,[one,run('b',{...second,publicationEligible:true})],date+3000),null);
 assert.equal(qualifiedActivation(source,[one,run('b',{...second,retrievedAt:new Date(date-3600000).toISOString()})],date+3000),null);
 assert.equal(qualifiedActivation(source,[one,two],date+3000)?.patch.source_status,'GREEN');
 assert.equal((await validateCandidateSource({source:{...source,source_status:'GREEN'},candidate:{canonical_url:first.canonicalUrl,title,published_at:null,confidence_score:100},now:()=>date,fetchImpl:async()=>new Response(fixture('expands-settlement').html,{headers:{'content-type':'text/html'}})})).decision==='PUBLISHED',false);
});

test('P1 undated PDF extraction is permitted only for qualification; publication still requires corroborated date', async () => {
 const {extractOfficialPdf,extractQualificationPdf,pdfEvidenceHtml}=await import('../supabase/functions/_shared/gpir-pdf-evidence.mjs');
 const url='https://stripe.com/newsroom/news/payments-research.pdf';
 const response=()=>{const r=new Response('%PDF-1.4 fixture',{headers:{'content-type':'application/pdf'}});Object.defineProperty(r,'url',{value:url});return r;};
 const loadPdf=async()=>({getDocumentProxy:async()=>({numPages:1,getPage:async()=>({getTextContent:async()=>({items:[{str:'This official research describes how cross-border payments and settlement operations are expanding for international merchants.'}]})}),loadingTask:{destroy:async()=>{}}})});
 await assert.rejects(extractOfficialPdf(response(),{sourceUrl:url,loadPdf}),/PDF_DATE_UNCORROBORATED/);
 const proof=await extractQualificationPdf(response(),{sourceUrl:url,loadPdf});
 assert.equal(proof.date,null);
 assert.equal(proof.sha256.length,64);
 assert.ok(!pdfEvidenceHtml(proof,'Payments research').includes('article:published_time'));
});

test('GA screens worldwide leads before identity matching and never treats title matches as proof', async () => {
    const { screenGlobalAlerts } = await import('../supabase/functions/_shared/gpir-adaptive-acquisition.mjs');
    const headline = 'New cross-border settlement service opens in Ghana';
    const rows = [
        { headline, source_url: 'https://news.google.com/rss/articles/opaque' },
        { headline, source_url: 'https://regional.example/story' },
        { headline, source_url: 'https://regional.example/story#dup' },
        { headline, source_url: 'https://user@regional.example/story' },
        { headline, source_url: 'http://127.0.0.1/admin' }
    ];
    const originals = [{ raw_title: headline, http_status: 200, canonical_url: articleUrl },
        { raw_title: headline, http_status: 403, canonical_url: origin + '/denied' }];
    const { receipt, leads } = screenGlobalAlerts(rows, originals, now);
    assert.equal(receipt.screened, 2);
    assert.equal(receipt.opaque, 1);
    assert.equal(receipt.titleMatches, 2);
    assert.equal(receipt.distinctMatchingDocuments, 1);
    assert.ok(receipt.topics.includes('cross-border'));
    assert.deepEqual(leads, [{ source_url: 'https://regional.example/story' }]);
    assert.equal(groupSupplementaryDiscoveries(leads, [source]).size, 0);
    assert.equal(JSON.stringify(receipt).includes(headline), false);
});

test('GA drives approved GDELT searches without any GREEN publisher and covers every digest prefix', async () => {
    const sent = [], shards = new Set();
    let time = now;
    const acquire = createAdaptiveAcquisition({ now: () => time, fetchImpl: async (input, init) => {
        const url = new URL(input);
        switch (url.pathname.split('/').at(-1)) {
            case 'gpir_alerts':
                if (url.searchParams.has('headline_hash')) shards.add(url.searchParams.get('headline_hash'));
                return Response.json([{ source_url: 'https://news.google.com/rss/articles/opaque',
                    headline: 'Remittances rise in Kenya', matched_keywords: ['Remittances'] }]);
            case 'source_registry':
                return Response.json([{ source_id: 'GDELT-GLOBAL-001', source_status: 'AMBER',
                    parser_profile: 'gdelt-doc-discovery', feed_or_index_url: 'https://api.gdeltproject.org/api/v2/doc/doc' }]);
            case 'gpir-intelligence-fetch':
                sent.push(JSON.parse(init.body));
                return Response.json({ ok: true, statistics: { raw_records_inserted: 0 } });
            case 'intelligence_raw_ingestion':
                return new Response('', { status: 503 });
            default: return Response.json([]);
        }
    } });
    let driven = 0;
    for (let i = 0; i < 32; i++, time += 600_000) {
        const result = await acquire({ config, apiKey: 'fixture' });
        assert.equal(result.globalAlerts.screened, 1);
        assert.equal(result.globalAlerts.comparisonAvailable, false);
        assert.equal(result.qualificationEligible, 0);
        if (result.globalAlerts.searchBasis === 'GA') {
            driven++;
            assert.equal(sent.at(-1).gdelt_topic, 'remittances');
        }
    }
    assert.ok(driven > 0);
    assert.equal(shards.size, 16);
    assert.ok(sent.every(item => item.source_id === 'GDELT-GLOBAL-001' && !item.supplementary_article_urls));
});

test('GA rotation preserves institutional slots and includes lower-volume regions', async () => {
    const { screenGlobalAlerts } = await import('../supabase/functions/_shared/gpir-adaptive-acquisition.mjs');
    const alerts = Array.from({length: 40}, (_, i) => ({
        headline: 'Stablecoins', region: 'EUROPE', source_url: origin + '/article/' + i
    }));
    alerts.push({headline: 'Remittances', region: 'AFRICA', source_url: origin + '/africa'});
    const driven = new Set(), scheduled = new Set();
    for (let slot = 0; slot < 3 * TOPIC_TAXONOMY.length; slot++) {
        const {topic, receipt} = screenGlobalAlerts(alerts, [], slot * 1_800_000);
        const baseline = TOPIC_TAXONOMY[slot % TOPIC_TAXONOMY.length].id;
        if (isRegulatoryTopic(baseline)) assert.equal(topic, baseline);
        (receipt.searchBasis === 'GA' ? driven : scheduled).add(topic);
    }
    assert.deepEqual(driven, new Set(['stablecoins', 'remittances']));
    assert.equal(scheduled.size, TOPIC_TAXONOMY.length);
});

test('GA screens even during a registry outage and fails closed for acquisition', async () => {
    const calls = [];
    const acquire = createAdaptiveAcquisition({ now: () => now, fetchImpl: async (input, init) => {
        calls.push(init.method || 'GET');
        const path = new URL(input).pathname;
        if (path.endsWith('/source_registry')) return new Response('', {status: 503});
        if (path.endsWith('/gpir_alerts')) return Response.json([{headline: 'Remittances', source_url: articleUrl}]);
        return Response.json([]);
    } });
    const result = await acquire({ config, apiKey: 'fixture' });
    assert.equal(result.status, 'REGISTRY_UNAVAILABLE');
    assert.equal(result.globalAlerts.screened, 1);
    assert.deepEqual(result.attempts, []);
    assert.deepEqual(result.activations, []);
    assert.ok(calls.every(method => method === 'GET'));
});

test('GA resolves an opaque alert and links independently audited regional coverage without granting trust', async () => {
    const { resolveAlertEvidence } = await import('../supabase/functions/_shared/gpir-adaptive-acquisition.mjs');
    const headline = 'Ghana launches instant payments settlement network for banks';
    const date = new Date(now - 3600000).toISOString();
    const regional = {...source, source_id: 'REGIONAL', source_name: 'Regional Daily', official_url: 'https://regional.example'};
    const alert = {headline, source_name: '[DEVELOPING] Payments Authority', published_at: date,
        source_url: 'https://news.google.com/rss/articles/opaque', headline_hash: 'a'.repeat(64)};
    const doc = {id:'1', raw_title: headline + ' | Payments Authority', source_id:source.source_id,
        canonical_url:articleUrl, source_published_at:date, http_status:200};
    const local = {...doc, id:'2', raw_title:headline, source_id:regional.source_id,
        canonical_url:regional.official_url + '/article'};
    const audit = raw => ({decision:'PUBLISHED', announcement_id:'ga-'+raw.id, canonical_url:raw.canonical_url,
        candidate:{raw_ingestion_id:raw.id, source_id:raw.source_id, canonical_url:raw.canonical_url},
        source_published_at:date, validation_payload:{source_verified:true,timestamp_verified:true}});
    const resolve = (alerts, docs, audits) => resolveAlertEvidence(alerts, docs, audits, [source, regional], now);
    const result = resolve([alert,alert], [doc,local], [audit(doc),audit(local)]);
    assert.equal(result.receipt.opaqueResolved,1);
    assert.deepEqual(result.receipt.links[0].supportingIds,[]);
    assert.deepEqual(result.receipt.links[0].reviewIds,['ga-2']);
    assert.deepEqual(result.leads,[]);
    const unverified = {...audit(local), validation_payload:{source_verified:true}};
    assert.equal(resolve([alert],[doc,local],[audit(doc),unverified]).receipt.crossPublisherMatches,0);
    assert.equal(resolve([alert],[doc,{...doc,id:'3',canonical_url:articleUrl+'/different'}],[]).receipt.resolved,0);
    assert.equal(resolve([{...alert,published_at:'2020-01-01'}],[doc],[]).receipt.resolved,0);
    assert.equal(resolve([{...alert,source_name:'Other'}],[doc],[]).receipt.resolved,0);
    const direct = {...alert,source_url:articleUrl,headline_hash:'b'.repeat(64)};
    const first = resolve([alert,direct],[],[]);
    assert.deepEqual(first.leads,[{source_url:articleUrl}]);
    assert.equal(first.receipt.resolved,0);
    assert.equal(resolve([alert,{...direct,source_url:'https://unknown.example/news'}],[],[]).leads.length,0);
});

test('actual GA Coinflow alert schedules a dated event-specific worldwide discovery without GREEN membership', async () => {
    const time = Date.parse('2026-12-18T10:00:00Z');
    const alert = { headline: 'Coinflow Raises $42 Million to Give Businesses a Single Access Point for Global Payment Rails',
        headline_hash: 'faa5cfd939d96ca4f111b3ef435502ef82720b03fa1bf15ad3d330ae5ca28888',
        published_at: '2026-12-16T17:46:41Z', source_url: 'https://news.google.com/rss/articles/opaque',
        source_name: '[DEVELOPING] PYMNTS.com', category: 'Payments' };
    let clock = time;
    const sent = [];
    const acquire = createAdaptiveAcquisition({ now: () => clock, fetchImpl: async (input, init) => {
        const url = new URL(input);
        switch (url.pathname.split('/').at(-1)) {
            case 'gpir_alerts': return Response.json([alert]);
            case 'source_registry': return Response.json([{ source_id: 'GDELT-GLOBAL-001', source_status: 'AMBER',
                parser_profile: 'gdelt-doc-discovery', feed_or_index_url: 'https://api.gdeltproject.org/api/v2/doc/doc' }]);
            case 'gpir-intelligence-fetch':
                sent.push(JSON.parse(init.body));
                return Response.json({ ok: true, statistics: { links_discovered: 2, unmatched_publisher_sources: 2, raw_records_inserted: 0 } });
            default: return Response.json([]);
        }
    } });
    for (let i = 0; i < 6; i++, clock += 1800000) await acquire({ config, apiKey: 'fixture' });
    const request = sent.find(item => item.gdelt_event_alert_hash === alert.headline_hash);
    assert.ok(request);
    assert.deepEqual(request.gdelt_event_anchors.slice(0,2), ['Coinflow','42']);
    assert.equal(request.start_datetime, '20261215174641');
    assert.ok(!request.gdelt_publisher_source_id);
});

test('production Coinflow alert matches Payments Dive direct GA lead before broad source routing', async () => {
    const { resolveAlertEvidence } = await import('../supabase/functions/_shared/gpir-adaptive-acquisition.mjs');
    const date = '2026-12-16T17:40:45Z';
    const headline = 'Coinflow Raises $42 Million to Give Businesses a Single Access Point for Global Payment Rails';
    const originalUrl = 'https://www.pymnts.com/startups/2026/coinflow-raises-42-million-dollars-give-businesses-a-single-access-point-for-global-payment-rails/';
    const secondaryUrl = 'https://www.paymentsdive.com/news/coinflow-raises-42m-for-expansion/886178/';
    const original = { headline, headline_hash:'faa5cfd939d96ca4f111b3ef435502ef82720b03fa1bf15ad3d330ae5ca28888',
        source_name:'[DEVELOPING] PYMNTS.com', source_url:'https://news.google.com/rss/articles/opaque', published_at:date };
    const secondary = { headline:'Coinflow raises $42M for expansion', headline_hash:'3f92f8c2dc22c5f85dfc4e1c8e16b6895f0cb67fcdf1508a2d35318c8171de2b',
        source_name:'[DEVELOPING] Payments Dive', source_url:secondaryUrl, published_at:'2026-12-17T16:18:58Z' };
    const registry = [{ ...source, source_id:'PYMNTS-GLOBAL-004', source_name:'PYMNTS.com', official_url:'https://www.pymnts.com' },
        { ...source, source_id:'PAYMENTSDIVE-US-005', source_name:'Payments Dive', official_url:'https://www.paymentsdive.com' }];
    const raw = { id:'cbd69527-3c1d-4e7a-961e-3348210bcb13', source_id:registry[0].source_id,
        raw_title:headline, canonical_url:originalUrl, source_published_at:date, http_status:200 };
    const result = resolveAlertEvidence([original,secondary], [raw], [], registry, Date.parse('2026-12-18T10:30:00Z'));
    assert.deepEqual(result.eventLeads, [{source_url:secondaryUrl, originalAlertHash:original.headline_hash, secondaryAlertHash:secondary.headline_hash}]);
    assert.equal(result.receipt.crossPublisherMatches,0);
    assert.equal(groupSupplementaryDiscoveries(result.eventLeads, registry).get(registry[1].source_id).has(secondaryUrl),true);
});

test('GA direct evidence leads are routed before original resolution without counting as corroboration', async () => {
    const { resolveAlertEvidence } = await import('../supabase/functions/_shared/gpir-adaptive-acquisition.mjs');
    const time = Date.parse('2026-12-18T10:30:00Z');
    const original = { headline:'Coinflow Raises $42 Million to Give Businesses a Single Access Point for Global Payment Rails',
        headline_hash:'a'.repeat(64), source_name:'[DEVELOPING] PYMNTS.com',
        source_url:'https://news.google.com/rss/articles/opaque', published_at:'2026-12-16T17:40:45Z', category:'Payments' };
    const secondary = { headline:'Coinflow raises $42M for expansion', headline_hash:'b'.repeat(64),
        source_name:'[DEVELOPING] Payments Dive', source_url:'https://www.paymentsdive.com/news/coinflow-raises-42m-for-expansion/886178/',
        published_at:'2026-12-17T16:18:58Z' };
    const publisher = {...source, source_id:'PAYMENTSDIVE-US-005', source_name:'Payments Dive',official_url:'https://www.paymentsdive.com'};
    const result = resolveAlertEvidence([original,secondary], [], [], [publisher], time);
    assert.deepEqual(result.eventLeads, [{source_url:secondary.source_url, originalAlertHash:original.headline_hash, secondaryAlertHash:secondary.headline_hash}]);
    assert.equal(result.receipt.crossPublisherMatches,0);
    assert.equal(result.receipt.resolved,0);
    assert.equal(resolveAlertEvidence([original,secondary], [], [], [{...publisher,source_status:'AMBER'}], time).eventLeads.length,0);
    assert.equal(resolveAlertEvidence([original,{...secondary,source_name:original.source_name}], [], [], [publisher], time).eventLeads.length,0);
});

test('opaque publisher hints use exact, unambiguous registered identities and never forward intermediary URLs', async () => {
    const { opaquePublisherHints } = await import('../supabase/functions/_shared/gpir-adaptive-acquisition.mjs');
    const alert = {headline:'Payments Authority launches instant payments', source_name:'[DEVELOPING] Payments Authority',
        source_url:'https://news.google.com/rss/articles/opaque', headline_hash:'a'.repeat(64),
        category:'Payments', published_at:new Date(now-3600000).toISOString()};
    assert.deepEqual([...opaquePublisherHints([alert], [source], new Set(), now).keys()], [source.source_id]);
    assert.equal(opaquePublisherHints([alert],[source,{...source,source_id:'SECOND'}],new Set(),now).size,0);
    assert.equal(opaquePublisherHints([alert],[source],new Set([alert.headline_hash]),now).size,0);
    assert.equal(opaquePublisherHints([{...alert,published_at:new Date(now-2*86400000).toISOString()}],[source],new Set(),now).size,0);
    assert.equal(opaquePublisherHints([{...alert,source_url:'https://unknown.example/article'}],[source],new Set(),now).size,0);
});

test('GA prioritizes an eligible known publisher feed during GDELT cooling, without bypassing its own cooldown', async () => {
    const gdelt = {source_id:'GDELT-GLOBAL-001',source_status:'AMBER',parser_profile:'gdelt-doc-discovery',
        feed_or_index_url:'https://api.gdeltproject.org/api/v2/doc/doc'};
    const ordinary = {...source,source_id:'AAA',source_name:'Other Authority',official_url:'https://other.example',
        feed_or_index_url:'https://other.example/rss'};
    const alert = {headline:'Payments Authority launches instant payments', source_name:'[DEVELOPING] Payments Authority',
        source_url:'https://news.google.com/rss/articles/opaque',headline_hash:'a'.repeat(64),category:'Payments',
        published_at:new Date(now-3600000).toISOString()};
    let cooldown = false;
    const requests = [];
    const acquire = createAdaptiveAcquisition({now:()=>now,fetchImpl:async(input,init)=>{
        const u = new URL(input);
        switch(u.pathname.split('/').at(-1)){
            case 'source_registry': return Response.json(u.searchParams.get('source_status')==='eq.AMBER' ? [] : [ordinary,source,gdelt]);
            case 'gpir_alerts': return Response.json([alert]);
            case 'intelligence_ingestion_runs': {
                const id = u.searchParams.get('source_id');
                return Response.json(id==='eq.GDELT-GLOBAL-001' || (cooldown && id==='eq.APPROVED')
                    ? [{run_status:'FAILED',started_at:new Date(now-600000).toISOString(),error_message:'INDEX_FETCH_FAILED_HTTP_429'}] : []);
            }
            case 'gpir-intelligence-fetch':
                requests.push(JSON.parse(init.body));
                return Response.json({ok:true,statistics:{raw_records_inserted:0}});
            default:return Response.json([]);
        }
    }});
    const output = await acquire({config,apiKey:'fixture'});
    assert.equal(output.globalAlerts.opaquePublisherHintSources,1);
    assert.equal(requests[0].source_id,source.source_id);
    assert.ok(!requests[0].supplementary_article_urls);
    assert.ok(!requests.some(r=>r.source_id===gdelt.source_id));
    cooldown = true;
    requests.length = 0;
    await acquire({config,apiKey:'fixture'});
    assert.ok(!requests.some(r=>r.source_id===source.source_id));
});

test('GA evidence review backlog includes every resolved alert beyond the twenty-link receipt sample', async () => {
    const { resolveAlertEvidence } = await import('../supabase/functions/_shared/gpir-adaptive-acquisition.mjs');
    const date = new Date(now - 3600000).toISOString();
    const alerts = Array.from({length:35},(_,i)=>({headline:'Ghana instant payments launch '+String(i),
        source_name:'Payments Authority', published_at:date, source_url:articleUrl+'/'+i,
        headline_hash:i.toString(16).padStart(64,'0')}));
    const docs=alerts.map((a,i)=>({id:String(i),raw_title:a.headline,source_id:source.source_id,
        canonical_url:a.source_url,source_published_at:date,http_status:200}));
    const result=resolveAlertEvidence(alerts,docs,[],[source],now);
    assert.equal(result.receipt.resolved,35);
    assert.equal(result.reviewLinks.length,35);
    assert.equal(result.receipt.links.length,20);
});


test('qualification document identity collapses tracking and host aliases but preserves real articles',async()=>{
 const {qualificationDocumentKey}=await import('../supabase/functions/_shared/gpir-source-qualification.mjs');
 assert.equal(qualificationDocumentKey('https://www.example.com/news/article/?utm_source=feed&b=2&a=1#top'),
   'https://example.com/news/article?a=1&b=2');
 assert.notEqual(qualificationDocumentKey('https://example.com/news/a'),qualificationDocumentKey('https://example.com/news/b'));
 assert.equal(qualificationDocumentKey('http://example.com/news/a'),null);
 assert.equal(qualificationDocumentKey('https://user@example.com/news/a'),null);
});

test('P-series expands qualification categories without accepting unclassified or uncorroborated identities', async () => {
 const {verifiedAmberInstitution}=await import('../supabase/functions/_shared/gpir-source-qualification.mjs');
 for(const [source_id,source_name,country,category,host,index] of [
 ['COMM-MSBA-026','Money Services Business Association','United States','Industry Association','msbassociation.org','/news'],
 ['RES-RATHAGLOBAL-026','Ratha Global','Global','Research / Advisory','rathaglobal.com','/'],
 ['COMM-STRIPE-026','Stripe','Global','Payment Gateway','stripe.com','/newsroom/news']]){
   const source={source_id,source_name,country,category,official_url:'https://'+host+'/',feed_or_index_url:'https://'+host+index,source_status:'AMBER',trust_tier:'T3'};
   assert.ok(verifiedAmberInstitution(source),source_id);
   assert.equal(verifiedAmberInstitution({...source,category:'Bank directory — classification pending'}),null);
   assert.equal(verifiedAmberInstitution({...source,source_name:'Unverified publisher'}),null);
   assert.equal(verifiedAmberInstitution({...source,official_url:'https://unrelated.example/'}),null);
 }
});

test('P-series dated substantive proof accelerates T3 source activation without authorizing article publication', async () => {
 const {qualifyAcquiredSourceDocument,qualifiedActivation}=await import('../supabase/functions/_shared/gpir-source-qualification.mjs');
 const source={source_id:'COMM-STRIPE-026',source_name:'Stripe',country:'Global',category:'Payment Service Provider',
  official_url:'https://stripe.com',feed_or_index_url:'https://stripe.com/newsroom/news',source_status:'AMBER',trust_tier:'T3'};
 const date=Date.parse('2026-12-20T00:00:00Z'), title='Stripe expands cross-border payment settlement';
 const body='Stripe is expanding its network of cross-border payment partners to provide merchants with more reliable access to international settlements. Merchants can receive settlement transfers through eligible partner institutions and reduce reconciliation delays across their international payment operations. The payment platform provides additional tools for businesses to manage their treasury transactions across multiple currencies. The new settlement routing capabilities support businesses operating across multiple markets with transparent transaction reporting and new reconciliation tools. The clearing and settlement network provides merchants with access to transaction reporting across multiple payment corridors.';
 const url='https://stripe.com/newsroom/news/dated-settlement';
 const fixture={source,discoveredUrl:url,retrievedUrl:url,url,title,html:'<html><head><link rel="canonical" href="'+url+'"><meta property="article:published_time" content="2026-12-19T00:00:00Z"></head><body><article><h1>'+title+'</h1><p>'+body+'</p></article></body></html>',httpStatus:200,assessment:{decision:'CANDIDATE',score:60},now:()=>date};
 const proof=await qualifyAcquiredSourceDocument(fixture);
 assert.equal(proof.activationProof?.version,'DATED_SUBSTANTIVE_V1');
 assert.equal(proof.publicationEligible,false);
 const run=p=>({id:'a',source_id:source.source_id,completed_at:new Date(date+2000).toISOString(),run_status:'SUCCESS',metadata:{qualification_probe:true,acquisition_dispositions:[{source_qualification:p}]}});
 assert.equal(qualifiedActivation(source,[run(proof)],date+3000)?.patch.source_status,'GREEN');
 for(const invalid of [{...proof,publishedAt:null},{...proof,activationProof:undefined},{...proof,publicationEligible:true},{...proof,canonicalUrl:source.official_url},{...proof,evidenceExcerpt:'An unrelated human resources report. '.repeat(10)}]){
  assert.equal(qualifiedActivation(source,[run(invalid)],date+3000),null);
 }
});

test('expanded worldwide payment terminology still needs substantive operations context', async () => {
 const {hasSubstantivePaymentsContext}=await import('../supabase/functions/_shared/gpir-intelligence-validation.mjs');
 assert.equal(hasSubstantivePaymentsContext('Diaspora finance and money transmission',[
  'Diaspora finance institutions provide money transfer services to migrant workers through licensed operators.',
  'Money services businesses process payouts and settlements across underserved international corridors.'
 ]),true);
 assert.equal(hasSubstantivePaymentsContext('Employee compensation and equal pay',[
  'The company reviewed salary payments to employees and published a report about gender pay differences.',
  'The review discusses pay and promotional opportunities for employees across departments.'
 ]),false);
});

test('P-series seven existing directory publishers become eligible only on explicit corroborated identity', async () => {
 const {verifiedAmberInstitution}=await import('../supabase/functions/_shared/gpir-source-qualification.mjs');
 for (const [name,country,host] of [
 ['Fintechs Canada','Canada','fintechscanada.ca'],
 ['Fintech Association of Nigeria (FintechNGR)','Nigeria','fintechng.org'],
 ['FinTechNZ / New Zealand Financial Innovation and Technology Association','New Zealand','fintechnz.org.nz'],
 ['France FinTech','France','francefintech.org'],
 ['FinTech México','Mexico','fintechmexico.org'],
 ['Thai E-Payment Trade Association (TEPA)','Thailand','tepa.or.th'],
 ['FinTech Alliance.ph','Philippines','fintechalliance.ph']]){
  const source={source_id:host,source_name:name,country,category:'Industry association directory',official_url:'https://'+host,source_status:'AMBER',trust_tier:'T3'};
  assert.ok(verifiedAmberInstitution(source),name);
  assert.equal(verifiedAmberInstitution({...source,country:'Different country'}),null);
 }
});
