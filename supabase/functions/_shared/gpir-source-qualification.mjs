import trustedSources from '../../../assets/data/trusted-sources.json' with { type: 'json' };
import { articleContent, canonicalUrl, cleanText, hasSubstantivePaymentsContext, meaningfulSentences, sourcePublicationDate, publisherRetryAt, validateCandidateSource } from './gpir-intelligence-validation.mjs';
import { extractOfficialPdf, pdfEvidenceHtml } from './gpir-pdf-evidence.mjs';
import { registryPublicationPath } from './gpir-public-source-adapters.mjs';

function identity(value) {
  return String(value || '').normalize('NFKC').toLowerCase()
    .replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function approvedHost(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    return url.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

// One source-local document key shared by proof creation, replay and retry.
export function qualificationDocumentKey(value) {
  const host = approvedHost(value);
  if (!host) return null;
  const u = new URL(value); u.hash = ''; u.hostname = host;
  u.pathname = u.pathname.replace(/\/+$/, '') || '/';
  for (const param of [...u.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$)/i.test(param)) u.searchParams.delete(param);
  u.searchParams.sort();
  return u.href;
}

async function boundedHtml(response) {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let bytes = 0, text = '', timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('QUALIFICATION_READ_TIMEOUT')), 6000);
  });
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), timeout]);
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > 2_000_000) throw new Error('QUALIFICATION_DOCUMENT_TOO_LARGE');
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    clearTimeout(timer);
    await reader.cancel();
  }
}

// Explicit categories only: unclassified directories and discovery-only identities
// remain ineligible. Alias groups cover equivalent commercial publisher roles.
const QUALIFICATION_CATEGORY_GROUPS = [
  ['Money Transfer Operator', 'Money Services Business', 'MSB'],
  ['Payment Service Provider', 'Payment Gateway', 'APM Aggregator', 'Payment Aggregator'],
  ['Electronic Money Institution'], ['Card Network'], ['Payment Network'],
  ['Commercial Bank'], ['Digital Bank / Neobank'],
  ['AML / Compliance Technology', 'AML Aggregator'],
  ['Licensing / Compliance Consultancy', 'Licensing / Partnership Consultancy'],
  ['Payments Consultancy'], ['Fintech', 'Fintech Provider'],
  ['Industry Association', 'Payments Industry Association', 'Fintech Association', 'Industry association directory'],
  ['Research / Advisory', 'Payments Research', 'Research Institute'],
  ['Regional Aggregator', 'Global Aggregator', 'Payments Media', 'Fintech Media']
].map(group => group.map(identity));

function qualificationCategory(value) {
  return QUALIFICATION_CATEGORY_GROUPS.findIndex(group => group.includes(identity(value)));
}

export function verifiedAmberInstitution(source, registry = trustedSources.registry) {
  const host = approvedHost(source?.official_url);
  if (source?.source_status !== 'AMBER' || !['T1', 'T1.5', 'T2', 'T3'].includes(source.trust_tier) ||
      typeof source.source_id !== 'string' || !host || !identity(source.source_name) || !identity(source.country))
    return null;
  const tier3 = source.trust_tier === 'T3';
  // T3 remains T3. Explicitly corroborated first-party commercial publishers
  // are eligible for proof of acquisition, never for automatic trust elevation.
  const operator = /^(regional payment-system operator|statutory payment-system organisation)$/i.test(source.category || '');
  const group = qualificationCategory(source.category);
  const commercial = group >= 0;
  if (tier3 && !operator && !commercial) return null;
  const typePattern = source.trust_tier === 'T1'
    ? /central bank|regulator|regulatory|monetary authority/i
    : source.trust_tier === 'T1.5'
      ? /payment infrastructure|operator|payment association|clearing|settlement|financial market infrastructure|scheme/i
      : /payment network|operator|payment infrastructure|banking|marketplace|exchange|financial market|payment service provider|electronic money institution|card network/i;
  const tierAllowed = source.trust_tier === 'T1'
    ? item => item.tier === 1
    : source.trust_tier === 'T1.5'
      ? item => item.tier === 1 || item.tier === 2
      : item => item.tier === 1 || item.tier === 2;
  const matches = registry.filter(item => item.sourceTrustStatus === 'VERIFIED_OFFICIAL' && tierAllowed(item) &&
    (!tier3 || (item.t3QualificationEligible === true && approvedHost(item.verificationUrl) &&
      approvedHost(item.verificationUrl) !== host && (operator
        ? /payment infrastructure|operator|clearing|settlement/i.test(item.sourceType || '')
        : commercial && qualificationCategory(item.sourceType) === group))) &&
    (typePattern.test(item.sourceType || '') || (tier3 && commercial && qualificationCategory(item.sourceType) === group)) &&
    identity(item.organization) === identity(source.source_name) &&
    identity(item.country) === identity(source.country) &&
    Array.isArray(item.officialDomains) && item.officialDomains.some(domain =>
      typeof domain === 'string' && domain.toLowerCase().replace(/^www\./, '') === host));
  if (!matches.length) return null;
  return { sourceId: source.source_id, host, country: source.country,
    registryIds: matches.map(item => item.id).sort() };
}

