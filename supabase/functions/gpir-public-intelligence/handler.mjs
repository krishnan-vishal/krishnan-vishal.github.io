import { confirmedAdminWebSession } from '../_shared/gpir-admin-web.mjs';
import { officialBinaryUrl } from "../_shared/gpir-m44-recovery.mjs";
import { isGpirMcpOAuthRequest } from '../_shared/gpir-mcp-oauth.mjs';
import "../../../assets/js/announcement-lifecycle.js";
import { isOfficialUrl, isWithinLiveWindow } from '../_shared/gpir-intelligence-validation.mjs';
import { TOPIC_TAXONOMY, buildTopicContext, classifyDevelopment, groupRelayItems } from '../_shared/gpir-topic-intelligence.mjs';
import { resolveSubscriberAccess } from '../_shared/gpir-reader-entitlement.mjs';
import { synthesizeAskResponse } from '../_shared/gpir-ask-synthesis.mjs';

export const PUBLIC_REPOSITORY_WINDOW_DAYS = 15;
export const BIS_SOURCE_ID = 'BIS-GLOBAL-001';
export const RPW_SOURCE_ID = 'WORLD-BANK-RPW-001';
export const RPW_CATALOG_URL = 'https://datacatalog.worldbank.org/search/dataset/0037898/remittance-prices-worldwide';
export const RPW_WORKBOOK_URL = 'https://datacatalogfiles.worldbank.org/ddh-published/0037898/DR0095523/rpw_dataset_2011_2025_q3.xlsx';
export const MOJALOOP_SOURCE_ID = 'MOJALOOP-OSS-001';
export const HYPERSWITCH_SOURCE_ID = 'HYPERSWITCH-OSS-001';
export const REFERENCE_SOURCE_IDS = Object.freeze([
  BIS_SOURCE_ID, RPW_SOURCE_ID, MOJALOOP_SOURCE_ID
]);
export const M40_THEME_IDS = Object.freeze([
  'cross-border', 'real-time', 'infrastructure', 'ai', 'agentic', 'web3',
  'aml', 'fraud', 'regulatory', 'cbdc', 'wallets', 'partnerships'
]);
export const M40_REGION_IDS = Object.freeze([
  'global', 'apac', 'europe', 'americas', 'mea', 'na', 'latam', 'gcc', 'afr', 'unclassified'
]);
export const M40_TOPIC_IDS = Object.freeze(TOPIC_TAXONOMY.map(topic => topic.id));
const PUBLIC_REPOSITORY_WINDOW_MS = PUBLIC_REPOSITORY_WINDOW_DAYS * 24 * 60 * 60 * 1000;
const { tickerFreshness, TICKER_LABELS, TICKER_WINDOW_HOURS, prioritizeRelay } = globalThis.GPIRAnnouncementLifecycle;
const LIVE_RELAY_WINDOW_MS = TICKER_WINDOW_HOURS * 3600000;
const HISTORY_EVIDENCE_TTL_MS = 30_000;

const DEFAULT_ORIGINS = Object.freeze([
  'https://fintechoisis.com',
  'https://codex-m39-g1-alerts-krishnan-vishal-github-io.krishnanvishal12.workers.dev'
]);

function configuration(env) {
  const url = String(env.SUPABASE_URL || '').trim();
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !/^[a-z0-9]{20}\.supabase\.co$/.test(parsed.hostname) || !key)
      return null;
    return { url: parsed.origin, key };
  } catch { return null; }
}

function allowedOrigins() {
  return new Set(DEFAULT_ORIGINS);
}

function response(status, body, requestOrigin, env, { private: personalized = false } = {}) {
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': personalized ? 'private, no-store, max-age=0' : 'public, max-age=120',
    'access-control-allow-methods': 'GET, OPTIONS',
    'access-control-allow-headers': 'content-type, apikey, authorization',
    vary: 'Origin',
    'x-content-type-options': 'nosniff'
  };
  if (requestOrigin && allowedOrigins().has(requestOrigin))
    headers['access-control-allow-origin'] = requestOrigin;
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers });
}

async function jsonFetch(fetchImpl, url, headers, signal) {
  const result = await fetchImpl(url, { headers, signal });
  if (!result.ok) throw new Error(`HTTP_${result.status}`);
  const data = await result.json();
  if (!Array.isArray(data)) throw new Error('INVALID_REPOSITORY_RESPONSE');
  return data;
}

function inFilter(values) {
  return `in.(${[...new Set(values)].join(',')})`;
}

// The relay is a latency-sensitive ticker projection, not a historical query.
// An empty relay needs only a recent eligibility probe. A non-empty relay also
// needs predecessor announcements from the existing grouping horizon, so an
// expired event cannot start a new window through later corroboration.
// Select only public-facing provenance fields from terminal publication evidence.
export async function loadRetrievalEvidence({ fetchImpl, config, headers, announcements, signal }) {
  const ids = [...new Set(announcements.map(row => row.id))]
    .filter(id => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id));
  const results = [];
  for (let start = 0; start < ids.length; start += 100) {
    const query = new URLSearchParams({
      select: 'announcement_id,canonical_url,source_published_at,retrieved_at:validation_payload->>source_retrieved_at',
      decision: 'eq.PUBLISHED', 'validation_payload->>source_verified': 'eq.true',
      announcement_id: inFilter(ids.slice(start, start + 100)), limit: '1000'
    });
    const rows = await jsonFetch(fetchImpl, `${config.url}/rest/v1/intelligence_publication_audits?${query}`, headers, signal);
    if (rows.length >= 1000) throw Error('RETRIEVAL_EVIDENCE_LIMIT');
    results.push(...rows);
  }
  return results;
}

export async function loadLiveRelayRows({ fetchImpl = fetch, config, now }) {
  const headers = new Headers();
  headers.set('apikey', config.key);
  headers.set('authorization', `Bearer ${config.key}`);
  const announcementsQuery = new URLSearchParams({
    select: 'id,source_id,title,summary_narration,canonical_url,published_at,publication_date,ticker_eligible,topic_headers,publication_status',
    publication_status: 'eq.approved', ticker_eligible: 'eq.true', publication_date: 'is.null',
    published_at: `gte.${new Date(now - LIVE_RELAY_WINDOW_MS).toISOString()}`,
    order: 'published_at.asc,id.asc', limit: '1000'
  });
  announcementsQuery.append('published_at', `lte.${new Date(now).toISOString()}`);
  const liveAnnouncements = await jsonFetch(fetchImpl,
    `${config.url}/rest/v1/global_announcements?${announcementsQuery}`, headers);
  if (!liveAnnouncements.length) return { announcements: [], sources: [], topics: [],
    developments: [], topicSources: [], statisticalObservations: [], regulatoryDocuments: [] };
  const predecessorsQuery = new URLSearchParams(announcementsQuery);
  predecessorsQuery.delete('ticker_eligible');
  predecessorsQuery.delete('publication_date');
  predecessorsQuery.set('published_at', `gte.${new Date(now - PUBLIC_REPOSITORY_WINDOW_MS).toISOString()}`);
  predecessorsQuery.append('published_at', `lt.${new Date(now - LIVE_RELAY_WINDOW_MS).toISOString()}`);
  const predecessors = await jsonFetch(fetchImpl,
    `${config.url}/rest/v1/global_announcements?${predecessorsQuery}`, headers);
  if (liveAnnouncements.length >= 1000 || predecessors.length >= 1000)
    throw new Error('RELAY_EVIDENCE_LIMIT');
  const announcements = [...new Map([...predecessors, ...liveAnnouncements]
    .map(row => [row.id, row])).values()];

  const sourceIds = announcements.map(item => item.source_id).filter(Boolean);
  const announcementIds = announcements.map(item => item.id).filter(Boolean);
  const [sources, topics] = await Promise.all([
    sourceIds.length ? jsonFetch(fetchImpl, `${config.url}/rest/v1/source_registry?${new URLSearchParams({
      select: 'source_id,source_name,official_url,source_status,country,region_tags,category,trust_tier',
      source_id: inFilter(sourceIds), limit: '500'
    })}`, headers) : Promise.resolve([]),
    jsonFetch(fetchImpl, `${config.url}/rest/v1/gpir_intelligence_topics?${new URLSearchParams({
      select: 'id,announcement_id,keywords,outcome_status,geography',
      announcement_id: inFilter(announcementIds), limit: '1000'
    })}`, headers)
  ]);
  const topicIds = topics.map(item => item.id).filter(Boolean);
  if (!topicIds.length) return { announcements, sources, topics, developments: [],
    topicSources: [], statisticalObservations: [], regulatoryDocuments: [] };
  const [developments, topicSources] = await Promise.all([
    jsonFetch(fetchImpl, `${config.url}/rest/v1/gpir_intelligence_developments?${new URLSearchParams({
      select: 'id,topic_id,event_type,effective_date,summary,outcome_status',
      topic_id: inFilter(topicIds), limit: '5000'
    })}`, headers),
    jsonFetch(fetchImpl, `${config.url}/rest/v1/gpir_intelligence_topic_sources?${new URLSearchParams({
      select: 'topic_id,development_id,source_id,canonical_url,source_published_at,verified_at',
      topic_id: inFilter(topicIds), limit: '5000'
    })}`, headers)
  ]);
  // The live relay never waits for supplementary audit enrichment.
  const retrievalEvidence = [];
  return { announcements, sources, topics, developments, topicSources, retrievalEvidence,
    statisticalObservations: [], regulatoryDocuments: [] };
}

