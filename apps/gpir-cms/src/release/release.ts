import { createHash } from 'node:crypto'
import { lexicalToContentful } from '../lib/richText'

export type ReleaseDecision = {
  identity: string
  supabaseRecordId: string
  route: string
  accessClass: 'PUBLIC' | 'AUTHENTICATED' | 'ENTITLED'
  releaseEligible: boolean
  reviewState: string | null
  policyStatus: string | null
}

export { stableJson, signArtifact } from './signing'

export async function releaseDecision(publication: any, env: Record<string, string | undefined>, fetchImpl: typeof fetch = fetch): Promise<ReleaseDecision> {
  const url = String(env.GPIR_CORE_SUPABASE_URL || env.SUPABASE_URL || '').replace(/\/$/, '')
  const key = String(env.GPIR_CORE_SUPABASE_SECRET_KEY || env.GPIR_SUPABASE_SECRET_KEY || '')
  if (!/^https:\/\//.test(url) || !key) throw new Error('Supabase release authority is not configured.')
  const headers = new Headers({ 'content-type': 'application/json' })
  // Supabase sb_secret_* keys authenticate through apikey, not JWT Bearer.
  // Legacy JWT service-role keys retain their existing Bearer behavior.
  headers.set('apikey', key)
  if (!key.startsWith('sb_secret_')) headers.set('authorization', `Bearer ${key}`)
  const response = await fetchImpl(`${url}/rest/v1/rpc/gpir_publication_release_decision`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ p_publication_id: publication.gpirPublicationId, p_supabase_record_id: publication.supabaseRecordId }),
  })
  if (!response.ok) throw new Error(`Supabase release authority unavailable (HTTP ${response.status}).`)
  const rows = await response.json() as any[]
  if (!Array.isArray(rows) || rows.length !== 1) throw new Error(`Ambiguous release authority for ${publication.gpirPublicationId}.`)
  const decision = rows[0]
  if (!['PUBLIC', 'AUTHENTICATED', 'ENTITLED'].includes(decision.access_class)) throw new Error('Invalid Supabase access classification.')
  if (publication.accessClass && publication.accessClass !== decision.access_class) throw new Error(`Access classification mismatch for ${publication.gpirPublicationId}.`)
  return {
    identity: publication.gpirPublicationId,
    supabaseRecordId: publication.supabaseRecordId,
    route: publication.canonicalUrlCandidate,
    accessClass: decision.access_class,
    releaseEligible: decision.release_eligible === true,
    reviewState: decision.review_state ?? null,
    policyStatus: decision.policy_status ?? null,
  }
}

// Original dashboard release and M44 enrichment are independent states.
// Only the already-approved, reconciled original Drive edition may enter this
// fallback. Release authority and verified media are rechecked at relay time.
const ORIGINAL_DASHBOARD_BACKLOG = new Set(
  ['070-3','071-1','079-4','069-5','083-6','072-9','092-7','103-2',
   '063-8','068-7','064-6','100-8','065-3','067-9'].map(id=>'VK-GPIR-P-000000000'+id))
const sha256 = /^[a-f0-9]{64}$/i
export function currentDashboardBcpFingerprint(doc: any): string | null {
  if (doc?._status !== 'published' || doc.validationStatus !== 'PASS' ||
      doc.publicationStatus !== 'CURRENT' || doc.migrationStatus === 'MIGRATION_BLOCKED')
    return null
  const lineage = doc.sourceLineage
  if (lineage?.m44Editorial?.state === 'PUBLISHED_EVIDENCED')
    return sha256.test(lineage.m44Editorial.sourceFingerprint || '') ? lineage.m44Editorial.sourceFingerprint : null
  if (!ORIGINAL_DASHBOARD_BACKLOG.has(doc.gpirPublicationId) ||
      doc.accessClass !== 'ENTITLED' || lineage?.source !== 'google-drive' ||
      !sha256.test(doc.sourceHash || '') || !sha256.test(lineage.reconciliationHash || '') ||
      !/^[A-Za-z0-9_-]{15,100}$/.test(lineage.sourceFileId || '') ||
      !doc.dashboardAsset || !doc.supabaseRecordId || !doc.canonicalUrlCandidate ||
      !Number.isFinite(Date.parse(doc.updatedAt || '')))
    return null
  return createHash('sha256').update(JSON.stringify([
    'APPROVED_ORIGINAL_DASHBOARD_V1', doc.gpirPublicationId, doc.supabaseRecordId,
    doc.canonicalUrlCandidate, doc.sourceHash, lineage.reconciliationHash,
    lineage.sourceFileId, doc.updatedAt,
  ])).digest('hex')
}

