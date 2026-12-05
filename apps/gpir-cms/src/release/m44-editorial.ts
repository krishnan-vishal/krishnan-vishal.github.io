import { createHash } from 'node:crypto'

// M44 editorial lane is deliberately OFF the reader request path. No model is
// selected here: the existing governed executor must supply an approved,
// bounded multimodal inference adapter and independently verified citations.
const SHA256 = /^[a-f0-9]{64}$/i
const PUBLICATION = /^VK-GPIR-P-[0-9]{12}-[0-9]$/
const KINDS = new Set(['OBSERVED', 'ESTIMATE', 'FORECAST', 'INTERPRETATION'])
const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length

export type M44Evidence = {
  id: string
  url: string
  sourceSha256: string
  verified: boolean
  redistributionCleared: boolean
  excerpt: string
  evidenceKind: 'OFFICIAL' | 'APPROVED_DASHBOARD' | 'VERIFIED_RESEARCH'
}
export type M44Claim = {
  text: string
  kind: 'OBSERVED' | 'ESTIMATE' | 'FORECAST' | 'INTERPRETATION'
  evidenceIds: string[]
  caveat?: string
}
export type M44Editorial = {
  publicationId: string
  dashboardSha256: string
  reconciliationHash: string
  modelId: string
  claims: M44Claim[]
}
export type M44Publication = {
  gpirPublicationId: string
  accessClass: string
  validationStatus: string
  _status: string
  publicationStatus: string
  sourceHash: string
  publicationTitle?: string
  canonicalUrl?: string
  sourceLineage?: Record<string, any>
}
export type M44Policy = {
  publication_id: string
  access_class: string
  status: string
  review_state: string
}
export type EditorialOutcome =
  | { status: 'WITHHELD'; reason: string }
  | { status: 'UNCHANGED'; fingerprint: string }
  | { status: 'VALIDATED_DRAFT'; fingerprint: string; words: number; text: string; claims: M44Claim[] }

