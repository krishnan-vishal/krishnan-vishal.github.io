import type { Endpoint } from 'payload'
import { createHash } from 'node:crypto'
import { roleOf } from '../lib/access'
import { replicateM44Publication } from './m44-contentful-bcp'
import recoveryEditions from './bcp/contentful-recovery-run-48703615396.json'
import { releaseDecision, currentDashboardBcpFingerprint, buildPayloadSecondaryPackage, stableJson } from './release'
import { validateM44Editorial, prepareM44PayloadEditorialPatch, m44CountrySubjectDefect } from './m44-editorial'
import type { M44Editorial, M44Evidence } from './m44-editorial'
import { verifyM44PublishedResearch, recoverM44CitationMetadata } from './m44-research-evidence'

const SHA = /^[a-f0-9]{64}$/i
const ID = /^VK-GPIR-P-[0-9]{12}-[0-9]$/
const DASHBOARD_SUMMARY_IDS = new Set([
  'VK-GPIR-P-000000000070-3',
  'VK-GPIR-P-000000000071-1',
  'VK-GPIR-P-000000000079-4',
  'VK-GPIR-P-000000000083-6',
  'VK-GPIR-P-000000000072-9',
  'VK-GPIR-P-000000000092-7',
  'VK-GPIR-P-000000000103-2',
  'VK-GPIR-P-000000000063-8',
  'VK-GPIR-P-000000000068-7',
  'VK-GPIR-P-000000000064-6',
  'VK-GPIR-P-000000000100-8',
  'VK-GPIR-P-000000000065-3',
  'VK-GPIR-P-000000000067-9'
])
export function validDashboardOnlyEvidence(doc: any, evidence: M44Evidence[], draft: M44Editorial) {
  return DASHBOARD_SUMMARY_IDS.has(doc?.gpirPublicationId) &&
    doc?.sourceLineage?.m44Editorial?.state !== 'PUBLISHED_EVIDENCED' &&
    !/(?:^|[-_ ])(?:KSA|SAU|SGD|SGP)(?:[-_ ])|\b(?:ksa|saudi|singapore)\b/i.test(
      String(doc?.publicationTitle || '')+' '+String(doc?.sourceLineage?.sourceFileName || '')) &&
    Array.isArray(evidence) && evidence.length===1 && evidence[0]?.id==='DASHBOARD' &&
    Array.isArray(draft?.claims) && draft.claims.length>=5 && draft.claims.length<=35 &&
    draft.claims.every(c=>Array.isArray(c.evidenceIds) && c.evidenceIds.length===1 && c.evidenceIds[0]==='DASHBOARD')
}
// A bounded, typo-only title normalization; never touch canonical URL, page
// slug, identity, entitlement, dashboard media, summary or evidence lineage.
export function correctedEditorialTitle(title: string) {
  return String(title || '')
    .replace(/\bFrauds\s*(?:&|and)\s*Scams\b/gi, 'Fraud & Scam')
    .replace(/\bCorrdiors\b/gi, 'Corridors')
}
function verifiedSource(doc: any) {
  return doc && doc._status === 'published' && doc.validationStatus === 'PASS' &&
    doc.publicationStatus === 'CURRENT' && doc.accessClass === 'ENTITLED' &&
    doc.sourceLineage?.source === 'google-drive' &&
    SHA.test(doc.sourceHash || '') && SHA.test(doc.sourceLineage?.reconciliationHash || '') &&
    typeof doc.sourceLineage?.sourceFileId === 'string' &&
    /^[A-Za-z0-9_-]{15,100}$/.test(doc.sourceLineage.sourceFileId)
}
// Read-only, authenticated screening of the complete approved 43-record CMS
// catalogue. This flags observable editorial defects; it is NOT a claim that
// automated text screening independently verifies every factual assertion.
export function m44EditorialQualityAudit(doc: any) {
  const editorial=doc?.sourceLineage?.m44Editorial
  const summary=String(doc?.executiveSummary || '')
  const title=String(doc?.publicationTitle || '')
  const id=String(doc?.gpirPublicationId || '')
  const issues: string[]=[]
  const published=editorial?.state==='PUBLISHED_EVIDENCED'
  if(!published) issues.push('SUMMARY_NOT_GOVERNED_PUBLISHED')
  if(published && summary.trim().length<120) issues.push('SUMMARY_MISSING_OR_TOO_SHORT')
  if(published && summary.trim() && m44CountrySubjectDefect(id,summary))
    issues.push('COUNTRY_DASHBOARD_SUBJECT_MISSING')
  // Edition-specific editorial challenge: dashboard-derived retailer rankings
  // must not be presented as independently verified research by unrelated
  // commercial-payments articles. Keep the original visualization untouched.
  if(published && id==='VK-GPIR-P-000000000093-5' &&
     /\b(?:major retail players dominate|led by walmart with a significant market share)\b/i.test(summary))
    issues.push('CORPORATE_RETAIL_MARKET_CLAIM_REVIEW')
  if(/\b(?:frauds\s*(?:&|and)\s*scams|corrdiors)\b/i.test(title))
    issues.push('TITLE_EDITORIAL_TYPO')
  // Record a remediation finding rather than publishing model/editorial provenance stamps.
  if(/(?:\b(?:generated|written|prepared|created|authored)\s+(?:by|with|using)\s+(?:an?\s+)?(?:ai|chatgpt|gemini|openai|claude|llm|large language model)\b|\b(?:ai|llm)[ -]generated\s+(?:dashboard|report|summary|publication|content)\b|\b(?:evidence[ -]governed|editorial)\s+(?:draft|hold|preflight)\b)/i.test(summary))
    issues.push('READER_GENERATION_PROVENANCE_STAMP')
  if(published && /\b(?:tbd|lorem ipsum|\[citation needed\])\b/i.test(summary))
    issues.push('UNRESOLVED_EDITORIAL_PLACEHOLDER')
  if(['VK-GPIR-P-000000000086-9','VK-GPIR-P-000000000083-6'].includes(id)
    && /\b(?:bloom initiative|bloom framework|visa and nium|m-daq|stablecoin settlement pilot)\b/i.test(summary))
    issues.push('OFF_TOPIC_DIGITAL_MONEY_NARRATIVE')
  if(id==='VK-GPIR-P-000000000086-9' && published &&
     !/\b(?:fraud|fraudulent|scam|phishing|impersonation|money mule|account takeover)\b/i.test(summary))
    issues.push('FRAUD_SUBJECT_MISSING')
  if(id==='VK-GPIR-P-000000000083-6' && published &&
     !/\b(?:g2g|government.to.government|intergovernmental|sovereign|public.sector|government treasury)\b/i.test(summary))
    issues.push('G2G_SUBJECT_MISSING')
  if(published) {
    const refs=Array.isArray(editorial?.sourceReferences)?editorial.sourceReferences:[]
    const claims=Array.isArray(editorial?.claimEvidence)?editorial.claimEvidence:[]
    const cited=new Set(claims.flatMap((claim:any)=>Array.isArray(claim?.evidenceIds)?claim.evidenceIds:[]))
    const dashboardOnly = editorial?.evidenceBasis==='APPROVED_DASHBOARD_ONLY' &&
      DASHBOARD_SUMMARY_IDS.has(id) && claims.length>=5 && claims.every((claim:any)=>
        Array.isArray(claim.evidenceIds)&&claim.evidenceIds.length===1&&claim.evidenceIds[0]==='DASHBOARD') && !refs.length
    if(!dashboardOnly && !refs.length)issues.push('RESEARCH_CITATIONS_MISSING')
    if(refs.some((ref:any)=>!String(ref?.title || '').trim()))
      issues.push('ARTICLE_TITLE_MISSING')
    if(refs.some((ref:any)=>!cited.has(ref?.id)))
      issues.push('SOURCE_NOT_CITED_BY_CLAIM')
    const publishers=new Set(refs.map((ref:any)=>String(ref?.id||'').split(':')[1]).filter(Boolean))
    if(!dashboardOnly && publishers.size<2)issues.push('INDEPENDENT_SOURCE_DIVERSITY_UNVERIFIED')
    if(refs.some((ref:any)=>!/^(?:SRC:[A-Za-z0-9:_-]+|STAT:WORLD-BANK-RPW-001:[0-9a-f-]{36})$/i.test(String(ref?.id||''))))
      issues.push('CITATION_IDENTITY_INVALID')
  }
  return { publicationId:id, governedPublished:published,
    auditStatus:issues.length?'REVIEW_REQUIRED':'AUTOMATED_SCREEN_PASS',
    issues, sourceCount:Array.isArray(editorial?.sourceReferences)?editorial.sourceReferences.length:0 }
}

