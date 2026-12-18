import { TOPIC_TAXONOMY } from './gpir-topic-intelligence.mjs';
const BIS_API_ORIGIN = 'https://stats.bis.org';
export const BIS_TERMS_URL = 'https://data.bis.org/help/legal';
export const GDELT_ENDPOINT = 'https://api.gdeltproject.org/api/v2/doc/doc';

export const GITHUB_TECHNICAL_SOURCES = Object.freeze({
  'MOJALOOP-OSS-001': Object.freeze({ provider: 'MOJALOOP', repository: 'mojaloop/helm', organization: 'mojaloop', topic: 'Payment infrastructure', product: 'Mojaloop', changeRepository: 'mojaloop/mojaloop-specification', changePath: '', specificationUrl: 'https://github.com/mojaloop/mojaloop-specification', documentationUrl: 'https://docs.mojaloop.io/' }),
  'HYPERSWITCH-OSS-001': Object.freeze({ provider: 'HYPERSWITCH', repository: 'juspay/hyperswitch', organization: 'juspay', topic: 'Payment orchestration', product: 'Hyperswitch', changeRepository: 'juspay/hyperswitch', changePath: 'crates/router/src/connector', specificationUrl: 'https://github.com/juspay/hyperswitch/tree/main/crates/router/src/connector', documentationUrl: 'https://github.com/juspay/hyperswitch-docs/tree/main/integration-guide/workflows/intelligent-routing' })
});

function technicalSource(id) {
  if (!Object.hasOwn(GITHUB_TECHNICAL_SOURCES, id)) throw new Error('UNAPPROVED_GITHUB_TECHNICAL_SOURCE');
  return GITHUB_TECHNICAL_SOURCES[id];
}

function validGithubDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value || '') && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

function githubRecordUrl(value, path) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.host === 'github.com' && !url.username && !url.password && !url.search && !url.hash && decodeURIComponent(url.pathname) === path;
  } catch { return false; }
}

export function buildGithubReleasesUrl(id, { page = 1, perPage = 100 } = {}) {
  const config = technicalSource(id);
  if (!Number.isInteger(page) || page < 1 || page > 3 || !Number.isInteger(perPage) || perPage < 1 || perPage > 100) throw new Error('GITHUB_RELEASE_WINDOW_INVALID');
  const url = new URL(`https://api.github.com/repos/${config.repository}/releases`);
  url.searchParams.set('page', page);
  url.searchParams.set('per_page', perPage);
  return url.toString();
}

export function parseGithubReleaseHistory(payload, id, { since, until, maxRecords = 100 } = {}) {
  const config = technicalSource(id);
  if (!Array.isArray(payload) || !validGithubDate(since) || !validGithubDate(until) || since > until || !Number.isInteger(maxRecords) || maxRecords < 1 || maxRecords > 300) throw new Error('GITHUB_RELEASE_HISTORY_INPUT_INVALID');
  const seen = new Set();
  return payload.flatMap(item => {
    const tag = String(item?.tag_name || '').trim(), publishedAt = String(item?.published_at || '');
    if (item?.draft || item?.prerelease || /snapshot|alpha|beta|(?:^|[-.])rc\d*(?:$|[-.])/i.test(tag) || !tag || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(publishedAt) || !validGithubDate(publishedAt.slice(0, 10)) || Number.isNaN(Date.parse(publishedAt)) || publishedAt.slice(0, 10) < since || publishedAt.slice(0, 10) > until || !githubRecordUrl(item?.html_url, `/${config.repository}/releases/tag/${tag}`) || seen.has(tag)) return [];
    seen.add(tag);
    return [{ sourceId: id, provider: config.provider, product: config.product, repository: config.repository, topic: config.topic, tag, name: String(item.name || tag).slice(0, 400), publishedAt, url: item.html_url, body: String(item.body || '').slice(0, 20000), specificationUrl: config.specificationUrl, documentationUrl: config.documentationUrl }];
  }).sort((left, right) => left.publishedAt.localeCompare(right.publishedAt)).slice(0, maxRecords);
}

