import { CONTEXT_ASSESSMENT_VERSION, T3_AUTOMATIC_PUBLICATION, isOfficialUrl, validateCandidateSource } from '../_shared/gpir-intelligence-validation.mjs';
import { eventIdentity } from '../_shared/gpir-event-identity.mjs';
import { ambiguousEditorialKeys, contentfulEditorialConfig, fetchEditorialEntriesForCandidate,
  fetchPublishedEditorialEntries, verifyEditorialApproval } from '../_shared/gpir-contentful-editorial.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FINAL_DECISIONS = new Set(['PUBLISHED', 'REJECTED', 'DUPLICATE', 'REVIEW']);
const CANDIDATE_PAGE_SIZE = 50;
const MAX_CANDIDATE_PAGES = 20;
const EDITORIAL_LOOKUP_BATCH_SIZE = 40;
const CANDIDATE_FIELDS = 'id,raw_ingestion_id,source_id,canonical_url,title,published_at,category,event_type,confidence_score,candidate_status,content_fingerprint,created_at';
const PROCESSING_BUDGET_MS = 45000;
// Transient source or processing failures stay REVIEW but remain retryable while
// the candidate can still qualify for the 12-hour live window. Every retry runs
// the complete source, timestamp, evidence and threshold validation again.
const RETRYABLE_REASONS = /^(SOURCE_FETCH_FAILED|SOURCE_HTTP_(429|500|502|503|504)|PROCESSING_ERROR)$/;
const RETRY_BACKOFF_MS = 30 * 60 * 1000;
const RETRY_WINDOW_MS = 12 * 60 * 60 * 1000;
const ARCHIVE_RETRY_BACKOFF_MS = 6 * 60 * 60 * 1000;
const RETRY_NOTES = 'in.(SOURCE_FETCH_FAILED,SOURCE_HTTP_429,SOURCE_HTTP_500,SOURCE_HTTP_502,SOURCE_HTTP_503,SOURCE_HTTP_504,PROCESSING_ERROR)';

const TERMINAL_DECISIONS = new Set(['PUBLISHED', 'REJECTED', 'DUPLICATE']);

function auditTime(audit) {
  const time = Date.parse(audit.completed_at || audit.attempted_at || '');
  return Number.isFinite(time) ? time : 0;
}

// A terminal decision always wins; otherwise the most recent attempt decides, so
// an older transient failure can never override a later outcome.
export function effectiveAudit(rows) {
  let selected = null;
  for (const audit of rows) {
    if (!selected) { selected = audit; continue; }
    const terminal = TERMINAL_DECISIONS.has(audit.decision);
    const selectedTerminal = TERMINAL_DECISIONS.has(selected.decision);
    if (terminal !== selectedTerminal) { if (terminal) selected = audit; continue; }
    if (auditTime(audit) > auditTime(selected)) selected = audit;
  }
  return selected;
}

const THRESHOLD_REASON = 'AUTO_PUBLICATION_THRESHOLD_NOT_MET';

function auditIsFinal(audit, candidate, now) {
  if (audit.decision !== 'REVIEW' || !RETRYABLE_REASONS.test(audit.reason_code || '')) return true;
  if (Date.parse(audit.validation_payload?.retry_after || '') > now) return true;
  const published = Date.parse(candidate.published_at || '');
  const completed = Date.parse(audit.completed_at || '');
  const delay = now - published > RETRY_WINDOW_MS ? ARCHIVE_RETRY_BACKOFF_MS : RETRY_BACKOFF_MS;
  return !Number.isFinite(published) || !Number.isFinite(completed) || now - completed < delay;
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff'
    }
  });
}

function configuration(env) {
  const url = String(env.SUPABASE_URL || '').trim();
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !/^[a-z0-9]{20}\.supabase\.co$/.test(parsed.hostname) || !key)
      return null;
    return { url: parsed.origin, key };
  } catch {
    return null;
  }
}

function serviceHeaders(config, extra = {}) {
  const headers = new Headers(extra);
  headers.set('apikey', config.key);
  headers.set('authorization', `Bearer ${config.key}`);
  headers.set('content-type', 'application/json');
  return headers;
}

async function jsonFetch(fetchImpl, url, init = {}) {
  let response;
  try { response = await fetchImpl(url, init); }
  catch (error) { throw new Error(`SUPABASE_REQUEST_FAILED:${error instanceof Error ? error.message : String(error)}`); }
  let data = null;
  try { data = await response.json(); } catch {}
  if (!response.ok) {
    const code = typeof data?.code === 'string' ? data.code : `HTTP_${response.status}`;
    throw new Error(`SUPABASE_${code}`);
  }
  return data;
}

