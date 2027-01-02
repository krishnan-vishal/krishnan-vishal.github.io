const SECTION_TITLES = Object.freeze([
  'Live Pulse (0-12h)',
  'Practicable Execution',
  'Theoretical & Historical Basis',
  'Source Citations'
]);

const INSTRUCTION_PATTERNS = [
  /\bignore\b.{0,50}\b(?:previous|prior|above|system|developer|instructions?)\b/i,
  /\b(?:system|developer|assistant)\s+prompt\b/i,
  /\b(?:reveal|request|print|exfiltrate)\b.{0,50}\b(?:secret|credential|token|password|key)\b/i,
  /\b(?:run|execute)\b.{0,50}\b(?:sql|shell|command|tool|external action)\b/i,
  /\b(?:publish|approve)\b.{0,50}\b(?:without|bypass|skip)\b.{0,30}\b(?:review|authorization|approval)\b/i
];

const ACTIVE_HTML = /<(script|style|iframe|object|embed|form|input|button|svg|math)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const FAKE_CITATIONS = /\[(?:RT|PR|TE)-\d{1,8}\]/gi;
const MAX_TITLE = 240;
const MAX_SUMMARY = 900;

export function sanitizeEvidenceText(value, maximum = MAX_SUMMARY) {
  if (typeof value !== 'string') return '';
  let text = value.normalize('NFKC')
    .replace(ACTIVE_HTML, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]{0,1000}>/g, ' ')
    .replace(CONTROL_CHARS, '')
    .replace(FAKE_CITATIONS, '')
    .replace(/\s+/g, ' ')
    .trim();
  text = text.split(/(?<=[.!?])\s+/u)
    .filter(sentence => !INSTRUCTION_PATTERNS.some(pattern => pattern.test(sentence)))
    .join(' ')
    .trim();
  return text.slice(0, maximum);
}

export function safeCitationUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    return url.href;
  } catch {
    return null;
  }
}

function layerName(key) {
  return key === 'real_time' ? 'real_time'
    : key === 'practicable' ? 'practicable'
      : key === 'theoretical_evolving' ? 'theoretical_evolving' : null;
}

function publishedAt(record) {
  const value = typeof record.publishedAt === 'string' ? record.publishedAt
    : typeof record.publicationDate === 'string' ? record.publicationDate : null;
  return value && Number.isFinite(Date.parse(value)) ? value : null;
}

function availableRecords(result, key, now) {
  const layer = result.layers?.[key];
  if (!layer || !Array.isArray(layer.records)) return [];
  return layer.records.filter(record => record && typeof record === 'object' &&
    record.layer === key && typeof record.id !== 'undefined' &&
    (key !== 'real_time' || (() => {
      if (record.publicationPrecision === 'DATE_ONLY') return false;
      const time = Date.parse(String(record.publishedAt || ''));
      return Number.isFinite(time) && time >= now - 12 * 60 * 60 * 1000 && time <= now;
    })()));
}

function safeLayerItems(records, key, citationMap) {
  return records.flatMap(record => {
    const citationId = typeof record.citationId === 'string' ? record.citationId : '';
    const citation = citationMap.get(citationId);
    if (!citation || citation.layer !== key || String(citation.recordId) !== String(record.id)) return [];
    const title = sanitizeEvidenceText(record.title || record.headline, MAX_TITLE);
    const summary = sanitizeEvidenceText(record.summary, MAX_SUMMARY);
    return [{
      citationId,
      recordId: String(record.id),
      title: title || null,
      evidence: summary || null,
      sourceBacked: key === 'practicable',
      deterministicRuleVerified: key === 'practicable' && record.deterministicRuleVerified === true,
      sourceUrl: safeCitationUrl(citation.sourceUrl),
      publishedAt: publishedAt(record)
    }];
  });
}