export function buildGithubChangesUrl(id, { since, until, page = 1, perPage = 100 } = {}) {
  const config = technicalSource(id);
  if (!validGithubDate(since) || !validGithubDate(until) || since > until || !Number.isInteger(page) || page < 1 || page > 3 || !Number.isInteger(perPage) || perPage < 1 || perPage > 100) throw new Error('GITHUB_CHANGE_WINDOW_INVALID');
  const url = new URL(`https://api.github.com/repos/${config.changeRepository}/commits`);
  url.searchParams.set('since', `${since}T00:00:00Z`);
  url.searchParams.set('until', `${until}T23:59:59Z`);
  if (config.changePath) url.searchParams.set('path', config.changePath);
  url.searchParams.set('page', page);
  url.searchParams.set('per_page', perPage);
  return url.toString();
}

export function parseGithubChangeHistory(payload, id, { since, until, maxRecords = 100 } = {}) {
  const config = technicalSource(id);
  if (!Array.isArray(payload) || !validGithubDate(since) || !validGithubDate(until) || since > until || !Number.isInteger(maxRecords) || maxRecords < 1 || maxRecords > 300) throw new Error('GITHUB_CHANGE_HISTORY_INPUT_INVALID');
  const seen = new Set();
  return payload.flatMap(item => {
    const sha = String(item?.sha || ''), publishedAt = String(item?.commit?.committer?.date || item?.commit?.author?.date || ''), message = String(item?.commit?.message || '').trim();
    if (!/^[0-9a-f]{40}$/.test(sha) || seen.has(sha) || !message || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(publishedAt) || !validGithubDate(publishedAt.slice(0, 10)) || Number.isNaN(Date.parse(publishedAt)) || publishedAt.slice(0, 10) < since || publishedAt.slice(0, 10) > until || !githubRecordUrl(item?.html_url, `/${config.changeRepository}/commit/${sha}`)) return [];
    seen.add(sha);
    return [{ sourceId: id, provider: config.provider, product: config.product, repository: config.changeRepository, path: config.changePath || null, topic: config.topic, sha, message: message.slice(0, 1000), publishedAt, url: item.html_url, dataClass: 'TECHNICAL_REFERENCE', recordType: 'SPECIFICATION_CHANGE', publicationEligible: false, alertEligible: false, settlementTelemetry: false }];
  }).slice(0, maxRecords);
}

export const BIS_DATAFLOWS = Object.freeze({
  WS_CPMI_CASHLESS: Object.freeze({
    title: 'CPMI cashless payments', topic: 'Payments', countryDimension: 'REP_CTY',
    releaseCategory: 'CPMI_CT', releaseType: 'S', defaultFilters: Object.freeze({})
  }),
  WS_CPMI_SYSTEMS: Object.freeze({
    title: 'CPMI payment systems', topic: 'Payment infrastructure', countryDimension: 'REP_CTY',
    releaseCategory: 'CPMI_FMI', releaseType: 'S', defaultFilters: Object.freeze({})
  }),
  WS_CBPOL: Object.freeze({
    title: 'Central bank policy rates', topic: 'Monetary policy', countryDimension: 'REF_AREA',
    releaseCategory: 'CBPOL', releaseType: null, defaultFilters: Object.freeze({})
  }),
  WS_LBS_D_PUB: Object.freeze({
    title: 'Locational banking statistics', topic: 'Cross-border banking', countryDimension: 'L_REP_CTY',
    releaseCategory: 'LBS', releaseType: 'S',
    defaultFilters: Object.freeze({
      L_MEASURE: 'S', L_INSTR: 'A', L_DENOM: 'TO1', L_CURR_TYPE: 'A',
      L_PARENT_CTY: '5J', L_REP_BANK_TYPE: 'A', L_CP_SECTOR: 'A',
      L_CP_COUNTRY: '5J', L_POS_TYPE: 'N'
    })
  })
});

export const GDELT_TOPICS = Object.freeze({
  remittances: '"remittances" OR "money transfer"',
  'cross-border-payments': '"cross-border payments"',
  wallets: '"digital wallet" OR "mobile money"',
  bnpl: '"buy now pay later" OR "BNPL"',
  fintech: '"fintech" AND (payments OR banking)',
  ...Object.fromEntries(TOPIC_TAXONOMY.map(({ id, aliases }) => [id,
    `(${aliases.map(alias => JSON.stringify(alias)).join(' OR ')}) (payments OR banking OR remittance OR fintech)`]))
});

