import { corroborateBinaryParent } from "./gpir-m44-recovery.mjs";
import { isVerifiedEditorialApproval } from './gpir-contentful-editorial.mjs';
import { documentFormat, extractOfficialDocument, documentEvidenceHtml } from './gpir-document-evidence.mjs';
import { extractOfficialPdf, pdfEvidenceHtml } from './gpir-pdf-evidence.mjs';

const PAYMENT_TERMS = Object.freeze([
  'payment', 'payments', 'settlement', 'clearing', 'cross-border', 'remittance',
  'banking', 'fintech', 'wallet', 'card', 'instant payment', 'real-time payment',
  'cbdc', 'stablecoin', 'open banking', 'iso 20022', 'fraud', 'aml', 'kyc',
  'merchant', 'acquiring', 'payment infrastructure', 'payment rail',
  'money transfer', 'money transmission', 'money services business', 'money transmitter',
  'diaspora finance', 'payment gateway', 'payment service provider', 'payout',
  'iban', 'sepa', 'virtual account', 'payment licensing', 'tokenized deposit'
]);

export const AUTO_PUBLICATION_THRESHOLDS = Object.freeze({
  T1: 70,
  'T1.5': 80,
  T2: 90
});

// T3 (fintech media) has no entry in AUTO_PUBLICATION_THRESHOLDS: confidence alone never
// verifies a T3 article. This explicit profile is a conservative additional gate; the
// full source, canonical, timestamp, evidence, relevance and summary checks still apply,
// with stricter evidence minimums than the T1/T1.5/T2 route.
export const CONTEXT_ASSESSMENT_VERSION = 'GOVERNED_CONTEXT_V3';

export const T3_AUTOMATIC_PUBLICATION = Object.freeze({
  minConfidence: 95,
  minContentLength: 1000,
  minSentences: 3,
  minRelevanceTerms: 3
});

function decodeEntities(value) {
  return String(value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCodePoint(parseInt(code, 16)));
}