export async function qualifyAmberDocument({ source, url, title, publishedAt, assessment, gate1Reason,
  registry, fetchImpl = fetch, loadPdf, now = Date.now }) {
  const institution = verifiedAmberInstitution(source, registry);
  const withheld = reason => ({ status: 'WITHHELD', reason, publicationEligible: false });
  if (!institution) return withheld('INSTITUTION_NOT_INDEPENDENTLY_VERIFIED');
  if (!url || approvedHost(url) !== institution.host) return withheld('PRIMARY_ORIGIN_MISMATCH');
  if (gate1Reason || assessment?.decision !== 'CANDIDATE' || !Number.isFinite(Number(assessment?.score)))
    return withheld('ASSESSMENT_NOT_QUALIFIED');
  if (!publishedAt || !Number.isFinite(Date.parse(publishedAt))) return withheld('SOURCE_TIMESTAMP_MISSING');

  let restriction = null;
  let pdfEvidence = null;
  const restrictedFetch = async (input, init) => {
    if (approvedHost(String(input)) !== institution.host) throw new Error('QUALIFICATION_ORIGIN_MISMATCH');
    const signal = init?.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(6000)])
      : AbortSignal.timeout(6000);
    const response = await fetchImpl(input, { ...init, signal });
    if ([401, 403, 429].includes(response.status)) restriction = {
      status: response.status,
      ...(response.status === 429 ? { retryAfter: publisherRetryAt(response.headers, now()) } : {})
    };
    if (!response.ok) return response;
    const contentType = response.headers.get('content-type') || '';
    if (contentType.toLowerCase().includes('application/pdf') || String(input).toLowerCase().endsWith('.pdf')) {
      if (approvedHost(response.url || String(input)) !== institution.host)
        throw new Error('QUALIFICATION_ORIGIN_MISMATCH');
      pdfEvidence = await extractOfficialPdf(response, {
        indexPublishedAt: publishedAt,
        sourceUrl: String(input),
        loadPdf
      });
      return new Response(pdfEvidenceHtml(pdfEvidence, title), {
        headers: { 'content-type': 'text/html; charset=utf-8' }
      });
    }
    return { ok: response.ok, status: response.status, url: response.url || String(input),
      headers: response.headers, text: () => boundedHtml(response) };
  };
  // This transient source is used only to run the existing validator; the
  // registration remains AMBER and the result cannot publish or promote it.
  const validation = await validateCandidateSource({
    source: { ...source, source_status: 'GREEN' },
    candidate: { source_id: source.source_id, canonical_url: url, title,
      published_at: publishedAt, confidence_score: Number(assessment.score) },
    fetchImpl: restrictedFetch, now, loadPdf
  });
  if (validation.decision !== 'PUBLISHED') return {
    ...withheld(validation.reasonCode),
    ...(restriction ? { restriction } : {})
  };
  return { status: 'EVIDENCE_READY_FOR_GOVERNED_REVIEW', publicationEligible: false,
    institution, canonicalUrl: validation.canonicalUrl, publishedAt: validation.sourcePublishedAt,
    contentFingerprint: validation.contentFingerprint, evidenceExcerpt: validation.evidenceExcerpt,
    ...(pdfEvidence ? { pdfEvidence: {
      originalUrl: pdfEvidence.originalUrl,
      retrievedUrl: pdfEvidence.retrievedUrl,
      sha256: pdfEvidence.sha256,
      date: pdfEvidence.date,
      pages: pdfEvidence.pageEvidence,
    } } : {}),
    confidence: Number(assessment.score) };
}