// Project only publication-approved, independently cited references into the
// protected reader record. Do not serialize the full editorial sourceLineage.
export function verifiedReaderResearchSources(publication: any) {
  const editorial = publication?.sourceLineage?.m44Editorial
  if (publication?._status !== 'published' || publication?.validationStatus !== 'PASS' ||
      editorial?.state !== 'PUBLISHED_EVIDENCED' ||
      !Array.isArray(editorial.claimEvidence) || !Array.isArray(editorial.sourceReferences))
    return []
  const cited = new Set(editorial.claimEvidence.flatMap((claim: any) =>
    Array.isArray(claim?.evidenceIds) ? claim.evidenceIds : []))
  const seen = new Set<string>()
  return editorial.sourceReferences.slice(0, 12).flatMap((source: any) => {
    if (!source || typeof source.id !== 'string' ||
        !/^(?:SRC:[A-Za-z0-9:_-]+|STAT:WORLD-BANK-RPW-001:[0-9a-f-]{36})$/i.test(source.id) || !cited.has(source.id) ||
        seen.has(source.id) || !/^[a-f0-9]{64}$/i.test(source.sourceSha256 || ''))
      return []
    let uri: URL
    try { uri = new URL(source.url) } catch { return [] }
    if (uri.protocol !== 'https:' || uri.username || uri.password ||
        ['localhost', '127.0.0.1', '::1'].includes(uri.hostname)) return []
    seen.add(source.id)
    return [{ id: source.id, sourceSha256: source.sourceSha256,
      url: uri.href, name: typeof source.publisher === 'string' && source.publisher.trim()
        ? source.publisher.trim().slice(0, 120) : uri.hostname,
      title: typeof source.title === 'string' ? source.title.trim().slice(0, 180) : '' }]
  }).slice(0, 12)
}

export function legacyRecord(publication: any) {
  return {
    entryId: publication.contentfulEntryId || String(publication.id),
    fields: {
      gpirPublicationId: publication.gpirPublicationId,
      editionLineageId: publication.editionLineageId,
      supabaseRecordId: publication.supabaseRecordId,
      dashboardAsset: publication.dashboardAsset && typeof publication.dashboardAsset === 'object'
        ? { sys: { type: 'Link', linkType: 'Asset', id: publication.dashboardAsset.contentfulAssetId || String(publication.dashboardAsset.id) } } : null,
      publicationTitle: publication.publicationTitle,
      slug: publication.slug,
      publicationType: publication.publicationType,
      publicationStatus: publication.publicationStatus,
      canonicalUrlCandidate: publication.canonicalUrlCandidate,
      publicationDate: publication.publicationDate || null,
      dataCutOffDate: publication.dataCutOffDate || null,
      editionLabel: publication.editionLabel || null,
      region: publication.regionLabel || null,
      countryMarket: publication.countryMarket || null,
      directionScope: publication.directionScope || null,
      useCasePaymentCategory: publication.useCasePaymentCategory || null,
      executiveSummary: publication.executiveSummary,
      editorialBody: lexicalToContentful(publication.editorialBody),
      sourceValidationSummary: publication.sourceValidationSummary,
      legacySourceUrl: publication.legacySourceUrl || null,
      migrationStatus: publication.migrationStatus,
      validationStatus: publication.validationStatus,
    },
    presentation: {
      accessClass: publication.accessClass,
      publicDescription: publication.executiveSummary,
      researchSources: verifiedReaderResearchSources(publication),
      topicContext: Array.isArray(publication.sourceLineage?.menuPath) ? publication.sourceLineage.menuPath : [],
      primaryDashboard: publication.dashboardAsset && typeof publication.dashboardAsset === 'object' &&
        (publication.dashboardAsset.sourceUrl || publication.dashboardAsset.url)
        ? {
          reference: publication.dashboardAsset.sourceFilename || publication.dashboardAsset.filename || publication.publicationTitle,
          role: 'PRIMARY_PUBLICATION_DASHBOARD',
          src: publication.dashboardAsset.sourceUrl || publication.dashboardAsset.url,
          highResolutionHref: publication.dashboardAsset.sourceUrl || publication.dashboardAsset.url,
          alt: publication.dashboardAsset.alt || publication.publicationTitle,
          width: publication.dashboardAsset.width || null,
          height: publication.dashboardAsset.height || null,
          sha256: publication.dashboardAsset.sourceSha256 || null,
        } : null,
    },
  }
}