function fingerprint(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

export function eligibleM44EditorialBatch(publications: M44Publication[], policies: M44Policy[]) {
  const counts = new Map<string, number>()
  for (const p of policies) counts.set(p.publication_id, (counts.get(p.publication_id) || 0) + 1)
  const indexed = new Map(policies.map(p => [p.publication_id, p]))
  return publications.filter(p => {
    const policy = indexed.get(p.gpirPublicationId)
    return counts.get(p.gpirPublicationId) === 1 &&
      p._status === 'published' && p.validationStatus === 'PASS' &&
      p.publicationStatus === 'CURRENT' && p.accessClass === 'ENTITLED' &&
      SHA256.test(p.sourceHash || '') && policy?.access_class === 'ENTITLED' &&
      policy.status === 'ACTIVE' && policy.review_state === 'EVIDENCED'
  })
}

// Build a proposed update for the existing Payload publication fields. This
// does not write, approve, sign or release anything. The established editorial
// release service must independently authorize the final update.
export function prepareM44PayloadEditorialPatch(
  publication: M44Publication,
  result: EditorialOutcome,
) {
  if (result.status !== 'VALIDATED_DRAFT')
    throw new Error('M44_EDITORIAL_NOT_APPROVED_FOR_PREPARATION')
  return {
    // Reader-facing summary is clean prose. Source IDs and claim bindings are
    // retained inside this same CMS publication for validation and BCP.
    executiveSummary: result.claims.map(claim =>
      (claim.text.trim() + (claim.caveat ? ' ' + claim.caveat.trim() : ''))
    ).join('\n\n'),
    sourceLineage: {
      ...(publication.sourceLineage || {}),
      m44Editorial: {
        sourceFingerprint: result.fingerprint,
        wordCount: result.words,
        state: 'VALIDATED_DRAFT',
        gate: 'm44-evidence-v1',
        claimEvidence: result.claims.map(claim => ({
          kind: claim.kind, evidenceIds: [...claim.evidenceIds]
        })),
      }
    }
  }
}

// Independent release-side relevance and editorial-language safeguards.
// Claims can cite only evidence that is substantively relevant to the specific
// approved dashboard. Grammar correction does not override topic verification.
// Existing approved country-profile identities are the publication authority;
// inference from filenames/slugs alone is not a reliable scope boundary.
// This check establishes presence of the declared country in the *summary*,
// not the truth of any transfer amount or sending-corridor assertion.
const COUNTRY_EDITORIAL_SUBJECTS: Record<string,RegExp> = {
 'VK-GPIR-P-000000000001-8': /\b(?:india|indian)\b/i,
 'VK-GPIR-P-000000000063-8': /\b(?:macau|macao)\b/i,
 'VK-GPIR-P-000000000064-6': /\b(?:taiwan|taiwanese)\b/i,
 'VK-GPIR-P-000000000065-3': /\b(?:north korea|dprk)\b/i,
 'VK-GPIR-P-000000000067-9': /\b(?:qatar|qatari)\b/i,
 'VK-GPIR-P-000000000068-7': /\b(?:mongolia|mongolian)\b/i,
 'VK-GPIR-P-000000000069-5': /\b(?:saudi arabia|saudi|ksa)\b/i,
 'VK-GPIR-P-000000000070-3': /\b(?:hong kong|hongkong)\b/i,
 'VK-GPIR-P-000000000071-1': /\b(?:japan|japanese)\b/i,
 'VK-GPIR-P-000000000072-9': /\b(?:uae|united arab emirates|emirati)\b/i,
 'VK-GPIR-P-000000000073-7': /\b(?:india|indian)\b/i,
 'VK-GPIR-P-000000000079-4': /\b(?:uae|united arab emirates|emirati)\b/i,
 'VK-GPIR-P-000000000081-0': /\b(?:indonesia|indonesian)\b/i,
 'VK-GPIR-P-000000000082-8': /\b(?:lebanon|lebanese)\b/i,
 'VK-GPIR-P-000000000084-4': /\b(?:philippines|philippine|filipino)\b/i,
 'VK-GPIR-P-000000000092-7': /\b(?:australia|australian)\b/i,
 'VK-GPIR-P-000000000094-3': /\b(?:cambodia|cambodian)\b/i,
 'VK-GPIR-P-000000000095-0': /\b(?:china|chinese)\b/i,
 'VK-GPIR-P-000000000100-8': /\b(?:south korea|republic of korea|korean)\b/i,
 'VK-GPIR-P-000000000102-4': /\b(?:china|chinese)\b/i,
 'VK-GPIR-P-000000000103-2': /\b(?:timor.leste|east timor)\b/i,
}
export function m44CountrySubjectDefect(publicationId:string, narrative:string):string|null {
 const required=COUNTRY_EDITORIAL_SUBJECTS[publicationId]
 return required && !required.test(narrative) ? 'COUNTRY_DASHBOARD_SUBJECT_MISSING' : null
}

export function m44EditorialSubjectDefect(publication: M44Publication, claims: M44Claim[]) {
 const id=publication.gpirPublicationId
 const text=claims.map(c=>String(c.text||'')).join(' ').toLowerCase()
 const unrelated=/\b(?:bloom initiative|bloom framework|visa and nium|m-daq|klarn[a-z]* geographic|stablecoin settlement pilot)\b/i
 const countryDefect=m44CountrySubjectDefect(id,text)
 if(countryDefect)return countryDefect
 // Qatar's approved edition is inward C2C. The existing source image also
 // contains outbound charts; it cannot substantiate inward executive claims.
 // Reject outbound direction claims before any governed editorial promotion.
 if (id==='VK-GPIR-P-000000000067-9' &&
     claims.some(c=>/\b(?:outbound|outwards?|outflow|sending\s+from\s+qatar|remittances?\s+from\s+qatar)\b/i.test(String(c.text||''))))
   return 'QATAR_INWARD_OUTBOUND_DIRECTION_CONFLICT'
 if (id==='VK-GPIR-P-000000000086-9') {
   if (!/\b(?:fraud|fraudulent|scam|phishing|impersonation|money mule|account takeover)\b/i.test(text))
     return 'FRAUD_DASHBOARD_SUBJECT_MISSING'
   if (unrelated.test(text)) return 'UNRELATED_DIGITAL_MONEY_EVIDENCE'
 }
 if (id==='VK-GPIR-P-000000000083-6') {
   if (!/\b(?:government.to.government|g2g|sovereign|intergovernmental|public.sector|government treasury)\b/i.test(text))
     return 'G2G_DASHBOARD_SUBJECT_MISSING'
   if (unrelated.test(text)) return 'UNRELATED_DIGITAL_MONEY_EVIDENCE'
 }
 // Deterministic, high-confidence quality problems, not an indiscriminate
 // spell-check dictionary that would corrupt brands, rails or abbreviations.
 if (/\b(?:frauds and scams|frauds & scams)\b/i.test(text)) return 'EDITORIAL_TERMINOLOGY_NOT_CANONICAL'
 return null
}

export function validateM44Editorial({
  publication, policy, draft, evidence
}: {
  publication: M44Publication
  policy: M44Policy
  draft: M44Editorial
  evidence: M44Evidence[]
}): EditorialOutcome {
  if (eligibleM44EditorialBatch([publication], [policy]).length !== 1)
    return { status: 'WITHHELD', reason: 'PUBLICATION_NOT_EVIDENCED' }
  if (!PUBLICATION.test(draft?.publicationId || '') ||
      draft.publicationId !== publication.gpirPublicationId ||
      !SHA256.test(draft.dashboardSha256 || '') ||
      draft.dashboardSha256.toLowerCase() !== publication.sourceHash.toLowerCase() ||
      !SHA256.test(draft.reconciliationHash || '') ||
      draft.reconciliationHash.toLowerCase() !==
        String(publication.sourceLineage?.reconciliationHash || '').toLowerCase())
    return { status: 'WITHHELD', reason: 'SOURCE_IDENTITY_MISMATCH' }
  if (!Array.isArray(evidence) || !evidence.length || evidence.length > 50 ||
      new Set(evidence.map(e => e.id)).size !== evidence.length ||
      evidence.some(e => !e.id || !e.verified || !e.redistributionCleared ||
        !SHA256.test(e.sourceSha256 || '') || !e.excerpt?.trim() ||
        !['OFFICIAL', 'APPROVED_DASHBOARD', 'VERIFIED_RESEARCH'].includes(e.evidenceKind) ||
        !/^https:\/\//.test(e.url || '')))
    return { status: 'WITHHELD', reason: 'SOURCE_VERIFICATION_REQUIRED' }
  if (!draft.modelId?.trim() || !Array.isArray(draft.claims) ||
      draft.claims.length < 5 || draft.claims.length > 35)
    return { status: 'WITHHELD', reason: 'MODEL_OUTPUT_INVALID' }
  const topicalDefect = m44EditorialSubjectDefect(publication,draft.claims)
  if (topicalDefect) return {status:'WITHHELD',reason:topicalDefect}
  const sources = new Map(evidence.map(e => [e.id, e]))
  const normalizedClaims = draft.claims.map(claim => String(claim.text || '').toLowerCase().replace(/\s+/g, ' ').trim())
  if (new Set(normalizedClaims).size !== normalizedClaims.length)
    return { status: 'WITHHELD', reason: 'DUPLICATED_ANALYSIS' }
  for (const claim of draft.claims) {
    if (!KINDS.has(claim.kind) || !claim.text?.trim() ||
        claim.text.length > 900 || /(?:\bTBD\b|\[citation needed\])/i.test(claim.text) ||
        !Array.isArray(claim.evidenceIds) || claim.evidenceIds.length === 0 ||
        claim.evidenceIds.some(id => !sources.has(id))) {
      return { status: 'WITHHELD', reason: 'CLAIM_EVIDENCE_MISSING' }
    }
    if (['ESTIMATE', 'FORECAST', 'INTERPRETATION'].includes(claim.kind) &&
        (!claim.caveat?.trim() || claim.caveat.length < 12))
      return { status: 'WITHHELD', reason: 'UNCERTAINTY_NOT_DISCLOSED' }
    // Numerical statements must be traceable to the cited evidence excerpt,
    // not merely a model-supplied URL. This is a conservative syntactic gate;
    // trusted source verification and semantic checks remain mandatory.
    const quantities = claim.text.match(/(?<![A-Za-z])\d[\d,]*(?:\.\d+)?%?/g) || []
    const excerpts = claim.evidenceIds.map(id => sources.get(id)!.excerpt).join(' ')
    if (quantities.some(number => !excerpts.includes(number)))
      return { status: 'WITHHELD', reason: 'NUMERIC_CLAIM_UNSUPPORTED' }
  }
  const count = draft.claims.reduce((n, c) => n + words(c.text) + words(c.caveat || ''), 0)
  // Word count is retained for provenance only; substantive validated summaries
  // are not rejected for being shorter or longer than an arbitrary range.
  const sourceFingerprint = fingerprint({
    publicationId: draft.publicationId, sourceSha256: draft.dashboardSha256,
    reconciliationHash: draft.reconciliationHash,
    ...(/^global\b/i.test(String(publication.publicationTitle || '').trim()) ||
      /^https:\/\/fintechoisis\.com\/global-/i.test(String(publication.canonicalUrl || ''))
        ? {editorialScopeRevision:'GLOBAL_THEMATIC_V2'} : {}),
    ...(['VK-GPIR-P-000000000086-9','VK-GPIR-P-000000000083-6'].includes(publication.gpirPublicationId)
      ? {editorialSubjectRevision:'SUBJECT_ALIGNMENT_V3'} : {}),
    ...(publication.gpirPublicationId==='VK-GPIR-P-000000000093-5'
      ? {editorialSubjectRevision:'CORPORATE_RETAIL_RESEARCH_V1'} : {}),
    citedSourceHashes: evidence.map(e => [e.id, e.sourceSha256]).sort((a, b) =>
      String(a[0]).localeCompare(String(b[0])))
  })
  if (publication.sourceLineage?.m44Editorial?.sourceFingerprint === sourceFingerprint)
    return { status: 'UNCHANGED', fingerprint: sourceFingerprint }
  const text = draft.claims.map(claim =>
    `${claim.text.trim()}${claim.caveat ? ' ' + claim.caveat.trim() : ''} ${claim.evidenceIds.map(id => '[' + id + ']').join(' ')}`
  ).join('\n\n')
  // VALIDATED_DRAFT is NOT automatic publication approval. An independently
  // source-verified release authority must check claims before writing to CMS.
  return { status: 'VALIDATED_DRAFT', fingerprint: sourceFingerprint, words: count,
    text, claims: draft.claims }
}