export function rotatingGdeltTopic(time) {
  return TOPIC_TAXONOMY[Math.floor(time / 1_800_000) % TOPIC_TAXONOMY.length].id;
}

function approvedFlow(dataflow) {
  const value = String(dataflow || '').trim().toUpperCase();
  if (!Object.hasOwn(BIS_DATAFLOWS, value)) throw new Error('BIS_APPROVED_DATAFLOW_REQUIRED');
  return [value, BIS_DATAFLOWS[value]];
}

function validPeriod(value) {
  return /^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?|-(?:Q[1-4]|S[12]))?$/.test(String(value || ''));
}

function validDimensionValue(value) {
  return /^[A-Z0-9_.-]{1,32}(?:\+[A-Z0-9_.-]{1,32})*$/i.test(String(value || ''));
}

/** @param {{dataflow?: string, startPeriod?: string, endPeriod?: string, countryCodes?: string[], componentFilters?: Record<string, string>, lastNObservations?: number}} options */
export function buildBisDataUrl({ dataflow, startPeriod, endPeriod, countryCodes,
  componentFilters = {}, lastNObservations = 4 } = {}) {
  const [flow, config] = approvedFlow(dataflow);
  if (!validPeriod(startPeriod) || !validPeriod(endPeriod) || startPeriod > endPeriod)
    throw new Error('BIS_INVALID_PERIOD_WINDOW');
  if (!Number.isInteger(lastNObservations) || lastNObservations < 1 || lastNObservations > 120)
    throw new Error('BIS_INVALID_OBSERVATION_WINDOW');
  const countries = Array.isArray(countryCodes)
    ? [...new Set(countryCodes.map(value => String(value || '').trim().toUpperCase()))]
    : [];
  if (!countries.length || countries.length > 8 || countries.some(value => !/^[A-Z0-9]{2,3}$/.test(value)))
    throw new Error('BIS_BOUNDED_COUNTRY_FILTER_REQUIRED');
  const filters = { ...config.defaultFilters, ...componentFilters,
    [config.countryDimension]: countries.join('+') };
  for (const [dimension, value] of Object.entries(filters)) {
    if (!/^[A-Z][A-Z0-9_]{1,31}$/.test(dimension) || !validDimensionValue(value))
      throw new Error('BIS_INVALID_COMPONENT_FILTER');
  }
  const url = new URL(`/api/v2/data/dataflow/BIS/${flow}/1.0/*`, BIS_API_ORIGIN);
  for (const [dimension, value] of Object.entries(filters))
    url.searchParams.set(`c[${dimension}]`, value);
  url.searchParams.set('c[TIME_PERIOD]', `ge:${startPeriod}+le:${endPeriod}`);
  url.searchParams.set('lastNObservations', String(lastNObservations));
  return url.toString();
}

/** @param {{category?: string, releaseType?: string | null, startPeriod?: string, endPeriod?: string}} options */
export function buildBisReleaseCalendarUrl({ category, releaseType, startPeriod, endPeriod } = {}) {
  if (!/^[A-Z0-9_]{2,32}$/.test(String(category || '')) ||
      (releaseType != null && !/^[A-Z0-9_]{1,16}$/.test(String(releaseType))) ||
      !validPeriod(startPeriod) || !validPeriod(endPeriod) || startPeriod > endPeriod)
    throw new Error('BIS_RELEASE_CALENDAR_FILTER_INVALID');
  const url = new URL('/api/v2/data/dataflow/BIS/BIS_REL_CAL/1.0/*', BIS_API_ORIGIN);
  url.searchParams.set('c[CATEGORY]', category);
  if (releaseType) url.searchParams.set('c[RELEASE_TYPE]', releaseType);
  url.searchParams.set('c[TIME_PERIOD]', `ge:${startPeriod}+le:${endPeriod}`);
  return url.toString();
}

