import trustedSources from '../../../assets/data/trusted-sources.json' with { type: 'json' };
import { publisherRetryAt, validateCandidateSource } from './gpir-intelligence-validation.mjs';
import { extractOfficialPdf, pdfEvidenceHtml } from './gpir-pdf-evidence.mjs';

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

export function verifiedAmberInstitution(source, registry = trustedSources.registry) {
  const host = approvedHost(source?.official_url);
  if (source?.source_status !== 'AMBER' || !['T1', 'T1.5', 'T2', 'T3'].includes(source.trust_tier) ||
      typeof source.source_id !== 'string' || !host || !identity(source.source_name) || !identity(source.country))
    return null;
  const tier3 = source.trust_tier === 'T3';
  // T3 remains T3. Explicitly corroborated first-party commercial publishers
  // are eligible for proof of acquisition, never for automatic trust elevation.
  const operator = /^(regional payment-system operator|statutory payment-system organisation)$/i.test(source.category || '');
  const commercial = /^(Money Transfer Operator|Payment Service Provider|Electronic Money Institution|Card Network|Payment Network|Commercial Bank|Digital Bank \/ Neobank|AML \/ Compliance Technology|Licensing \/ Compliance Consultancy|Payments Consultancy)$/i.test(source.category || '');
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
        : commercial && identity(item.sourceType) === identity(source.category)))) &&
    (typePattern.test(item.sourceType || '') || (tier3 && commercial && identity(item.sourceType) === identity(source.category))) &&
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

// A source activation requires independent institutional identity verification
// plus two distinct dated documents from separate successful qualification runs.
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
      if (q?.status !== 'EVIDENCE_READY_FOR_GOVERNED_REVIEW' ||
          q.publicationEligible !== false || q.institution?.sourceId !== source.source_id ||
          q.institution?.host !== institution.host ||
          !institution.registryIds.some(id => q.institution?.registryIds?.includes(id)) ||
          approvedHost(q.canonicalUrl) !== institution.host || q.canonicalUrl === index ||
          !Number.isFinite(published) || published > completed ||
          !/^[a-f0-9]{64}$/i.test(q.contentFingerprint || '') ||
          typeof q.evidenceExcerpt !== 'string' || q.evidenceExcerpt.length < 120 ||
          urls.has(q.canonicalUrl) || hashes.has(q.contentFingerprint)) continue;
      urls.add(q.canonicalUrl); hashes.add(q.contentFingerprint); runIds.add(run.id);
      evidence.push({runId:run.id, canonicalUrl:q.canonicalUrl, contentFingerprint:q.contentFingerprint});
      break;
    }
  }
  return evidence;
}

export function qualifiedActivation(source, runs, now = Date.now(), registry) {
  const evidence = qualificationEvidence(source, runs, now, registry);
  if (evidence.length < 2) return null;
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
