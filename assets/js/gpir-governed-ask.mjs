// Bounded keyword retrieval against the existing governed M40 history endpoint.
// This is evidence retrieval, not a generative answer or a replacement for approval gates.
const STOP = new Set(['what','which','where','when','about','from','with','during','show','find','give','please','report','reports','card','cards','latest','recent','information','data','the','and','for','are','has','have','into','all','any','this','that']);
const POLICY_COUNTRIES = [
  ['US', /\b(?:United States|USA|USD|U\.S\.?)(?!\w)/i],
  ['JP', /\b(?:Japan|JPY)\b/i],
  ['AU', /\b(?:Australia|AUD)\b/i],
  ['BR', /\b(?:Brazil|BRL)\b/i]
];
export function governedTerms(query, max=3) {
  const tokens = String(query||'').toLowerCase().match(/[a-z0-9]{3,}/g)||[];
  const terms=[];
  for(const token of tokens) {
    const stem=token.endsWith('ies') ? token.slice(0,-3)+'y' : token.endsWith('s') && token.length>5 ? token.slice(0,-1) : token;
    if(STOP.has(stem)||terms.includes(stem))continue;
    terms.push(stem);
    if(terms.length===max)break;
  }
  return terms;
}
export async function fetchGovernedAskPage(origin, filters, fetchImpl = fetch) {
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(String(origin||'')))throw Error('GOVERNED_ORIGIN_UNAVAILABLE');
  const headers = { accept: 'application/json' };
  try {
    let session = await globalThis.GPIRReaderAuth?.sessionReady;
    if (!session) session = (await globalThis.GPIR_SUPABASE_CLIENT?.auth.getSession())?.data?.session;
    if (session?.access_token && globalThis.GPIR_SUPABASE_PUBLIC_CONFIG?.url?.replace(/\/$/, '') === origin.replace(/\/$/, '')) headers.authorization = 'Bearer ' + session.access_token;
  } catch { /* Use the public preview if the session is unavailable. */ }
  const params = new URLSearchParams(filters);
  params.set('view', 'ask');
  const result = await fetchImpl(origin.replace(/\/$/, '') + '/functions/v1/gpir-public-intelligence?' + params, { cache: 'no-store', headers });
  if (!result.ok) throw Error('GOVERNED_HISTORY_UNAVAILABLE');
  const payload = await result.json();
  if (payload?.status !== 'OK' || !['preview', 'full'].includes(payload.access) || !Array.isArray(payload.records)) throw Error('GOVERNED_HISTORY_INVALID');
  return payload;
}

export async function retrieveGovernedCountryEvidence(origin, country, fetchImpl = fetch) {
  const keys = [country.countryCode2, country.countryCode, country.countryName]
    .filter(value => typeof value === 'string' && value.trim() && value.length <= 80);
  if (!keys.length) return [];
  const filters = new URLSearchParams({ match: 'ranked', limit: '3' });
  for (const key of keys) filters.append('geo', key);
  const payload = await fetchGovernedAskPage(origin, filters, fetchImpl);
  if (payload.match !== 'ranked') throw Error('GOVERNED_COUNTRY_EVIDENCE_UNAVAILABLE');
  return payload.records.slice(0, 3);
}