export function csvRows(text, { maxBytes = 8_000_000, maxRows = 20_001 } = {}) {
  if (typeof text !== 'string' || text.length > maxBytes) throw new Error('BIS_CSV_SIZE_INVALID');
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"') {
      if (quoted && text[index + 1] === '"') { field += '"'; index += 1; }
      else if (!quoted && field === '') quoted = true;
      else if (quoted) quoted = false;
      else throw new Error('BIS_CSV_QUOTING_INVALID');
    } else if (character === ',' && !quoted) { row.push(field); field = ''; }
    else if ((character === '\n' || character === '\r') && !quoted) {
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      row.push(field);
      if (row.some(value => value.trim())) rows.push(row);
      row = []; field = '';
      if (rows.length > maxRows) throw new Error('BIS_CSV_ROW_LIMIT');
    } else field += character;
  }
  if (quoted) throw new Error('BIS_CSV_UNTERMINATED_QUOTE');
  row.push(field);
  if (row.some(value => value.trim())) rows.push(row);
  return rows;
}

function table(text, options) {
  const rows = csvRows(text, options);
  if (!rows.length) throw new Error('BIS_EMPTY_CSV');
  const headers = rows[0].map(value => value.trim().toUpperCase());
  if (new Set(headers).size !== headers.length) throw new Error('BIS_DUPLICATE_COLUMNS');
  return { headers, rows: rows.slice(1) };
}

export function observationDate(period) {
  if (!validPeriod(period)) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(period)) return period;
  if (/^\d{4}$/.test(period)) return `${period}-12-31`;
  const quarter = period.match(/^(\d{4})-Q([1-4])$/);
  if (quarter) {
    const month = Number(quarter[2]) * 3;
    return new Date(Date.UTC(Number(quarter[1]), month, 0)).toISOString().slice(0, 10);
  }
  const half = period.match(/^(\d{4})-S([12])$/);
  if (half) return `${half[1]}-${half[2] === '1' ? '06-30' : '12-31'}`;
  const month = period.match(/^(\d{4})-(\d{2})$/);
  if (month) return new Date(Date.UTC(Number(month[1]), Number(month[2]), 0)).toISOString().slice(0, 10);
  return null;
}