function boundedBatchSize(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? Math.max(1, Math.min(100, parsed)) : 5;
}

function isoBoundary(value) {
  if (value == null || value === '') return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

export function createRestPublicationRepository({ config, fetchImpl = fetch, contentful = null }) {
  const base = `${config.url}/rest/v1`;
  const headers = serviceHeaders(config);

  // Reopen threshold reviews under a newer assessment version, after backoff.
  // The publisher independently verifies the article before reassessing its score.
  async function reconsiderationDue(audit, candidate, now) {
    if (audit.decision !== 'REVIEW' || audit.reason_code !== THRESHOLD_REASON ||
        audit.validation_payload?.evidence_reassessment?.method === CONTEXT_ASSESSMENT_VERSION) return false;
    const published = Date.parse(candidate.published_at || '');
    const completed = Date.parse(audit.completed_at || '');
    if (!Number.isFinite(published) || !Number.isFinite(completed) ||
        published > now || now - completed < RETRY_BACKOFF_MS) return false;
    const query = new URLSearchParams({ select: 'trust_tier,source_status', source_id: `eq.${candidate.source_id}`, limit: '2' });
    const rows = await jsonFetch(fetchImpl, `${base}/source_registry?${query}`, { headers });
    return Array.isArray(rows) && rows.length === 1 && rows[0].trust_tier === 'T3' && rows[0].source_status === 'GREEN';
  }

  return {
    // Retirement is monotonic: never re-enable a flag or alter approved
    // content, source dates, identity or archival status. Missing timestamps
    // cannot qualify for live relay; leave the date itself untouched.
    async retireRelay(now = Date.now()) {
      const cutoff = new Date(now - 72 * 60 * 60 * 1000).toISOString();
      const query = new URLSearchParams({
        publication_status: 'eq.approved', ticker_eligible: 'eq.true',
        or: `(published_at.lt.${cutoff},published_at.is.null,publication_date.not.is.null)`,
        select: 'id'
      });
      const rows = await jsonFetch(fetchImpl, `${base}/global_announcements?${query}`, {
        method: 'PATCH', headers: serviceHeaders(config, { Prefer: 'return=representation' }),
        body: JSON.stringify({ ticker_eligible: false }), signal: AbortSignal.timeout(5000)
      });
      if (!Array.isArray(rows)) throw Error('RELAY_RETIREMENT_RECEIPT_INVALID');
      return { status: 'OK', retired: rows.length, cutoff };
    },
    async candidates({ limit, from, to, now = Date.now() }) {
      const selected = [];
      const retries = [];
      const seen = new Set();

      const scan = async ({ status, lower, upper, archiveRetry = false }) => {
        for (let page = 0; page < MAX_CANDIDATE_PAGES && selected.length < limit; page += 1) {
          const query = new URLSearchParams({
            select: CANDIDATE_FIELDS,
            candidate_status: status,
            order: archiveRetry ? 'validated_at.asc.nullsfirst,id.asc' : 'published_at.asc,id.asc',
            limit: String(CANDIDATE_PAGE_SIZE),
            offset: String(page * CANDIDATE_PAGE_SIZE)
          });
          if (lower) query.set('published_at', `gte.${lower}`);
          if (upper) query.append('published_at', `lt.${upper}`);
          if (archiveRetry) query.set('validation_notes', 'in.(SOURCE_FETCH_FAILED,SOURCE_HTTP_429,SOURCE_HTTP_500,SOURCE_HTTP_502,SOURCE_HTTP_503,SOURCE_HTTP_504,PROCESSING_ERROR,AUTO_PUBLICATION_THRESHOLD_NOT_MET,"Gate 2 REVIEW; quarantined for explicit resolution")');
          const candidates = await jsonFetch(fetchImpl, `${base}/intelligence_candidates?${query}`, { headers });
          if (!Array.isArray(candidates) || !candidates.length) break;

          const ids = candidates.map(item => item.id).filter(id => UUID.test(id));
          const audited = new Map();
          if (ids.length) {
            const auditQuery = new URLSearchParams({
              select: 'candidate_id,decision,reason_code,attempted_at,completed_at,validation_payload',
              candidate_id: `in.(${ids.join(',')})`,
              order: 'attempted_at.desc,candidate_id.asc',
              limit: '1000'
            });
            const audits = await jsonFetch(fetchImpl, `${base}/intelligence_publication_audits?${auditQuery}`, { headers });
            const grouped = new Map();
            for (const audit of Array.isArray(audits) ? audits : []) {
              if (!grouped.has(audit.candidate_id)) grouped.set(audit.candidate_id, []);
              grouped.get(audit.candidate_id).push(audit);
            }
            for (const [candidateId, rows] of grouped) audited.set(candidateId, effectiveAudit(rows));
          }

          for (const item of candidates) {
            if (archiveRetry && selected.length + retries.length >= limit) return;
            if (seen.has(item.id)) continue;
            const audit = audited.get(item.id);
            if (!audit || !FINAL_DECISIONS.has(audit.decision)) { seen.add(item.id); selected.push(item); }
            else if (!auditIsFinal(audit, item, now) || await reconsiderationDue(audit, item, now)) {
              seen.add(item.id); retries.push(item);
            }
          }
          if (candidates.length < CANDIDATE_PAGE_SIZE) break;
        }
      };

      if (from || to) {
        // Controlled backfill keeps the explicit window and both review states.
        await scan({ status: 'in.(PENDING,REVIEW)', lower: from, upper: to });
      } else {
        // Candidates that can still be live are scanned first, so a backlog of
        // finalized REVIEW rows or older unprocessed items can never starve them.
        // Retry older transient failures only after fresh and untouched work.
        const liveFrom = new Date(now - RETRY_WINDOW_MS).toISOString();
        await scan({ status: 'in.(PENDING,REVIEW)', lower: liveFrom });
        // Reserve remaining capacity for eligible live retries before historical work.
        selected.push(...retries.splice(0, Math.max(0, limit - selected.length)));
        await scan({ status: 'eq.PENDING', upper: liveFrom });
        if (selected.length + retries.length < limit)
          await scan({ status: 'eq.REVIEW', upper: liveFrom, archiveRetry: true });
      }

      // Never-processed candidates take priority over scheduled retries.
      return [...selected, ...retries].slice(0, limit);
    },

    async reassess(candidate, content, fingerprint) {
      const assessment = await jsonFetch(fetchImpl, `${base}/rpc/gpir_intelligence_assessment`, {
        method: 'POST', headers, body: JSON.stringify({ p_title: candidate.title,
          p_url: candidate.canonical_url, p_summary: content.slice(0, 12000) })
      });
      if (assessment?.assessment_method !== CONTEXT_ASSESSMENT_VERSION) throw Error('ASSESSMENT_VERSION_MISMATCH');
      const score = assessment.score;
      const previous = Number(candidate.confidence_score);
      const receipt = { attempted: true, previous_score: previous, score, evidence_fingerprint: fingerprint,
        method: assessment.assessment_method, evidence_bonus: assessment.summary_evidence_bonus,
        governed_topic_ids: assessment.governed_topic_ids, accepted: false };
      if (assessment?.decision !== 'CANDIDATE' || !Number.isInteger(score) || score < T3_AUTOMATIC_PUBLICATION.minConfidence || score > 100 || score <= previous) return receipt;
      const query = new URLSearchParams({ id: `eq.${candidate.id}`, candidate_status: 'in.(PENDING,REVIEW,VALIDATING)', confidence_score: `eq.${previous}` });
      const rows = await jsonFetch(fetchImpl, `${base}/intelligence_candidates?${query}`, {
        method: 'PATCH', headers: serviceHeaders(config, { Prefer: 'return=representation' }),
        body: JSON.stringify({ confidence_score: score })
      });
      if (!Array.isArray(rows) || rows.length !== 1) throw Error('REASSESSMENT_CONCURRENT_CHANGE');
      return { ...receipt, accepted: true };
    },

    async editorialEntries() {
      return contentful ? fetchPublishedEditorialEntries({ config: contentful, fetchImpl }) : [];
    },

    async editorialEntriesFor(candidate) {
      return contentful ? fetchEditorialEntriesForCandidate({ config: contentful, fetchImpl, candidate }) : [];
    },

    async candidate(candidateId) {
      if (!UUID.test(candidateId)) return null;
      const query = new URLSearchParams({
        select: CANDIDATE_FIELDS,
        id: `eq.${candidateId}`,
        candidate_status: 'in.(PENDING,REVIEW,VALIDATING)',
        limit: '1'
      });
      const rows = await jsonFetch(fetchImpl, `${base}/intelligence_candidates?${query}`, { headers });
      return Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
    },

    async editorialCandidates(candidateIds) {
      const ids = [...new Set(candidateIds.filter(id => UUID.test(id)))];
      if (!ids.length) return new Map();
      if (ids.length > EDITORIAL_LOOKUP_BATCH_SIZE) throw new Error('EDITORIAL_LOOKUP_LIMIT');
      const query = new URLSearchParams({
        select: CANDIDATE_FIELDS,
        id: `in.(${ids.join(',')})`,
        candidate_status: 'in.(PENDING,REVIEW,VALIDATING)',
        limit: String(ids.length)
      });
      const rows = await jsonFetch(fetchImpl, `${base}/intelligence_candidates?${query}`, { headers });
      if (!Array.isArray(rows)) throw new Error('EDITORIAL_LOOKUP_INVALID');
      const requested = new Set(ids);
      return new Map(rows.filter(row => requested.has(row.id)).map(row => [row.id, row]));
    },

    async audit(candidateId) {
      const query = new URLSearchParams({
        select: 'candidate_id,decision,reason_code,attempted_at,completed_at,validation_payload',
        candidate_id: `eq.${candidateId}`,
        order: 'attempted_at.desc',
        limit: '20'
      });
      const rows = await jsonFetch(fetchImpl, `${base}/intelligence_publication_audits?${query}`, { headers });
      return Array.isArray(rows) && rows.length ? effectiveAudit(rows) : null;
    },

    async discoveryMethod(rawId) {
      const query = new URLSearchParams({ id: `eq.${rawId}`, select: 'discovery:metadata->discovery', limit: '1' });
      const rows = await jsonFetch(fetchImpl, `${base}/intelligence_raw_ingestion?${query}`, { headers });
      if (!Array.isArray(rows)) throw Error('RAW_PROVENANCE_LOOKUP_INVALID');
      return rows[0]?.discovery?.method ?? null;
    },

    async binaryReceipt(rawId,sourceId) {
      const query=new URLSearchParams({id:`eq.${rawId}`,select:'discovery:metadata->discovery',limit:'1'});
      const rows=await jsonFetch(fetchImpl,`${base}/intelligence_raw_ingestion?${query}`,{headers});
      const key=rows?.[0]?.discovery?.lead_key;
      if(rows?.[0]?.discovery?.method!=='OFFICIAL_BINARY_PARENT_RECOVERY'||!/^[a-f0-9]{64}$/.test(key||'')) return null;
      const proof=new URLSearchParams({lead_key:`eq.${key}`,source_id:`eq.${sourceId}`,
        status:'eq.BYTES_VERIFIED_EVIDENCE_ONLY',select:'source_id,source_url,status,source_sha256,text_sha256,evidence_text,claimed_publication_date',limit:'1'});
      const receipts=await jsonFetch(fetchImpl,`${base}/gpir_m44_binary_evidence?${proof}`,{headers});
      return Array.isArray(receipts)&&receipts.length===1?receipts[0]:null;
    },

    async source(sourceId) {
      const query = new URLSearchParams({
        select: 'source_id,source_name,official_url,trust_tier,source_status,country,region_tags,category',
        source_id: `eq.${sourceId}`,
        limit: '2'
      });
      const rows = await jsonFetch(fetchImpl, `${base}/source_registry?${query}`, { headers });
      return Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
    },

    async corroboration(candidate) {
      const time = Date.parse(candidate.published_at);
      if (!Number.isFinite(time) || !candidate.title || !candidate.event_type) return null;
      const day = 86_400_000;
      const query = new URLSearchParams({
        select: 'id,source_id,canonical_url,published_at', title: `eq.${candidate.title}`,
        event_type: `eq.${candidate.event_type}`, source_id: `neq.${candidate.source_id}`,
        candidate_status: 'eq.PUBLISHED', published_at: `gte.${new Date(time - day).toISOString()}`,
        order: 'published_at.asc,id.asc', limit: '4'
      });
      query.append('published_at', `lte.${new Date(time + day).toISOString()}`);
      const matches = await jsonFetch(fetchImpl, `${base}/intelligence_candidates?${query}`, { headers });
      for (const match of matches || []) {
        const authority = await this.source(match.source_id);
        if (authority?.trust_tier !== 'T1' || authority.source_status !== 'GREEN' ||
            !isOfficialUrl(match.canonical_url, authority.official_url)) continue;
        const auditQuery = new URLSearchParams({ select: 'announcement_id,canonical_url,validation_payload',
          candidate_id: `eq.${match.id}`, decision: 'eq.PUBLISHED', limit: '1' });
        const [audit] = await jsonFetch(fetchImpl, `${base}/intelligence_publication_audits?${auditQuery}`, { headers });
        if (audit?.announcement_id && audit.canonical_url === match.canonical_url &&
            audit.validation_payload?.source_verified === true && audit.validation_payload?.timestamp_verified === true)
          return { announcementId: audit.announcement_id, sourceId: match.source_id, url: match.canonical_url };
      }
      return null;
    },

    async start(candidate) {
      await jsonFetch(fetchImpl, `${base}/intelligence_publication_audits?on_conflict=candidate_id`, {
        method: 'POST',
        headers: serviceHeaders(config, { Prefer: 'resolution=merge-duplicates,return=minimal' }),
        body: JSON.stringify({
          candidate_id: candidate.id,
          decision: 'PROCESSING',
          reason_code: 'SOURCE_VALIDATION_STARTED',
          canonical_url: candidate.canonical_url,
          content_fingerprint: candidate.content_fingerprint,
          source_published_at: candidate.published_at,
          attempted_at: new Date().toISOString(),
          completed_at: null
        })
      });
    },

    async alreadyPublished(candidate) {
      const queries = [];
      if (typeof candidate.canonical_url === 'string' && candidate.canonical_url) {
        const query = new URLSearchParams({ select: 'id', publication_status: 'eq.approved',
          canonical_url: `eq.${candidate.canonical_url}`, limit: '1' });
        queries.push(jsonFetch(fetchImpl, `${base}/global_announcements?${query}`, { headers }));
        const audit = new URLSearchParams({ select: 'candidate_id', decision: 'eq.PUBLISHED',
          canonical_url: `eq.${candidate.canonical_url}`, candidate_id: `neq.${candidate.id}`, limit: '1' });
        queries.push(jsonFetch(fetchImpl, `${base}/intelligence_publication_audits?${audit}`, { headers }));
      }
      if (candidate.candidate_status === 'APPROVED' &&
          typeof candidate.content_fingerprint === 'string' && candidate.content_fingerprint) {
        const query = new URLSearchParams({ select: 'candidate_id', decision: 'eq.PUBLISHED',
          content_fingerprint: `eq.${candidate.content_fingerprint}`, candidate_id: `neq.${candidate.id}`, limit: '1' });
        queries.push(jsonFetch(fetchImpl, `${base}/intelligence_publication_audits?${query}`, { headers }));
      }
      const results = await Promise.all(queries);
      if (results.some(rows => !Array.isArray(rows))) throw new Error('PUBLISHED_IDENTITY_LOOKUP_INVALID');
      return results.some(rows => rows.length > 0);
    },

    async duplicate(candidate, validation) {
      const canonical = new URLSearchParams({
        select: 'id', canonical_url: `eq.${validation.canonicalUrl}`, limit: '1'
      });
      const fingerprint = new URLSearchParams({
        select: 'candidate_id', decision: 'eq.PUBLISHED',
        content_fingerprint: `eq.${validation.contentFingerprint}`, limit: '1'
      });
      const [announcements, audits] = await Promise.all([
        jsonFetch(fetchImpl, `${base}/global_announcements?${canonical}`, { headers }),
        jsonFetch(fetchImpl, `${base}/intelligence_publication_audits?${fingerprint}`, { headers })
      ]);
      return Boolean(announcements?.length || audits?.some(item => item.candidate_id !== candidate.id));
    },

    async record(candidate, validation) {
      const status = validation.decision === 'REJECTED' ? 'REJECTED' :
        validation.decision === 'DUPLICATE' ? 'DUPLICATE' : 'REVIEW';
      await Promise.all([
        jsonFetch(fetchImpl, `${base}/intelligence_candidates?id=eq.${candidate.id}`, {
          method: 'PATCH', headers: serviceHeaders(config, { Prefer: 'return=minimal' }),
          body: JSON.stringify({
            candidate_status: status,
            ticker_eligible: false,
            validation_notes: validation.reasonCode,
            validated_at: new Date().toISOString(),
            validation_version: 'GPIR-G1-PUBLICATION-1'
          })
        }),
        jsonFetch(fetchImpl, `${base}/intelligence_publication_audits?on_conflict=candidate_id`, {
          method: 'POST',
          headers: serviceHeaders(config, { Prefer: 'resolution=merge-duplicates,return=minimal' }),
          body: JSON.stringify({
            candidate_id: candidate.id,
            decision: status,
            reason_code: validation.reasonCode,
            canonical_url: validation.canonicalUrl || candidate.canonical_url,
            content_fingerprint: validation.contentFingerprint || candidate.content_fingerprint,
            source_published_at: validation.sourcePublishedAt || candidate.published_at,
            source_checked_at: new Date().toISOString(),
            source_http_status: validation.sourceHttpStatus || null,
            evidence_excerpt: validation.evidenceExcerpt || null,
            validation_payload: validation.validationPayload || {},
            completed_at: new Date().toISOString()
          })
        })
      ]);
    },

    async publish(candidate, validation, source = null) {
      const procedure = validation.editorial === true ? 'gpir_publish_t3_editorial_candidate'
        : validation.t3Automatic === true ? 'gpir_publish_t3_automatic_candidate'
          : 'gpir_publish_consolidated_candidate';
      const data = await jsonFetch(fetchImpl, `${base}/rpc/${procedure}`, {
        method: 'POST', headers,
        body: JSON.stringify({
          p_candidate_id: candidate.id,
          ...await eventIdentity(candidate, validation, source),
          p_summary: validation.summary,
          p_source_published_at: validation.sourcePublishedAt,
          p_content_fingerprint: validation.contentFingerprint,
          p_validation_payload: {
            ...validation.validationPayload,
            relevance_terms: validation.relevanceTerms,
            evidence_excerpt: validation.evidenceExcerpt,
            source_http_status: validation.sourceHttpStatus
          }
        })
      });
      return data;
    }
  };
}

export async function processCandidate({ candidate, repository, fetchImpl = fetch, now = () => Date.now(),
  editorial = null }) {
  if (typeof repository.alreadyPublished === 'function' && await repository.alreadyPublished(candidate)) {
    const duplicate = { decision: 'DUPLICATE', reasonCode: 'DUPLICATE_PUBLICATION' };
    await repository.record(candidate, duplicate);
    return duplicate;
  }
  await repository.start(candidate);
  const [source, discoveryMethod] = await Promise.all([
    repository.source(candidate.source_id),
    candidate.raw_ingestion_id && repository.discoveryMethod?.(candidate.raw_ingestion_id)
  ]);
  const supplementary = discoveryMethod === 'SUPPLEMENTARY_RSS';
  const editorialApproval = editorial
    ? verifyEditorialApproval({ entries: editorial.entries, candidate, source, ambiguous: editorial.ambiguous })
    : null;
  if (editorialApproval && !editorialApproval.approved) {
    const denied = { decision: 'REVIEW', reasonCode: editorialApproval.reasonCode };
    await repository.record(candidate, denied);
    return denied;
  }
  const binaryReceipt=discoveryMethod==='OFFICIAL_BINARY_PARENT_RECOVERY' && typeof repository.binaryReceipt==='function'
    ? await repository.binaryReceipt(candidate.raw_ingestion_id,candidate.source_id).catch(()=>null) : null;
  const validation = await validateCandidateSource({ candidate, source, fetchImpl, now, editorialApproval, supplementary, binaryReceipt,
    reassess: typeof repository.reassess === 'function' ? repository.reassess.bind(repository) : null });
  if (validation.decision !== 'PUBLISHED') {
    const supplementaryFailure = supplementary &&
      /^SOURCE_(?:FETCH_FAILED|HTTP_\d{3})$/.test(validation.reasonCode);
    if (validation.decision === 'REVIEW' && source?.source_status === 'GREEN' &&
        (supplementaryFailure || ['AUTO_PUBLICATION_THRESHOLD_NOT_MET', 'INSUFFICIENT_SOURCE_EVIDENCE',
          'SOURCE_TIMESTAMP_MISSING'].includes(validation.reasonCode)) &&
        typeof repository.corroboration === 'function') {
      // Exact-subject matches are review evidence. Preserve the primary's
      // canonical identity and run the original candidate through its own gate.
      const authority = await repository.corroboration(candidate).catch(() => null);
      if (authority) validation.validationPayload.related_authority = authority;
    }
    await repository.record(candidate, validation);
    return validation;
  }
  if (await repository.duplicate(candidate, validation)) {
    const duplicate = { ...validation, decision: 'DUPLICATE', reasonCode: 'DUPLICATE_PUBLICATION' };
    await repository.record(candidate, duplicate);
    return duplicate;
  }
  const announcementId = await repository.publish(candidate, validation, source);
  return { ...validation, announcementId };
}

// An editor's change after the last decision, or a due transient retry, re-opens a
// T3 candidate. Terminal decisions are never re-opened.
function editorialDue(audit, candidate, entry, now) {
  if (!audit || !FINAL_DECISIONS.has(audit.decision)) return true;
  if (TERMINAL_DECISIONS.has(audit.decision)) return false;
  if (Date.parse(audit.validation_payload?.retry_after || '') > now) return false;
  if (audit.reason_code === THRESHOLD_REASON) return true;
  if (!auditIsFinal(audit, candidate, now)) return true;
  const updated = Date.parse(entry.updatedAt || '');
  const completed = Date.parse(audit.completed_at || '');
  return Number.isFinite(updated) && Number.isFinite(completed) && updated > completed;
}

// Publishes T3 candidates only through a Contentful entry that is published and
// explicitly approved. No entry, no publication; nothing here approves anything.
export async function processEditorialApprovals({ repository, fetchImpl = fetch, now = () => Date.now(),
  limit = 5, logger = console, onPublication = null }) {
  const summary = { entries: 0, published: 0, awaitingReview: 0, skipped: 0, outcomes: [] };
  const entries = await repository.editorialEntries();
  summary.entries = entries.length;
  const ambiguous = ambiguousEditorialKeys(entries);
  const started = Date.now();
  const candidateIdOf = entry => String(entry.fields.supabaseRecordId || '').trim().toLowerCase();
  let batch = null;
  for (const [index, entry] of entries.entries()) {
    if (summary.outcomes.length >= limit || Date.now() - started >= PROCESSING_BUDGET_MS) break;
    if (typeof repository.editorialCandidates === 'function' && index % EDITORIAL_LOOKUP_BATCH_SIZE === 0)
      batch = await repository.editorialCandidates(entries.slice(index, index + EDITORIAL_LOOKUP_BATCH_SIZE).map(candidateIdOf));
    const candidateId = candidateIdOf(entry);
    try {
      const candidate = batch ? batch.get(candidateId) : await repository.candidate(candidateId);
      if (batch) batch.delete(candidateId);
      const source = candidate ? await repository.source(candidate.source_id) : null;
      if (!candidate || source?.trust_tier !== 'T3') { summary.skipped += 1; continue; }
      if (!editorialDue(await repository.audit(candidate.id), candidate, entry, now())) { summary.skipped += 1; continue; }
      const entriesForCandidate = await repository.editorialEntriesFor(candidate);
      const outcome = await processCandidate({ candidate, repository, fetchImpl, now,
        editorial: { entries: entriesForCandidate, ambiguous } });
      summary.outcomes.push({ candidateId: candidate.id, entryId: entry.entryId, decision: outcome.decision,
        reasonCode: outcome.reasonCode, announcementId: outcome.announcementId });
      if (outcome.decision === 'PUBLISHED') {
        summary.published += 1;
        if (outcome.announcementId && onPublication) onPublication(candidate, { ...outcome, candidateId });
      } else summary.awaitingReview += 1;
    } catch (error) {
      logger.error('gpir editorial publication failed', { candidateId, error });
      summary.skipped += 1;
    }
  }
  return summary;
}

/**
 * @param {{env: Record<string, string | undefined>, fetchImpl?: typeof fetch,
 *   repository?: (Pick<ReturnType<typeof createRestPublicationRepository>, 'candidates'> &
 *     Partial<ReturnType<typeof createRestPublicationRepository>>) | null,
 *   acquisition?: ((context: {config: {url: string, key: string}, apiKey: string | null}) => Promise<object | null>) | null,
 *   now?: () => number, logger?: Pick<Console, 'error'>}} options
 */
export function createPublicationPipeline({ env, fetchImpl = fetch, repository = null, acquisition = null,
  now = () => Date.now(), logger = console }) {
  async function observe(request) {
    if (request.method !== 'POST') return json(405, { status: 'ERROR', code: 'METHOD_NOT_ALLOWED' });
    const config = configuration(env);
    if (!config) return json(503, { status: 'ERROR', code: 'PUBLICATION_CONFIGURATION_REQUIRED' });
    let body = {};
    try { body = await request.json(); } catch { return json(400, { status: 'ERROR', code: 'INVALID_JSON' }); }
    const limit = boundedBatchSize(body.batchSize);
    const from = isoBoundary(body.from);
    const to = isoBoundary(body.to);
    if ((body.from && !from) || (body.to && !to) || (from && to && Date.parse(from) >= Date.parse(to)))
      return json(400, { status: 'ERROR', code: 'INVALID_DATE_RANGE' });
    const store = repository || createRestPublicationRepository({ config, fetchImpl,
      contentful: contentfulEditorialConfig(env) });
    return { store, limit, from, to, config, apiKey: request.headers.get('apikey') };
  }

  async function curate({ store, limit, from, to }) {
    try { return await store.candidates({ limit, from, to, now: now() }); }
    catch (error) {
      logger.error('gpir publication candidate query failed', error);
      return json(503, { status: 'ERROR', code: 'CANDIDATE_QUERY_FAILED' });
    }
  }

  async function validateAndPublish({ store }, candidates) {
    const outcomes = [];
    const processingStartedAt = Date.now();
    for (const candidate of candidates) {
      if (Date.now() - processingStartedAt >= PROCESSING_BUDGET_MS) break;
      try {
        outcomes.push({ candidateId: candidate.id,
          ...(await processCandidate({ candidate, repository: store, fetchImpl, now })) });
      } catch (error) {
        logger.error('gpir candidate publication failed', { candidateId: candidate.id, error });
        const failure = { decision: 'REVIEW', reasonCode: 'PROCESSING_ERROR' };
        try { await store.record(candidate, failure); } catch {}
        outcomes.push({ candidateId: candidate.id, ...failure });
      }
    }
    return outcomes;
  }

  /**
   * @param {{store: any, limit: number}} context
   * @param {((candidate: {id: string, [key: string]: unknown}, outcome: {candidateId: string, decision: string, announcementId?: string|null, summary?: string}) => void)|null} [onPublication]
   */
  async function interpret(context, onPublication = null) {
    const { store, limit } = context;
    let editorial = { status: 'NOT_CONFIGURED' };
    let relayRetirement = null;
    if (!context.from && !context.to && typeof store.retireRelay === 'function') {
      try { relayRetirement = await store.retireRelay(now()); }
      catch (error) {
        logger.error('gpir relay retirement failed', error);
        relayRetirement = { status: 'UNAVAILABLE' };
      }
    }
    if (typeof store.editorialEntries === 'function') {
      try {
        editorial = { status: 'OK', ...(await processEditorialApprovals({ repository: store, fetchImpl, now, limit, logger, onPublication })) };
      } catch (error) {
        logger.error('gpir editorial approval query failed', error);
        editorial = { status: 'UNAVAILABLE' };
      }
    }
    return relayRetirement ? { ...editorial, relayRetirement } : editorial;
  }

  async function scout({ from, to, config, apiKey }) {
    // Manual bounded publication consumes just its requested window. The normal
    // service-owned graph can stage additional evidence for the next invocation.
    if (!acquisition || from || to) return null;
    try { return await acquisition({ config, apiKey }); }
    catch (error) {
      logger.error('gpir adaptive acquisition unavailable', error);
      return { status: 'UNAVAILABLE' };
    }
  }

  /** @param {object | null} acquisitionReceipt */
  function evidence(candidates, outcomes, editorial, acquisitionReceipt = null, graphics = []) {
    const count = decision => outcomes.filter(item => item.decision === decision).length;
    return json(200, {
      editorial,
      graphicalIntelligence: {
        contract: 'M44-VISUAL-2',
        rendering: 'ASYNCHRONOUS_BUILD_ONLY',
        selections: Array.isArray(graphics) ? graphics : []
      },
      ...(acquisitionReceipt ? { acquisition: acquisitionReceipt } : {}),
      status: 'OK', processor: 'GPIR-G1-PUBLICATION-1', processed: outcomes.length,
      deferred: Math.max(0, candidates.length - outcomes.length),
      published: count('PUBLISHED'), rejected: count('REJECTED'),
      duplicates: count('DUPLICATE'), awaitingReview: count('REVIEW'), outcomes
    });
  }

  return { observe, curate, validateAndPublish, interpret, scout, evidence };
}

// Preserve the deterministic handler contract for existing callers and tests.
export function createPublicationHandler(options) {
  const pipeline = createPublicationPipeline(options);
  return async function handle(request) {
    const context = await pipeline.observe(request);
    if (context instanceof Response) return context;
    const candidates = await pipeline.curate(context);
    if (candidates instanceof Response) return candidates;
    const outcomes = await pipeline.validateAndPublish(context, candidates);
    return pipeline.evidence(candidates, outcomes, await pipeline.interpret(context));
  };
}