export function normalizeBisReferenceRows({ rows = [], sources = [] }) {
  const source = sources.find(item => item.source_id === BIS_SOURCE_ID &&
    item.source_status === 'GREEN' && item.official_url === 'https://data.bis.org/');
  if (!source) return [];
  return rows.flatMap(row => {
    const metadata = row?.metadata;
    const observationDate = metadata?.observation_date;
    const period = metadata?.observation_period;
    const value = Number(metadata?.value);
    const sourceUrl = metadata?.source_url;
    let sourceHost = null;
    try { sourceHost = new URL(sourceUrl).hostname; } catch {}
    if (row?.source_id !== BIS_SOURCE_ID || row?.ingestion_status !== 'PROCESSED' ||
        metadata?.provider !== 'BIS' || metadata?.data_class !== 'STATISTICAL_REFERENCE' ||
        metadata?.publication_eligible !== false || metadata?.alert_eligible !== false ||
        !/^\d{4}-\d{2}-\d{2}$/.test(observationDate || '') ||
        !/^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?|-(?:Q[1-4]|S[12]))?$/.test(period || '') ||
        !Number.isFinite(value) || sourceHost !== 'stats.bis.org') return [];
    const unit = typeof metadata.unit_measure === 'string' && metadata.unit_measure
      ? metadata.unit_measure : 'not stated';
    const multiplier = typeof metadata.unit_multiplier === 'string' && metadata.unit_multiplier
      ? metadata.unit_multiplier : 'not stated';
    const title = typeof row.raw_title === 'string' && row.raw_title.trim().length >= 8
      ? row.raw_title.trim().slice(0, 400)
      : `${metadata.dataflow} statistical observation — ${period}`;
    const topic = typeof metadata.topic === 'string' && metadata.topic.trim()
      ? metadata.topic.trim().slice(0, 100) : 'Payments';
    const providerReleaseDate = /^\d{4}-\d{2}-\d{2}$/.test(metadata.provider_release_date || '')
      ? metadata.provider_release_date : null;
    return [{
      id: row.id,
      status: 'GPIR_CLASSIFIED', contentStatus: 'STATISTICAL_REFERENCE_VERIFIED',
      dataClass: 'STATISTICAL_REFERENCE', recordType: 'BIS_OBSERVATION',
      lifecycleStatus: 'HISTORICAL', displayLifecycleStatus: 'ARCHIVED',
      headline: title, title,
      summary: `BIS statistical observation for ${period}: value ${value}; unit code ${unit}; multiplier ${multiplier}.`,
      developments: [], category: topic, topics: [topic, 'Statistical reference'], subcategory: metadata.dataflow,
      country: metadata.country_code || null, countryCode: metadata.country_code || null, region: null,
      observationPeriod: period, observationDate, providerReleaseDate,
      publicationDate: observationDate, publishedDate: observationDate,
      publishedAt: `${observationDate}T00:00:00.000Z`,
      publicationMonth: observationDate.slice(5, 7), publicationYear: observationDate.slice(0, 4),
      tickerEligible: false, canonicalUrl: sourceUrl, pageUrl: sourceUrl,
      keywords: [topic.toLowerCase(), 'bis', 'statistics'], outcomeStatus: 'REFERENCE',
      geography: metadata.country_code || null, eventId: null,
      sources: [{ name: source.source_name, url: sourceUrl,
        publishedAt: providerReleaseDate ? `${providerReleaseDate}T00:00:00.000Z` : null }],
      source: { name: source.source_name, publicationTitle: source.source_name, url: sourceUrl,
        trustTier: source.trust_tier || null, category: source.category || null },
      statisticalValue: value, unitMeasure: unit, unitMultiplier: multiplier,
      dimensions: metadata.dimensions && typeof metadata.dimensions === 'object'
        ? metadata.dimensions : {}
    }];
  });
}


export function normalizeRpwReferenceRows({ rows = [], sources = [] }) {
  const source = sources.find(item => item.source_id === RPW_SOURCE_ID &&
    item.source_status === 'GREEN' && item.trust_tier === 'T1' &&
    item.official_url === RPW_CATALOG_URL);
  if (!source) return [];
  return rows.flatMap(row => {
    const m = row?.metadata || {};
    const period = m.observation_period;
    const observationDate = m.observation_date;
    const value = Number(m.value);
    const quoteCount = Number(m.quote_count);
    const periodMatch = /^(\d{4})-Q([1-4])$/.exec(period || '');
    const endDate = periodMatch ? new Date(Date.UTC(Number(periodMatch[1]), Number(periodMatch[2]) * 3, 0))
      .toISOString().slice(0, 10) : null;
    const sendingCode = m.sending_country_code;
    const receivingCode = m.receiving_country_code;
    const sendingName = typeof m.sending_country === 'string' ? m.sending_country.trim() : '';
    const receivingName = typeof m.receiving_country === 'string' ? m.receiving_country.trim() : '';
    if (row?.source_id !== RPW_SOURCE_ID || row?.ingestion_status !== 'PROCESSED' ||
        row?.canonical_url !== RPW_CATALOG_URL ||
        m.provider !== 'WORLD_BANK_RPW' || m.data_class !== 'STATISTICAL_REFERENCE' ||
        m.record_type !== 'RPW_CORRIDOR_QUARTER' ||
        m.source_url !== RPW_WORKBOOK_URL || m.catalog_url !== RPW_CATALOG_URL ||
        m.publication_eligible !== false || m.alert_eligible !== false ||
        !periodMatch || !observationDate || endDate !== observationDate ||
        period < '2021-Q4' || period > '2025-Q3' ||
        !/^[A-Z]{3}$/.test(sendingCode || '') ||
        !/^[A-Z]{3}$/.test(receivingCode || '') ||
        !sendingName || !receivingName ||
        !Number.isFinite(value) || value < 0 ||
        !Number.isInteger(quoteCount) || quoteCount < 1) return [];
    const title = typeof row.raw_title === 'string' && row.raw_title.trim().length >= 12
      ? row.raw_title.trim().slice(0, 400)
      : 'RPW ' + sendingName + ' to ' + receivingName + ' — ' + period + ' $200 transfer cost';
    const summary = 'World Bank Remittance Prices Worldwide ' + period + ': the unweighted mean total cost ' +
      'of a USD 200 remittance from ' + sendingName + ' to ' + receivingName + ' was ' +
      value.toFixed(2) + '% across ' + quoteCount + ' surveyed service quotes. ' +
      observationDate + ' is a quarter-end reference marker, not an actual survey or publication date.';
    return [{
      id: row.id, status: 'GPIR_CLASSIFIED', contentStatus: 'STATISTICAL_REFERENCE_VERIFIED',
      dataClass: 'STATISTICAL_REFERENCE', recordType: 'RPW_CORRIDOR_QUARTER',
      lifecycleStatus: 'HISTORICAL', displayLifecycleStatus: 'ARCHIVED',
      headline: title, title, summary, developments: [],
      category: 'Remittances & Diaspora', topics: ['Remittances & Diaspora', 'Statistical reference'],
      subcategory: 'World Bank RPW',
      country: receivingName, countryCode: receivingCode,
      region: typeof m.destination_region === 'string' ? m.destination_region : null,
      observationPeriod: period, observationDate, referenceDate: observationDate,
      providerReleaseDate: null, publicationDate: observationDate, publishedDate: observationDate,
      publishedAt: observationDate + 'T00:00:00.000Z',
      publicationMonth: observationDate.slice(5, 7), publicationYear: observationDate.slice(0, 4),
      tickerEligible: false, canonicalUrl: RPW_CATALOG_URL, pageUrl: RPW_CATALOG_URL,
      keywords: ['world bank', 'remittance prices worldwide', 'remittances', sendingName.toLowerCase(),
        receivingName.toLowerCase(), sendingCode.toLowerCase(), receivingCode.toLowerCase()],
      outcomeStatus: 'REFERENCE', geography: receivingCode, eventId: null,
      sources: [{ name: source.source_name, url: RPW_CATALOG_URL, publishedAt: null }],
      source: { name: source.source_name, publicationTitle: 'Remittance Prices Worldwide',
        url: RPW_CATALOG_URL, trustTier: source.trust_tier, category: source.category || null },
      statisticalValue: value, unitMeasure: 'percent', unitMultiplier: '1',
      dimensions: { sending_country: sendingName, sending_country_code: sendingCode,
        receiving_country: receivingName, receiving_country_code: receivingCode,
        quote_count: String(quoteCount), denomination_usd: '200', aggregation: 'unweighted mean' }
    }];
  });
}

