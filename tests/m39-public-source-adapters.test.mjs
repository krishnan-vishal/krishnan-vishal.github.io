import { TOPIC_TAXONOMY } from '../supabase/functions/_shared/gpir-topic-intelligence.mjs';
import { matchGdeltPublisherSource, rotatingGdeltTopic } from '../supabase/functions/_shared/gpir-public-source-adapters.mjs';
import assert from 'node:assert/strict';
import {
  BIS_DATAFLOWS, buildGdeltQueryUrl, GDELT_TOPICS, parseGdeltDiscovery
} from '../scripts/intelligence/public-source-adapters.mjs';

const url = new URL(buildGdeltQueryUrl('remittances', {
  start: '20260901000000', end: '20260902000000'
}));
assert.equal(url.hostname, 'api.gdeltproject.org');
assert.equal(url.searchParams.get('mode'), 'artlist');
assert.equal(url.searchParams.get('startdatetime'), '20260901000000');
for (const topic of TOPIC_TAXONOMY) {
  const query = new URL(buildGdeltQueryUrl(topic.id)).searchParams.get('query');
  for (const alias of topic.aliases) assert.ok(query.includes(JSON.stringify(alias)));
  assert.ok(query.includes('(payments OR banking OR remittance OR fintech)'));
}
assert.deepEqual(new Set(TOPIC_TAXONOMY.map((_, i) => rotatingGdeltTopic(i * 1800000))), new Set(TOPIC_TAXONOMY.map(t => t.id)));
assert.equal(Object.keys(BIS_DATAFLOWS).length, 4);
assert.throws(() => buildGdeltQueryUrl('sanctions'), /UNAPPROVED/);
assert.throws(() => buildGdeltQueryUrl('wallets', {
  start: '20260902000000', end: '20260901000000'
}), /INVALID_DATE_WINDOW/);
assert.throws(() => buildGdeltQueryUrl('wallets', {
  start: '20260801000000', end: '20260901000000'
}), /SEVEN_DAYS/);
assert.throws(() => buildGdeltQueryUrl('wallets', { maxRecords: 51 }), /INVALID_MAX_RECORDS/);
assert.match(new URL(buildGdeltQueryUrl('wallets', { domain: 'bank.gov' })).searchParams.get('query'), /domain:bank\.gov/);
for (const domain of ['bank.gov OR malware', 'localhost', 'bank.gov:8080', 'bank..gov'])
  assert.throws(() => buildGdeltQueryUrl('wallets', { domain }), /INVALID_GDELT_DOMAIN/);
const publisher = { source_id: 'CB-1', source_status: 'GREEN', official_url: 'https://bank.gov' };
assert.equal(matchGdeltPublisherSource('https://bank.gov:8443/news', [publisher]), null);
assert.equal(matchGdeltPublisherSource('https://bank.gov.evil.example/news', [publisher]), null);

const candidates = parseGdeltDiscovery({ articles: [
  { url: 'https://centralbank.example/notice#top', title: 'Payments notice', seendate: '20261108090000', language: 'English', sourcecountry: 'India', domain: 'centralbank.example' },
  { url: 'https://centralbank.example/notice', title: 'Duplicate', seendate: '20261108090000' },
  { url: 'http://unsafe.example/', title: 'Insecure', seendate: '20261108090000' },
  { url: 'https://bank.example/', title: 'Missing date' },
  { url: 'https://bank.example/valid', title: 'Wallet news', seendate: '20261107090000' }
] }, 'wallets');
assert.equal(candidates.length, 2);
assert.equal(candidates[0].discovery.verificationStatus, 'SOURCE_VERIFICATION_REQUIRED');
assert.equal(candidates[0].discovery.publicationStatus, 'NOT_PUBLISHED');
assert.equal(candidates[0].discovery.sourcePublicationTimestamp, null);
assert.equal(candidates[0].discovery.gdeltSeenAt, '2026-11-08T09:00:00Z');
assert.equal(candidates[0].discovery.language, 'English');
assert.equal(candidates[0].discovery.sourceCountry, 'India');
assert.equal(candidates[0].url, 'https://centralbank.example/notice');
console.log('Public source adapter checks PASS; GDELT remains discovery-only until original-source validation');

// Today's independent coverage searches may change wording and language, but
// only literal event tokens can enter the provider query grammar.
const eventUrl = new URL(buildGdeltQueryUrl('wallets', { eventAnchors: ['Visa', 'Thunes'] }));
assert.equal(eventUrl.searchParams.get('query'), '"Visa" "Thunes"');
assert.throws(() => buildGdeltQueryUrl('wallets', { eventAnchors: ['Visa', 'OR domain:evil.test'] }), /INVALID_GDELT_EVENT_ANCHORS/);

const { samePaymentEvent, eventSearchAnchors } = await import('../supabase/functions/_shared/gpir-public-source-adapters.mjs');
// Real coverage, independently retrieved from Visa and TechCrunch on 2022-10-19.
assert.equal(samePaymentEvent('Visa and Thunes partner to expand digital wallet reach', 'Thunes integrates with Visa Direct digital payments network'), true);
assert.equal(samePaymentEvent('Visa and Thunes partner to expand digital wallet reach', 'Thunes acquires Visa'), false);
assert.deepEqual(eventSearchAnchors('Thunes integrates with Visa Direct digital payments network').slice(0, 2), ['Thunes', 'Visa']);

const { independentEventEvidence } = await import('../supabase/functions/_shared/gpir-public-source-adapters.mjs');
assert.equal(independentEventEvidence({title:'Visa and Thunes partner on wallets',host:'visa.com',sourceId:'visa',content:'Business Wire '.repeat(100)}, {title:'Thunes and Visa collaborate on wallets',host:'news.example',sourceId:'other',content:'Business Wire '.repeat(100)}),false);

// Actual GA report and separately reported follow-up, published 16–17 Dec 2026.
// https://www.pymnts.com/startups/2026/coinflow-raises-42-million-dollars-give-businesses-a-single-access-point-global-payment-rails/
// https://www.paymentsdive.com/news/coinflow-raises-42m-for-expansion/886178/
assert.equal(samePaymentEvent('Coinflow Raises $42 Million to Give Businesses a Single Access Point for Global Payment Rails', 'Coinflow raises $42M for expansion'), true);
assert.deepEqual(eventSearchAnchors('MoneyGram Uses Crossmint Infrastructure to Deliver Remittances in USDC').slice(0,2), ['MoneyGram','Crossmint']);