// Source acquisition proof is distinct from publication approval. Only the
// governed fetch path calls this with a directly retrieved official document.
export async function qualifyAcquiredSourceDocument({source, discoveredUrl, retrievedUrl, url,
  title, html, httpStatus, assessment, gate1Reason, pdfEvidence = null, registry, now = Date.now}) {
  const institution = verifiedAmberInstitution(source, registry);
  const withheld = reason => ({status:'WITHHELD', reason, publicationEligible:false});
  if (!institution || approvedHost(source.feed_or_index_url) !== institution.host)
    return withheld('INSTITUTION_NOT_INDEPENDENTLY_VERIFIED');
  if (gate1Reason) return withheld('STRUCTURAL_GATE_REJECTED');
  if (httpStatus !== 200 || typeof html !== 'string' || html.length > 2_000_000 ||
      ![discoveredUrl, retrievedUrl, url].every(value => approvedHost(value) === institution.host))
    return withheld('PRIMARY_ORIGIN_OR_RESPONSE_INVALID');
  const key = qualificationDocumentKey;
  const explicit = canonicalUrl(html, retrievedUrl, true);
  if ((explicit && (approvedHost(explicit) !== institution.host || key(explicit) !== key(url))) ||
      key(retrievedUrl) !== key(url) || key(url) === key(source.feed_or_index_url) ||
      key(url) === key(source.official_url))
    return withheld('CANONICAL_LEAF_NOT_VERIFIED');
  const articleMarkup = [...html.matchAll(/<article\b/gi)].length === 1 || /"@type"\s*:\s*"(?:NewsArticle|Article|BlogPosting)"/i.test(html);
  if (!registryPublicationPath(url) && !(explicit && articleMarkup) && !pdfEvidence)
    return withheld('DOCUMENT_LEAF_NOT_VERIFIED');
  if (!title || cleanText(title).length < 15) return withheld('DOCUMENT_TITLE_MISSING');
  const primary = articleContent(html, true);
  const body = primary || (/<main\b/i.test(html) && /<h1\b/i.test(html) ? articleContent(html) : '');
  const sentences = [...new Set(meaningfulSentences(body, title))];
  const candidate = assessment?.decision === 'CANDIDATE' && Number.isFinite(Number(assessment?.score));
  if (body.length < 400 || sentences.length < 2 || (!candidate && !hasSubstantivePaymentsContext(title, sentences)))
    return withheld('INSUFFICIENT_SOURCE_ACQUISITION_EVIDENCE');
  const excerpt = sentences.slice(0, 3).join(' ').slice(0, 1000);
  if (excerpt.length < 120) return withheld('INSUFFICIENT_SOURCE_ACQUISITION_EVIDENCE');
  const normalized = body.toLowerCase().replace(/\s+/g,' ').trim();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized));
  const fingerprint = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2,'0')).join('');
  const date = sourcePublicationDate(html)?.value || null;
  const time = now();
  // A dated, substantive first-party document plus independently corroborated
  // publisher identity is sufficient for acquisition eligibility, not publication.
  const strongProof = source.trust_tier === 'T3' && date && Number.isFinite(Date.parse(date)) &&
    Date.parse(date) <= time && body.length >= 600 && sentences.length >= 3 &&
    hasSubstantivePaymentsContext(title, sentences.slice(0, 3));
  return {status:'EVIDENCE_READY_FOR_GOVERNED_REVIEW', publicationEligible:false,
    proofType:'SOURCE_ACQUISITION_V1', institution, canonicalUrl:key(url),
    retrievedAt:new Date(time).toISOString(),
    publishedAt:date && Date.parse(date) <= time ? date : null,
    contentFingerprint:fingerprint, evidenceExcerpt:excerpt,
    confidence:candidate ? Number(assessment.score) : null,
    ...(strongProof ? {activationProof:{version:'DATED_SUBSTANTIVE_V1',title:cleanText(title),
      bodyLength:body.length,sentenceCount:sentences.length}} : {}),
    ...(pdfEvidence ? {pdfEvidence:{originalUrl:pdfEvidence.originalUrl,retrievedUrl:pdfEvidence.retrievedUrl,
      sha256:pdfEvidence.sha256,date:pdfEvidence.date,pages:pdfEvidence.pageEvidence}} : {})};
}