function candidate(doc: any) {
  return {
    publicationId: doc.gpirPublicationId, payloadId: doc.id,
    supabaseRecordId: doc.supabaseRecordId,
    title: doc.publicationTitle, canonicalUrl: doc.canonicalUrl,
    sourceHash: doc.sourceHash,
    reconciliationHash: doc.sourceLineage.reconciliationHash,
    sourceFileId: doc.sourceLineage.sourceFileId,
    sourceFileName: doc.sourceLineage.sourceFileName || '',
    sourceFingerprint: doc.sourceLineage?.m44Editorial?.sourceFingerprint || null,
    editorialState: doc.sourceLineage?.m44Editorial?.state || null,
    originalDashboardPublished: true,
    bcpFingerprint: currentDashboardBcpFingerprint(doc),
    qualityAudit: m44EditorialQualityAudit(doc),
    updatedAt: doc.updatedAt,
  }
}
function reply(value: any, status = 200) {
  return Response.json(value, { status, headers: { 'cache-control': 'private, no-store, max-age=0' } })
}

// Existing authenticated Payload Worker and release authority; no new CMS.
// Reader endpoints never invoke this mutation-capable service route.
export const m44EditorialEndpoint: Endpoint = {
  path: '/release/m44-editorial', method: 'post',
  handler: async req => {
    const role = roleOf(req.user)
    if (!['admin', 'release-service'].includes(role || ''))
      return reply({ error: 'RELEASE_SERVICE_REQUIRED' }, 403)
    let input: any
    try { input = await req.json!() }
    catch { return reply({ error: 'INVALID_JSON' }, 400) }
    if (!input || typeof input !== 'object' || !['candidates', 'publish', 'repair-citations', 'repair-title', 'recover-bcp', 'reconcile-payload-bcp'].includes(input.action))
      return reply({ error: 'INVALID_ACTION' }, 400)
    if (input.action === 'reconcile-payload-bcp') {
      if (process.env.GPIR_BCP_RELAY_ENABLED !== 'true')
        return reply({ error: 'BCP_NOT_ENABLED' }, 503)
      if (!ID.test(input.publicationId || ''))
        return reply({ error: 'INVALID_BCP_RECOVERY_SCOPE' }, 400)
      const { docs } = await req.payload.find({
        collection: 'research-publications', req, draft: false, overrideAccess: true,
        depth: 0, limit: 2, where: { gpirPublicationId: { equals: input.publicationId } },
      })
      const doc: any = docs[0]
      const fingerprint = currentDashboardBcpFingerprint(doc)
      if (docs.length !== 1 || !verifiedSource(doc) || !fingerprint)
        return reply({ error: 'COMMITTED_BCP_EDITION_MISMATCH' }, 409)
      const decision = await releaseDecision(doc, process.env).catch(() => null)
      if (!decision) return reply({ error: 'RELEASE_AUTHORITY_UNAVAILABLE' }, 503)
      if (!decision.releaseEligible || decision.reviewState !== 'EVIDENCED' ||
          decision.policyStatus !== 'ACTIVE' || decision.accessClass !== doc.accessClass)
        return reply({ error: 'RELEASE_AUTHORITY_REFUSED' }, 409)
      return reply(await replicateM44Publication(req, doc, fingerprint))
    }
    if (input.action === 'recover-bcp') {
      if (!/^VK-GPIR-P-[0-9]{12}-[0-9]$/.test(input.publicationId || '') ||
          !/^[a-f0-9]{64}$/.test(input.fingerprint || '') ||
          recoveryEditions[input.publicationId as keyof typeof recoveryEditions] !== input.fingerprint)
        return reply({ error: 'INVALID_BCP_RECOVERY_SCOPE' }, 400)
      const { docs } = await req.payload.find({
        collection: 'research-publications', req, draft: false, overrideAccess: true,
        depth: 0, limit: 2, where: { gpirPublicationId: { equals: input.publicationId } },
      })
      const doc: any = docs[0]
      if (docs.length !== 1 || !verifiedSource(doc) || doc._status !== 'published' ||
          doc.validationStatus !== 'PASS' || doc.migrationStatus === 'MIGRATION_BLOCKED' ||
          doc.sourceLineage?.m44Editorial?.state !== 'PUBLISHED_EVIDENCED' ||
          doc.sourceLineage?.m44Editorial?.sourceFingerprint !== input.fingerprint)
        return reply({ error: 'COMMITTED_BCP_EDITION_MISMATCH' }, 409)
      const decision = await releaseDecision(doc, process.env).catch(() => null)
      if (!decision) return reply({ error: 'RELEASE_AUTHORITY_UNAVAILABLE' }, 503)
      if (!decision.releaseEligible || decision.reviewState !== 'EVIDENCED' ||
          decision.policyStatus !== 'ACTIVE' || decision.accessClass !== 'ENTITLED') return reply({ error: 'RELEASE_AUTHORITY_REFUSED' }, 409)
      return reply(await replicateM44Publication(req, doc, input.fingerprint))
    }
    if (input.action === 'candidates') {
      // The approved-country and domain publication universe exceeds the
      // initial 43-record pilot. Use a deterministic, bounded six-page crawl
      // of the existing authorized Payload collection; no new read service.
      // Only the existing authenticated release service can request this
      // metadata-only, exact committed-delivery projection. The normal
      // editorial catalogue and its consumers remain unchanged.
      const delta = input.projection === 'bcp-delta-v1'
      if (input.projection !== undefined && !delta)
        return reply({error:'INVALID_BCP_PROJECTION'},400)
      const eligible: any[] = []
      const seen = new Set<string>()
      for (let page = 1; page <= 6; page++) {
        const result = await req.payload.find({
          collection: 'research-publications',
          where: { and: [
            { _status: { equals: 'published' } }, { validationStatus: { equals: 'PASS' } },
            { publicationStatus: { equals: 'CURRENT' } }, { accessClass: { equals: 'ENTITLED' } },
          ] },
          sort: 'id', limit: 100, page, depth: delta ? 1 : 0, req, overrideAccess: false,
        })
        if (!Array.isArray(result.docs) || result.docs.length > 100)
          return reply({error:'CANDIDATES_UNVERIFIED'},409)
        const deltaPolicies: { doc: any; descriptor: any }[] = []
        for (const doc of result.docs.filter(verifiedSource)) {
          if (seen.has(doc.gpirPublicationId))
            return reply({error:'CANDIDATE_IDENTITY_DUPLICATE'},409)
          seen.add(doc.gpirPublicationId)
          if (!delta) {
            eligible.push(candidate(doc))
          } else {
            const fingerprint = currentDashboardBcpFingerprint(doc)
            if (!fingerprint) continue
            try {
              const publication = buildPayloadSecondaryPackage(doc, fingerprint)
              const descriptor = {
                publicationId: doc.gpirPublicationId, supabaseRecordId: doc.supabaseRecordId,
                bcpFingerprint: fingerprint, editorialState: doc.sourceLineage?.m44Editorial?.state || null,
                expectedDigest: createHash('sha256').update(stableJson(publication)).digest('hex'),
                releasePolicy: 'UNAVAILABLE',
              }
              eligible.push(descriptor)
              deltaPolicies.push({ doc, descriptor })
            } catch {
              // A committed projection that cannot be built is not unchanged.
              // Refuse an incomplete delta manifest rather than silently skipping it.
              return reply({error:'BCP_DELTA_PROJECTION_INVALID'},409)
            }
          }
        }
        // Current entitlement/release policy is an independent security
        // check, not content reapproval. Keep it even for matching mirrors.
        // Bound parallelism and time; a missing authority is never retained.
        for (let i = 0; i < deltaPolicies.length; i += 8) {
          await Promise.all(deltaPolicies.slice(i, i + 8).map(async ({doc, descriptor}) => {
            try {
              const decision = await releaseDecision(doc, process.env, (url, init) =>
                fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(5000) }))
              descriptor.releasePolicy = decision.releaseEligible &&
                decision.reviewState === 'EVIDENCED' && decision.policyStatus === 'ACTIVE' &&
                decision.accessClass === doc.accessClass ? 'ACTIVE_EVIDENCED' : 'REFUSED'
            } catch { descriptor.releasePolicy = 'UNAVAILABLE' }
          }))
        }
        if (!result.hasNextPage)
          return reply({ status:'CANDIDATES',count:eligible.length,publications:eligible,
            ...(delta ? {projection:'bcp-delta-v1'} : {}) })
        if (!result.docs.length)
          return reply({error:'CANDIDATES_PAGINATION_UNSTABLE'},409)
      }
      return reply({error:'CANDIDATES_EXCEED_GOVERNED_LIMIT'},409)
    }
    if (input.action === 'repair-title') {
      if (typeof input.publicationId !== 'string' || !ID.test(input.publicationId) ||
          typeof input.payloadId !== 'string' || !input.payloadId ||
          typeof input.updatedAt !== 'string' || !input.updatedAt)
        return reply({error:'INVALID_INPUT'},400)
      let doc:any
      try { doc=await req.payload.findByID({
        collection:'research-publications',id:input.payloadId,depth:0,
        req,overrideAccess:false
      }) } catch {return reply({error:'PAYLOAD_PUBLICATION_LOOKUP_FAILED'},503)}
      if (!verifiedSource(doc) || doc.gpirPublicationId!==input.publicationId ||
          doc.updatedAt!==input.updatedAt)
        return reply({status:'WITHHELD',reason:'STALE_OR_UNAPPROVED_PUBLICATION'},409)
      let decision:any
      try { decision=await releaseDecision(doc,process.env) }
      catch {return reply({error:'RELEASE_AUTHORITY_UNAVAILABLE'},503)}
      if(!decision.releaseEligible||decision.reviewState!=='EVIDENCED'||
         decision.policyStatus!=='ACTIVE'||decision.accessClass!=='ENTITLED')
        return reply({status:'WITHHELD',reason:'RELEASE_AUTHORITY_REFUSED'},409)
      const corrected=correctedEditorialTitle(doc.publicationTitle)
      if (corrected===doc.publicationTitle)
        return reply({status:'UNCHANGED',publicationId:doc.gpirPublicationId})
      if(!corrected || corrected.length>180)
        return reply({status:'WITHHELD',reason:'TITLE_REPAIR_OUT_OF_SCOPE'},409)
      let saved:any
      try { saved=await req.payload.update({
        collection:'research-publications',id:doc.id,req,draft:false,
        overrideAccess:true,context:{driveGovernedRelease:true},
        data:{publicationTitle:corrected}
      }) } catch {return reply({error:'GOVERNED_TITLE_REPAIR_WRITE_FAILED'},503)}
      if(saved.gpirPublicationId!==doc.gpirPublicationId||
         saved.publicationTitle!==corrected||
         saved.canonicalUrl!==doc.canonicalUrl||
         saved.slug!==doc.slug||
         saved.sourceHash!==doc.sourceHash||
         saved.executiveSummary!==doc.executiveSummary||
         saved.accessClass!==doc.accessClass||
         saved.editionLineageId!==doc.editionLineageId)
        return reply({error:'TITLE_REPAIR_READBACK_MISMATCH'},503)
      return reply({status:'TITLE_REPAIRED',publicationId:doc.gpirPublicationId,
        previousTitle:doc.publicationTitle,currentTitle:corrected,updatedAt:saved.updatedAt})
    }
    // Existing authenticated release service: independently repair the
    // bibliography of already-published editions without changing narrative,
    // images, canonical scope, entitlement, taxonomy or approved claims.
    if (input.action === 'repair-citations') {
      if(typeof input.publicationId!=='string' || !ID.test(input.publicationId) ||
         typeof input.payloadId!=='string' || !input.payloadId ||
         typeof input.updatedAt!=='string' || !input.updatedAt)
        return reply({error:'INVALID_INPUT'},400)
      let doc:any
      try {doc=await req.payload.findByID({
        collection:'research-publications',id:input.payloadId,depth:0,
        req,overrideAccess:false
      })} catch {return reply({error:'PAYLOAD_PUBLICATION_LOOKUP_FAILED'},503)}
      if(!verifiedSource(doc)||doc.gpirPublicationId!==input.publicationId||
         doc.updatedAt!==input.updatedAt)
        return reply({status:'WITHHELD',reason:'STALE_OR_UNAPPROVED_PUBLICATION'},409)
      let decision
      try {decision=await releaseDecision(doc,process.env)}
      catch{return reply({error:'RELEASE_AUTHORITY_UNAVAILABLE'},503)}
      if(!decision.releaseEligible || decision.reviewState!=='EVIDENCED' ||
         decision.policyStatus!=='ACTIVE'||decision.accessClass!=='ENTITLED')
        return reply({status:'WITHHELD',reason:'RELEASE_AUTHORITY_REFUSED'},409)
      const editorial=doc.sourceLineage?.m44Editorial
      if(editorial?.state!=='PUBLISHED_EVIDENCED' ||
         !Array.isArray(editorial.sourceReferences) ||
         !Array.isArray(editorial.claimEvidence) || !editorial.sourceFingerprint)
        return reply({status:'WITHHELD',reason:'EDITORIAL_NOT_EVIDENCED'},409)
      const refs=editorial.sourceReferences
      if(refs.every((ref:any)=>typeof ref.title==='string'&&ref.title.trim()))
        return reply({status:'UNCHANGED',publicationId:doc.gpirPublicationId})
      const cited=editorial.claimEvidence.flatMap((claim:any)=>
        Array.isArray(claim.evidenceIds)?claim.evidenceIds:[])
      let recovered:any[]|null
      try {recovered=await recoverM44CitationMetadata(refs,cited,process.env)}
      catch{return reply({error:'RESEARCH_EVIDENCE_AUTHORITY_UNAVAILABLE'},503)}
      if(!recovered)
        return reply({status:'WITHHELD',reason:'CITATION_PROVENANCE_MISMATCH'},409)
      const patch={
        sourceLineage:{...doc.sourceLineage,
          m44Editorial:{...editorial,sourceReferences:recovered}}
      }
      let saved:any
      try {saved=await req.payload.update({
        collection:'research-publications',id:doc.id,req,draft:false,
        overrideAccess:true,context:{driveGovernedRelease:true},data:patch
      })}catch{return reply({error:'GOVERNED_CITATION_REPAIR_WRITE_FAILED'},503)}
      if(saved.gpirPublicationId!==doc.gpirPublicationId ||
         saved.executiveSummary!==doc.executiveSummary ||
         saved.sourceHash!==doc.sourceHash ||
         saved.canonicalUrl!==doc.canonicalUrl ||
         saved.sourceLineage?.m44Editorial?.sourceFingerprint!==editorial.sourceFingerprint ||
         recovered.some((ref:any,i:number)=>
           saved.sourceLineage?.m44Editorial?.sourceReferences?.[i]?.title!==ref.title))
        return reply({error:'CITATION_REPAIR_READBACK_MISMATCH'},503)
      return reply({status:'CITATIONS_REPAIRED',publicationId:doc.gpirPublicationId,
        repairedCount:recovered.filter((ref:any,i:number)=>
          !String(refs[i]?.title||'').trim()).length,updatedAt:saved.updatedAt})
    }
    if (typeof input.publicationId !== 'string' || !ID.test(input.publicationId) ||
        typeof input.payloadId !== 'string' || !input.payloadId ||
        typeof input.updatedAt !== 'string' || !input.updatedAt ||
        typeof input.draft !== 'object' || typeof input.review !== 'object' ||
        !Array.isArray(input.evidence))
      return reply({ error: 'INVALID_INPUT' }, 400)
    let doc: any
    try {
      doc = await req.payload.findByID({
        collection: 'research-publications', id: input.payloadId, depth: 0,
        req, overrideAccess: false,
      })
    } catch {
      return reply({ error: 'PAYLOAD_PUBLICATION_LOOKUP_FAILED' }, 503)
    }
    if (!verifiedSource(doc) || doc.gpirPublicationId !== input.publicationId ||
        doc.updatedAt !== input.updatedAt)
      return reply({ status: 'WITHHELD', reason: 'STALE_OR_UNAPPROVED_PUBLICATION' }, 409)
    let decision
    try { decision = await releaseDecision(doc, process.env) }
    catch { return reply({ error:'RELEASE_AUTHORITY_UNAVAILABLE' }, 503) }
    if (!decision.releaseEligible || decision.reviewState !== 'EVIDENCED' ||
        decision.policyStatus !== 'ACTIVE' || decision.accessClass !== 'ENTITLED')
      return reply({ status: 'WITHHELD', reason: 'RELEASE_AUTHORITY_REFUSED' }, 409)
    const draft = input.draft as M44Editorial
    const evidence = input.evidence as M44Evidence[]
    const dashboardOnly = input.evidenceBasis === 'APPROVED_DASHBOARD_ONLY'
    if (dashboardOnly && !validDashboardOnlyEvidence(doc,evidence,draft))
      return reply({status:'WITHHELD',reason:'DASHBOARD_SUMMARY_SCOPE_INVALID'},409)
    // The executor must verify the exact original bytes independently before
    // submitting claims and perform a second vision pass against those bytes.
    // Mere model confidence never satisfies this evidence boundary.
    const review = input.review
    const binding = createHash('sha256').update(JSON.stringify({
      publicationId: doc.gpirPublicationId, imageSha256: doc.sourceHash, claims: draft.claims,
    })).digest('hex')
    if (review.status !== 'PASS' || review.binding !== binding ||
        review.verificationMethod !== 'SECOND_VISION_PASS' ||
        review.supportedClaimCount !== draft.claims?.length ||
        !Array.isArray(review.disputedClaims) || review.disputedClaims.length ||
        (!dashboardOnly && evidence.length < 3) || evidence.length > 7 || evidence[0]?.id !== 'DASHBOARD' ||
        evidence[0].sourceSha256?.toLowerCase() !== doc.sourceHash.toLowerCase() ||
        evidence[0].evidenceKind !== 'APPROVED_DASHBOARD' ||
        evidence[0].url !== doc.canonicalUrl)
      return reply({ status: 'WITHHELD', reason: 'INDEPENDENT_IMAGE_REVIEW_REQUIRED' }, 409)
    // Independently recheck all externally cited records against existing
    // approved GPIR intelligence and trusted source registry, fail closed.
    let researchVerified = dashboardOnly
    try { if (!dashboardOnly) researchVerified = await verifyM44PublishedResearch(evidence, process.env) }
    catch { return reply({ error:'RESEARCH_EVIDENCE_AUTHORITY_UNAVAILABLE' }, 503) }
    if (!researchVerified)
      return reply({ status: 'WITHHELD', reason: 'RESEARCH_SOURCE_REVALIDATION_FAILED' }, 409)
    if (!dashboardOnly && !draft.claims?.some((claim: any) =>
      Array.isArray(claim.evidenceIds) &&
      claim.evidenceIds.some((id: string) => id.startsWith('SRC:') || id.startsWith('STAT:'))))
      return reply({ status: 'WITHHELD', reason: 'MULTISOURCE_ANALYSIS_REQUIRED' }, 409)
    const policy = { publication_id: doc.gpirPublicationId, access_class: decision.accessClass,
      status: decision.policyStatus, review_state: decision.reviewState }
    const outcome = validateM44Editorial({ publication: doc, policy, draft, evidence })
    if (outcome.status !== 'VALIDATED_DRAFT') return reply(outcome, outcome.status === 'UNCHANGED' ? 200 : 409)
    const patch = prepareM44PayloadEditorialPatch(doc, outcome)
    // Persist only independently revalidated, actually cited research sources.
    // Official RPW reference observations keep their distinct STAT identity; they
    // are never represented as approved news or Global Alerts.
    // This is the publication-specific reader bibliography; never use a
    // hardcoded source list shared between unrelated dashboard editions.
    const citedIds = new Set(outcome.claims.flatMap(claim => claim.evidenceIds))
    ;(patch.sourceLineage.m44Editorial as any).sourceReferences = evidence
      .filter(item => item.id !== 'DASHBOARD' && citedIds.has(item.id) &&
        item.verified && item.redistributionCleared &&
        ['VERIFIED_RESEARCH','OFFICIAL'].includes(item.evidenceKind))
      .slice(0, 6)
      .map(item => ({
        id: item.id, url: item.url, sourceSha256: item.sourceSha256,
        // The excerpt's headline was already checked byte-for-byte against
        // the authoritative GPIR row. Do not rely on client/model metadata;
        // previous submissions omitted title and displayed a generic link.
        title: String(item.excerpt || '').split('\n')[0].trim().slice(0,180),
        publisher: typeof (item as any).publisher === 'string'
          ? (item as any).publisher.slice(0, 120) : ''
      }))
    if (dashboardOnly) (patch.sourceLineage.m44Editorial as any).evidenceBasis = 'APPROVED_DASHBOARD_ONLY'
    ;(patch.sourceLineage.m44Editorial as any).state = 'PUBLISHED_EVIDENCED'
    ;(patch.sourceLineage.m44Editorial as any).publishedAt = new Date().toISOString()
    ;(patch.sourceLineage.m44Editorial as any).sourceSha256 = doc.sourceHash
    let saved: any
    try {
      saved = await req.payload.update({
        collection: 'research-publications', id: doc.id, req, draft: false,
        overrideAccess: true, context: { driveGovernedRelease: true },
        data: patch,
      })
    } catch {
      // Never leak CMS internal error stacks or credentials, never return a
      // successful publication receipt for an unverified mutation.
      return reply({ error:'GOVERNED_PAYLOAD_WRITE_FAILED' }, 503)
    }
    if (saved.gpirPublicationId !== doc.gpirPublicationId ||
        saved.executiveSummary !== patch.executiveSummary ||
        saved.sourceLineage?.m44Editorial?.sourceFingerprint !== outcome.fingerprint)
      return reply({ error: 'PAYLOAD_READBACK_MISMATCH' }, 503)
    const bcp = input.deferDirectBcp === true
      ? { status: 'BCP_SHARED_FAILURE_DEFERRED' }
      : await replicateM44Publication(req, saved, outcome.fingerprint)
    return reply({ status: 'PUBLISHED_EVIDENCED', publicationId: doc.gpirPublicationId, bcp,
      fingerprint: outcome.fingerprint, wordCount: outcome.words, updatedAt: saved.updatedAt })
  },
}