export function cleanText(value) {
  return decodeEntities(value)
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizedHost(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    return parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

export function isOfficialUrl(candidateUrl, officialUrl) {
  const candidateHost = normalizedHost(candidateUrl);
  const officialHost = normalizedHost(officialUrl);
  return Boolean(candidateHost && officialHost &&
    (candidateHost === officialHost || candidateHost.endsWith(`.${officialHost}`)) &&
    !candidateHost.includes('xn--'));
}

function absoluteHttpsUrl(value, base) {
  try {
    const parsed = new URL(value, base);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    parsed.hash = '';
    return parsed.href;
  } catch {
    return null;
  }
}

function metaContent(html, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`, 'i')
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) return cleanText(match[1]);
  }
  return null;
}

function jsonLdObjects(html) {
  const values = [];
  const regex = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = regex.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1]);
      const queue = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (queue.length) {
        const item = queue.shift();
        if (!item || typeof item !== 'object') continue;
        values.push(item);
        if (Array.isArray(item['@graph'])) queue.push(...item['@graph']);
      }
    } catch {}
  }
  return values;
}

export function sourcePublicationDate(html) {
  const candidates = [
    metaContent(html, 'article:published_time'),
    metaContent(html, 'datePublished'),
    ...jsonLdObjects(html).map(item => item.datePublished),
    ...[...html.matchAll(/<time\b([^>]*)>/gi)]
      .filter(([, attributes]) => /\bitemprop=["']datePublished["']|\spubdate(?:\s|=|$)/i.test(attributes))
      .map(([, attributes]) => attributes.match(/\bdatetime=["']([^"']+)["']/i)?.[1])
  ].filter(value => typeof value === 'string' && value.trim());
  for (const value of candidates) {
    const normalized = value.trim();
    const [, date, clock, zone] = normalized.match(
      /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?)?$/i
    ) || [];
    if (!date || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) continue;
    if (!zone) return { value: date, precision: 'DATE_ONLY' };
    const time = Date.parse(`${date}T${clock}${zone}`);
    if (Number.isFinite(time)) return { value: new Date(time).toISOString(), precision: 'EXACT' };
  }
  return null;
}

export function canonicalUrl(html, responseUrl, explicit = false) {
  const href = html.match(/<link\b[^>]*rel=["'][^"']*canonical[^"']*["'][^>]*href=["']([^"']+)["']/i)?.[1] ||
    html.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["'][^"']*canonical[^"']*["']/i)?.[1];
  return href || !explicit ? absoluteHttpsUrl(href || responseUrl, responseUrl) : null;
}

// Remove narrowly identified publisher interface text before measuring evidence.
// Preserve substantive reporting, including legitimate discussion of social media,
// subscription businesses and email payments. Never infer missing article text.
export function stripPublisherChrome(value) {
  return cleanText(value)
    .replace(/\b(?:Share\s+)?(?:LinkedIn\s+Facebook\s+Twitter\s+Copy\s+Link\s+Telegram\s+Email|Facebook\s+Twitter\s+LinkedIn\s+Copy\s+Link)\b/gi, ' ')
    .replace(/\bGet the hottest Fintech(?:\s+[A-Za-z]+){0,4}\s+News once a month in your(?:\s+(?:Inbox|email))?(?:\s+Sign up(?:\s+now)?)?[.!]?/gi, ' ')
    .replace(/\b(?:Share (?:this|the) article|Copy link to clipboard|Share on (?:LinkedIn|Facebook|Twitter|Telegram))\b/gi, ' ')
    .replace(/\s+/g, ' ').trim();
}

export function articleContent(html, strict = false) {
  const jsonBody = jsonLdObjects(html)
    .map(item => typeof item.articleBody === 'string' ? stripPublisherChrome(item.articleBody) : '')
    .sort((left, right) => right.length - left.length)[0];
  if (jsonBody && jsonBody.length >= 400) return jsonBody;
  const article = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1];
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1];
  if (strict && !article) return '';
  const body = article || main || html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] || '';
  return stripPublisherChrome(body
    .replace(/<(?:section|div)\b[^>]*(?:class|id)=["'][^"']*(?:related-posts|related-articles|recommended|advertisement|article-footer|newsletter|social-share|share-buttons|sharing-buttons|share-links)[^"']*["'][^>]*>[\s\S]*?<\/(?:section|div)>/gi, ' ')
    .replace(/<(?:nav|footer|header|aside)\b[\s\S]*?<\/(?:nav|footer|header|aside)>/gi, ' '));
}

export function meaningfulSentences(content, title) {
  const normalizedTitle = cleanText(title).toLowerCase();
  return content.split(/(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map(stripPublisherChrome)
    .filter(sentence => sentence.length >= 60 && sentence.length <= 360)
    // Reject orphaned date/list fragments rather than inventing missing context.
    .filter(sentence => !/^\d{1,2}\s*(?:\)[,;:]?|,|\.)\s/.test(sentence))
    .filter(sentence => !/^\d{1,2}\s+(?:account|reporting|report|article|announcement|release|statement|update)\b/i.test(sentence))
    .filter(sentence => !normalizedTitle || !sentence.toLowerCase().includes(normalizedTitle))
    .filter(sentence => /[.!?]["']?$/.test(sentence))
    .filter(sentence => !/\b(?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|Mr|Mrs|Dr|Inc|Ltd|vs)\.$/i.test(sentence))
    .filter(sentence => !/-->|<!--|\b(?:listen to article|recommended reading|read more|related stories)\b/i.test(sentence))
    .filter(sentence => !/\b(?:those figures|these figures|those percentages|these percentages|respectively)\b/i.test(sentence) || !/\d/.test(sentence))
    .filter(sentence => !/cookie|privacy policy|subscribe|newsletter|all rights reserved|listen to article|related articles|recommended reading|copy link|share on (?:linkedin|facebook|twitter|telegram)|get the hottest fintech|sign up for (?:our|the)|→/i.test(sentence));
}

function relevantEvidence(title, content) {
  const text = `${title || ''} ${content || ''}`.toLowerCase();
  // Whole terms, not substrings (e.g. "card" must not match "discard").
  return PAYMENT_TERMS.filter(term =>
    new RegExp(`\\b${term.replace(/ /g, '\\s+')}\\b`, 'i').test(text));
}

// Automatic T3 media publication needs an article ABOUT payments, not merely
// three incidental financial words in unrelated retail or technology coverage.
// Editorial approvals and the established institutional tiers retain their gates.
const PAYMENT_SUBJECT = /\b(?:payments?|settlement|clearing|remittances?|cross.border transfers?|bank transfers?|fintech|wallets?|debit cards?|credit cards?|card payments?|stablecoins?|cbdc|open banking|payment rails?|instant payments?|real.time payments?|fraud|scams?|aml|kyc|merchant acquiring|tokenized deposits?|money transfers?|money transmission|money services business(?:es)?|money transmitters?|diaspora finance|payment gateways?|payment service providers?|payouts?|ibans?|sepa|virtual accounts?)\b/i;
const PAYMENT_OPERATION = /\b(?:transactions?|transfers?|settlements?|clearing|remittances?|cross.border|payment rails?|payment providers?|payment processors?|card networks?|merchant acquiring|banking infrastructure|fraud controls?|fraud losses?|chargebacks?|financial regulations?|tokenized deposits?|funding|payouts?|money transmission|money transfer(?:s)?|licen[cs](?:e|es|ing)|merchant onboarding|interoperability|payments?)\b/i;

export function hasSubstantivePaymentsContext(title, sentences) {
  const grounded = [...new Set(sentences.map(sentence => sentence.trim()))].filter(sentence =>
    PAYMENT_SUBJECT.test(sentence) && PAYMENT_OPERATION.test(sentence.replace(/\bpayments?\b/gi, '')));
  // Two substantive article sentences corroborate a payments-focused headline.
  // For an ambiguous headline, three independent substantive sentences are required.
  return grounded.length >= (PAYMENT_SUBJECT.test(String(title || '')) ? 2 : 3);
}

async function sha256(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export function evidenceSummary(sourceName, sentences, title = '') {
  // A standalone reader brief cannot rely on antecedents omitted by extraction.
  const independent = [...new Set(sentences)].filter(sentence =>
    !/^(?:it|they|he|she|this|that|these|those|the (?:two|three|four|five|former|latter|company|companies|firm|firms|group|organisation|organization|partnership|agreement|deal|move|initiative|announcement))\b/i.test(sentence));
  // Prefer a source sentence that names the headline subject, not an orphaned
  // reference to customers, costs or a negotiated agreement.
  const subject = String(title).match(/^([A-Za-z][A-Za-z0-9-]{3,})\b/)?.[1];
  const subjectIndex = subject ? independent.findIndex(sentence => sentence.toLowerCase().includes(subject.toLowerCase())) : -1;
  if (subjectIndex > 0) independent.unshift(...independent.splice(subjectIndex, 1));
  const selected = [];
  let length = 0;
  for (const sentence of independent) {
    if (selected.length >= 3) break;
    if (length + sentence.length > 850) continue;
    selected.push(sentence);
    length += sentence.length;
  }
  if (selected.length < 2) return null;
  return `${sourceName} reports: ${selected.join(' ')}`;
}

export function editorialUrlKey(value) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    parsed.hash = '';
    parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
    parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return parsed.href;
  } catch {
    return null;
  }
}

function review(reasonCode, evidence = {}) {
  return { decision: 'REVIEW', reasonCode, ...evidence };
}

function reject(reasonCode, evidence = {}) {
  return { decision: 'REJECTED', reasonCode, ...evidence };
}

export function publisherRetryAt(headers, now = Date.now()) {
  const header = headers?.get('Retry-After')?.trim() || '';
  const until = /^\d{1,9}$/.test(header) ? now + Number(header) * 1000 : Date.parse(header);
  return new Date(Math.max(now + 3 * 60 * 60 * 1000, until || 0)).toISOString();
}

// Evidence verification is recorded separately from the confidence gate so that an
// unattempted fetch (NOT_ATTEMPTED) is never mistaken for a failed verification (FAILED).
// Confidence is never changed by fetching an article; it only gates publication.
async function validateAgainstSource({ candidate, source, fetchImpl, now, timeoutMs, editorialApproval,
  evidence, reassess, supplementary, loadPdf, binaryReceipt }) {
  if (!source || source.source_status !== 'GREEN' || !source.official_url)
    return review('SOURCE_NOT_APPROVED');
  if (!candidate?.canonical_url || !isOfficialUrl(candidate.canonical_url, source.official_url))
    return reject('CANDIDATE_SOURCE_DOMAIN_MISMATCH');

  // Eligible GREEN-source candidates inside the 12-hour live window have their article
  // evidence fetched and verified independently of the stored confidence score. Older
  // candidates that cannot meet the tier threshold are recorded without spending a fetch.
  // Only a T3 source with a verified Contentful editorial approval replaces the
  // automatic threshold; every evidence check below still applies to it.
  const editorialRoute = source.trust_tier === 'T3' && isVerifiedEditorialApproval(editorialApproval);
  const tierThreshold = AUTO_PUBLICATION_THRESHOLDS[source.trust_tier];
  const threshold = supplementary && tierThreshold ? Math.max(95, tierThreshold) : tierThreshold;
  let confidence = Number(candidate.confidence_score);
  const t3Profile = source.trust_tier === 'T3' && !editorialRoute;
  let t3Automatic = t3Profile && Number.isFinite(confidence) &&
    confidence >= T3_AUTOMATIC_PUBLICATION.minConfidence;
  let confidenceGateMet = (editorialRoute && !supplementary) ||
    (editorialRoute && confidence >= 95) || t3Automatic ||
    Boolean(threshold && Number.isFinite(confidence) && confidence >= threshold);
  const thresholdReview = (extra = {}) => review('AUTO_PUBLICATION_THRESHOLD_NOT_MET', {
    canonicalUrl: candidate.canonical_url,
    sourcePublishedAt: candidate.published_at,
    ...extra,
    validationPayload: {
      source_verified: false,
      source_trust_tier: source.trust_tier,
      confidence_score: confidence,
      validator: 'GPIR-G1-PUBLICATION-1',
      ...(extra.validationPayload || {})
    }
  });
  if (!confidenceGateMet) {
    const eligibleTier = Boolean(threshold) || source.trust_tier === 'T3';
    const canReassess = (t3Profile || supplementary) && typeof reassess === 'function' &&
      Number.isFinite(Date.parse(candidate.published_at || '')) && Date.parse(candidate.published_at) <= now();
    if (!eligibleTier || (!isWithinLiveWindow(candidate.published_at, now()) && !canReassess)) {
      evidence.reason = eligibleTier ? 'OUTSIDE_LIVE_WINDOW' : 'SOURCE_TIER_NOT_ELIGIBLE';
      return thresholdReview();
    }
  }
  evidence.attempted = true;
  evidence.status = 'FAILED';

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  let requestUrl = candidate.canonical_url;
  try {
    for (let redirects = 0; redirects <= 3; redirects += 1) {
      response = await fetchImpl(requestUrl, {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          'User-Agent': 'GPIR-ResearchBot/1.0 (+https://fintechoisis.com)'
        }
      });
      if (response.status < 300 || response.status >= 400) break;
      const nextUrl = absoluteHttpsUrl(response.headers?.get?.('location'), requestUrl);
      if (!nextUrl || !isOfficialUrl(nextUrl, source.official_url))
        return reject('SOURCE_REDIRECT_DOMAIN_MISMATCH', { sourceHttpStatus: response.status });
      requestUrl = nextUrl;
      response = null;
    }
    if (!response) return review('SOURCE_REDIRECT_LIMIT_EXCEEDED');
  } catch {
    return review('SOURCE_FETCH_FAILED');
  } finally {
    clearTimeout(timeout);
  }

  const responseUrl = response.url || requestUrl;
  if (!response.ok) return review(`SOURCE_HTTP_${response.status}`, {
    sourceHttpStatus: response.status,
    ...(supplementary && response.status === 429
      ? { validationPayload: { retry_after: publisherRetryAt(response.headers, now()) } } : {})
  });
  if (!isOfficialUrl(responseUrl, source.official_url))
    return reject('SOURCE_REDIRECT_DOMAIN_MISMATCH', { sourceHttpStatus: response.status });
  const contentType = response.headers?.get?.('content-type') || '';
  const isHtml = /text\/html|application\/xhtml\+xml/i.test(contentType);
  const isPdf = contentType.toLowerCase().includes('application/pdf') || (!isHtml && responseUrl.toLowerCase().endsWith('.pdf'));
  const format = documentFormat(contentType, responseUrl);
  if (!isPdf && !isHtml && (!format || supplementary))
    return review('UNSUPPORTED_SOURCE_CONTENT_TYPE', { sourceHttpStatus: response.status });

  let pdfEvidence = null;
  let documentEvidence = null;
  let html;
  if (isPdf) {
    try {
      pdfEvidence = await extractOfficialPdf(response, {
        indexPublishedAt: candidate.published_at,
        sourceUrl: candidate.canonical_url,
        loadPdf
      });
      html = pdfEvidenceHtml(pdfEvidence, candidate.title);
    } catch (error) {
      const code = error instanceof Error && /^PDF_[A-Z_]+$/.test(error.message)
        ? error.message : 'PDF_EXTRACTION_FAILED';
      return review(code, { canonicalUrl: responseUrl, sourceHttpStatus: response.status });
    }
  } else if (format) {
    try {
      documentEvidence = await extractOfficialDocument(response, {
        sourceUrl: candidate.canonical_url, indexPublishedAt: candidate.published_at
      });
      html = documentEvidenceHtml(documentEvidence, candidate.title);
    } catch (error) {
      const code = error instanceof Error && /^DOCUMENT_[A-Z_]+$/.test(error.message)
        ? error.message : 'DOCUMENT_EXTRACTION_FAILED';
      return review(code, { canonicalUrl: responseUrl, sourceHttpStatus: response.status });
    }
  } else {
    html = await response.text();
  }
  const sourceRetrievedAt = new Date(now()).toISOString();
  if (html.length > 2_000_000) return review('SOURCE_DOCUMENT_TOO_LARGE', { sourceHttpStatus: response.status });
  const canonical = canonicalUrl(html, responseUrl);
  if (!canonical || !isOfficialUrl(canonical, source.official_url) ||
      normalizedHost(canonical) !== normalizedHost(candidate.canonical_url) ||
      new URL(canonical).pathname.replace(/\/+$/, '') !== new URL(candidate.canonical_url).pathname.replace(/\/+$/, ''))
    return review('CANONICAL_URL_NOT_VERIFIED', { sourceHttpStatus: response.status });

  const publicationDate = sourcePublicationDate(html);
  if (!publicationDate) return review('SOURCE_TIMESTAMP_MISSING', { canonicalUrl: canonical, sourceHttpStatus: response.status });
  const publishedAt = publicationDate.value;
  const publishedTime = Date.parse(publishedAt);
  const candidateTime = Date.parse(candidate.published_at || '');
  if (!Number.isFinite(candidateTime) || publishedTime > now() + 5 * 60 * 1000)
    return reject('SOURCE_TIMESTAMP_INVALID', { canonicalUrl: canonical, sourcePublishedAt: publishedAt });
  if (Math.abs(publishedTime - candidateTime) > 36 * 60 * 60 * 1000)
    return review('SOURCE_TIMESTAMP_MISMATCH', { canonicalUrl: canonical, sourcePublishedAt: publishedAt });

  const content = articleContent(html, t3Profile || supplementary);
  const sentences = meaningfulSentences(content, candidate.title);
  if (content.length < (t3Automatic ? T3_AUTOMATIC_PUBLICATION.minContentLength : 600) ||
      sentences.length < (t3Automatic ? T3_AUTOMATIC_PUBLICATION.minSentences : 2))
    return review('INSUFFICIENT_SOURCE_EVIDENCE', { canonicalUrl: canonical, sourcePublishedAt: publishedAt });
  const relevanceTerms = relevantEvidence(candidate.title, content);
  if (relevanceTerms.length < (t3Automatic ? T3_AUTOMATIC_PUBLICATION.minRelevanceTerms : 2))
    return review('INSUFFICIENT_PAYMENTS_RELEVANCE', { canonicalUrl: canonical, sourcePublishedAt: publishedAt });
  // Only automatic T3 publishing is tightened. A 100/100 score is never a
  // substitute for substantive relevance in the verified article itself.
  if (t3Profile && !hasSubstantivePaymentsContext(candidate.title, sentences))
    return review('INSUFFICIENT_SUBSTANTIVE_PAYMENTS_CONTEXT', {
      canonicalUrl: canonical, sourcePublishedAt: publishedAt });

  const binaryEvidence = binaryReceipt && isHtml && !pdfEvidence && !documentEvidence
    ? await corroborateBinaryParent({receipt:binaryReceipt,source,canonical,publicationDate:publishedAt,html,content}).catch(()=>null)
    : null;
  const normalizedContent = content.toLowerCase().replace(/\s+/g, ' ').trim();
  const contentFingerprint = await sha256(normalizedContent);
  const summarySentences = t3Profile ? [...new Set(sentences)].filter(sentence => PAYMENT_SUBJECT.test(sentence) && PAYMENT_OPERATION.test(sentence.replace(/\bpayments?\b/gi, ''))) : [...new Set(sentences)];
  const summary = evidenceSummary(source.source_name || source.source_id, summarySentences, candidate.title);
  if (!summary || summary.length < 120)
    return review('SUMMARY_GROUNDING_FAILED', { canonicalUrl: canonical, sourcePublishedAt: publishedAt });

  if (editorialRoute && editorialApproval.sourceUrl !== editorialUrlKey(canonical))
    return review('EDITORIAL_CANONICAL_URL_MISMATCH', { canonicalUrl: canonical, sourcePublishedAt: publishedAt });

  let reassessment = null;
  if (!confidenceGateMet && typeof reassess === 'function' && (t3Profile || supplementary) &&
      content.length >= T3_AUTOMATIC_PUBLICATION.minContentLength &&
      sentences.length >= T3_AUTOMATIC_PUBLICATION.minSentences &&
      relevanceTerms.length >= T3_AUTOMATIC_PUBLICATION.minRelevanceTerms) {
    reassessment = await reassess(candidate, content, contentFingerprint);
    if (reassessment?.accepted === true && Number.isInteger(reassessment.score) &&
        reassessment.score >= T3_AUTOMATIC_PUBLICATION.minConfidence && reassessment.score <= 100) {
      confidence = reassessment.score;
      t3Automatic = t3Profile;
      confidenceGateMet = true;
    }
  }
  evidence.status = 'SUCCEEDED';
  evidence.reason = null;
  const verified = {
    editorial: editorialRoute,
    t3Automatic,
    canonicalUrl: canonical,
    sourcePublishedAt: publishedAt,
    sourceHttpStatus: response.status,
    contentFingerprint,
    summary,
    evidenceExcerpt: summarySentences.slice(0, 2).join(' ').slice(0, 1000),
    relevanceTerms,
    validationPayload: {
      source_retrieved_at: sourceRetrievedAt,
      source_verified: true,
      canonical_verified: true,
      timestamp_verified: true,
      publication_precision: publicationDate.precision,
      ...(documentEvidence ? { document_evidence: documentEvidence.audit } : {}),
      ...(binaryEvidence ? { binary_evidence: binaryEvidence } : {}),
      ...(pdfEvidence ? { pdf_evidence: {
        original_url: pdfEvidence.originalUrl,
        retrieved_url: pdfEvidence.retrievedUrl,
        sha256: pdfEvidence.sha256,
        publication_date: pdfEvidence.date.date,
        date_page: pdfEvidence.date.page,
        date_excerpt: pdfEvidence.date.excerpt,
        pages: pdfEvidence.pageEvidence,
      } } : {}),
      content_verified: true,
      relevance_verified: true,
      summary_grounded: true,
      source_trust_tier: source.trust_tier,
      confidence_score: confidence,
      evidence_reassessment: reassessment || { attempted: typeof reassess === 'function' },
      validator: 'GPIR-G1-PUBLICATION-1',
      ...(t3Automatic ? {
        t3_auto_verified: true,
        t3_auto_min_confidence: T3_AUTOMATIC_PUBLICATION.minConfidence
      } : {}),
      ...(editorialRoute ? {
        editorial_verified: true,
        editorial_entry_id: editorialApproval.entryId,
        editorial_publication_id: editorialApproval.publicationId,
        editorial_supabase_record_id: candidate.id,
        editorial_source_url: candidate.canonical_url
      } : {})
    }
  };
  if (!confidenceGateMet) return thresholdReview(verified);
  return { decision: 'PUBLISHED', reasonCode: 'VALIDATED_FOR_PUBLICATION', ...verified };
}

export async function validateCandidateSource({ candidate, source, fetchImpl = fetch,
  now = () => Date.now(), timeoutMs = 15000, editorialApproval = null, reassess = null,
  supplementary = false, loadPdf, binaryReceipt = null }) {
  const evidence = { attempted: false, status: 'NOT_ATTEMPTED', reason: 'SOURCE_NOT_ELIGIBLE' };
  const result = await validateAgainstSource({ candidate, source, fetchImpl, now, timeoutMs,
    editorialApproval, evidence, reassess, supplementary, loadPdf, binaryReceipt });
  if (evidence.status === 'FAILED') evidence.reason = result.reasonCode;
  return { ...result, evidenceVerification: { ...evidence },
    validationPayload: { ...result.validationPayload, evidence_verification: { ...evidence } } };
}

export function isWithinLiveWindow(publishedAt, now = Date.now()) {
  const timestamp = Date.parse(publishedAt || '');
  return Number.isFinite(timestamp) && timestamp <= now && timestamp >= now - 12 * 60 * 60 * 1000;
}