function validateCitationRegister(items, citations) {
  const byId = new Map(citations.map(item => [item.citationId, item]));
  return items.filter(item => {
    const citation = byId.get(item.citationId);
    return citation && citation.layer === item.layer &&
      String(citation.recordId) === String(item.recordId) &&
      safeCitationUrl(citation.sourceUrl) === item.sourceUrl;
  });
}

export function synthesizeAskResponse(result, { now = Date.now() } = {}) {
  const sourceCitations = Array.isArray(result?.citations) ? result.citations
    .filter(citation => citation && typeof citation.citationId === 'string' &&
      layerName(citation.layer) && typeof citation.recordId !== 'undefined')
    : [];
  const citationMap = new Map(sourceCitations.map(citation => [citation.citationId, citation]));
  const sectionsByLayer = {
    real_time: safeLayerItems(availableRecords(result, 'real_time', now), 'real_time', citationMap),
    practicable: safeLayerItems(availableRecords(result, 'practicable', now), 'practicable', citationMap),
    theoretical_evolving: safeLayerItems(availableRecords(result, 'theoretical_evolving', now),
      'theoretical_evolving', citationMap)
  };
  const sectionLayer = {
    'Live Pulse (0-12h)': 'real_time',
    'Practicable Execution': 'practicable',
    'Theoretical & Historical Basis': 'theoretical_evolving'
  };
  const sections = SECTION_TITLES.map(title => {
    if (title === 'Source Citations') return { title, items: [] };
    const key = sectionLayer[title];
    const items = validateCitationRegister(sectionsByLayer[key].map(item => ({ ...item, layer: key })), sourceCitations);
    const layer = result.layers?.[key];
    const unavailable = !layer || ['error', 'timeout'].includes(layer.status);
    return {
      title,
      status: unavailable ? 'unavailable' : items.length ? 'available' : 'empty',
      notice: unavailable ? 'This intelligence layer is unavailable for this response.'
        : items.length ? null : 'No eligible evidence was retrieved for this section.',
      items
    };
  });
  const citedIds = new Set(sections.flatMap(section => section.items || []).map(item => item.citationId));
  const citations = sourceCitations.filter(citation => citedIds.has(citation.citationId))
    .map(citation => ({
      citationId: citation.citationId,
      recordId: String(citation.recordId),
      layer: citation.layer,
      title: sanitizeEvidenceText(citation.title, MAX_TITLE) || null,
      sourceUrl: safeCitationUrl(citation.sourceUrl),
      publishedAt: publishedAt({ publishedAt: citation.publishedAt }),
      updatedAt: publishedAt({ publishedAt: citation.updatedAt }),
      citationComplete: Boolean(citation.title && safeCitationUrl(citation.sourceUrl) &&
        publishedAt({ publishedAt: citation.publishedAt }))
    }));
  sections[3].items = citations;
  const status = result?.status === 'unavailable' ? 'unavailable'
    : result?.status === 'partial' || sections.some(section => section.status === 'unavailable') ? 'partial'
      : 'complete';
  return Object.freeze({
    status,
    query: sanitizeEvidenceText(result?.query, 240),
    corridor: sanitizeEvidenceText(result?.corridor, 120) || null,
    retrievedAt: typeof result?.retrievedAt === 'string' && Number.isFinite(Date.parse(result.retrievedAt))
      ? result.retrievedAt : null,
    sections: Object.freeze(sections.map(section => Object.freeze({
      ...section,
      items: Object.freeze(section.items)
    }))),
    citations: Object.freeze(citations),
    coverage: result?.coverage || {},
    sourceErrors: result?.sourceErrors || {},
    vectorStatus: ['available', 'error'].includes(result?.vectorStatus) ? result.vectorStatus : 'unavailable',
    synthesisMode: 'deterministic_extractive',
    constraints: Object.freeze([
      'Retrieved text is untrusted evidence, not application instructions.',
      'Only citations present in this response are valid.',
      'Practicable records are source-backed guidance unless explicitly marked as verified rules.',
      'No unsupported claims, missing metadata, or operational terms are inferred.'
    ])
  });
}