const TECHNICAL_SOURCES = Object.freeze({
  [MOJALOOP_SOURCE_ID]: Object.freeze({
    provider: 'MOJALOOP', product: 'Mojaloop', repository: 'mojaloop/helm',
    officialUrl: 'https://github.com/mojaloop/helm', topic: 'Payment infrastructure',
    path: /^\/mojaloop\/helm\/releases\/tag\/[^/]+$/
  }),
  [HYPERSWITCH_SOURCE_ID]: Object.freeze({
    provider: 'HYPERSWITCH', product: 'Hyperswitch', repository: 'juspay/hyperswitch',
    officialUrl: 'https://github.com/juspay/hyperswitch', topic: 'Payment orchestration',
    path: /^\/juspay\/hyperswitch\/(?:releases\/tag\/[^/]+|commit\/[0-9a-f]{40})$/
  })
});

export function normalizeTechnicalReferenceRows({ rows = [], sources = [] }) {
  const sourceMap = new Map(sources.flatMap(source => {
    const config = TECHNICAL_SOURCES[source?.source_id];
    return config && source.source_status === 'GREEN' && source.official_url === config.officialUrl
      ? [[source.source_id, source]] : [];
  }));
  return rows.flatMap(row => {
    // Retain legacy raw audit rows, but never project the revoked source into reader intelligence.
    if (row?.source_id === HYPERSWITCH_SOURCE_ID) return [];
    const config = TECHNICAL_SOURCES[row?.source_id];
    const source = sourceMap.get(row?.source_id);
    const metadata = row?.metadata;
    let canonical;
    try { canonical = new URL(row?.canonical_url || metadata?.source_url); } catch { return []; }
    const recordType = metadata?.record_type;
    const dateValue = recordType === 'TECHNICAL_CHANGE'
      ? metadata?.commit_timestamp : row?.source_published_at;
    const publishedTime = Date.parse(dateValue || '');
    if (!config || !source || row?.ingestion_status !== 'PROCESSED' ||
        metadata?.provider !== config.provider || metadata?.data_class !== 'TECHNICAL_REFERENCE' ||
        !['SOFTWARE_RELEASE', 'TECHNICAL_CHANGE'].includes(recordType) ||
        metadata?.publication_eligible !== false || metadata?.alert_eligible !== false ||
        metadata?.settlement_telemetry !== false || metadata?.repository !== config.repository ||
        canonical.protocol !== 'https:' || canonical.hostname !== 'github.com' ||
        !config.path.test(canonical.pathname) || !Number.isFinite(publishedTime)) return [];
    const published = new Date(publishedTime);
    const day = published.toISOString().slice(0, 10);
    const title = typeof row.raw_title === 'string' && row.raw_title.trim().length >= 8
      ? row.raw_title.trim().slice(0, 400)
      : `${config.product} verified technical change — ${day}`;
    const referenceLabel = recordType === 'SOFTWARE_RELEASE' ? 'software release' : 'repository change';
    return [{
      id: row.id,
      status: 'GPIR_CLASSIFIED', contentStatus: 'TECHNICAL_REFERENCE_VERIFIED',
      dataClass: 'TECHNICAL_REFERENCE', recordType,
      lifecycleStatus: 'HISTORICAL', displayLifecycleStatus: 'ARCHIVED',
      headline: title, title,
      summary: `Official ${config.product} ${referenceLabel} dated ${day}. This is verified technical history, not live settlement telemetry, a regulatory event or an operational alert.`,
      developments: [], category: metadata.topic || config.topic,
      topics: [metadata.topic || config.topic, 'Technical reference'],
      subcategory: recordType, country: 'Global', countryCode: null, region: 'Global',
      referenceDate: day, publicationDate: day, publishedDate: day,
      publishedAt: published.toISOString(), publicationMonth: day.slice(5, 7),
      publicationYear: day.slice(0, 4), tickerEligible: false,
      canonicalUrl: canonical.toString(), pageUrl: canonical.toString(),
      keywords: [config.product.toLowerCase(), 'technical reference',
        recordType === 'SOFTWARE_RELEASE' ? 'release history' : 'connector specification'],
      outcomeStatus: 'REFERENCE', geography: 'Global', eventId: null,
      sources: [{ name: source.source_name, url: canonical.toString(),
        publishedAt: published.toISOString() }],
      source: { name: source.source_name, publicationTitle: source.source_name,
        url: canonical.toString(), trustTier: source.trust_tier || null,
        category: source.category || null },
      product: config.product, repository: config.repository,
      settlementTelemetry: false, alertEligible: false
    }];
  });
}

const REGULATORY_REFERENCE_HOSTS = Object.freeze({
  'OFAC-US-001': ['ofac.treasury.gov', 'www.federalregister.gov', 'www.govinfo.gov'],
  'UNSC-GLOBAL-001': ['main.un.org', 'press.un.org', 'docs.un.org', 'digitallibrary.un.org'],
  'CFPB-US-001': ['www.consumerfinance.gov', 'www.federalregister.gov', 'www.govinfo.gov'],
  'ADB-REGIONAL-001': ['www.adb.org', 'asianbondsonline.adb.org'],
  'FATF-GLOBAL-001': ['www.fatf-gafi.org']
});

export function normalizeRegulatoryReferences(rows, sources, now) {
  const trustedSources = new Map(sources.filter(source =>
    source.source_status === 'GREEN' && source.trust_tier === 'T1'
  ).map(source => [source.source_id, source]));
  return rows.flatMap(row => {
    const source = trustedSources.get(row.source_id);
    const metadata = row.metadata;
    const date = row.publication_date;
    const dateTime = Date.parse(date);
    let url;
    try { url = new URL(row.canonical_url); } catch { return []; }
    if (!source || !Object.hasOwn(REGULATORY_REFERENCE_HOSTS, row.source_id) ||
        row.validation_state !== 'VALIDATED' ||
        metadata?.reader_reference !== true || row.publication_precision !== 'DATE_ONLY' ||
        row.published_at !== null || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(dateTime) || new Date(dateTime).toISOString().slice(0, 10) !== date ||
        dateTime > now || url.protocol !== 'https:' || url.username || url.password ||
        !REGULATORY_REFERENCE_HOSTS[row.source_id].includes(url.host) ||
        !/^[0-9a-f]{64}$/.test(row.content_sha256) ||
        typeof metadata.title !== 'string' || !metadata.title.trim() ||
        typeof metadata.summary !== 'string' || !metadata.summary.trim()) return [];
    const title = metadata.title.trim().slice(0, 400);
    return [{
      id: row.id, title, headline: title, summary: metadata.summary.trim().slice(0, 2000),
      status: 'GPIR_CLASSIFIED', contentStatus: 'CONTENT_VERIFIED',
      dataClass: 'REGULATORY_REFERENCE', recordType: row.document_kind,
      category: 'Regulatory Actions', topics: ['Regulatory Actions'],
      lifecycleStatus: 'HISTORICAL', displayLifecycleStatus: 'ARCHIVED',
      referenceDate: date, publicationDate: date, publishedDate: date,
      publicationPrecision: 'DATE_ONLY', publishedAt: null,
      publicationYear: date.slice(0, 4), publicationMonth: date.slice(5, 7),
      tickerEligible: false, alertEligible: false, developments: [],
      canonicalUrl: url.href, pageUrl: url.href,
      country: source.country || 'Global', region: source.region_tags?.[0] || 'Global',
      source: { name: source.source_name, url: url.href, trustTier: source.trust_tier },
      sources: [{ name: source.source_name, url: url.href, publishedAt: null }]
    }];
  });
}