// The exact same committed projection is fingerprinted for delta comparison and
// signed by the established Primary-owned relay. Never substitute a title,
// source fingerprint alone, or timestamp for the complete delivery digest.
export function buildPayloadSecondaryPackage(doc: any, fingerprint: string) {
  if (!/^[a-f0-9]{64}$/.test(fingerprint) || doc?._status !== 'published' ||
      doc.validationStatus !== 'PASS' || doc.publicationStatus !== 'CURRENT' ||
      doc.migrationStatus === 'MIGRATION_BLOCKED' ||
      currentDashboardBcpFingerprint(doc) !== fingerprint)
    throw new Error('BCP_SOURCE_NOT_APPROVED')
  const originalOnly = doc.sourceLineage?.m44Editorial?.state !== 'PUBLISHED_EVIDENCED'
  if (originalOnly && (typeof doc.dashboardAsset !== 'object' ||
      doc.dashboardAsset?.sourceSha256?.toLowerCase() !== doc.sourceHash.toLowerCase()))
    throw new Error('BCP_SOURCE_NOT_APPROVED')
  return JSON.parse(JSON.stringify({
    publicationId: doc.gpirPublicationId, supabaseRecordId: doc.supabaseRecordId,
    fingerprint, updatedAt: doc.updatedAt, record: legacyRecord(doc),
  }))
}

export function buildReleaseBundle(publications: any[], decisions: ReleaseDecision[], generatedAt: string) {
  // Never let an ineligible, unmatched, or migration-blocked publication enter a
  // delivery artifact. A decision is valid only for the exact GPIR/Supabase pair.
  if (publications.length !== decisions.length) throw new Error('Release decision count mismatch.')
  const seen = new Set<string>()
  const eligible = publications.filter((publication, index) => {
    const decision = decisions[index]
    if (!decision || decision.identity !== publication.gpirPublicationId ||
        decision.supabaseRecordId !== publication.supabaseRecordId ||
        decision.route !== publication.canonicalUrlCandidate) {
      throw new Error('Release decision identity mismatch.')
    }
    if (seen.has(decision.identity)) throw new Error('Duplicate release decision identity.')
    seen.add(decision.identity)
    return decision.releaseEligible === true &&
      publication.migrationStatus !== 'MIGRATION_BLOCKED' &&
      publication.validationStatus === 'PASS' &&
      publication._status === 'published'
  })
  const records = eligible.map(legacyRecord).sort((a, b) => a.entryId.localeCompare(b.entryId, 'en'))
  return {
    artifact: {
      schemaVersion: '1.0.0',
      source: { mode: 'delivery', host: 'payload', contentType: 'gpirPublication', authority: 'payload-editorial' },
      generatedAt,
      recordCount: records.length,
      records,
    },
    decisions: { schemaVersion: '1.0.0', generatedAt, decisions },
  }
}