export async function retrievePolicyRateEvidence(origin, countryCode, fetchImpl = fetch) {
  if (!POLICY_COUNTRIES.some(([code]) => code === countryCode)) return null;
  const filters = new URLSearchParams({ collection: 'statistics', match: 'ranked',
    category: 'Monetary policy', geo: countryCode, limit: '1' });
  const result = await fetchGovernedAskPage(origin, filters, fetchImpl);
  if (result.collection !== 'statistics' || result.match !== 'ranked') throw Error('GOVERNED_STATISTICS_UNAVAILABLE');
  const record = result.records.find(item => item.recordType === 'BIS_OBSERVATION' &&
    item.countryCode === countryCode && Number.isFinite(item.statisticalValue) &&
    /^https:\/\/stats\.bis\.org\//.test(item.canonicalUrl || ''));
  return record ? { url: record.canonicalUrl, title: record.title, summary: record.summary } : null;
}

// Client guard repeats the reader's same-origin public-media check.
export function verifiedOriginalMediaCitation(document,parent) {
    try{
        if(document?.format!=='MEDIA_PARENT'||document.publicationDateCitation!==parent||
            !/^[0-9a-f]{64}$/.test(document.sha256||'')) return null;
        const u=new URL(document.originalMediaCitation),p=new URL(parent);
        if(u.protocol!=='https:'||p.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||
            u.hostname.replace(/^www\./,'')!==p.hostname.replace(/^www\./,'')||
            !/\.(?:pdf|jpe?g|png|webp|mp4|m4a|mp3|wav|webm|mkv|ogg)$/i.test(u.pathname))return null;
        return u.href;
    }catch{return null;}
}
export async function retrieveGovernedEvidence(origin,query,{limit=10,fetchImpl=fetch,periods=[],topics=[],documentEvidence=false,searchMode=null,corridor=null}={}) {
  const originalPhrase = String(query || '').trim().slice(0, 120);
  const phrase = originalPhrase.replace(/\b\d{4}-q[1-4]\b/gi, '').replace(/\s+/g, ' ').trim();
  const terms = governedTerms(phrase).filter(term => term.length <= 32);
  const searches=[phrase,...terms].filter(Boolean);
  const unique=[...new Set(searches)].slice(0,4);
  const records=new Map();
  const requestLimit = String(Math.min(25, Math.max(1, limit)));
  const filters = new URLSearchParams({ q: phrase, limit: requestLimit, match: 'ranked' });
  if (searchMode) filters.set('searchMode', searchMode);
  if (corridor) {
    const cleanCorridor = String(corridor).normalize('NFKC').trim().slice(0, 120);
    if (!cleanCorridor || /[<>\u0000-\u001f\u007f-\u009f]/u.test(cleanCorridor))
      throw Error('INVALID_ASK_CORRIDOR');
    filters.set('corridor', cleanCorridor);
  }
  const queryPeriods = [...new Set(originalPhrase.match(/\b\d{4}-q[1-4]\b/gi) || [])].map(value => value.toUpperCase());
  const periodFilters = [...new Set([...periods, ...queryPeriods])];
  const wantsDocumentEvidence = documentEvidence || /\b(?:pdfs?|docx|pptx|xlsx|spreadsheets?|subtitles?|transcripts?|white[ -]?papers?|audio|video|images?|infographics?|multimodal)\b/i.test(phrase);
  for (const period of periodFilters) filters.append('period', period);
  for (const topic of topics) filters.append('researchTopic', topic);
  if (wantsDocumentEvidence) filters.set('documentEvidence', '1');
  if (/\bmojaloop\b/i.test(phrase) &&
      /\b(releases?|versions?|connectors?|technical|specifications?|changes?)\b/i.test(phrase))
    filters.set('collection', 'technical');
  const policyQuestion = /\b(?:policy rates?|central bank policy)\b/i.test(phrase);
  if (policyQuestion) {
    filters.set('collection', 'statistics');
    filters.set('category', 'Monetary policy');
    const geographies = POLICY_COUNTRIES.filter(([, name]) => name.test(phrase)).slice(0, 3);
    for (const [code] of geographies) filters.append('geo', code);
    if (geographies.length) filters.append('term', 'policy');
  } else for (const term of terms) filters.append('term', term);
  if (!unique.length && !periodFilters.length && !topics.length) return [];
  const first = await fetchGovernedAskPage(origin, filters, fetchImpl);
  if (searchMode && first.searchMode !== searchMode)
    throw Error('GOVERNED_SEARCH_MODE_UNAVAILABLE');
  // Do not silently discard strict filters during a staggered Pages/Edge release.
  if ((periodFilters.length || topics.length) &&
      (first.match !== 'ranked' || JSON.stringify(first.researchFilters?.periods) !== JSON.stringify(periodFilters) ||
       JSON.stringify(first.researchFilters?.topics) !== JSON.stringify([...new Set(topics)])))
    throw Error('GOVERNED_RESEARCH_FILTER_UNAVAILABLE');
  if (policyQuestion && (first.collection !== 'statistics' || first.match !== 'ranked'))
    throw Error('GOVERNED_STATISTICS_UNAVAILABLE');
  let structuredResponse = null;
  const consume = data => {
    if (!structuredResponse && data?.askResponse) structuredResponse = data.askResponse;
    for(const item of data.records){
      if(!item?.id||records.has(item.id))continue;
      records.set(item.id,item);
    }
  };
  consume(first);
  // A Pages release can reach the browser before its matching Edge revision.
  if (first.match !== 'ranked') {
    for (const term of unique.slice(1)) {
      if (records.size >= limit) break;
      consume(await fetchGovernedAskPage(origin, { q: term, limit: requestLimit }, fetchImpl));
    }
  }
  const output = [...records.values()].slice(0,limit);
  if (structuredResponse) Object.defineProperty(output, 'askResponse', {
    value: structuredResponse, enumerable: false, configurable: false
  });
  return output;
}

/**
 * Build a bounded question from the active GPIR context. Context is an optional
 * search hint, never an authorization bypass or evidence of a regulatory claim.
 */
export function contextualAskQuery(question, context = {}) {
  const clean = value => String(value ?? '').replace(/[<>\x00-\x1f]/g, ' ').trim().slice(0, 80);
  const questionText = clean(question).slice(0, 120);
  if (!questionText) throw Error('ASK_QUESTION_REQUIRED');
  const hints = [context.topic, context.country, context.currencyPair, context.period]
    .map(clean).filter(Boolean);
  return [questionText, ...hints].join(' ').slice(0, 240);
}

/**
 * Deterministic answer framing for governed retrieval results. Never assert
 * unsupported causal conclusions or convert search matches into legal advice.
 */
export function summarizeGovernedAsk(question, records, context = {}) {
  const query = String(question || '').trim().slice(0, 120);
  const structured = records?.askResponse;
  const expectedSections = [
    'Live Pulse (0-12h)',
    'Practicable Execution',
    'Theoretical & Historical Basis',
    'Source Citations'
  ];
  if (structured && Array.isArray(structured.sections) && structured.sections.length === expectedSections.length &&
      structured.sections.every((section, index) => section?.title === expectedSections[index] && Array.isArray(section.items))) {
    const citationById = new Map((Array.isArray(structured.citations) ? structured.citations : [])
      .filter(item => item && typeof item.citationId === 'string').map(item => [item.citationId, item]));
    const sections = structured.sections.map((section, index) => {
      if (index === 3) return Object.freeze({ ...section, items: Object.freeze(section.items.filter(item => {
        const citation = citationById.get(item.citationId);
        return citation && citation.layer === item.layer && String(citation.recordId) === String(item.recordId);
      })) });
      const expectedLayer = ['real_time', 'practicable', 'theoretical_evolving'][index];
      return Object.freeze({ ...section, items: Object.freeze(section.items.filter(item => {
        const citation = citationById.get(item.citationId);
        return item.layer === expectedLayer && citation?.layer === expectedLayer &&
          String(citation.recordId) === String(item.recordId);
      })) });
    });
    const cited = sections.slice(0, 3).flatMap(section => section.items);
    const citations = sections[3].items.map(item => {
      const url = typeof item.sourceUrl === 'string' && /^https:\/\//.test(item.sourceUrl) ? item.sourceUrl : null;
      return Object.freeze({
        id: item.recordId,
        citationId: item.citationId,
        layer: item.layer,
        title: String(item.title || 'Verified intelligence record').slice(0, 180),
        url,
        publishedDate: item.publishedAt || null,
        citationComplete: item.citationComplete === true
      });
    });
    const formatted = sections.map(section => {
      const lines = section.items.map(item => {
        const content = String(item.evidence || item.title || 'Evidence text unavailable').slice(0, 900);
        return `${content} [${item.citationId}]`;
      });
      return `${section.title}\n${lines.length ? lines.join('\n') : section.notice || 'No eligible evidence was retrieved.'}`;
    }).join('\n\n');
    const findings = cited.filter(item => item.evidence && item.sourceUrl).map(item => Object.freeze({
      id: item.recordId, title: item.title || 'Verified intelligence record', url: item.sourceUrl,
      publishedDate: item.publishedAt || null, topic: item.layer, summary: item.evidence
    }));
    return Object.freeze({
      question: query,
      context: [context.topic, context.country, context.currencyPair, context.period]
        .filter(Boolean).map(value => String(value).slice(0, 60)).join(' · '),
      status: cited.length ? 'EVIDENCE_FOUND' : 'NO_APPROVED_EVIDENCE',
      answer: formatted,
      sections: Object.freeze(sections),
      findings: Object.freeze(findings),
      citations: Object.freeze(citations)
    });
  }
  const items = Array.isArray(records) ? records.filter(record => {
    if (!record || typeof record !== 'object' || typeof record.id !== 'string') return false;
    const publication = record.publication_status || record.publicationStatus;
    return !publication || String(publication).toLowerCase() === 'approved';
  }) : [];
  const seen = new Set();
  const cited = [];
  const findings = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const title = String(item.title || item.headline || 'Verified intelligence record').slice(0, 180);
    const candidates = [item.source_url, item.canonical_url, item.canonicalUrl, item.url, item.source?.url];
    const url = candidates.find(value => typeof value === 'string' && /^https:\/\//.test(value)) || null;
    const document = item.documentEvidence;
    const page = document?.publicationDatePage;
    // Page locator describes date provenance only, not proof of every claim.
    const dateCitation = url && document?.format === 'PDF' && Number.isInteger(page) && page >= 1 && page <= 20 &&
      document.publicationDateCitation === url.split('#')[0] + '#page=' + page
      ? { publicationDatePage: page, publicationDateCitation: document.publicationDateCitation }
      : url && document?.publicationDateCitation === url &&
        ((document.format === 'DOCX' && document.publicationDateLocator === 'word/document.xml') ||
         (document.format === 'XLSX' && /^xl\/worksheets\/sheet[1-9]\d*\.xml$/.test(document.publicationDateLocator)) ||
         (document.format === 'PPTX' && /^ppt\/slides\/slide[1-9]\d*\.xml$/.test(document.publicationDateLocator)) ||
         (['TXT','VTT','SRT'].includes(document.format) && document.publicationDateLocator === 'text'))
      ? { publicationDateLocator: document.publicationDateLocator, publicationDateCitation: url } : {};
    const approvedSummary = typeof item.summary === 'string' ? item.summary.trim().slice(0, 600) : '';
    const mediaCitation=verifiedOriginalMediaCitation(document,url);
    cited.push({ id: item.id, title, url, ...dateCitation, ...(mediaCitation?{originalMediaCitation:mediaCitation}:{}) });
    if (approvedSummary && url) findings.push(Object.freeze({id:item.id, title, url,
      publishedDate:item.publicationDate || null, topic:item.category || null, summary:approvedSummary}));
    if (cited.length === 5) break;
  }
  const scope = [context.topic, context.country, context.currencyPair, context.period]
    .filter(Boolean).map(value => String(value).slice(0, 60)).join(' · ');
  return Object.freeze({
    question: query,
    context: scope,
    status: cited.length ? 'EVIDENCE_FOUND' : 'NO_APPROVED_EVIDENCE',
    answer: cited.length
      ? 'Found ' + cited.length + ' distinct approved intelligence reference(s)'
        + (scope ? ' for ' + scope : '') + '. Review the source records for verified details; the available evidence does not by itself establish causation, sanctions applicability or a forecast.'
      : 'No approved evidence was found for this question'
        + (scope ? ' in ' + scope : '') + '. No conclusion can be supported from the available records.',
    findings: Object.freeze(findings),
    citations: Object.freeze(cited.map(item => Object.freeze(item)))
  });
}