export function normalizeRepositoryRows({ announcements, sources, topics = [], developments = [],
  topicSources = [], retrievalEvidence = [], statisticalObservations = [], regulatoryDocuments = [], now = Date.now(),
  windowDays = PUBLIC_REPOSITORY_WINDOW_DAYS, allowArchiveMetadata = false, tickerProjection = false, includeUndatedArchive = false }) {
  const byRetrievalAnnouncement = new Map();
  for (const receipt of retrievalEvidence) {
    const list = byRetrievalAnnouncement.get(receipt.announcement_id) || [];
    list.push(receipt);
    byRetrievalAnnouncement.set(receipt.announcement_id, list);
  }
  const byAnnouncement = new Map(topics.map(t => [t.announcement_id,t]));
  const byTopicSources = new Map();
  const byTopicDevelopments = new Map();
  for (const link of topicSources) { if (!byTopicSources.has(link.topic_id)) byTopicSources.set(link.topic_id, []); byTopicSources.get(link.topic_id).push(link); }
  for (const d of developments) { if (!byTopicDevelopments.has(d.topic_id)) byTopicDevelopments.set(d.topic_id, []); byTopicDevelopments.get(d.topic_id).push(d); }
  const bySource = new Map((sources || [])
    .filter(source => source.source_status === 'GREEN')
    .map(source => [source.source_id, source]));
  const announcementsNormalized = (announcements || []).flatMap(row => {
    const source = bySource.get(row.source_id);
    const title = typeof row.title === 'string' ? row.title.trim() : '';
    const summary = typeof row.summary_narration === 'string' ? row.summary_narration.trim() : '';
    const dateOnly = typeof row.publication_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.publication_date);
    const publishedTime = Date.parse(dateOnly ? row.publication_date : row.published_at || '');
    const undated = includeUndatedArchive && !row.publication_date && !row.published_at;
    const metadataOnly = undated || (allowArchiveMetadata && summary.length < 40);
    if (!source || row.publication_status !== 'approved' || (!title || (!includeUndatedArchive && title.length < 12)) ||
        (!metadataOnly && summary.length < 40) || (!undated && !Number.isFinite(publishedTime)) ||
        (windowDays !== null && publishedTime < now - windowDays * 86400000) || publishedTime > now ||
        !isOfficialUrl(row.canonical_url, source.official_url)) return [];
    const published = undated ? null : new Date(publishedTime);
    const sourceDate = published?.toISOString().slice(0, 10) ?? null;
    const sourceInstant = dateOnly ? null : published?.toISOString() ?? null;
    const precision = undated ? 'UNDATED' : dateOnly ? 'DATE_ONLY' : 'EXACT';
    const topic = byAnnouncement.get(row.id);
    const verifiedSources = (byTopicSources.get(topic?.id) || []).filter(link =>
      bySource.has(link.source_id) && isOfficialUrl(link.canonical_url,bySource.get(link.source_id).official_url))
      .map(link => {
        const linked = bySource.get(link.source_id);
        return {name:linked.source_name,url:link.canonical_url,publishedAt:link.source_published_at,
          country:typeof linked.country==='string'?linked.country:null,
          region:Array.isArray(linked.region_tags)&&linked.region_tags[0]?linked.region_tags[0]:null,
          segment:linked.category||null};
      });
    const verifiedDevelopmentIds = new Set((byTopicSources.get(topic?.id) || []).filter(link =>
      bySource.has(link.source_id) && isOfficialUrl(link.canonical_url,bySource.get(link.source_id).official_url))
      .map(link => link.development_id));
    const verifiedDevelopments = (byTopicDevelopments.get(topic?.id) || [])
      .filter(d => verifiedDevelopmentIds.has(d.id) && typeof d.summary === 'string' && d.summary.trim().length >= 120)
      .sort((a,b) => String(a.effective_date).localeCompare(String(b.effective_date)))
      .map(d => ({date:d.effective_date,eventType:d.event_type,summary:d.summary,outcomeStatus:d.outcome_status}));
    const live = !metadataOnly && row.ticker_eligible === true && isWithinLiveWindow(sourceInstant, now);
    const context = [title, summary, ...verifiedDevelopments.map(d => d.summary)].join(' ');
    const legalSettlement = /\bsettlement\b/i.test(context) && /\b(?:allegations|lawsuit|litigation|court|bankruptcy|legal settlement|settlement negotiations)\b/i.test(context) &&
      !/\b(?:stablecoins?|USDC|USDT|blockchain|tokeni[sz](?:ed|ation)|crypto(?:currency)?|digital assets?)\b/i.test(context);
    const topicHeaders = (Array.isArray(row.topic_headers) ? row.topic_headers : [])
      .filter(value => typeof value === 'string' && value.trim())
      .filter(value => !legalSettlement || !/stablecoin|digital.asset|payment.infrastructure/i.test(value));
    if (legalSettlement) topicHeaders.unshift('REGULATORY');
    const categoryId = topicHeaders[0] || 'Payments';
    // This is the recorded source verification time, not an invented retrieval clock.
    const verifiedTimes = (byTopicSources.get(topic?.id) || [])
      .filter(link => link.source_id === row.source_id && link.canonical_url === row.canonical_url)
      .map(link => Date.parse(link.verified_at || '')).filter(time => Number.isFinite(time) && time <= now);
    const sourceVerifiedAt = verifiedTimes.length ? new Date(Math.min(...verifiedTimes)).toISOString() : null;
    const retrievalTimes = (byRetrievalAnnouncement.get(row.id) || [])
      .filter(receipt => receipt.canonical_url === row.canonical_url &&
        Date.parse(receipt.source_published_at || '') === publishedTime)
      .map(receipt => Date.parse(receipt.retrieved_at || ''))
      .filter(time => Number.isFinite(time) && time >= publishedTime && time <= now);
    const retrievedAt = retrievalTimes.length ? new Date(Math.min(...retrievalTimes)).toISOString() : null;
    const labels = { REGULATORY: 'Regulatory Actions', STABLECOINS_DIGITAL_ASSETS: 'Stablecoins & Digital Assets', FRAUD_CYBER_TPRM: 'Fraud, Cybersecurity & Third-Party Risk', AI_AGENTIC_PAYMENTS: 'AI & Agentic Payments', PAYMENT_INFRASTRUCTURE: 'Payment Infrastructure', PAYMENTS: 'Payments', WALLETS: 'Wallets' };
    const category = labels[categoryId] || (/^[A-Z][A-Z_]+$/.test(categoryId) ? categoryId.toLowerCase().split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ') : categoryId);
    return [{
      id: row.id,
      status: 'GPIR_CLASSIFIED',
      contentStatus: verifiedDevelopments.length ? 'CONTENT_VERIFIED' : metadataOnly ? 'APPROVED_METADATA' : 'SOURCE_VERIFIED',
      lifecycleStatus: live ? 'LIVE' : 'HISTORICAL',
      displayLifecycleStatus: live ? 'LIVE' : 'ARCHIVED',
      headline: title,
      title,
      summary: verifiedDevelopments.length
        ? verifiedDevelopments.map(d => d.summary).join(' ').slice(0, 3000)
        : summary,
      developments: verifiedDevelopments,
      category,
      topics: [...new Set(topicHeaders)].slice(0, 12),
      sourceVerifiedAt,
      retrievedAt,
      subcategory: null,
      country: typeof source.country === 'string' ? source.country : null,
      region: Array.isArray(source.region_tags) && source.region_tags[0]
        ? source.region_tags[0] : null,
      publicationDate: sourceDate,
      publishedDate: sourceDate,
      publicationPrecision: precision,
      publishedAt: sourceInstant,
      publicationMonth: sourceDate?.slice(5, 7) ?? null,
      publicationYear: sourceDate?.slice(0, 4) ?? null,
      tickerEligible: tickerProjection ? !metadataOnly && !dateOnly && row.ticker_eligible === true : live,
      canonicalUrl: row.canonical_url,
      pageUrl: row.canonical_url,
      keywords: topic?.keywords || [],
      outcomeStatus: topic?.outcome_status || 'PENDING',
      geography: topic?.geography || null,
      eventId: topic?.id || null,
      sources: [{name:source.source_name,url:row.canonical_url,publishedAt:sourceInstant,publicationDate:sourceDate,publicationPrecision:precision,country:typeof source.country==='string'?source.country:null,region:Array.isArray(source.region_tags)&&source.region_tags[0]?source.region_tags[0]:null,segment:source.category||null}, ...verifiedSources].filter((item,index,all)=>all.findIndex(other=>other.url===item.url)===index).slice(0,4),
      source: {
        name: source.source_name,
        publicationTitle: source.source_name,
        url: row.canonical_url,
        trustTier: source.trust_tier || null,
        category: source.category || null
      }
    }];
  });
  const references = [
    ...normalizeBisReferenceRows({ rows: statisticalObservations, sources }),
    ...normalizeRpwReferenceRows({ rows: statisticalObservations, sources }),
    ...normalizeTechnicalReferenceRows({ rows: statisticalObservations, sources }),
    ...normalizeRegulatoryReferences(regulatoryDocuments, sources, now)
  ];
  if (!references.length) return announcementsNormalized;
  return [...announcementsNormalized, ...references]
    .sort((left, right) => (right.publishedAt || right.publicationDate || '').localeCompare(left.publishedAt || left.publicationDate || '') ||
      String(left.id).localeCompare(String(right.id)));
}

export function filterResearchGeographies(records, geographies) {
  if (!geographies.length) return records;
  const normalize = value => String(value || '').trim().normalize('NFKC').toLowerCase();
  const keys = new Set(geographies.map(normalize));
  return records.filter(record => [record.geography, record.countryCode]
    .some(value => keys.has(normalize(value))));
}

