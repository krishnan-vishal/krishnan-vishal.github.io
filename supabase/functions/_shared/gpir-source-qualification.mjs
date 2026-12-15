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
  if (source?.source_status !== 'AMBER' || !['T1', 'T1.5', 'T2'].includes(source.trust_tier) ||
      typeof source.source_id !== 'string' || !host || !identity(source.source_name) || !identity(source.country))
    return null;
  const typePattern = source.trust_tier === 'T1'
    ? /central bank|regulator|regulatory|monetary authority/i
    : source.trust_tier === 'T1.5'
      ? /payment infrastructure|operator|payment association|clearing|settlement|financial market infrastructure|scheme/i
      : /payment network|operator|payment infrastructure|banking|marketplace|exchange|financial market/i;
  const tierAllowed = source.trust_tier === 'T1'
    ? item => item.tier === 1
    : source.trust_tier === 'T1.5'
      ? item => item.tier === 1 || item.tier === 2
      : item => item.tier === 1 || item.tier === 2;
  const matches = registry.filter(item => item.sourceTrustStatus === 'VERIFIED_OFFICIAL' && tierAllowed(item) &&
    typePattern.test(item.sourceType || '') &&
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
