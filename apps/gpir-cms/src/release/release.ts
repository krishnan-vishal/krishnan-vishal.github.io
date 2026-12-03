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