/** @param {{dataflow?: string, sourceUrl?: string, maxObservations?: number, releaseDates?: Record<string, string>}} options */
export function parseBisSdmxCsv(csv, options = {}) {
  const { dataflow, sourceUrl, maxObservations = 2000, releaseDates = {} } = options;
  const [flow, config] = approvedFlow(dataflow);
  if (!Number.isInteger(maxObservations) || maxObservations < 1 || maxObservations > 10_000)
    throw new Error('BIS_INVALID_LIMIT');
  const url = new URL(sourceUrl);
  if (url.protocol !== 'https:' || url.hostname !== 'stats.bis.org' ||
      url.pathname !== `/api/v2/data/dataflow/BIS/${flow}/1.0/*`)
    throw new Error('BIS_SOURCE_URL_NOT_OFFICIAL');
  const { headers, rows } = table(csv);
  for (const required of ['DATAFLOW', 'TIME_PERIOD', 'OBS_VALUE'])
    if (!headers.includes(required)) throw new Error('BIS_MISSING_SDMX_COLUMNS');
  const timeIndex = headers.indexOf('TIME_PERIOD');
  const valueIndex = headers.indexOf('OBS_VALUE');
  const dataflowIndex = headers.indexOf('DATAFLOW');
  const seen = new Set();
  const observations = [];
  for (const cells of rows) {
    if (cells.length !== headers.length) throw new Error('BIS_CSV_COLUMN_MISMATCH');
    const responseFlow = cells[dataflowIndex].trim();
    if (responseFlow !== `BIS:${flow}(1.0)`) throw new Error('BIS_DATAFLOW_RESPONSE_MISMATCH');
    const period = cells[timeIndex].trim();
    if (!validPeriod(period)) throw new Error('BIS_TIME_PERIOD_INVALID');
    const rawValue = cells[valueIndex].trim();
    if (rawValue === '' || rawValue === '_' || /^NaN$/i.test(rawValue)) continue;
    const value = Number(rawValue);
    if (!Number.isFinite(value)) throw new Error('BIS_OBSERVATION_INVALID');
    const dimensions = {};
    headers.forEach((name, index) => {
      if (!['OBS_VALUE', 'TIME_PERIOD', 'DATAFLOW'].includes(name)) dimensions[name] = cells[index].trim();
    });
    const identity = JSON.stringify([flow, period, Object.entries(dimensions)]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    observations.push(Object.freeze({
      provider: 'BIS', dataflow: flow, dataflowVersion: '1.0', period,
      observationDate: observationDate(period), value, dimensions,
      providerReleaseDate: releaseDates[period] || null,
      sourceUrl: url.toString(), termsUrl: BIS_TERMS_URL, topic: config.topic,
      dataClass: 'STATISTICAL_REFERENCE', publicationStatus: 'NOT_PUBLISHED',
      alertEligible: false
    }));
    if (observations.length > maxObservations) throw new Error('BIS_OBSERVATION_LIMIT');
  }
  return observations;
}

/** @param {{category?: string, releaseType?: string | null, now?: number}} options */
export function parseBisReleaseCalendarCsv(csv, options = {}) {
  const { category, releaseType = null, now = Date.now() } = options;
  const { headers, rows } = table(csv, { maxBytes: 1_000_000, maxRows: 5000 });
  for (const required of ['CATEGORY', 'RELEASE_TYPE', 'TIME_PERIOD', 'OBS_VALUE'])
    if (!headers.includes(required)) throw new Error('BIS_RELEASE_CALENDAR_COLUMNS_MISSING');
  const index = Object.fromEntries(headers.map((name, position) => [name, position]));
  const dates = {};
  for (const cells of rows) {
    if (cells.length !== headers.length || cells[index.CATEGORY] !== category ||
        (releaseType && cells[index.RELEASE_TYPE] !== releaseType)) continue;
    const compact = cells[index.OBS_VALUE];
    if (!/^\d{8}$/.test(compact)) continue;
    const iso = `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
    const timestamp = Date.parse(`${iso}T00:00:00Z`);
    if (!Number.isFinite(timestamp) || timestamp > now) continue;
    const period = cells[index.TIME_PERIOD];
    if (!dates[period] || dates[period] < iso) dates[period] = iso;
  }
  return Object.freeze(dates);
}

// Search translated worldwide GDELT coverage using bounded literal event anchors.
// Every result is still a discovery lead; no source or timestamp is verified here.
const EVENT_TYPES = Object.freeze({
  funding: /\b(rais\w*|funding|financ\w*|investment|capital round|financiación|financiamento|financement|finanzierung)\b/iu,
  regulatory: /\b(rule\w*|regulat\w*|prudential|regla\w*|règlement|vorschrift)\b/iu,
  partnership: /\b(partner\w*|collaborat\w*|agreement|integrat\w*|team\w* up|uses? .{1,80} infrastructure|allianc\w*|acuerdo|alianza|parceria|partenariat|kooperation)\b/iu,
  licence: /\b(licen[cs]\w*|authori[sz]\w*|permit|approval|licencia|licença|agrément|zulassung)\b/iu,
  acquisition: /\b(acquir\w*|acquisit\w*|merger|takeover|compra|adquisición|aquisição|fusion|übernahme)\b/iu,
  launch: /\b(launch\w*|introduc\w*|rollout|deploy\w*|lanzamiento|lançamento|lancement|einführung)\b/iu,
  expansion: /\b(expand\w*|extension|extend\w*|expansión|expansão|erweiterung)\b/iu
});

export function eventTypeLabels(text) {
  return Object.entries(EVENT_TYPES).filter(([, pattern]) => pattern.test(String(text || ''))).map(([type]) => type);
}

// An event match is a screening result, never proof of independent authorship.
export function samePaymentEvent(left, right) {
  const normalize = word => word.toLowerCase().replace(/^(\d+)m$/, '$1');
  const a = eventSearchAnchors(left).map(normalize);
  const b = new Set(eventSearchAnchors(right).map(normalize));
  const labels = eventTypeLabels(left);
  return a.filter(word => b.has(word)).length >= 2 && labels.some(label => eventTypeLabels(right).includes(label));
}

// Conservative corroboration screening. Newswire attribution, copied prose,
// insufficient evidence and shared ownership stay in the review lane.
export function independentEventEvidence(left, right) {
  if (!samePaymentEvent(left.title, right.title) || left.host === right.host || left.sourceId === right.sourceId) return false;
  const a = String(left.content || '').normalize('NFKC').toLowerCase();
  const b = String(right.content || '').normalize('NFKC').toLowerCase();
  if (a.length < 600 || b.length < 600 || /(?:pr newswire|prnewswire|business wire|globenewswire|syndicated|press release provided by|communiqué de presse|comunicado de prensa)/iu.test(a + ' ' + b)) return false;
  const shingles = value => {
    const words = value.match(/[\p{L}\p{N}]+/gu) || [];
    return new Set(words.slice(0, -5).map((_, index) => words.slice(index, index + 6).join(' ')));
  };
  const first = shingles(a), second = shingles(b);
  const common = [...first].filter(value => second.has(value)).length;
  if (!first.size || !second.size || common / Math.min(first.size, second.size) > 0.12) return false;
  // An official authority's own decision is primary independent evidence.
  // Commercial reporting needs a positive original-reporting signal. A generic
  // rewrite or a second publisher's copy of a joint release remains a lead.
  const authority = right.trustTier === 'T1' && /central bank|regulat|monetary authority/i.test(right.category || '') &&
    eventTypeLabels(right.title).some(type => ['licence', 'regulatory'].includes(type));
  const reporting = /(?:told (?:us|our reporter|this publication)|in an interview with|we (?:interviewed|contacted|confirmed)|confirmed via email|exclusive interview)/i.test(b);
  if (!authority && !reporting) return false;
  const material = value => new Set(value.match(/\b\d+(?:[.,]\d+)?\s*(?:%|million|billion|trillion|milliards?|millones?|milhões?|countries|markets|jurisdictions)\b/giu) || []);
  const facts = material(a);
  const sharedFact = [...material(b)].some(fact => facts.has(fact));
  return sharedFact || authority;
}

const EVENT_STOP_WORDS = new Set('a an the and with for from to in on by of as at new global digital payment payments banking bank fintech financial services service announces announced launch launches launched expands expand expanding partner partners partnership collaboration acquires acquisition license licence licensing receives secures gets wins enables announces report says cross border money transfer wallet wallets network platform strategic collaboration reach integrates international acceptance unlock users uses use gives give raises raised reports funding round expansion infrastructure businesses single access point rails million billion rule rules clarifies scope'.split(' '));
export function eventSearchAnchors(headline) {
  const words = String(headline || '').normalize('NFKC').match(/[\p{L}\p{N}][\p{L}\p{N}.-]{1,39}/gu) || [];
  const names = words.filter(word => /[\p{Lu}\p{N}]/u.test(word) && !EVENT_STOP_WORDS.has(word.toLowerCase()));
  return [...new Set(names.map(word => word.replace(/[.-]+$/g, '')).filter(word => word.length > 1))].slice(0, 4);
}

/** @param {{start?: string, end?: string, maxRecords?: number, domain?: string, eventAnchors?: string[]}} options */
export function buildGdeltQueryUrl(topic, options = {}) {
  const { start, end, maxRecords = 20, domain, eventAnchors } = options;
  if (!Object.hasOwn(GDELT_TOPICS, topic)) throw new Error('UNAPPROVED_GDELT_TOPIC');
  if (!Number.isInteger(maxRecords) || maxRecords < 1 || maxRecords > 50)
    throw new Error('INVALID_MAX_RECORDS');
  if (domain && (!/^[a-z][a-z0-9.-]*\.[a-z]{2,}$/i.test(domain) ||
      domain.length > 253 || domain.includes('..') || /(?:^|\.)(?:localhost|local|internal|test|invalid)$/i.test(domain)))
    throw new Error('INVALID_GDELT_DOMAIN');
  const url = new URL(GDELT_ENDPOINT);
  if (eventAnchors && (domain || !Array.isArray(eventAnchors) || eventAnchors.length < 2 || eventAnchors.length > 4 ||
      eventAnchors.some(anchor => typeof anchor !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N}.-]{1,39}$/u.test(anchor))))
    throw new Error('INVALID_GDELT_EVENT_ANCHORS');
  const query = eventAnchors ? eventAnchors.slice(0, 2).map(anchor => /^\d+$/.test(anchor)
    ? `("${anchor}" OR "${anchor}M")` : JSON.stringify(anchor)).join(' ') : GDELT_TOPICS[topic];
  url.searchParams.set('query', domain ? `(${query}) domain:${domain.toLowerCase()}` : query);
  url.searchParams.set('mode', 'artlist');
  url.searchParams.set('format', 'json');
  url.searchParams.set('sort', 'datedesc');
  url.searchParams.set('maxrecords', String(maxRecords));
  if (start || end) {
    if (!start || !end || !/^\d{14}$/.test(start) || !/^\d{14}$/.test(end) || start >= end)
      throw new Error('INVALID_DATE_WINDOW');
    const duration = Date.parse(`${end.slice(0,4)}-${end.slice(4,6)}-${end.slice(6,8)}T${end.slice(8,10)}:${end.slice(10,12)}:${end.slice(12,14)}Z`) -
      Date.parse(`${start.slice(0,4)}-${start.slice(4,6)}-${start.slice(6,8)}T${start.slice(8,10)}:${start.slice(10,12)}:${start.slice(12,14)}Z`);
    if (!Number.isFinite(duration) || duration <= 0 || duration > 7 * 86400000)
      throw new Error('GDELT_WINDOW_EXCEEDS_SEVEN_DAYS');
    url.searchParams.set('startdatetime', start);
    url.searchParams.set('enddatetime', end);
  } else url.searchParams.set('timespan', '24h');
  return url.toString();
}

function gdeltTimestamp(value) {
  const stamp = String(value || '');
  if (!/^\d{14}$/.test(stamp)) return null;
  const iso = `${stamp.slice(0,4)}-${stamp.slice(4,6)}-${stamp.slice(6,8)}T${stamp.slice(8,10)}:${stamp.slice(10,12)}:${stamp.slice(12,14)}Z`;
  return Number.isFinite(Date.parse(iso)) ? iso : null;
}

export function parseGdeltDiscovery(payload, topic, { maxRecords = 50 } = {}) {
  if (!Object.hasOwn(GDELT_TOPICS, topic)) throw new Error('UNAPPROVED_GDELT_TOPIC');
  if (!Array.isArray(payload?.articles)) throw new Error('GDELT_INVALID_RESPONSE');
  const seen = new Set();
  return payload.articles.flatMap(item => {
    let url;
    try {
      url = new URL(item?.url);
      if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) return [];
      url.hash = '';
    } catch { return []; }
    const gdeltSeenAt = gdeltTimestamp(item?.seendate);
    const title = String(item?.title || '').trim();
    if (!title || !gdeltSeenAt || seen.has(url.href)) return [];
    seen.add(url.href);
    return [Object.freeze({
      title: title.slice(0, 400), url: url.href, indexPublishedAt: null,
      discovery: Object.freeze({
        discoverySource: 'GDELT', topic, gdeltSeenAt,
        sourcePublicationTimestamp: null,
        originalDomain: url.hostname.toLowerCase(),
        providerDomain: typeof item.domain === 'string' ? item.domain.slice(0, 255) : null,
        language: typeof item.language === 'string' ? item.language.slice(0, 80) : null,
        sourceCountry: typeof item.sourcecountry === 'string' ? item.sourcecountry.slice(0, 80) : null,
        verificationStatus: 'SOURCE_VERIFICATION_REQUIRED', publicationStatus: 'NOT_PUBLISHED'
      })
    })];
  }).slice(0, maxRecords);
}

export function matchGdeltPublisherSource(articleUrl, sources) {
  let article;
  try {
    article = new URL(articleUrl);
    if (article.protocol !== 'https:' || article.username || article.password || article.port) return null;
  } catch { return null; }
  const matches = [];
  for (const source of Array.isArray(sources) ? sources : []) {
    if (source?.source_id === 'GDELT-GLOBAL-001' || source?.source_status !== 'GREEN') continue;
    try {
      const official = new URL(source.official_url);
      if (official.protocol !== 'https:' || official.username || official.password || official.port) continue;
      const host = article.hostname.toLowerCase().replace(/^www\./, '');
      const officialHost = official.hostname.toLowerCase().replace(/^www\./, '');
      if (host === officialHost || host.endsWith(`.${officialHost}`))
        matches.push({ source, hostLength: officialHost.length });
    } catch {}
  }
  if (!matches.length) return null;
  const longest = Math.max(...matches.map(match => match.hostLength));
  const specific = matches.filter(match => match.hostLength === longest);
  const sourceIds = new Set(specific.map(match => match.source.source_id));
  return sourceIds.size === 1 ? specific[0].source : null;
}


// Feed metadata is a discovery hint. Publication independently verifies the leaf.
export function discoverRegistryFeed(xml, baseUrl, approveUrl, limit) {
    if (!/<(?:rss|feed)\b/i.test(xml)) return null;
    const records = [];
    const seen = new Set();
    for (const [entry] of xml.matchAll(/<(item|entry)\b[^>]*>[\s\S]*?<\/\1\s*>/gi)) {
        const field = tag => (entry.match(new RegExp('<' + tag + '\\b[^>]*>([\\s\\S]*?)</' + tag + '\\s*>', 'i'))?.[1] || '')
            .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').trim().replace(/&amp;/gi, '&');
        const title = field('title').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        const alternate = [...entry.matchAll(/<link\b[^>]*>/gi)].find(([tag]) =>
            !/\brel\s*=/i.test(tag) || /\brel\s*=\s*["']alternate["']/i.test(tag));
        const href = field('link') || alternate?.[0].match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1]?.replace(/&amp;/gi, '&');
        if (!title || !href) continue;
        let url;
        try { url = new URL(href, baseUrl); } catch { continue; }
        url.hash = '';
        if (url.pathname === '/' || !approveUrl(url.href) || seen.has(url.href)) continue;
        const date = field('pubDate') || field('published');
        const exact = /\d{2}:\d{2}:\d{2}(?:\.\d+)?\s*(?:Z|GMT|UTC|[+-]\d{2}:?\d{2})$/i.test(date);
        const time = exact ? Date.parse(date) : NaN;
        records.push({ title, url: url.href, indexPublishedAt: Number.isFinite(time) ? new Date(time).toISOString() : null });
        seen.add(url.href);
        if (records.length >= limit) break;
    }
    return records;
}

// Official corporate announcement leaf paths are discovery hints, never evidence.
// Scope expansion is limited to already verified registry origins by the caller.
export function registryPublicationPath(value) {
    try {
        const u = new URL(value);
        if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
        const parts = u.pathname.toLowerCase().split('/').filter(Boolean);
        if (parts.length < 2) return false;
        const leaf = parts.at(-1);
        const sections = new Set(['news','newsroom','media','press','press-releases','press-release','news-releases','news-release','news-and-events','press-and-media','press-room','media-releases','media-release','releases','blog','blogs','insights','announcements']);
        if (sections.has(leaf) || /^(?:index|home|all|archive|news|events|contact(?:-us)?|about(?:-us)?|search|categories|category|tags|tag|resources|news-list|press-kit|media-kit|page|rss|feed)(?:[.][a-z]+)?$/.test(leaf) || /^\d{4}$/.test(leaf)) return false;
        if (parts.some(p => /^(?:category|categories|tag|tags|search|page)$/.test(p))) return false;
        // A descriptive article slug, not a generic landing or a query-only filter.
        // Localised newsroom platforms use /en-GB/123456-descriptive-article-slug.
        // The numeric release ID plus a multiword slug is deliberately narrow.
        if (parts.length === 2 && /^[a-z]{2}-[a-z]{2,3}$/.test(parts[0]) && /^\d{4,}-[a-z0-9]+(?:-[a-z0-9]+){2,}$/i.test(leaf)) return true;
        return parts.slice(0,-1).some(p => sections.has(p)) &&
            (/[-_]/.test(leaf) || /\.(?:html|pdf|aspx|page)$/.test(leaf) || parts.length >= 3);
    } catch { return false; }
}