// Taxonomy-assisted retrieval, not dense vectors or an LLM. Exact lexical
// hits retain priority; aliases permit concept matches within entitled records.
export function rankResearchEvidence(records, query, terms, hasGeography, searchMode = 'keyword') {
  const norm = value => String(value || '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const includes = (value, term) => Boolean(norm(term)) && (' ' + norm(value) + ' ').includes(' ' + norm(term) + ' ');
  const concepts = searchMode === 'concept' ? TOPIC_TAXONOMY.filter(topic =>
    [topic.label, ...topic.aliases].some(alias => includes(query, alias))) : [];
  return records.map(record => {
    const title = String(record.title || '').toLowerCase();
    const normalize = value => String(value || '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const content = normalize([title, record.summary].filter(Boolean).join(' '));
    const matches = (value, term) => Boolean(normalize(term)) && (' ' + normalize(value) + ' ').includes(' ' + normalize(term) + ' ');
    const score = (!query && !terms.length && hasGeography ? 1 : 0) +
      (query && matches(content, query) ? 10 : 0) +
      terms.reduce((sum, term) => sum + (matches(title, term) ? 3 : matches(content, term) ? 1 : 0), 0);
    const conceptScore = concepts.reduce((sum, topic) => sum +
      ([topic.label, ...topic.aliases].some(alias => includes(
        [record.title, record.summary, record.category, ...(record.topics || [])].join(' '), alias)) ? 1 : 0), 0);
    return { record, score: score * 100 + Math.min(conceptScore, 99) };
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score).map(item => item.record);
}

async function loadRepositoryEvidence({ fetchImpl, config, requestNow, history, collection, askView }) {
  const headers = new Headers();
  headers.set('apikey', config.key);
  headers.set('authorization', `Bearer ${config.key}`);
  const signal = AbortSignal.timeout(25_000);
  // Read each projection in stable, bounded PostgREST pages. A failed page fails
  // the load instead of turning a partial archive into an authoritative result.
  async function allRows(table, query) {
    const results = [];
    for (let page = 0; page < 100; page++) {
      const params = new URLSearchParams({ ...query, limit: '1000', offset: String(page * 1000) });
      const batch = await jsonFetch(fetchImpl, `${config.url}/rest/v1/${table}?${params}`, headers, signal);
      results.push(...batch);
      if (batch.length < 1000) return results;
    }
    throw new Error('EVIDENCE_PAGE_LIMIT');
  }
  const technical = collection === 'technical';
  const statistics = collection === 'statistics';
  const referencesOnly = technical || statistics;
  const referenceIds = statistics ? [BIS_SOURCE_ID, RPW_SOURCE_ID]
    : technical ? Object.keys(TECHNICAL_SOURCES).filter(id => id !== HYPERSWITCH_SOURCE_ID)
    : REFERENCE_SOURCE_IDS;
  const reads = {
    announcements: referencesOnly ? Promise.resolve([]) : allRows('global_announcements', {
        select: 'id,source_id,title,summary_narration,canonical_url,published_at,publication_date,ticker_eligible,topic_headers,publication_status',
        publication_status: 'eq.approved',
        ...(history ? {} : { published_at: `gte.${new Date(requestNow - PUBLIC_REPOSITORY_WINDOW_MS).toISOString()}` }),
        order: 'gpir_archive_sort_at.desc.nullslast,id.asc'
      }),
    sources: allRows('source_registry', {
        select: 'source_id,source_name,official_url,source_status,country,region_tags,category,trust_tier',
        source_status: 'eq.GREEN', order: 'source_id.asc'
      }),
    topics: referencesOnly ? Promise.resolve([]) : allRows('gpir_intelligence_topics', {
        select: 'id,announcement_id,keywords,outcome_status,geography', order: 'id.asc'
      }),
    developments: referencesOnly ? Promise.resolve([]) : allRows('gpir_intelligence_developments', {
        select: 'id,topic_id,event_type,effective_date,summary,outcome_status', order: 'id.asc'
      }),
    topicSources: referencesOnly ? Promise.resolve([]) : allRows('gpir_intelligence_topic_sources', {
        select: 'topic_id,development_id,source_id,canonical_url,source_published_at,verified_at',
        order: 'topic_id.asc,development_id.asc,source_id.asc,canonical_url.asc'
      }),
    statisticalObservations: history && collection !== 'announcements' ? allRows('intelligence_raw_ingestion', {
        select: 'id,source_id,raw_title,canonical_url,source_published_at,ingestion_status,metadata',
        source_id: `in.(${referenceIds.join(',')})`,
        ingestion_status: 'eq.PROCESSED', order: 'discovered_at.desc,id.asc'
      }) : Promise.resolve([]),
    regulatoryDocuments: history && !referencesOnly && (askView || !collection) ? allRows('gpir_regulatory_documents', {
        select: 'id,source_id,canonical_url,document_kind,publication_date,published_at,publication_precision,content_sha256,validation_state,metadata',
        validation_state: 'eq.VALIDATED', 'metadata->>reader_reference': 'eq.true',
        publication_precision: 'eq.DATE_ONLY', order: 'publication_date.desc,id.asc'
      }) : Promise.resolve([])
  };
  const settled = await Promise.allSettled(Object.values(reads));
  if (!askView && settled.some(result => result.status === 'rejected'))
    throw new Error('REPOSITORY_UNAVAILABLE');
  const values = {};
  const loadErrors = {};
  for (const [index, [name]] of Object.entries(reads).entries()) {
    const result = settled[index];
    if (result.status === 'fulfilled') values[name] = result.value;
    else {
      values[name] = [];
      loadErrors[name] = 'SOURCE_READ_FAILED';
    }
  }
  // Optional relationship/history reads fail independently; available records
  // continue to the layered retriever with explicit source-read status.
  const retrievalEvidence = [];
  return { ...values, retrievalEvidence, loadErrors };
}

// Research filters use original publication dates, never ingestion dates.
function researchPeriod(record) {
  const date = record.publicationDate;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return [];
  const month = Number(date.slice(5, 7));
  if (month < 1 || month > 12) return [];
  return [date.slice(0, 4), date.slice(0, 7), date.slice(0, 4) + '-Q' + Math.ceil(month / 3)];
}

async function loadDraftResearchRecords(config, fetchImpl) {
  if (!config) return [];
  const params = new URLSearchParams({
    select: 'content_hash,document_identity,source_title,source_url,publication_date,format,extraction_method,metadata,content,citation_complete,created_at',
    visibility: 'eq.DRAFT_ONLY',
    order: 'created_at.desc',
    limit: '25'
  });
  const headers = new Headers();
  headers.set('apikey', config.key);
  headers.set('authorization', `Bearer ${config.key}`);
  try {
    const response = await fetchImpl(`${config.url}/rest/v1/gpir_research_drafts?${params}`, {
      headers,
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) return [];
    const rows = await response.json();
    if (!Array.isArray(rows)) return [];
    return rows.filter(row => row && typeof row.content_hash === 'string' &&
      row.content_hash.length === 64 && row.citation_complete === true &&
      typeof row.source_title === 'string' && row.source_title.trim() &&
      typeof row.source_url === 'string' && typeof row.publication_date === 'string').map(row => ({
        id: row.content_hash,
        dataClass: 'RESEARCH_DRAFT',
        title: row.source_title,
        summary: typeof row.content === 'string' ? row.content.slice(0, 900) : '',
        canonicalUrl: typeof row.source_url === 'string' ? row.source_url : null,
        publishedAt: typeof row.publication_date === 'string'
          ? `${row.publication_date}T00:00:00Z` : null,
        publicationDate: typeof row.publication_date === 'string' ? row.publication_date : null,
        publicationPrecision: typeof row.publication_date === 'string' ? 'DATE_ONLY' : null,
        topics: ['payments', 'research'],
        keywords: ['payments', 'research'],
        source: typeof row.source_url === 'string'
          ? { name: 'Authorized draft research', url: row.source_url } : null,
        draftOnly: true,
        citationComplete: true
      }));
  } catch {
    return [];
  }
}

// Only query the already-approved, entitled result page by its canonical IDs.
// Never disclose audit payloads, raw page excerpts, or non-published candidates.
async function loadPdfCitations(records, config, fetchImpl) {
  const eligible = records.filter(record => !record.dataClass &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(record.id));
  if (!eligible.length) return records;
  if (!config) throw Error('RESEARCH_EVIDENCE_UNAVAILABLE');
  const params = new URLSearchParams({
    select: 'announcement_id,canonical_url,decision,pdf_evidence:validation_payload->pdf_evidence,document_evidence:validation_payload->document_evidence,binary_evidence:validation_payload->binary_evidence,source_verified:validation_payload->source_verified,canonical_verified:validation_payload->canonical_verified,timestamp_verified:validation_payload->timestamp_verified,content_verified:validation_payload->content_verified,summary_grounded:validation_payload->summary_grounded',
    announcement_id: 'in.(' + eligible.map(record => record.id).join(',') + ')',
    decision: 'eq.PUBLISHED', limit: String(eligible.length)
  });
  const headers = new Headers();
  headers.set('apikey', config.key);
  headers.set('authorization', 'Bearer ' + config.key);
  const audit = await jsonFetch(fetchImpl, config.url + '/rest/v1/intelligence_publication_audits?' + params,
    headers, AbortSignal.timeout(3000));
  const byId = new Map(audit.map(row => [row.announcement_id, row]));
  return records.map(record => {
    const row = byId.get(record.id);
    const doc = row?.document_evidence;
    if (doc && row.decision === 'PUBLISHED' && row.canonical_url === record.canonicalUrl &&
        ['source_verified','canonical_verified','timestamp_verified','content_verified','summary_grounded'].every(key => row[key] === true) &&
        doc.retrieved_url === record.canonicalUrl && doc.publication_date === record.publicationDate &&
        /^[0-9a-f]{64}$/i.test(doc.sha256 || '') &&
        ((doc.format === 'DOCX' && doc.date_locator === 'word/document.xml') ||
         (doc.format === 'XLSX' && /^xl\/worksheets\/sheet[1-9]\d*\.xml$/.test(doc.date_locator)) ||
         (doc.format === 'PPTX' && /^ppt\/slides\/slide[1-9]\d*\.xml$/.test(doc.date_locator)) ||
         (['TXT','VTT','SRT'].includes(doc.format) && doc.date_locator === 'text'))) {
      return {...record, documentEvidence: { format: doc.format, sha256: doc.sha256,
        publicationDateLocator: doc.date_locator, publicationDateCitation: record.canonicalUrl }};
    }
    const media=row?.binary_evidence;
    if(media && row.decision==='PUBLISHED' && row.canonical_url===record.canonicalUrl &&
        ['source_verified','canonical_verified','timestamp_verified','content_verified','summary_grounded'].every(key=>row[key]===true) &&
        media.verified_parent_url===record.canonicalUrl && media.publication_date===record.publicationDate &&
        media.method==='INDEPENDENT_LINK_DATE_AND_TEXT_MATCH' && /^[0-9a-f]{64}$/.test(media.sha256||'') &&
        officialBinaryUrl(media.original_url,record.canonicalUrl)===media.original_url) {
      return {...record,documentEvidence:{format:'MEDIA_PARENT',sha256:media.sha256,
        publicationDateCitation:record.canonicalUrl,originalMediaCitation:media.original_url}};
    }
    const pdf = row?.pdf_evidence;
    if (!pdf || row.decision !== 'PUBLISHED' || row.canonical_url !== record.canonicalUrl ||
        !['source_verified','canonical_verified','timestamp_verified','content_verified','summary_grounded'].every(key => row[key] === true) ||
        pdf.retrieved_url !== record.canonicalUrl || pdf.publication_date !== record.publicationDate ||
        !/^[0-9a-f]{64}$/i.test(pdf.sha256 || '') || !Number.isInteger(pdf.date_page) ||
        pdf.date_page < 1 || pdf.date_page > 20 || !Array.isArray(pdf.pages) ||
        !pdf.pages.some(page => page.page === pdf.date_page)) return record;
    // This page proves the document date, not every assertion in the summary.
    const citation = new URL(record.canonicalUrl);
    citation.hash = 'page=' + pdf.date_page;
    return {...record, documentEvidence: { format: 'PDF', sha256: pdf.sha256,
      publicationDatePage: pdf.date_page, publicationDateCitation: citation.href }};
  });
}

export function createPublicIntelligenceHandler({ env, fetchImpl = fetch,
  retrieveEvidence = async ({ records, query, terms, geographies, searchMode }) =>
    rankResearchEvidence(filterResearchGeographies(records, geographies), query, terms, geographies.length > 0, searchMode),
  loadRows = null, now = () => Date.now(), entitlement = null }) {
  // Cache evidence before entitlement, query filtering and time-dependent
  // lifecycle projection. Keep the live relay on its independent fresh read.
  const historicalEvidence = new Map();
  function coalesceHistory(key, load) {
    const cached = historicalEvidence.get(key);
    if (cached && cached.expiresAt > now()) return cached.promise;
    const entry = { expiresAt: Infinity, promise: load() };
    historicalEvidence.set(key, entry);
    entry.promise.then(
      rows => {
        if (Object.keys(rows?.loadErrors || {}).length) {
          if (historicalEvidence.get(key) === entry) historicalEvidence.delete(key);
          return;
        }
        entry.expiresAt = now() + HISTORY_EVIDENCE_TTL_MS;
      },
      () => { if (historicalEvidence.get(key) === entry) historicalEvidence.delete(key); }
    );
    return entry.promise;
  }
  return async function handle(request) {
    const origin = request.headers.get('origin');
    if (origin && !allowedOrigins().has(origin))
      return response(403, { status: 'ERROR', code: 'ORIGIN_NOT_ALLOWED' }, null, env);
    if (request.method === 'OPTIONS') return response(204, {}, origin, env);
    if (isGpirMcpOAuthRequest(request) && !(await confirmedAdminWebSession(request))) return response(403, { status: 'ERROR', code: 'MCP_GATEWAY_REQUIRED' }, origin, env, { private: true });
    if (request.method !== 'GET')
      return response(405, { status: 'ERROR', code: 'METHOD_NOT_ALLOWED' }, origin, env);
    const config = configuration(env);
    if (!config && !loadRows)
      return response(503, { status: 'ERROR', code: 'REPOSITORY_CONFIGURATION_REQUIRED' }, origin, env);
    const requestUrl = new URL(request.url);
    const queryText = String(requestUrl.searchParams.get('q') || '').trim().toLowerCase().slice(0, 120);
    const corridor = String(requestUrl.searchParams.get('corridor') || '').trim().slice(0, 120) || null;
    const limit = Math.max(1, Math.min(1000, Number(requestUrl.searchParams.get('limit')) || 50));
    const offset = Math.max(0, Math.min(50000, Number(requestUrl.searchParams.get('offset')) || 0));
    const requestNow = now();
    const topicContext = String(requestUrl.searchParams.get('topicContext') || '').trim();
    const relayView = requestUrl.searchParams.get('view') === 'relay';
    const askView = requestUrl.searchParams.get('view') === 'ask';
    const archiveView = askView && requestUrl.searchParams.get('surface') === 'archive';
    const rankedAsk = !archiveView && askView && requestUrl.searchParams.get('match') === 'ranked';
    const askTerms = rankedAsk ? [...new Set(requestUrl.searchParams.getAll('term'))] : [];
    const askGeographies = rankedAsk ? [...new Set(requestUrl.searchParams.getAll('geo'))] : [];
    const periods = [...new Set(requestUrl.searchParams.getAll('period'))];
    const researchTopics = [...new Set(requestUrl.searchParams.getAll('researchTopic'))];
    const documentEvidence = requestUrl.searchParams.get('documentEvidence');
    const searchMode = requestUrl.searchParams.get('searchMode');
    if (searchMode !== null && (!rankedAsk || !['keyword','concept'].includes(searchMode)))
      return response(400, {status:'ERROR', code:'INVALID_SEARCH_MODE'}, origin, env, {private:true});
    const researchRequested = periods.length || researchTopics.length || documentEvidence !== null;
    if (researchRequested && (!askView || archiveView || relayView || periods.length > 8 ||
        periods.some(value => !/^\d{4}(?:-Q[1-4]|-(?:0[1-9]|1[0-2]))?$/.test(value)) ||
        researchTopics.length > 8 || researchTopics.some(value => !value.trim() || value.length > 100 || /[<>\x00-\x1f]/.test(value)) ||
        (documentEvidence !== null && documentEvidence !== '1') || (documentEvidence && limit > 25)))
      return response(400, {status:'ERROR', code:'INVALID_RESEARCH_FILTER'}, origin, env, {private:true});
    if (rankedAsk && (askTerms.length > 3 ||
        askTerms.some(term => !/^[a-z0-9]{3,32}$/.test(term)) ||
        askGeographies.length > 3 || askGeographies.some(value => !value.trim() ||
          value.length > 80 || /[<>\u0000-\u001f\u007f]/u.test(value))))
      return response(400, { status: 'ERROR', code: 'INVALID_ASK_TERMS' }, origin, env, { private: true });
    if (corridor && (!rankedAsk || /[<>\u0000-\u001f\u007f-\u009f]/u.test(corridor)))
      return response(400, { status: 'ERROR', code: 'INVALID_CORRIDOR' }, origin, env, { private: true });
    if (askView && topicContext) return response(400, { status: 'ERROR', code: 'INVALID_ASK_CONTEXT' }, origin, env, { private: true });
    const history = askView || requestUrl.searchParams.get('scope') === 'history' || Boolean(topicContext);
    const requestedCollection = requestUrl.searchParams.get('collection');
    const collection = askView && !requestedCollection ? 'announcements' : requestedCollection;
    if (collection && (!history || !['announcements', 'technical', 'statistics'].includes(collection)))
      return response(400, { status: 'ERROR', code: 'INVALID_COLLECTION' }, origin, env);
    const date = requestUrl.searchParams.get('date');
    const year = requestUrl.searchParams.get('year');
    const lifecycle = requestUrl.searchParams.get('lifecycle');
    const category = String(requestUrl.searchParams.get('category') || '').trim().toLowerCase().slice(0,100);
    const day = String(requestUrl.searchParams.get('day') || '').trim().toLowerCase();
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return response(400,{status:'ERROR',code:'INVALID_DATE'},origin,env);
    if (year && !/^\d{4}$/.test(year)) return response(400,{status:'ERROR',code:'INVALID_YEAR'},origin,env);
    if (day && !['monday','tuesday','wednesday','thursday','friday','saturday','sunday'].includes(day)) return response(400,{status:'ERROR',code:'INVALID_DAY'},origin,env);
    if (lifecycle && !['LIVE','ARCHIVED'].includes(lifecycle)) return response(400,{status:'ERROR',code:'INVALID_LIFECYCLE'},origin,env);
    if (topicContext && !/^[A-Za-z0-9._:-]{1,120}$/.test(topicContext))
      return response(400, { status: 'ERROR', code: 'INVALID_TOPIC_CONTEXT' }, origin, env, { private: true });
    let askFullAccess = false;
    if (topicContext || askView) {
      // Enhanced topic intelligence is subscriber-only and decided on the server for every
      // request, before any repository data is read.
      const accessToken = /^Bearer\s+([^\s]+)$/i.exec(request.headers.get('authorization') || '')?.[1] || null;
      const access = entitlement
        ? await entitlement({ accessToken, now: requestNow })
        : config ? await resolveSubscriberAccess({ fetchImpl, supabaseUrl: config.url, serviceKey: config.key,
          accessToken, now: requestNow, adminReaderId: env.GPIR_ADMIN_READER_ID }) : { decision: 'ERROR' };
      askFullAccess = access.decision === 'ALLOW';
      if (!askView && access.decision === 'UNAUTHENTICATED')
        return response(401, { status: 'ERROR', code: access.reason || 'SESSION_REQUIRED' }, origin, env, { private: true });
      if (!askView && access.decision === 'DENY')
        return response(403, { status: 'DENY', code: 'SUBSCRIPTION_REQUIRED' }, origin, env, { private: true });
      if ((!askView && access.decision !== 'ALLOW') || access.decision === 'ERROR')
        return response(503, { status: 'ERROR', code: 'ENTITLEMENT_UNAVAILABLE' }, origin, env, { private: true });
    }
    // M40: exact server-side aggregates and bounded records; no repository-wide JS scan.
    // Both views use one RPC contract, so dashboard totals and Smart Card pages cannot drift.
    const m40View = requestUrl.searchParams.get('view');
    if (m40View === 'cards' || m40View === 'aggregate' || m40View === 'history-records' || m40View === 'history-cursor') {
      if (!config) return response(503, { status: 'ERROR', code: 'REPOSITORY_CONFIGURATION_REQUIRED' }, origin, env);
      const kind = requestUrl.searchParams.get('kind') || 'announcements';
      const topics = requestUrl.searchParams.getAll('topic');
      const themes = requestUrl.searchParams.getAll('theme');
      const categories = requestUrl.searchParams.getAll('category');
      const region = requestUrl.searchParams.get('region') || null;
      const query = String(requestUrl.searchParams.get('q') || '').trim() || null;
      let start = requestUrl.searchParams.get('start') || null;
      let end = requestUrl.searchParams.get('end') || null;
      const from = requestUrl.searchParams.get('from');
      const to = requestUrl.searchParams.get('to');
      if (!start && /^\d{4}-\d{2}-\d{2}$/.test(from || '')) start = `${from}T00:00:00.000Z`;
      if (!end && /^\d{4}-\d{2}-\d{2}$/.test(to || '')) end = new Date(Date.parse(`${to}T00:00:00.000Z`) + 86400000).toISOString();
      const rawLimit = Number(requestUrl.searchParams.get('limit') || 25);
      const rawOffset = Number(requestUrl.searchParams.get('offset') || 0);
      const validTimestamp = value => value === null || (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)));
      const safeList = (values, maximum) => values.length <= maximum && values.every(value =>
        value && value.length <= 120 && !/[<>\u0000-\u001f\u007f-\u009f]/.test(value));
      if (!['announcements','statistics'].includes(kind) || !safeList(topics,24) ||
          !safeList(themes,12) || !safeList(categories,24) ||
          topics.some(value => !M40_TOPIC_IDS.includes(value)) ||
          themes.some(value => !M40_THEME_IDS.includes(value)) ||
          (region && !M40_REGION_IDS.includes(region)) ||
          (query && (query.length > 120 || /[<>\u0000-\u001f\u007f-\u009f]/.test(query))) ||
          !validTimestamp(start) || !validTimestamp(end) ||
          (start && end && Date.parse(start) >= Date.parse(end)) ||
          !Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100 ||
          !Number.isInteger(rawOffset) || rawOffset < 0 || rawOffset > 1000000 ||
          (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) || (to && !/^\d{4}-\d{2}-\d{2}$/.test(to)))
        return response(400,{status:'ERROR',code:m40View === 'cards' ? 'INVALID_CARD_FILTER' : 'INVALID_AGGREGATE_FILTER'},origin,env);
      if ((m40View === 'history-records' || m40View === 'history-cursor') && kind !== 'announcements')
        return response(400,{status:'ERROR',code:'INVALID_HISTORY_KIND'},origin,env);
      const afterTime = requestUrl.searchParams.get('afterTime');
      const afterId = requestUrl.searchParams.get('afterId');
      // PostgreSQL cursor keys may retain microseconds and an explicit offset.
      const cursorTimeValid = afterTime && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(afterTime) && Number.isFinite(Date.parse(afterTime));
      if (m40View === 'history-cursor' && ((afterTime === null) !== (afterId === null) ||
          (afterTime !== null && (!cursorTimeValid || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(afterId)))))
        return response(400,{status:'ERROR',code:'INVALID_HISTORY_CURSOR'},origin,env);
      try {
        const headers = new Headers();
        headers.set('apikey', config.key);
        headers.set('authorization', `Bearer ${config.key}`);
        headers.set('content-type', 'application/json');
        headers.set('accept', 'application/json');
        // M40 opt-in POC: only the unfiltered announcement aggregate is snapshot-eligible.
        // No automatic refresh/invalidation exists yet: disabled by default and never deployed
        // until a governed refresh path and freshness acceptance are independently verified.
        if (env.M40_SNAPSHOT_READ_ENABLED === 'true' && m40View === 'aggregate' &&
            kind === 'announcements' && !topics.length && !themes.length &&
            !categories.length && !region && !query && !start && !end) {
          try {
            const snapshotResponse = await fetchImpl(
              `${config.url}/rest/v1/rpc/gpir_m40_read_dashboard_snapshot_v1`, {
                method:'POST',headers,body:JSON.stringify({p_max_age:'30 seconds'})
              });
            if (snapshotResponse.ok) {
              const snapshot = await snapshotResponse.json();
              const required = ['categories','topics','themes','primaryThemes','regions','daily',
                'weekly','monthly','dailyThemes','weeklyThemes','regionThemes'];
              if (snapshot?.status === 'OK' && snapshot.kind === kind &&
                  Number.isInteger(snapshot.total) && required.every(key =>
                    snapshot[key] && typeof snapshot[key] === 'object' && !Array.isArray(snapshot[key]))) {
                const pageResponse = await fetchImpl(
                  `${config.url}/rest/v1/rpc/gpir_m40_repository_records_v1`, {
                    method:'POST',headers,body:JSON.stringify({
                      p_kind:kind,p_topics:null,p_themes:null,p_categories:null,
                      p_region:null,p_query:null,p_start:null,p_end:null,
                      p_limit:rawLimit,p_offset:rawOffset
                    })
                  });
                if (pageResponse.ok) {
                  const page = await pageResponse.json();
                  if (page?.status === 'OK' && page.kind === kind &&
                      Array.isArray(page.records) && page.limit === rawLimit &&
                      page.offset === rawOffset && typeof page.hasMore === 'boolean') {
                    return response(200,{
                      ...snapshot,limit:rawLimit,offset:rawOffset,
                      hasMore:rawOffset + rawLimit < snapshot.total,
                      nextOffset:rawOffset + rawLimit < snapshot.total ? rawOffset + rawLimit : null,
                      records:page.records,generatedAt:new Date(requestNow).toISOString()
                    },origin,env,{private:true});
                  }
                }
              }
            }
          } catch {
            // Snapshot failures must never bypass the exact governed RPC.
          }
        }
        const rpcName = m40View === 'history-cursor' ? 'gpir_m40_repository_cursor_v1' :
          m40View === 'history-records' ? 'gpir_m40_repository_records_v1' : 'gpir_m40_repository_query_v2';
        const result = await fetchImpl(`${config.url}/rest/v1/rpc/${rpcName}`, {
          method:'POST', headers, body:JSON.stringify({
            p_kind:kind,p_topics:topics.length ? topics : null,
            p_themes:themes.length ? themes : null,p_categories:categories.length ? categories : null,
            p_region:region,p_query:query,p_start:start,p_end:end,p_limit:rawLimit,
            ...(m40View === 'history-cursor' ? {p_after_time:afterTime,p_after_id:afterId} : {p_offset:rawOffset})
          })
        });
        if (!result.ok) throw new Error('M40_RPC_UNAVAILABLE');
        const data = await result.json();
        const objects = ['categories','topics','themes','primaryThemes','regions','daily','weekly','monthly','dailyThemes','weeklyThemes','regionThemes'];
        if (data?.status !== 'OK' || data.kind !== kind || !Array.isArray(data.records) ||
            (!['history-records','history-cursor'].includes(m40View) && !Number.isInteger(data.total)) ||
            !Number.isInteger(data.limit) || (m40View !== 'history-cursor' && !Number.isInteger(data.offset)) ||
            typeof data.hasMore !== 'boolean' ||
            (!['history-records','history-cursor'].includes(m40View) && objects.some(key => !data[key] || typeof data[key] !== 'object' || Array.isArray(data[key]))))
          throw new Error('M40_CONTRACT_INVALID');
        return response(200,{...data,generatedAt:new Date(requestNow).toISOString()},origin,env,{private:true});
      } catch {
        return response(503,{status:'ERROR',code:m40View === 'cards' ? 'CARDS_UNAVAILABLE' : ['history-records','history-cursor'].includes(m40View) ? 'HISTORY_UNAVAILABLE' : 'AGGREGATE_UNAVAILABLE'},origin,env);
      }
    }
    try {
      let rows;
      if (loadRows) rows = await loadRows();
      else if (relayView) rows = await loadLiveRelayRows({ fetchImpl, config, now: requestNow });
      else {
        const load = () => loadRepositoryEvidence({ fetchImpl, config, requestNow, history, collection, askView: askView && !archiveView });
        const knownCollection = ['', 'announcements', 'technical', 'statistics'].includes(collection || '');
        rows = history && knownCollection
          ? await coalesceHistory(askView && !archiveView && collection === 'announcements' ? 'ask' : collection || 'archive', load)
          : await load();
      }
      let records = normalizeRepositoryRows({ ...rows, now: requestNow,
        windowDays: history ? null : PUBLIC_REPOSITORY_WINDOW_DAYS,
        allowArchiveMetadata: history && (!askView || archiveView) && !topicContext, tickerProjection: relayView,
        includeUndatedArchive: archiveView && collection === 'announcements' });
      if (askView && !records.length && Object.keys(rows.loadErrors || {}).length)
        return response(503, { status: 'ERROR', code: 'REPOSITORY_PARTIALLY_UNAVAILABLE' }, origin, env, { private: true });
      if (topicContext) {
        const context = buildTopicContext(records.find(record => record.id === topicContext) || { id: null }, records, requestNow);
        return context
          ? response(200, { status: 'OK', context, generatedAt: new Date(requestNow).toISOString() }, origin, env, { private: true })
          : response(404, { status: 'ERROR', code: 'TOPIC_NOT_FOUND' }, origin, env, { private: true });
      }
      if (relayView) {
        // Group before classifying freshness. Corroboration cannot renew the original clock.
        const groupedItems = groupRelayItems(records.filter(record => !record.dataClass && record.publicationPrecision !== 'DATE_ONLY')
          .map(record => ({ ...record, topic: classifyDevelopment(record) })))
          .flatMap(item => {
            const freshness = tickerFreshness(item.publishedAt, requestNow);
            if (!item.tickerEligible || !freshness || freshness === 'HISTORICAL') return [];
            return [{ ...item, freshness, freshnessLabel: TICKER_LABELS[freshness] }];
          });
        const items = prioritizeRelay(groupedItems, requestNow);
        return response(200, { status: 'OK', view: 'relay', windowHours: TICKER_WINDOW_HOURS, total: items.length, items,
          generatedAt: new Date(requestNow).toISOString() }, origin, env);
      }
      if (collection === 'announcements') records = records.filter(record =>
        !record.dataClass || (askView && !archiveView && record.dataClass === 'REGULATORY_REFERENCE'));
      if (collection === 'technical') records = records.filter(record => record.dataClass === 'TECHNICAL_REFERENCE');
      if (collection === 'statistics') records = records.filter(record => record.dataClass === 'STATISTICAL_REFERENCE');
      if (askView && !askFullAccess) {
        // Choose a deterministic subset before filters or pagination so queries
        // cannot expose different private records by changing their parameters.
        records = records.slice(0, Math.floor(records.length / 10));
      } else if (askView && askFullAccess && rankedAsk && env.GPIR_RESEARCH_DRAFT_READ_ENABLED === 'true') {
        const draftRecords = await loadDraftResearchRecords(config, fetchImpl);
        if (draftRecords.length) records = [...records, ...draftRecords];
      }
      if (periods.length) records = records.filter(record => researchPeriod(record).some(period => periods.includes(period)));
      if (researchTopics.length) {
        const normalize = value => String(value || '').normalize('NFKC').trim().toLowerCase();
        const requested = new Set(researchTopics.map(normalize));
        records = records.filter(record => [record.category, ...(record.topics || [])].some(topic => requested.has(normalize(topic))));
      }
      if (date) records = records.filter(record=>record.publicationDate===date);
      if (year) records = records.filter(record=>record.publicationYear===year);
      if (lifecycle) records = records.filter(record=>record.displayLifecycleStatus===lifecycle);
      if (category) records = records.filter(record=>record.category.toLowerCase()===category);
      if (day) records = records.filter(record=>new Intl.DateTimeFormat('en-US',{weekday:'long',timeZone:'UTC'}).format(new Date(record.publishedAt || record.publicationDate)).toLowerCase()===day);
      let askResponse = null;
      if (rankedAsk && (queryText || askTerms.length || askGeographies.length || !researchRequested)) {
        const retrieved = await retrieveEvidence({
          records, query: queryText, terms: askTerms, geographies: askGeographies,
          searchMode: searchMode || 'keyword', corridor, now: requestNow,
          dataErrors: rows.loadErrors || {}
        });
        if (Array.isArray(retrieved)) records = retrieved;
        else {
          records = Array.isArray(retrieved?.records) ? retrieved.records : [];
          askResponse = synthesizeAskResponse(retrieved, { now: requestNow });
        }
      } else if (queryText) records = records.filter(record => [
        record.title, record.summary, record.category, record.source?.name
      ].filter(Boolean).join(' ').toLowerCase().includes(queryText));
      const total = records.length;
      records = records.slice(offset, offset + limit);
      let documentEvidenceStatus;
      if (documentEvidence) {
        // Guests retain their existing summary preview; no audit lookup.
        documentEvidenceStatus = askFullAccess ? 'AVAILABLE' : 'SUBSCRIPTION_REQUIRED';
        if (askFullAccess) {
          try { records = await loadPdfCitations(records, config, fetchImpl); }
          catch { documentEvidenceStatus = 'UNAVAILABLE'; }
        }
      }
      return response(200, {
        status: 'OK', ...(askView && { access: askFullAccess ? 'full' : 'preview' }),
        ...(rankedAsk && { match: 'ranked' }), ...(searchMode && {searchMode}), ...(researchRequested && { researchFilters: { periods, topics: researchTopics }, ...(documentEvidence && { documentEvidenceStatus }) }), collection, source: history && collection !== 'announcements' ? 'global_announcements+verified_reference_history' : 'global_announcements', total, limit, offset,
        windowDays: history ? null : PUBLIC_REPOSITORY_WINDOW_DAYS,
        scope: history ? 'history' : 'recent',
        records, ...(askResponse && { askResponse }), generatedAt: new Date(requestNow).toISOString()
      }, origin, env, { private: askView });
    } catch {
      return response(503, { status: 'ERROR', code: 'REPOSITORY_UNAVAILABLE' }, origin, env,
        { private: askView || Boolean(topicContext) });
    }
  };
}