// A source activation requires independent institutional identity verification
// plus a qualifying dated substantive T3 document, or two distinct verified
// documents from separate successful qualification runs.
// This is source eligibility only: each article must still pass the publisher.
export function qualificationEvidence(source, runs, now = Date.now(), registry) {
  const institution = verifiedAmberInstitution(source, registry);
  if (!institution || /hyperswitch/i.test(source.source_id)) return [];
  const index = source.feed_or_index_url;
  if (approvedHost(index) !== institution.host) return [];
  const urls = new Set(), hashes = new Set(), runIds = new Set();
  const evidence = [];
  for (const run of runs) {
    const completed = Date.parse(run.completed_at || '');
    if (!run.id || run.source_id !== source.source_id || run.run_status !== 'SUCCESS' ||
        run.metadata?.qualification_probe !== true || !Number.isFinite(completed) ||
        completed > now || now - completed > 30 * 86400000 || runIds.has(run.id)) continue;
    for (const item of run.metadata.acquisition_dispositions || []) {
      const q = item.source_qualification;
      const published = Date.parse(q?.publishedAt || '');
      const retrieved = Date.parse(q?.retrievedAt || '');
      const sourceProof = q?.proofType === 'SOURCE_ACQUISITION_V1';
      const validDate = sourceProof ? Number.isFinite(retrieved) && retrieved <= completed && retrieved >= completed - 15 * 60000 &&
        (q.publishedAt === null || (Number.isFinite(published) && published <= retrieved))
        : Number.isFinite(published) && published <= completed;
      if (q?.status !== 'EVIDENCE_READY_FOR_GOVERNED_REVIEW' ||
          q.publicationEligible !== false || q.institution?.sourceId !== source.source_id ||
          q.institution?.host !== institution.host ||
          !institution.registryIds.some(id => q.institution?.registryIds?.includes(id)) ||
          approvedHost(q.canonicalUrl) !== institution.host || qualificationDocumentKey(q.canonicalUrl) === qualificationDocumentKey(index) ||
          qualificationDocumentKey(q.canonicalUrl) === qualificationDocumentKey(source.official_url) ||
          !validDate ||
          !/^[a-f0-9]{64}$/i.test(q.contentFingerprint || '') ||
          typeof q.evidenceExcerpt !== 'string' || q.evidenceExcerpt.length < 120 ||
          urls.has(qualificationDocumentKey(q.canonicalUrl)) || hashes.has(q.contentFingerprint)) continue;
      urls.add(qualificationDocumentKey(q.canonicalUrl)); hashes.add(q.contentFingerprint); runIds.add(run.id);
      const strong = source.trust_tier === 'T3' && sourceProof &&
        Number.isFinite(published) && q.activationProof?.version === 'DATED_SUBSTANTIVE_V1' &&
        typeof q.activationProof.title === 'string' && q.activationProof.title.length >= 15 &&
        q.activationProof.bodyLength >= 600 && q.activationProof.sentenceCount >= 3 &&
        hasSubstantivePaymentsContext(q.activationProof.title, meaningfulSentences(q.evidenceExcerpt, q.activationProof.title));
      evidence.push({runId:run.id, canonicalUrl:q.canonicalUrl, contentFingerprint:q.contentFingerprint,
        ...(strong ? {basis:'DATED_SUBSTANTIVE_V1'} : {})});
      break;
    }
  }
  return evidence;
}

export function qualifiedActivation(source, runs, now = Date.now(), registry) {
  const evidence = qualificationEvidence(source, runs, now, registry);
  if (evidence.length < 2 && !evidence.some(item => item.basis === 'DATED_SUBSTANTIVE_V1')) return null;
  return { evidence: evidence.slice(0,2), patch: {
    source_status:'GREEN', acquisition_method:'A', parser_profile:'standard-html'
  }};
}

// Scheduling only. Keep all candidates eligible for eventual retries.
export function rankQualificationRetries(items, runs, sourceId, now, normalize) {
  const recent = new Map();
  for (const run of runs) {
    const at = Date.parse(run.completed_at);
    if (run.source_id !== sourceId || run.run_status !== 'SUCCESS' ||
        run.metadata?.qualification_probe !== true || !Number.isFinite(at) ||
        at > now || now - at >= 86400000) continue;
    const receipts = run.metadata.acquisition_dispositions;
    if (!Array.isArray(receipts)) continue;
    for (const receipt of receipts.slice(0, 10)) {
      for (const url of [receipt?.discovery_url, receipt?.canonical_url]) {
        if (typeof url !== 'string') continue;
        const key = normalize(url);
        if (key) recent.set(key, Math.max(at, recent.get(key) || 0));
      }
    }
  }
  const priority = item => recent.get(normalize(item.url)) || 0;
  return [...items].sort((a, b) => priority(a) - priority(b));
}

